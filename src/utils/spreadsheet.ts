import * as XLSX from 'xlsx';
import type { Customer, CustomerStatus, UploadPreviewRow } from '../types/portal';
import {
  addDaysToISO,
  getDaysBetweenISO,
  getLocalISODate,
  getPaymentAgoLabel,
  normalizeBdMobile as normalizeMobile,
  parseFlexibleDate,
  subtractCalendarMonths,
} from './billing';

export const TEMPLATE_29_COLUMNS = [
  'SN',
  'Cust ID',
  'Username',
  'Name',
  'Package',
  'Balance',
  'Exp Date',
  'Last Logout',
  'Mobile',
  'Created',
  'Status',
  'Flat/Level',
  'House',
  'Road',
  'Area',
  'IP',
  'POP',
  'Group',
  'Net Bill',
  'VLAN/Box',
  'NID',
  'Email',
  'Discount',
  'Bill Cycle',
  'Remarks',
  'DoB',
  'Used Months',
  'District',
  'Thana',
] as const;

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s/_-]+/g, '');
}

const HEADER_ALIASES: Record<string, string[]> = {
  custId: ['custid', 'customerid', 'id', 'internetid', 'userid'],
  name: ['name', 'customername', 'fullname', 'clientname'],
  mobile: ['mobile', 'phone', 'mobileno', 'phonenumber', 'contact'],
  packageName: ['package', 'packagename', 'plan', 'speed'],
  netBill: ['netbill', 'monthlybill', 'bill', 'packagebill', 'mrc'],
  balance: ['balance', 'due', 'currentbalance', 'balanc'],
  expDate: ['expdate', 'expirydate', 'expiredate', 'expiry', 'validtill'],
  status: ['status', 'state'],
  area: ['area', 'zone', 'location'],
  paymentDate: [
    'paymentdate',
    'paiddate',
    'lastpaymentdate',
    'lastpayment',
    'lastpaid',
    'lastpaiddate',
    'paydate',
    'paidon',
    'renewdate',
    'renewaldate',
    'billingdate',
  ],
  billCycle: ['billcycle', 'cycle', 'validity', 'validitydays'],
};

/**
 * Infers the payment date from a renewed Exp Date + optional Bill Cycle when a CSV/Excel export
 * does not include an explicit Payment Date column.
 * Example: Customer was due, paid on 27 Nov (new Exp Date = 27 Dec), uploaded on 30 Nov => "2026-11-27" (3 days ago).
 */
export function inferPaymentDateFromUpload(params: {
  explicitPaymentDate?: string | null;
  expDate: string;
  referenceDate: string;
  expExtended: boolean;
  billCycleRaw?: unknown;
}): string {
  const { explicitPaymentDate, expDate, referenceDate, expExtended, billCycleRaw } = params;
  if (explicitPaymentDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitPaymentDate)) {
    return explicitPaymentDate;
  }

  const cycleStr = String(billCycleRaw ?? '').trim().toLowerCase();
  let candidate: string | null = null;

  const daysMatch = /^(\d+)\s*(?:d|day|days)?$/.exec(cycleStr);
  const monthsMatch = /^(\d+)\s*(?:m|mo|mon|month|months)$/.exec(cycleStr);

  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days >= 7 && days <= 366) {
      candidate = addDaysToISO(expDate, -days);
    }
  } else if (monthsMatch) {
    const months = Number(monthsMatch[1]);
    if (months >= 1 && months <= 24) {
      candidate = subtractCalendarMonths(expDate, months);
    }
  } else {
    candidate = subtractCalendarMonths(expDate, 1);
  }

  if (candidate) {
    const daysAgo = getDaysBetweenISO(candidate, referenceDate);
    // Accept inferred date only if it falls on or before today within a sensible payment window
    const maxLookback = expExtended ? 45 : 15;
    if (daysAgo !== null && daysAgo >= 0 && daysAgo <= maxLookback) {
      return candidate;
    }
  }

  return referenceDate;
}

function findHeaderColumnIndexes(headerRow: unknown[]): Record<string, number> {
  const normalized = headerRow.map(normalizeHeader);
  const map: Record<string, number> = {};

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = normalized.findIndex((cell) => aliases.includes(cell));
    if (idx !== -1) {
      map[field] = idx;
    }
  }
  return map;
}

function scoreHeaderRow(row: unknown[]): number {
  const map = findHeaderColumnIndexes(row);
  let score = 0;
  if ('custId' in map) score += 3;
  if ('name' in map) score += 3;
  if ('mobile' in map) score += 2;
  if ('packageName' in map) score += 2;
  if ('netBill' in map) score += 2;
  if ('balance' in map) score += 2;
  if ('expDate' in map) score += 2;
  return score;
}

function parseNumeric(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const cleaned = String(value ?? '')
    .replace(/[৳,/\-\s]+$/g, '')
    .replace(/[^\d.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeStatus(
  value: unknown,
  expDate: string,
  referenceDate: string,
  fallbackStatus?: CustomerStatus
): CustomerStatus {
  const s = String(value ?? '').trim().toLowerCase();
  if (
    s === 'disabled' ||
    s === 'inactive' ||
    s === 'disconnected' ||
    s === 'off' ||
    s === 'blocked' ||
    s === 'suspended'
  ) {
    return 'Disabled';
  }
  if (s === 'expired') return 'Expired';
  if (s === 'active' || s === 'enabled' || s === 'online' || s === 'on') {
    return expDate < referenceDate ? 'Expired' : 'Active';
  }
  if (!s && fallbackStatus === 'Disabled') {
    return 'Disabled';
  }
  return expDate < referenceDate ? 'Expired' : 'Active';
}

export interface ParsedSpreadsheetResult {
  headerRowIndex: number; // 1-based row number (usually 2 per user spec)
  totalDataRows: number;
  rows: UploadPreviewRow[];
  detectedColumns: string[];
  error?: string;
}

/**
 * Parses a 2D sheet matrix where Row 1 is blank and Row 2 contains headers (per SpeedNet Rupsha MikroTik/Radius export),
 * with automatic fallback if Row 1 itself contains the header row.
 */
export function parseSpreadsheetMatrix(
  matrix: unknown[][],
  existingCustomers: Customer[],
  referenceDate: string = getLocalISODate()
): ParsedSpreadsheetResult {
  if (!matrix || matrix.length === 0) {
    return {
      headerRowIndex: 2,
      totalDataRows: 0,
      rows: [],
      detectedColumns: [],
      error: 'The uploaded file is empty.',
    };
  }

  // Per user specification: Row 1 (index 0) is always blank and headers start at Row 2 (index 1).
  // Prioritize Row 2 (index 1) whenever it scores as a valid header row; fall back to Row 1 (index 0) or Row 3 (index 2).
  let headerIdx = 1;
  const row2Score = matrix.length > 1 ? scoreHeaderRow(matrix[1]) : 0;
  const row1Score = scoreHeaderRow(matrix[0]);
  const row3Score = matrix.length > 2 ? scoreHeaderRow(matrix[2]) : 0;

  if (row2Score >= 6) {
    headerIdx = 1;
  } else if (row1Score >= 6) {
    headerIdx = 0;
  } else if (row3Score >= 6) {
    headerIdx = 2;
  } else {
    return {
      headerRowIndex: 2,
      totalDataRows: 0,
      rows: [],
      detectedColumns: [],
      error:
        'Could not locate required headers (Cust ID, Name, Mobile, Package, Net Bill, Balance, Exp Date) on Row 2.',
    };
  }

  const headerRow = matrix[headerIdx] || [];
  const colMap = findHeaderColumnIndexes(headerRow);
  const detectedColumns = headerRow
    .map((h) => String(h ?? '').trim())
    .filter(Boolean);

  if (!('custId' in colMap) || !('name' in colMap)) {
    return {
      headerRowIndex: headerIdx + 1,
      totalDataRows: 0,
      rows: [],
      detectedColumns,
      error: 'Missing mandatory "Cust ID" or "Name" column in header row.',
    };
  }

  const existingById = new Map<string, Customer>();
  for (const c of existingCustomers) {
    existingById.set(c.custId.trim().toLowerCase(), c);
  }

  const seenInFile = new Map<string, number>();
  const parsedRows: UploadPreviewRow[] = [];

  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!rawRow || rawRow.every((cell) => String(cell ?? '').trim() === '')) {
      continue;
    }

    const rowNumber = i + 1; // 1-based Excel row number
    const custId = String(rawRow[colMap.custId] ?? '').trim();
    const name = String(rawRow[colMap.name] ?? '').trim();
    const key = custId.toLowerCase();
    const existing = custId ? existingById.get(key) : undefined;

    const rawMobile = 'mobile' in colMap ? String(rawRow[colMap.mobile] ?? '').trim() : '';
    const mobile = rawMobile ? normalizeMobile(rawMobile) : '';
    const rawPackage =
      'packageName' in colMap ? String(rawRow[colMap.packageName] ?? '').trim() : '';
    const packageName = rawPackage || existing?.packageName || 'Standard';

    const hasNetBillCell =
      'netBill' in colMap && String(rawRow[colMap.netBill] ?? '').trim() !== '';
    const netBill = hasNetBillCell
      ? Math.max(0, Math.round(parseNumeric(rawRow[colMap.netBill])))
      : existing
        ? existing.netBill
        : 0;

    const hasBalanceCell =
      'balance' in colMap && String(rawRow[colMap.balance] ?? '').trim() !== '';
    const balance = hasBalanceCell
      ? Math.round(parseNumeric(rawRow[colMap.balance]))
      : existing
        ? existing.balance
        : 0;

    const rawExp = 'expDate' in colMap ? rawRow[colMap.expDate] : '';
    const parsedExp = parseFlexibleDate(rawExp);
    const expDate = parsedExp || existing?.expDate || referenceDate;

    const rawArea = 'area' in colMap ? String(rawRow[colMap.area] ?? '').trim() : '';
    const area = rawArea || existing?.area || '';

    const rawStatus = 'status' in colMap ? rawRow[colMap.status] : '';
    const status = normalizeStatus(rawStatus, expDate, referenceDate, existing?.status);

    const rawPaymentDate = 'paymentDate' in colMap ? rawRow[colMap.paymentDate] : '';
    const parsedPaymentDate = parseFlexibleDate(rawPaymentDate);
    const rawBillCycle = 'billCycle' in colMap ? rawRow[colMap.billCycle] : '';

    if (!custId || !name) {
      parsedRows.push({
        rowNumber,
        custId,
        name,
        mobile,
        packageName,
        netBill,
        balance,
        expDate,
        status,
        area,
        action: 'invalid',
        error: !custId ? 'Missing Cust ID' : 'Missing Customer Name',
      });
      continue;
    }

    let action: UploadPreviewRow['action'] = 'new';
    const changes: string[] = [];
    let paymentDetected = false;
    let lastPaymentDate: string | undefined = parsedPaymentDate || undefined;

    if (existing) {
      const existingMobile = normalizeMobile(existing.mobile);
      const wasDueNowPaid = existing.balance < 0 && balance >= 0 && status !== 'Disabled';
      const expExtendedWhilePaid =
        balance >= 0 && expDate > existing.expDate && status !== 'Disabled';
      paymentDetected = wasDueNowPaid || expExtendedWhilePaid;

      if (existing.name !== name) changes.push(`Name: ${existing.name} → ${name}`);
      if (mobile && existingMobile !== mobile) {
        changes.push(`Mobile: ${existing.mobile || '—'} → ${mobile}`);
      }
      if (rawPackage && existing.packageName !== rawPackage) {
        changes.push(`Package: ${existing.packageName} → ${rawPackage}`);
      }
      if (existing.netBill !== netBill) {
        changes.push(`Net Bill: ${existing.netBill} → ${netBill}`);
      }
      if (existing.balance !== balance) {
        changes.push(`Balance: ${existing.balance} → ${balance}`);
      }
      if (existing.expDate !== expDate) {
        changes.push(`Exp Date: ${existing.expDate} → ${expDate}`);
      }
      if (existing.status !== status) {
        changes.push(`Status: ${existing.status} → ${status}`);
      }
      if (rawArea && (existing.area || '') !== rawArea) {
        changes.push(`Area: ${existing.area || '—'} → ${rawArea}`);
      }

      if (paymentDetected) {
        lastPaymentDate = inferPaymentDateFromUpload({
          explicitPaymentDate: parsedPaymentDate,
          expDate,
          referenceDate,
          expExtended: expExtendedWhilePaid,
          billCycleRaw: rawBillCycle,
        });
        const ago = getPaymentAgoLabel(lastPaymentDate, referenceDate);
        if (ago) {
          changes.push(ago.bengali);
        }
      } else if (parsedPaymentDate && parsedPaymentDate !== existing.lastPaymentDate) {
        lastPaymentDate = parsedPaymentDate;
        changes.push(`Payment Date: ${existing.lastPaymentDate || '—'} → ${parsedPaymentDate}`);
      } else {
        lastPaymentDate = existing.lastPaymentDate;
      }

      action = changes.length > 0 ? 'update' : 'unchanged';
    }

    const rowData: UploadPreviewRow = {
      rowNumber,
      custId,
      name,
      mobile: mobile || existing?.mobile || '',
      packageName,
      netBill,
      balance,
      expDate,
      status,
      area,
      lastPaymentDate,
      paymentDetected,
      action,
      changes,
    };

    // If duplicate Cust ID appears twice inside the same upload file, latest row wins
    if (seenInFile.has(key)) {
      const prevIdx = seenInFile.get(key)!;
      parsedRows[prevIdx] = rowData;
    } else {
      seenInFile.set(key, parsedRows.length);
      parsedRows.push(rowData);
    }
  }

  return {
    headerRowIndex: headerIdx + 1,
    totalDataRows: parsedRows.length,
    rows: parsedRows,
    detectedColumns,
  };
}

export interface UploadMergeResult {
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  paymentsDetected: number;
}

/**
 * Smart duplicate-safe customer sync merge:
 * - New Cust IDs are appended.
 * - Existing Cust IDs (duplicates) are NEVER re-created and NEVER modified if nothing changed.
 * - Existing Cust IDs with actual field changes (balance, status, expDate, netBill, package, mobile, name, area)
 *   only update the changed fields while preserving ID and payment history metadata.
 * - When an existing Due customer becomes Paid (balance < 0 -> >= 0) or renews (expDate extends while balance >= 0),
 *   records lastPaymentDate automatically (explicit date or inferred from Exp Date) so the portal displays "পেমেন্ট করেছে X দিন আগে".
 */
export function mergeUploadedCustomers(
  existingCustomers: Customer[],
  incomingRows: unknown[],
  options: {
    today: string;
    nowIso: string;
    createId: () => string;
  }
): UploadMergeResult {
  const { today, nowIso, createId } = options;
  const byCustId = new Map<string, Customer>();
  for (const c of existingCustomers) {
    byCustId.set(c.custId.trim().toLowerCase(), c);
  }

  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  let paymentsDetected = 0;

  for (const raw of incomingRows) {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const custId = String(row.custId ?? '').trim().slice(0, 40);
    const name = String(row.name ?? '').trim().slice(0, 100);
    if (!custId || !name) {
      skipped += 1;
      continue;
    }

    const key = custId.toLowerCase();
    const existing = byCustId.get(key);

    const mobile = normalizeMobile(String(row.mobile ?? ''));
    const rawPackage = String(row.packageName ?? '').trim().slice(0, 60);
    const packageName = rawPackage || existing?.packageName || 'Standard';
    const parsedNetBill =
      row.netBill !== undefined && row.netBill !== null && row.netBill !== ''
        ? Number(row.netBill)
        : Number.NaN;
    const netBill = Number.isFinite(parsedNetBill)
      ? Math.max(0, Math.round(parsedNetBill))
      : existing
        ? existing.netBill
        : 0;
    const parsedBalance =
      row.balance !== undefined && row.balance !== null && row.balance !== ''
        ? Number(row.balance)
        : Number.NaN;
    const balance = Number.isFinite(parsedBalance)
      ? Math.round(parsedBalance)
      : existing
        ? existing.balance
        : 0;
    const rawExp = String(row.expDate ?? '').trim();
    const expDate = /^\d{4}-\d{2}-\d{2}$/.test(rawExp) ? rawExp : existing?.expDate || today;
    const area = String(row.area ?? '').trim().slice(0, 80);
    const status = normalizeStatus(row.status, expDate, today, existing?.status);
    const rawLastPayment = String(row.lastPaymentDate ?? '').trim();
    const incomingPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLastPayment)
      ? rawLastPayment
      : parseFlexibleDate(rawLastPayment) || undefined;

    if (existing) {
      let hasChanges = false;
      const wasDueNowPaid = existing.balance < 0 && balance >= 0 && status !== 'Disabled';
      const expExtendedWhilePaid =
        balance >= 0 && expDate > existing.expDate && status !== 'Disabled';
      const paymentDetected = wasDueNowPaid || expExtendedWhilePaid;

      if (existing.name !== name) {
        existing.name = name;
        hasChanges = true;
      }
      if (mobile && normalizeMobile(existing.mobile) !== mobile) {
        existing.mobile = mobile;
        hasChanges = true;
      }
      if (rawPackage && existing.packageName !== rawPackage) {
        existing.packageName = rawPackage;
        hasChanges = true;
      }
      if (existing.netBill !== netBill) {
        existing.netBill = netBill;
        hasChanges = true;
      }
      if (existing.balance !== balance) {
        existing.balance = balance;
        hasChanges = true;
      }
      if (existing.expDate !== expDate) {
        existing.expDate = expDate;
        hasChanges = true;
      }
      if (existing.status !== status) {
        existing.status = status;
        hasChanges = true;
      }
      if (area && (existing.area || '') !== area) {
        existing.area = area;
        hasChanges = true;
      }

      if (paymentDetected) {
        const resolvedPayDate = inferPaymentDateFromUpload({
          explicitPaymentDate: incomingPaymentDate,
          expDate,
          referenceDate: today,
          expExtended: expExtendedWhilePaid,
        });
        if (existing.lastPaymentDate !== resolvedPayDate) {
          existing.lastPaymentDate = resolvedPayDate;
          hasChanges = true;
        }
        paymentsDetected += 1;
      } else if (incomingPaymentDate && existing.lastPaymentDate !== incomingPaymentDate) {
        existing.lastPaymentDate = incomingPaymentDate;
        hasChanges = true;
      }

      if (hasChanges) {
        existing.updatedAt = nowIso;
        updated += 1;
      } else {
        unchanged += 1;
      }
    } else {
      const created: Customer = {
        id: createId(),
        custId,
        name,
        mobile,
        packageName,
        netBill,
        balance,
        expDate,
        status,
        area,
        ...(incomingPaymentDate ? { lastPaymentDate: incomingPaymentDate } : {}),
        updatedAt: nowIso,
      };
      existingCustomers.push(created);
      byCustId.set(key, created);
      added += 1;
    }
  }

  return { added, updated, unchanged, skipped, paymentsDetected };
}

/**
 * Parses an ArrayBuffer from an uploaded .csv, .xlsx, or .xls file using SheetJS.
 */
export function parseUploadedFileBuffer(
  buffer: ArrayBuffer,
  existingCustomers: Customer[],
  referenceDate: string = getLocalISODate()
): ParsedSpreadsheetResult {
  const workbook = XLSX.read(buffer, { type: 'array', raw: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      headerRowIndex: 2,
      totalDataRows: 0,
      rows: [],
      detectedColumns: [],
      error: 'Workbook contains no sheets.',
    };
  }
  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: true,
  });
  return parseSpreadsheetMatrix(matrix, existingCustomers, referenceDate);
}

/**
 * Generates an authentic 29-column sample CSV matching SpeedNet Rupsha's exact format:
 * Row 1: blank
 * Row 2: 29 columns starting with SN, Cust ID, Username, Name...
 * Row 3+: sample customer records
 */
export function generateSample29ColumnCSV(): string {
  const blankRow = new Array(TEMPLATE_29_COLUMNS.length).fill('').join(',');
  const headerRow = TEMPLATE_29_COLUMNS.join(',');

  const samples: string[][] = [
    [
      '1',
      '15011',
      'jakir_15011',
      'Jakir Munsi',
      '50 Mbps',
      '-525',
      '2026-11-28',
      '2026-11-28 08:15',
      '01711223344',
      '2025-01-10',
      'Active',
      '2nd',
      'H-14',
      'Station Road',
      'Rupsha East',
      '10.10.2.11',
      'POP-Rupsha',
      'Home',
      '525',
      'VLAN-10',
      '',
      '',
      '0',
      'Monthly',
      'Expiring today',
      '',
      '22',
      'Khulna',
      'Rupsha',
    ],
    [
      '2',
      '15035',
      'sohel_15035',
      'Sohel Rana',
      '30 Mbps',
      '-400',
      '2026-11-30',
      '2026-11-27 21:00',
      '01819334455',
      '2025-04-02',
      'Active',
      '1st',
      'H-09',
      'Bazar Road',
      'Naihati',
      '10.10.2.35',
      'POP-Rupsha',
      'Home',
      '400',
      'VLAN-12',
      '',
      '',
      '0',
      'Monthly',
      'New synced customer',
      '',
      '19',
      'Khulna',
      'Rupsha',
    ],
    [
      '3',
      '15036',
      'kamrul_15036',
      'Kamrul Islam',
      '100 Mbps',
      '0',
      '2026-12-26',
      '2026-11-28 07:40',
      '01912556677',
      '2024-11-15',
      'Active',
      '3rd',
      'H-22',
      'Bridge Road',
      'Rupsha Ghat',
      '10.10.2.36',
      'POP-Ghat',
      'Business',
      '1000',
      'VLAN-20',
      '',
      '',
      '0',
      'Monthly',
      'Paid advance',
      '',
      '24',
      'Khulna',
      'Rupsha',
    ],
  ];

  const rows = samples.map((row) =>
    row
      .map((cell) => {
        const escaped = cell.replace(/"/g, '""');
        return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
      })
      .join(',')
  );

  return [blankRow, headerRow, ...rows].join('\n');
}
