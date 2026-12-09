import type {
  Customer,
  EmployeeRole,
  PaymentReceipt,
  PonArea,
  PonGroup,
  SectionPermissions,
} from '../src/types/portal';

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
  pons?: PonGroup[];
  areas?: PonArea[];
}

export const ROLE_PERMISSION_PRESETS: Record<Exclude<EmployeeRole, 'Custom'>, SectionPermissions> = {
  Admin: {
    dashboard: true,
    dueAlert: true,
    accounts: true,
    paidCustomers: true,
    customers: true,
    pon: true,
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
    pon: true,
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
    pon: true,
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
    pon: true,
    dataUpload: false,
    appsScript: false,
    discord: false,
    employees: false,
  },
};

export function createSeedData(): {
  customers: Customer[];
  receipts: PaymentReceipt[];
} {
  return { customers: [], receipts: [] };
}
