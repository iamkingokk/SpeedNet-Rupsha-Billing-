export type NavSection =
  | 'dashboard'
  | 'dueAlert'
  | 'accounts'
  | 'paidCustomers'
  | 'customers'
  | 'pon'
  | 'mikrotik'
  | 'olt'
  | 'dataUpload'
  | 'appsScript'
  | 'discord'
  | 'employees';

export interface SectionPermissions {
  dashboard: boolean;
  dueAlert: boolean;
  accounts: boolean;
  paidCustomers: boolean;
  customers: boolean;
  pon: boolean;
  mikrotik: boolean;
  olt: boolean;
  dataUpload: boolean;
  appsScript: boolean;
  discord: boolean;
  employees: boolean;
}

export interface PonGroup {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
}

export interface PonArea {
  id: string;
  ponId: string;
  name: string;
  createdAt: string;
}

export type EmployeeRole = 'Admin' | 'Accounts' | 'Collector' | 'Support' | 'Custom';

export interface EmployeePublic {
  id: string;
  name: string;
  mobile: string;
  role: EmployeeRole;
  active: boolean;
  permissions: SectionPermissions;
  createdAt: string;
}

export type CustomerStatus = 'Active' | 'Expired' | 'Disabled';

export interface Customer {
  id: string;
  custId: string;
  name: string;
  mobile: string;
  packageName: string;
  netBill: number;
  /** Negative balance indicates due (e.g. -525 => 525 Taka due). 0 or positive => paid/credit. */
  balance: number;
  /** ISO YYYY-MM-DD expiry date */
  expDate: string;
  status: CustomerStatus;
  ponId?: string;
  area?: string;
  tjNumber?: string;
  /** Optional MikroTik PPPoE username (defaults to custId matching if blank) */
  pppoeUsername?: string;
  /** Optional VSOL ONU MAC address or GPON SN */
  onuMac?: string;
  lastPaymentDate?: string;
  lastInvoiceNo?: string;
  /** ISO YYYY-MM-DD expiry of automatic 30-day "নিউ কানেকশন" tag */
  newConnectionUntil?: string;
  updatedAt: string;
}

export interface MikrotikSession {
  id: string;
  username: string;
  online: boolean;
  ipAddress?: string;
  callerId?: string;
  uptime?: string;
  service?: string;
  profile?: string;
  rxBytes?: number;
  txBytes?: number;
  lastSeenAt?: string;
}

export interface MikrotikStatusSnapshot {
  configured: boolean;
  apiUrl: string;
  username: string;
  hasPassword: boolean;
  routerName: string;
  mode: 'rest' | 'push';
  autoSyncEnabled: boolean;
  ingestSecretPreview: string;
  ingestEndpoint: string;
  lastSyncAt: string | null;
  lastError: string | null;
  isDemoPreview?: boolean;
  sessions: MikrotikSession[];
}

export type OnuLinkStatus = 'Online' | 'Offline' | 'LOS' | 'DyingGasp';

export interface VsolOnuRecord {
  id: string;
  ponPort: string;
  onuId: string;
  onuName?: string;
  macOrSn: string;
  status: OnuLinkStatus;
  /** ONU Optical Rx power (dBm) — "ONU er dB" */
  onuRxDbm: number | null;
  /** OLT Optical Rx / Laser power (dBm) — "Laser koto pacche" */
  oltRxDbm: number | null;
  /** Optional ONU Tx bias/laser power (dBm) */
  txPowerDbm?: number | null;
  /** Ranging distance from OLT in meters — "OLT theke koto meter dure" */
  distanceMeters: number | null;
  temperatureC?: number | null;
  description?: string;
  custId?: string;
  pppoeUsername?: string;
  lastUpdatedAt?: string;
}

export interface VsolOltStatusSnapshot {
  configured: boolean;
  apiUrl: string;
  oltModel: string;
  username: string;
  hasPassword: boolean;
  opticalEndpointPath: string;
  mode: 'api' | 'push';
  autoSyncEnabled: boolean;
  ingestSecretPreview: string;
  ingestEndpoint: string;
  lastSyncAt: string | null;
  lastError: string | null;
  isDemoPreview?: boolean;
  onus: VsolOnuRecord[];
}

export type PaymentMethod = 'Online' | 'Cash' | 'bKash' | 'Nagad' | 'Bank';

export interface PaymentReceipt {
  id: string;
  invoiceNo: string;
  custId: string;
  customerName: string;
  customerMobile: string;
  packageName: string;
  amount: number;
  method: PaymentMethod;
  /** ISO YYYY-MM-DD */
  paymentDate: string;
  extendDays: number;
  previousExpDate: string;
  /** ISO YYYY-MM-DD */
  newExpDate: string;
  receivedBy: string;
  receivedById: string;
  createdAt: string;
}

export type ExpiryCategory =
  | 'expired'
  | 'today'
  | '1d'
  | '2d'
  | '3d'
  | '4d'
  | '5d'
  | 'safe';

export type DashboardKpiFilter = 'all' | 'received' | 'due' | 'expiring';

export interface UploadPreviewRow {
  rowNumber: number;
  custId: string;
  name: string;
  mobile: string;
  packageName: string;
  netBill: number;
  balance: number;
  expDate: string;
  status: CustomerStatus;
  ponId?: string;
  area?: string;
  tjNumber?: string;
  lastPaymentDate?: string;
  paymentDetected?: boolean;
  action: 'new' | 'update' | 'unchanged' | 'invalid';
  error?: string;
  changes?: string[];
}

export interface PortalDataSnapshot {
  customers: Customer[];
  receipts: PaymentReceipt[];
  employees: EmployeePublic[];
  pons: PonGroup[];
  areas: PonArea[];
  mikrotikSessions?: MikrotikSession[];
  oltOnus?: VsolOnuRecord[];
  referenceDate: string;
}
