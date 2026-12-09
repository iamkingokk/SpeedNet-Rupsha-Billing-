import type { Customer, CustomerStatus } from '../types/portal';
import {
  addDaysToISO,
  getDaysBetweenISO,
  normalizeBdMobile as normalizeMobile,
  parseFlexibleDate,
  subtractCalendarMonths,
} from './billing.js';
import { normalizeMacAddress } from './network.js';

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
  const byPppoe = new Map<string, Customer>();
  for (const c of existingCustomers) {
    if (c.custId.trim()) {
      byCustId.set(c.custId.trim().toLowerCase(), c);
    }
    if (c.pppoeUsername && c.pppoeUsername.trim()) {
      byPppoe.set(c.pppoeUsername.trim().toLowerCase(), c);
    }
  }

  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  let paymentsDetected = 0;

  for (const raw of incomingRows) {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const rawCustId = String(row.custId ?? '').trim().slice(0, 40);
    const rawPppoe = String(row.pppoeUsername ?? row.username ?? '').trim().slice(0, 80);
    const existing =
      (rawCustId ? byCustId.get(rawCustId.toLowerCase()) : undefined) ||
      (rawPppoe ? byPppoe.get(rawPppoe.toLowerCase()) : undefined) ||
      (rawPppoe ? byCustId.get(rawPppoe.toLowerCase()) : undefined);

    const custId = rawCustId || existing?.custId || rawPppoe;
    const rawName = String(row.name ?? '').trim().slice(0, 100);
    const name = rawName || existing?.name || '';
    if (!custId || !name) {
      skipped += 1;
      continue;
    }

    const key = custId.toLowerCase();

    const mobile = normalizeMobile(String(row.mobile ?? '')) || existing?.mobile || '';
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
    const ponId = String(row.ponId ?? '').trim().slice(0, 60);
    const area = String(row.area ?? '').trim().slice(0, 80);
    const tjNumber = String(row.tjNumber ?? '').trim().slice(0, 40);
    const rawOnuMac = String(row.onuMac ?? '').trim().slice(0, 40);
    const onuMac = rawOnuMac ? normalizeMacAddress(rawOnuMac) : '';
    const lastLogout = String(row.lastLogout ?? '').trim().slice(0, 60);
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

      if (rawName && existing.name !== name) {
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
      if (rawPppoe && (existing.pppoeUsername || '') !== rawPppoe) {
        existing.pppoeUsername = rawPppoe;
        byPppoe.set(rawPppoe.toLowerCase(), existing);
        hasChanges = true;
      }
      if (onuMac && (existing.onuMac || '') !== onuMac) {
        existing.onuMac = onuMac;
        hasChanges = true;
      }
      if (lastLogout && (existing.lastLogout || '') !== lastLogout) {
        existing.lastLogout = lastLogout;
        hasChanges = true;
      }
      if (ponId && (existing.ponId || '') !== ponId) {
        existing.ponId = ponId;
        hasChanges = true;
      }
      if (area && (!existing.ponId || !existing.area) && (existing.area || '') !== area) {
        existing.area = area;
        hasChanges = true;
      }
      if (tjNumber && (existing.tjNumber || '') !== tjNumber) {
        existing.tjNumber = tjNumber;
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
        ...(ponId ? { ponId } : {}),
        area,
        ...(tjNumber ? { tjNumber } : {}),
        ...(rawPppoe ? { pppoeUsername: rawPppoe } : {}),
        ...(onuMac ? { onuMac } : {}),
        ...(lastLogout ? { lastLogout } : {}),
        ...(incomingPaymentDate ? { lastPaymentDate: incomingPaymentDate } : {}),
        updatedAt: nowIso,
      };
      existingCustomers.push(created);
      byCustId.set(key, created);
      if (rawPppoe) {
        byPppoe.set(rawPppoe.toLowerCase(), created);
      }
      added += 1;
    }
  }

  return { added, updated, unchanged, skipped, paymentsDetected };
}
