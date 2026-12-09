import * as XLSX from 'xlsx';
import type { Customer, UploadPreviewRow } from '../types/portal';
import {
  getLocalISODate,
  getPaymentAgoLabel,
  normalizeBdMobile as normalizeMobile,
  parseFlexibleDate,
} from './billing.js';
import { normalizeMacAddress } from './network.js';
import {
  inferPaymentDateFromUpload,
  mergeUploadedCustomers,
  normalizeStatus,
  type UploadMergeResult,
} from './uploadMerge.js';

export {
  inferPaymentDateFromUpload,
  mergeUploadedCustomers,
  normalizeStatus,
  type UploadMergeResult,
};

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
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function indexToExcelColLetter(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label || '?';
}

const HEADER_ALIASES: Record<string, string[]> = {
  custId: ['custid', 'customerid', 'internetid', 'cid', 'id', 'userid'],
  pppoeUsername: [
    'username',
    'usernamepppoe',
    'pppoeusername',
    'pppoeid',
    'pppoe',
    'pppoeuser',
    'pppoename',
    'mikrotikusername',
    'mikrotikuser',
    'radiususername',
    'radiususer',
    'userid',
    'loginid',
    'login',
    'accountname',
    'user',
  ],
  name: ['name', 'customername', 'fullname', 'clientname'],
  mobile: ['mobile', 'mobileno', 'phone', 'phonenumber', 'contact'],
  packageName: ['package', 'packagename', 'plan', 'speed'],
  netBill: ['netbill', 'monthlybill', 'packagebill', 'bill', 'mrc'],
  balance: ['balance', 'currentbalance', 'due', 'balanc'],
  expDate: ['expdate', 'expirydate', 'expiredate', 'expiry', 'validtill'],
  status: ['status', 'state'],
  area: ['area', 'zone', 'location'],
  tjNumber: ['tj', 'tjno', 'tjnumber', 'tjbox', 'tjboxno', 'tjtag'],
  onuMac: ['onumac', 'macaddress', 'mac', 'onusn', 'callerid'],
  lastLogout: ['lastlogout', 'lastlog', 'lastseen', 'lastoffline', 'lastdisconnect'],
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

function findHeaderColumnIndexes(headerRow: unknown[]): Record<string, number> {
  const normalized = headerRow.map(normalizeHeader);
  const map: Record<string, number> = {};
  const usedCols = new Set<number>();

  // Priority-ordered alias matching: earlier aliases win over generic fallbacks (e.g. 'custid' before 'id'),
  // and each column index is assigned to at most one field.
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    let matchedIdx = -1;
    for (const alias of aliases) {
      const idx = normalized.findIndex((cell, i) => !usedCols.has(i) && cell === alias);
      if (idx !== -1) {
        matchedIdx = idx;
        break;
      }
    }
    if (matchedIdx !== -1) {
      map[field] = matchedIdx;
      usedCols.add(matchedIdx);
    }
  }

  // Substring fallback for PPPoE Username column (handles e.g. "User Name (PPPoE)", "Client Username", "PPPoE Login")
  if (!('pppoeUsername' in map)) {
    const subIdx = normalized.findIndex(
      (cell, i) =>
        !usedCols.has(i) &&
        cell.length > 0 &&
        (cell.includes('username') ||
          cell.includes('pppoe') ||
          cell.includes('mikrotikuser') ||
          cell.includes('radiususer') ||
          cell.includes('loginid'))
    );
    if (subIdx !== -1) {
      map.pppoeUsername = subIdx;
      usedCols.add(subIdx);
    }
  }

  // Positional fallback for the standard SpeedNet 29-column sheet:
  // Col A (0) = SN, Col B (1) = Cust ID, Col C (2) = Username (PPPoE ID), Col D (3) = Name
  if (
    !('pppoeUsername' in map) &&
    headerRow.length > 2 &&
    !usedCols.has(2) &&
    (map.custId === 1 || map.name === 3)
  ) {
    const colCHeader = normalized[2] || '';
    const isObviouslyNotUsername =
      colCHeader === 'sn' ||
      colCHeader === 'sl' ||
      colCHeader === 'serial' ||
      colCHeader.includes('mobile') ||
      colCHeader.includes('phone') ||
      colCHeader.includes('bill') ||
      colCHeader.includes('balance') ||
      colCHeader.includes('date');
    if (!isObviouslyNotUsername) {
      map.pppoeUsername = 2;
      usedCols.add(2);
    }
  }

  return map;
}

function scoreHeaderRow(row: unknown[]): number {
  const map = findHeaderColumnIndexes(row);
  let score = 0;
  if ('custId' in map) score += 3;
  if ('pppoeUsername' in map) score += 2;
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



export interface ParsedSpreadsheetResult {
  headerRowIndex: number; // 1-based row number (usually 2 per user spec)
  totalDataRows: number;
  rows: UploadPreviewRow[];
  detectedColumns: string[];
  pppoeColumnInfo?: { colLetter: string; headerName: string } | null;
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
  // Prioritize Row 2 (index 1) whenever it scores as a valid header row; fall back to Row 1 (index 0) or Rows 3-5.
  let headerIdx = -1;
  const candidateRows = [1, 0, 2, 3, 4].filter((idx) => idx < matrix.length);
  for (const idx of candidateRows) {
    if (scoreHeaderRow(matrix[idx]) >= 6) {
      headerIdx = idx;
      break;
    }
  }
  if (headerIdx === -1) {
    return {
      headerRowIndex: 2,
      totalDataRows: 0,
      rows: [],
      detectedColumns: [],
      pppoeColumnInfo: null,
      error:
        'Could not locate required headers (Cust ID, Name, Mobile, Package, Net Bill, Balance, Exp Date) on Row 2.',
    };
  }

  const headerRow = matrix[headerIdx] || [];
  const colMap = findHeaderColumnIndexes(headerRow);
  const detectedColumns = headerRow
    .map((h) => String(h ?? '').trim())
    .filter(Boolean);

  if (!('custId' in colMap) && !('pppoeUsername' in colMap)) {
    return {
      headerRowIndex: headerIdx + 1,
      totalDataRows: 0,
      rows: [],
      detectedColumns,
      error: 'Missing mandatory "Cust ID" or "Username" (PPPoE ID) column in header row.',
    };
  }

  const existingById = new Map<string, Customer>();
  const existingByPppoe = new Map<string, Customer>();
  for (const c of existingCustomers) {
    if (c.custId.trim()) {
      existingById.set(c.custId.trim().toLowerCase(), c);
    }
    if (c.pppoeUsername && c.pppoeUsername.trim()) {
      existingByPppoe.set(c.pppoeUsername.trim().toLowerCase(), c);
    }
  }

  const seenInFile = new Map<string, number>();
  const parsedRows: UploadPreviewRow[] = [];

  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!rawRow || rawRow.every((cell) => String(cell ?? '').trim() === '')) {
      continue;
    }

    const rowNumber = i + 1; // 1-based Excel row number
    const rawCustId = 'custId' in colMap ? String(rawRow[colMap.custId] ?? '').trim() : '';
    const rawPppoeUsername =
      'pppoeUsername' in colMap
        ? String(rawRow[colMap.pppoeUsername] ?? '').trim().slice(0, 80)
        : '';
    const existing =
      (rawCustId ? existingById.get(rawCustId.toLowerCase()) : undefined) ||
      (rawPppoeUsername ? existingByPppoe.get(rawPppoeUsername.toLowerCase()) : undefined) ||
      (rawPppoeUsername ? existingById.get(rawPppoeUsername.toLowerCase()) : undefined);

    const custId = rawCustId || existing?.custId || rawPppoeUsername;
    const key = custId.toLowerCase();
    const rawName = 'name' in colMap ? String(rawRow[colMap.name] ?? '').trim() : '';
    const name = rawName || existing?.name || '';
    const pppoeUsername = rawPppoeUsername || existing?.pppoeUsername || undefined;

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
    const area =
      existing?.ponId && existing?.area
        ? existing.area
        : rawArea || existing?.area || '';
    const rawTjNumber =
      'tjNumber' in colMap ? String(rawRow[colMap.tjNumber] ?? '').trim().slice(0, 40) : '';
    const tjNumber = rawTjNumber || existing?.tjNumber || '';
    const rawOnuMac =
      'onuMac' in colMap ? String(rawRow[colMap.onuMac] ?? '').trim().slice(0, 40) : '';
    const onuMac = rawOnuMac ? normalizeMacAddress(rawOnuMac) : existing?.onuMac || '';
    const rawLastLogout =
      'lastLogout' in colMap ? String(rawRow[colMap.lastLogout] ?? '').trim().slice(0, 60) : '';
    const lastLogout = rawLastLogout || existing?.lastLogout || '';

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
        ...(pppoeUsername ? { pppoeUsername } : {}),
        ...(tjNumber ? { tjNumber } : {}),
        ...(onuMac ? { onuMac } : {}),
        ...(lastLogout ? { lastLogout } : {}),
        action: 'invalid',
        error: !custId ? 'Missing Cust ID / Username' : 'Missing Customer Name',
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

      if (rawName && existing.name !== name) changes.push(`Name: ${existing.name} → ${name}`);
      if (mobile && existingMobile !== mobile) {
        changes.push(`Mobile: ${existing.mobile || '—'} → ${mobile}`);
      }
      if (rawPppoeUsername && (existing.pppoeUsername || '') !== rawPppoeUsername) {
        changes.push(`PPPoE ID: ${existing.pppoeUsername || '—'} → ${rawPppoeUsername}`);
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
      if (rawArea && (!existing.ponId || !existing.area) && (existing.area || '') !== rawArea) {
        changes.push(`Area: ${existing.area || '—'} → ${rawArea}`);
      }
      if (rawTjNumber && (existing.tjNumber || '') !== rawTjNumber) {
        changes.push(`TJ: ${existing.tjNumber || '—'} → ${rawTjNumber}`);
      }
      if (rawOnuMac && onuMac && (existing.onuMac || '') !== onuMac) {
        changes.push(`ONU MAC: ${existing.onuMac || '—'} → ${onuMac}`);
      }
      if (rawLastLogout && (existing.lastLogout || '') !== rawLastLogout) {
        changes.push(`Last Log: ${rawLastLogout}`);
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
      ...(pppoeUsername ? { pppoeUsername } : {}),
      ...(tjNumber ? { tjNumber } : {}),
      ...(onuMac ? { onuMac } : {}),
      ...(lastLogout ? { lastLogout } : {}),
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

  const pppoeColumnInfo =
    'pppoeUsername' in colMap
      ? {
          colLetter: indexToExcelColLetter(colMap.pppoeUsername),
          headerName: String(headerRow[colMap.pppoeUsername] ?? '').trim() || `Col ${indexToExcelColLetter(colMap.pppoeUsername)}`,
        }
      : null;

  return {
    headerRowIndex: headerIdx + 1,
    totalDataRows: parsedRows.length,
    rows: parsedRows,
    detectedColumns,
    pppoeColumnInfo,
  };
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
