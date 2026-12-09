export type NavSection =
  | 'dashboard'
  | 'dueAlert'
  | 'accounts'
  | 'paidCustomers'
  | 'customers'
  | 'pon'
  | 'oltDashboard'
  | 'networkDiagram'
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
  oltDashboard: boolean;
  networkDiagram: boolean;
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

export interface PonTjBox {
  id: string;
  ponId: string;
  /** Canonical TJ label, e.g. TJ-01 */
  name: string;
  /** Optional area/location label covered by this TJ box */
  area?: string;
  /** Optional parent TJ Box ID for cascaded splitters (e.g. Splitter 1:4 -> Splitter 1:8) */
  parentTjId?: string;
  /** Optional optical splitter ratio label (e.g. 1:4, 1:8, 1:16) */
  splitterRatio?: string;
  /** Distance from OLT / PON port to this TJ box in meters */
  oltToTjMeters?: number;
  /** Optional optical power meter reading (dBm) measured at the TJ splitter */
  measuredPowerDbm?: number;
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
  /** Distance from OLT/PON port to the TJ Box in meters */
  oltToTjMeters?: number;
  /** Distance from TJ Box to customer ONU in meters */
  tjDistanceMeters?: number;
  /** Optional MikroTik PPPoE username (populated from Username column on upload) */
  pppoeUsername?: string;
  /** Optional VSOL ONU MAC address or GPON SN */
  onuMac?: string;
  /** Optional last logout / disconnect timestamp from CSV/OLT */
  lastLogout?: string;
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
  uploadBytes?: number;
  downloadBytes?: number;
  accountStatus?: CustomerStatus;
  disabled?: boolean;
  lastLog?: string;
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
  /** Optional TJ box label, OLT->TJ distance, and drop distance from TJ box to customer ONU */
  tjNumber?: string;
  oltToTjMeters?: number | null;
  tjDistanceMeters?: number | null;
  temperatureC?: number | null;
  description?: string;
  custId?: string;
  pppoeUsername?: string;
  powerStatus?: string;
  uptime?: string;
  lastLog?: string;
  uploadBytes?: number | null;
  downloadBytes?: number | null;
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
  tjDistanceMeters?: number;
  pppoeUsername?: string;
  onuMac?: string;
  lastLogout?: string;
  lastPaymentDate?: string;
  paymentDetected?: boolean;
  action: 'new' | 'update' | 'unchanged' | 'invalid';
  error?: string;
  changes?: string[];
}

export interface NetworkConnectionSummary {
  mikrotikConfigured: boolean;
  mikrotikRouterName: string;
  mikrotikMode: 'rest' | 'push';
  mikrotikAutoSync: boolean;
  mikrotikLastSyncAt: string | null;
  mikrotikLastError: string | null;
  mikrotikDemo: boolean;
  oltConfigured: boolean;
  oltModel: string;
  oltMode: 'api' | 'push';
  oltAutoSync: boolean;
  oltLastSyncAt: string | null;
  oltLastError: string | null;
  oltDemo: boolean;
}

export type NetworkNotificationEventKind =
  | 'connection_down'
  | 'connection_online'
  | 'db_high'
  | 'admin_broadcast';

export type BroadcastPriority = 'info' | 'warning' | 'urgent';
export type BroadcastTargetMode = 'all' | 'role' | 'employee';

export interface PushDevicePublic {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeRole: string;
  deviceLabel: string;
  endpointHost: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface AutoPushConfig {
  enabled: boolean;
  notifyConnectionDown: boolean;
  notifyConnectionOnline: boolean;
  notifyHighDb: boolean;
  includeWeakDb: boolean;
  highLossThresholdDbm: number;
}

export interface AdminBroadcastRecord {
  id: string;
  title: string;
  body: string;
  priority: BroadcastPriority;
  targetMode: BroadcastTargetMode;
  targetValue?: string;
  sentById: string;
  sentByName: string;
  createdAt: string;
  delivery?: {
    targeted: number;
    pushDelivered: number;
    pushFailed: number;
    prunedExpired: number;
  };
}

export interface NetworkNotificationEventItem {
  id: string;
  type: NetworkNotificationEventKind;
  severity: 'critical' | 'warning' | 'success';
  title: string;
  body: string;
  customerName: string;
  pppoeUsername?: string;
  ponPort?: string;
  tjLabel?: string;
  onuRxDbm?: number | null;
  statusLabel: string;
  timestamp: string;
}

export interface PortalDataSnapshot {
  customers: Customer[];
  receipts: PaymentReceipt[];
  employees: EmployeePublic[];
  pons: PonGroup[];
  areas: PonArea[];
  tjBoxes?: PonTjBox[];
  mikrotikSessions?: MikrotikSession[];
  oltOnus?: VsolOnuRecord[];
  networkEvents?: NetworkNotificationEventItem[];
  broadcasts?: AdminBroadcastRecord[];
  networkSummary?: NetworkConnectionSummary;
  referenceDate: string;
}
