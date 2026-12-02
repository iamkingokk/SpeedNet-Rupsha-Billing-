import type { Customer, EmployeeRole, PaymentReceipt, SectionPermissions } from '../src/types/portal';
import { addDaysToISO, getLocalISODate } from '../src/utils/billing.js';

export interface StoredEmployee {
  id: string;
  name: string;
  mobile: string;
  role: EmployeeRole;
  active: boolean;
  permissions: SectionPermissions;
  pinSalt: string;
  pinHash: string;
  createdAt: string;
}

export interface DiscordWebhookConfig {
  webhookUrl: string;
  enabled: boolean;
  sendHour: number;
  sendMinute: number;
  timezone: string;
  /** Used by expired-list channel (default 3 = every 3 days) */
  intervalDays?: number;
  lastSentDate?: string;
  lastSentAt?: string;
  lastError?: string;
  /** Persisted map of already-sent customer fingerprints -> ISO timestamp so no customer is ever sent twice for the same expiry */
  sentKeys?: Record<string, string>;
}

export interface PortalDatabase {
  adminClaimed: boolean;
  appsScriptUrl?: string;
  discordWebhook?: DiscordWebhookConfig;
  discordExpiredWebhook?: DiscordWebhookConfig;
  customers: Customer[];
  receipts: PaymentReceipt[];
  employees: StoredEmployee[];
}

export const ROLE_PERMISSION_PRESETS: Record<Exclude<EmployeeRole, 'Custom'>, SectionPermissions> = {
  Admin: {
    dashboard: true,
    dueAlert: true,
    accounts: true,
    paidCustomers: true,
    customers: true,
    dataUpload: true,
    appsScript: true,
    discord: true,
    employees: true,
  },
  Accounts: {
    dashboard: true,
    dueAlert: true,
    accounts: true,
    paidCustomers: true,
    customers: true,
    dataUpload: false,
    appsScript: false,
    discord: false,
    employees: false,
  },
  Collector: {
    dashboard: true,
    dueAlert: true,
    accounts: true,
    paidCustomers: false,
    customers: true,
    dataUpload: false,
    appsScript: false,
    discord: false,
    employees: false,
  },
  Support: {
    dashboard: true,
    dueAlert: true,
    accounts: false,
    paidCustomers: false,
    customers: true,
    dataUpload: false,
    appsScript: false,
    discord: false,
    employees: false,
  },
};

export function createSeedData(referenceDate: string = getLocalISODate()): {
  customers: Customer[];
  receipts: PaymentReceipt[];
} {
  const nowIso = new Date().toISOString();

  const paidDate = addDaysToISO(referenceDate, -3);

  const customers: Customer[] = [
    // Paid active customers (matching screenshots)
    {
      id: 'cust-15000',
      custId: '15000',
      name: 'Seam',
      mobile: '01744755095',
      packageName: '30Mbps',
      netBill: 400,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 27),
      status: 'Active',
      area: 'Rupsha Bazar',
      lastPaymentDate: paidDate,
      lastInvoiceNo: 'SPNET-2611-2276',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15001',
      custId: '15001',
      name: 'Miraj',
      mobile: '01966697450',
      packageName: '50 Mbps',
      netBill: 525,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 25),
      status: 'Active',
      area: 'Naihati',
      lastPaymentDate: paidDate,
      lastInvoiceNo: 'SPNET-15001',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15002',
      custId: '15002',
      name: 'Bokkar',
      mobile: '01405320705',
      packageName: '50 Mbps',
      netBill: 500,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 26),
      status: 'Active',
      area: 'Rupsha Ghat',
      lastPaymentDate: paidDate,
      lastInvoiceNo: 'SPNET-15002',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15003',
      custId: '15003',
      name: 'Tarik Molla',
      mobile: '01571400801',
      packageName: '50 Mbps',
      netBill: 500,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 27),
      status: 'Active',
      area: 'Station Road',
      lastPaymentDate: paidDate,
      lastInvoiceNo: 'SPNET-2611-1786',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15004',
      custId: '15004',
      name: 'Rohim',
      mobile: '01911266585',
      packageName: '50 Mbps',
      netBill: 525,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 22),
      status: 'Active',
      area: 'Kajdia',
      lastPaymentDate: paidDate,
      lastInvoiceNo: 'SPNET-15004',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15005',
      custId: '15005',
      name: 'Mahmudul Hasan',
      mobile: '01715889900',
      packageName: '100 Mbps',
      netBill: 1000,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 18),
      status: 'Active',
      area: 'Rupsha Bridge',
      lastPaymentDate: addDaysToISO(referenceDate, -5),
      lastInvoiceNo: 'SPNET-15005',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15006',
      custId: '15006',
      name: 'Sadia Afrin',
      mobile: '01841223355',
      packageName: '50 Mbps',
      netBill: 600,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 14),
      status: 'Active',
      area: 'Jabusa',
      lastPaymentDate: addDaysToISO(referenceDate, -10),
      lastInvoiceNo: 'SPNET-15006',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15007',
      custId: '15007',
      name: 'Faruk Hossain',
      mobile: '01675443322',
      packageName: '40 Mbps',
      netBill: 500,
      balance: 0,
      expDate: addDaysToISO(referenceDate, 19),
      status: 'Active',
      area: 'Naihati',
      lastPaymentDate: addDaysToISO(referenceDate, -6),
      lastInvoiceNo: 'SPNET-15007',
      updatedAt: nowIso,
    },
    // Expired customers (Red alert)
    {
      id: 'cust-15008',
      custId: '15008',
      name: 'Kamal Uddin',
      mobile: '01712994411',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: addDaysToISO(referenceDate, -3),
      status: 'Expired',
      area: 'Rupsha East',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15009',
      custId: '15009',
      name: 'Sumon Sheikh',
      mobile: '01922334488',
      packageName: '30 Mbps',
      netBill: 400,
      balance: -800,
      expDate: addDaysToISO(referenceDate, -1),
      status: 'Expired',
      area: 'Kajdia',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15010',
      custId: '15010',
      name: 'Mehedi Hasan',
      mobile: '01855667799',
      packageName: '60 Mbps',
      netBill: 700,
      balance: -700,
      expDate: addDaysToISO(referenceDate, -5),
      status: 'Expired',
      area: 'Rupsha Ghat',
      updatedAt: nowIso,
    },
    // Expiring Today (0 days) — Jakir Munsi from user prompt!
    {
      id: 'cust-15011',
      custId: '15011',
      name: 'Jakir Munsi',
      mobile: '01711223344',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: referenceDate,
      status: 'Active',
      area: 'Station Road',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15012',
      custId: '15012',
      name: 'Rony Mia',
      mobile: '01788445566',
      packageName: '40 Mbps',
      netBill: 500,
      balance: -500,
      expDate: referenceDate,
      status: 'Active',
      area: 'Rupsha Bazar',
      updatedAt: nowIso,
    },
    // Expiring in 1 Day
    {
      id: 'cust-15013',
      custId: '15013',
      name: 'Ariful Islam',
      mobile: '01914556677',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: addDaysToISO(referenceDate, 1),
      status: 'Active',
      area: 'Jabusa',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15014',
      custId: '15014',
      name: 'Shafiqul Alam',
      mobile: '01755332211',
      packageName: '30 Mbps',
      netBill: 400,
      balance: -400,
      expDate: addDaysToISO(referenceDate, 1),
      status: 'Active',
      area: 'Naihati',
      updatedAt: nowIso,
    },
    // Expiring in 2 Days
    {
      id: 'cust-15015',
      custId: '15015',
      name: 'Nusrat Jahan',
      mobile: '01819778899',
      packageName: '60 Mbps',
      netBill: 700,
      balance: -700,
      expDate: addDaysToISO(referenceDate, 2),
      status: 'Active',
      area: 'Rupsha Bridge',
      updatedAt: nowIso,
    },
    // Expiring in 3 Days
    {
      id: 'cust-15016',
      custId: '15016',
      name: 'Habibur Rahman',
      mobile: '01731667788',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: addDaysToISO(referenceDate, 3),
      status: 'Active',
      area: 'Kajdia',
      updatedAt: nowIso,
    },
    // Expiring in 4 Days
    {
      id: 'cust-15017',
      custId: '15017',
      name: 'Imran Sarder',
      mobile: '01977881122',
      packageName: '40 Mbps',
      netBill: 500,
      balance: -500,
      expDate: addDaysToISO(referenceDate, 4),
      status: 'Active',
      area: 'Station Road',
      updatedAt: nowIso,
    },
    // Expiring in 5 Days
    {
      id: 'cust-15018',
      custId: '15018',
      name: 'Tanvir Ahmed',
      mobile: '01799112233',
      packageName: '100 Mbps',
      netBill: 1000,
      balance: -1000,
      expDate: addDaysToISO(referenceDate, 5),
      status: 'Active',
      area: 'Rupsha East',
      updatedAt: nowIso,
    },
    {
      id: 'cust-15019',
      custId: '15019',
      name: 'Nazmul Huda',
      mobile: '01611447788',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: addDaysToISO(referenceDate, 5),
      status: 'Active',
      area: 'Rupsha Ghat',
      updatedAt: nowIso,
    },
  ];

  const receipts: PaymentReceipt[] = [
    {
      id: 'rcpt-2276',
      invoiceNo: 'SPNET-2611-2276',
      custId: '15000',
      customerName: 'Seam',
      customerMobile: '01744755095',
      packageName: '30Mbps',
      amount: 400,
      method: 'Cash',
      paymentDate: paidDate,
      extendDays: 30,
      previousExpDate: paidDate,
      newExpDate: addDaysToISO(referenceDate, 27),
      receivedBy: 'আব্দুল কাদের (Admin)',
      receivedById: 'emp-admin',
      createdAt: nowIso,
    },
    {
      id: 'rcpt-1786',
      invoiceNo: 'SPNET-2611-1786',
      custId: '15003',
      customerName: 'Tarik Molla',
      customerMobile: '01571400801',
      packageName: '50 Mbps',
      amount: 500,
      method: 'Cash',
      paymentDate: paidDate,
      extendDays: 30,
      previousExpDate: paidDate,
      newExpDate: addDaysToISO(referenceDate, 27),
      receivedBy: 'আব্দুল কাদের (Admin)',
      receivedById: 'emp-admin',
      createdAt: nowIso,
    },
  ];

  return { customers, receipts };
}
