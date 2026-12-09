import type {
  AdminBroadcastRecord,
  AutoPushConfig,
  BroadcastPriority,
  BroadcastTargetMode,
  Customer,
  EmployeePublic,
  EmployeeRole,
  MikrotikSession,
  MikrotikStatusSnapshot,
  NetworkConnectionSummary,
  NetworkNotificationEventItem,
  PaymentMethod,
  PaymentReceipt,
  PonArea,
  PonGroup,
  PonTjBox,
  PortalDataSnapshot,
  PushDevicePublic,
  SectionPermissions,
  UploadPreviewRow,
  VsolOltStatusSnapshot,
  VsolOnuRecord,
} from '../types/portal';

// In-memory Bearer token fallback alongside HttpOnly Partitioned session cookie
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'SpeedNetPortal');
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (
      res.status === 401 &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/setup') &&
      !path.startsWith('/api/auth/status')
    ) {
      authToken = null;
      unauthorizedHandler?.();
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthStatus: () =>
    apiFetch<{
      needsSetup: boolean;
      employee?: EmployeePublic | null;
      sheetsConnected?: boolean;
      sheetsWarning?: string | null;
    }>('/api/auth/status'),

  setupAdmin: (payload: { name: string; mobile: string; pin: string }) =>
    apiFetch<{ token: string; employee: EmployeePublic }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { mobile: string; pin: string }) =>
    apiFetch<{ token: string; employee: EmployeePublic }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getPortalData: (refresh = false) =>
    apiFetch<PortalDataSnapshot>(refresh ? '/api/portal-data?refresh=1' : '/api/portal-data'),

  getAppsScriptTemplate: () =>
    apiFetch<{ code: string; filename: string }>('/api/apps-script-template'),

  getAppsScriptStatus: () =>
    apiFetch<{
      configured: boolean;
      url: string;
      source: 'portal' | 'env' | 'none';
      hasSecret: boolean;
      isServerless?: boolean;
      counts: { customers: number; receipts: number; employees: number };
    }>('/api/apps-script/status'),

  saveAppsScriptConfig: (url: string) =>
    apiFetch<{
      ok: boolean;
      connected: boolean;
      url: string;
      source: 'portal' | 'env' | 'none';
      syncedAt?: string;
      message: string;
      counts: { customers: number; receipts: number; employees: number };
    }>('/api/apps-script/config', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  clearAppsScriptConfig: () =>
    apiFetch<{
      ok: boolean;
      configured: boolean;
      url: string;
      source: 'portal' | 'env' | 'none';
    }>('/api/apps-script/config', {
      method: 'DELETE',
    }),

  syncAppsScript: (direction: 'push' | 'pull' = 'push') =>
    apiFetch<{
      ok: boolean;
      direction: 'push' | 'pull';
      message: string;
      syncedAt: string;
      counts: { customers: number; receipts: number; employees: number };
    }>('/api/apps-script/sync', {
      method: 'POST',
      body: JSON.stringify({ direction }),
    }),

  getDatabaseStatus: () =>
    apiFetch<{
      ok: boolean;
      schemaVersion: string;
      storageMode: 'serverless_sheets' | 'local_json_plus_sheets';
      localFile: {
        exists: boolean;
        sizeBytes: number;
        backupExists: boolean;
        backupSizeBytes: number;
        lastSavedAt: string | null;
        lastWriteError: string | null;
        recoveredFromBackupOnBoot: boolean;
      };
      sheets: {
        configured: boolean;
        source: 'portal' | 'env' | 'none';
        hasSecret: boolean;
        lastHydratedAt: string | null;
        lastReadError: string | null;
        lastWriteError: string | null;
      };
      integrity: {
        healthy: boolean;
        pendingRepairs: string[];
        bootRepairs: string[];
      };
      counts: {
        customers: number;
        receipts: number;
        employees: number;
        pons: number;
        areas: number;
        tjBoxes: number;
        oltOnus: number;
        mikrotikSessions: number;
      };
    }>('/api/database/status'),

  downloadDatabaseBackup: async (): Promise<{ filename: string; text: string }> => {
    const headers = new Headers();
    headers.set('X-Requested-With', 'SpeedNetPortal');
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch('/api/database/backup', {
      method: 'GET',
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      throw new Error(`Backup export failed (HTTP ${res.status})`);
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match ? match[1] : `speednet-rupsha-db-backup.json`;
    const text = await res.text();
    return { filename, text };
  },

  getDiscordStatus: () =>
    apiFetch<{
      configured: boolean;
      maskedUrl: string;
      source: 'portal' | 'env' | 'none';
      enabled: boolean;
      sendHour: number;
      sendMinute: number;
      sendTime: string;
      timezone: string;
      lastSentDate: string | null;
      lastSentAt: string | null;
      lastError: string | null;
      todayDate: string;
      tomorrowDate: string;
      counts: {
        tomorrowExpiring: number;
        totalTargets: number;
        alreadySentCount: number;
        alreadySentCustIds: string[];
      };
      expiredChannel: {
        configured: boolean;
        maskedUrl: string;
        source: 'portal' | 'env' | 'none';
        enabled: boolean;
        sendHour: number;
        sendMinute: number;
        sendTime: string;
        intervalDays: number;
        timezone: string;
        lastSentDate: string | null;
        lastSentAt: string | null;
        lastError: string | null;
        nextSendDate: string;
        expiredCount: number;
        alreadySentCount: number;
        alreadySentCustIds: string[];
      };
    }>('/api/discord/status'),

  saveDiscordConfig: (payload: {
    webhookUrl?: string;
    enabled: boolean;
    sendHour: number;
    sendMinute: number;
  }) =>
    apiFetch<{
      ok: boolean;
      configured: boolean;
      maskedUrl: string;
      source: 'portal' | 'env' | 'none';
      enabled: boolean;
      sendHour: number;
      sendMinute: number;
      sendTime: string;
      timezone: string;
      message: string;
    }>('/api/discord/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearDiscordConfig: () =>
    apiFetch<{
      ok: boolean;
      configured: boolean;
      maskedUrl: string;
      source: 'portal' | 'env' | 'none';
    }>('/api/discord/config', {
      method: 'DELETE',
    }),

  sendDiscordReminderNow: (isTest = false) =>
    apiFetch<{
      ok: boolean;
      sentMessages: number;
      customerCount: number;
      skippedAlreadySent?: number;
      sentAt: string;
      message: string;
    }>('/api/discord/send-now', {
      method: 'POST',
      body: JSON.stringify({ isTest }),
    }),

  saveDiscordExpiredConfig: (payload: {
    webhookUrl?: string;
    enabled: boolean;
    sendHour: number;
    sendMinute: number;
    intervalDays: number;
  }) =>
    apiFetch<{
      ok: boolean;
      configured: boolean;
      maskedUrl: string;
      source: 'portal' | 'env' | 'none';
      enabled: boolean;
      sendHour: number;
      sendMinute: number;
      sendTime: string;
      intervalDays: number;
      timezone: string;
      nextSendDate: string;
      message: string;
    }>('/api/discord/expired/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearDiscordExpiredConfig: () =>
    apiFetch<{
      ok: boolean;
      configured: boolean;
      maskedUrl: string;
      source: 'portal' | 'env' | 'none';
    }>('/api/discord/expired/config', {
      method: 'DELETE',
    }),

  sendDiscordExpiredNow: (isTest = false) =>
    apiFetch<{
      ok: boolean;
      sentMessages: number;
      customerCount: number;
      skippedAlreadySent?: number;
      sentAt: string;
      lastSentDate: string | null;
      nextSendDate: string;
      message: string;
    }>('/api/discord/expired/send-now', {
      method: 'POST',
      body: JSON.stringify({ isTest }),
    }),

  createCustomer: (payload: {
    custId: string;
    name: string;
    mobile: string;
    packageName: string;
    netBill: number;
    balance: number;
    expDate: string;
    status: string;
    ponId?: string;
    area?: string;
    tjNumber?: string;
    oltToTjMeters?: number;
    tjDistanceMeters?: number;
    pppoeUsername?: string;
    onuMac?: string;
    lastPaymentDate?: string;
    isNewConnection?: boolean;
  }) =>
    apiFetch<{ customer: Customer }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCustomer: (
    id: string,
    payload: {
      custId: string;
      name: string;
      mobile: string;
      packageName: string;
      netBill: number;
      balance: number;
      expDate: string;
      status: string;
      ponId?: string;
      area?: string;
      tjNumber?: string;
      oltToTjMeters?: number;
      tjDistanceMeters?: number;
      pppoeUsername?: string;
      onuMac?: string;
      lastPaymentDate?: string;
      isNewConnection?: boolean;
    }
  ) =>
    apiFetch<{ customer: Customer }>(`/api/customers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteCustomer: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/customers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createPon: (payload: { name: string; description?: string }) =>
    apiFetch<{ pon: PonGroup }>('/api/pons', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePon: (id: string, payload: { name: string; description?: string }) =>
    apiFetch<{ pon: PonGroup }>(`/api/pons/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deletePon: (id: string) =>
    apiFetch<{ ok: boolean; areas: PonArea[]; tjBoxes?: PonTjBox[]; customers: Customer[] }>(
      `/api/pons/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  createTjBox: (payload: {
    ponId: string;
    name: string;
    area?: string;
    parentTjId?: string;
    splitterRatio?: string;
    oltToTjMeters?: number;
    measuredPowerDbm?: number;
  }) =>
    apiFetch<{ tjBox: PonTjBox }>('/api/tjs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTjBox: (
    id: string,
    payload: {
      ponId: string;
      name: string;
      area?: string;
      parentTjId?: string | null;
      splitterRatio?: string | null;
      oltToTjMeters?: number | null;
      measuredPowerDbm?: number | null;
    }
  ) =>
    apiFetch<{ tjBox: PonTjBox; customers?: Customer[] }>(`/api/tjs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteTjBox: (id: string) =>
    apiFetch<{ ok: boolean; customers: Customer[] }>(`/api/tjs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createArea: (payload: { ponId: string; name: string }) =>
    apiFetch<{ area: PonArea }>('/api/areas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateArea: (id: string, payload: { ponId: string; name: string }) =>
    apiFetch<{ area: PonArea; customers?: Customer[] }>(
      `/api/areas/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  deleteArea: (id: string) =>
    apiFetch<{ ok: boolean; customers: Customer[] }>(`/api/areas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  assignCustomersToPon: (payload: {
    customerIds: string[];
    ponId: string;
    area?: string;
    tjNumber?: string;
    oltToTjMeters?: number;
    tjDistanceMeters?: number;
  }) =>
    apiFetch<{ updatedCount: number; customers: Customer[] }>('/api/pon/assign-customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  receivePayment: (payload: {
    customerId: string;
    custId: string;
    amount: number;
    paymentDate: string;
    extendDays: number;
    method: PaymentMethod;
  }) =>
    apiFetch<{ receipt: PaymentReceipt; customer: Customer }>('/api/payments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncUploadRows: (rows: UploadPreviewRow[]) =>
    apiFetch<{
      added: number;
      updated: number;
      unchanged: number;
      skipped: number;
      paymentsDetected?: number;
      sheetsSaved?: boolean;
      sheetsWarning?: string;
      appsScriptSchemaVersion?: string | null;
      customers: Customer[];
    }>('/api/upload-sync', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  createEmployee: (payload: {
    name: string;
    mobile: string;
    pin: string;
    role: EmployeeRole;
    active: boolean;
    permissions: SectionPermissions;
  }) =>
    apiFetch<{ employee: EmployeePublic }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmployee: (
    id: string,
    payload: {
      name: string;
      mobile: string;
      pin?: string;
      role: EmployeeRole;
      active: boolean;
      permissions: SectionPermissions;
    }
  ) =>
    apiFetch<{ employee: EmployeePublic }>(`/api/employees/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteEmployee: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/employees/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getMikrotikStatus: () => apiFetch<MikrotikStatusSnapshot>('/api/mikrotik/status'),

  saveMikrotikConfig: (payload: {
    apiUrl: string;
    username: string;
    password?: string;
    routerName?: string;
    mode: 'rest' | 'push';
    autoSyncEnabled: boolean;
  }) =>
    apiFetch<{ ok: boolean; message: string; snapshot: MikrotikStatusSnapshot }>(
      '/api/mikrotik/config',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  clearMikrotikConfig: () =>
    apiFetch<{ ok: boolean; snapshot: MikrotikStatusSnapshot }>('/api/mikrotik/config', {
      method: 'DELETE',
    }),

  rotateMikrotikSecret: () =>
    apiFetch<{ ok: boolean; ingestSecret: string; snapshot: MikrotikStatusSnapshot }>(
      '/api/mikrotik/rotate-secret',
      { method: 'POST' }
    ),

  syncMikrotikNow: () =>
    apiFetch<{ ok: boolean; count: number; message: string; snapshot: MikrotikStatusSnapshot }>(
      '/api/mikrotik/sync',
      { method: 'POST' }
    ),

  loadMikrotikDemoPreview: () =>
    apiFetch<{ ok: boolean; message: string; snapshot: MikrotikStatusSnapshot }>(
      '/api/mikrotik/demo-preview',
      { method: 'POST' }
    ),

  clearMikrotikSessions: () =>
    apiFetch<{ ok: boolean; snapshot: MikrotikStatusSnapshot }>('/api/mikrotik/sessions', {
      method: 'DELETE',
    }),

  ingestMikrotikPayload: (payload: unknown) =>
    apiFetch<{ ok: boolean; count: number; message: string; snapshot: MikrotikStatusSnapshot }>(
      '/api/mikrotik/ingest',
      {
        method: 'POST',
        body: JSON.stringify({ sessions: payload }),
      }
    ),

  getOltStatus: () => apiFetch<VsolOltStatusSnapshot>('/api/olt/status'),

  saveOltConfig: (payload: {
    apiUrl: string;
    oltModel?: string;
    username: string;
    password?: string;
    opticalEndpointPath?: string;
    mode: 'api' | 'push';
    autoSyncEnabled: boolean;
  }) =>
    apiFetch<{ ok: boolean; message: string; snapshot: VsolOltStatusSnapshot }>('/api/olt/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearOltConfig: () =>
    apiFetch<{ ok: boolean; snapshot: VsolOltStatusSnapshot }>('/api/olt/config', {
      method: 'DELETE',
    }),

  rotateOltSecret: () =>
    apiFetch<{ ok: boolean; ingestSecret: string; snapshot: VsolOltStatusSnapshot }>(
      '/api/olt/rotate-secret',
      { method: 'POST' }
    ),

  syncOltNow: () =>
    apiFetch<{ ok: boolean; count: number; message: string; snapshot: VsolOltStatusSnapshot }>(
      '/api/olt/sync',
      { method: 'POST' }
    ),

  loadOltDemoPreview: () =>
    apiFetch<{ ok: boolean; message: string; snapshot: VsolOltStatusSnapshot }>(
      '/api/olt/demo-preview',
      { method: 'POST' }
    ),

  clearOltOnus: () =>
    apiFetch<{ ok: boolean; snapshot: VsolOltStatusSnapshot }>('/api/olt/onus', {
      method: 'DELETE',
    }),

  ingestOltPayload: (payload: unknown) =>
    apiFetch<{ ok: boolean; count: number; message: string; snapshot: VsolOltStatusSnapshot }>(
      '/api/olt/ingest',
      {
        method: 'POST',
        body: JSON.stringify({ onus: payload }),
      }
    ),

  syncNetworkDashboardNow: () =>
    apiFetch<{
      ok: boolean;
      mikrotikSynced: boolean;
      oltSynced: boolean;
      errors: string[];
      message: string;
      customers: Customer[];
      mikrotikSessions: MikrotikSession[];
      oltOnus: VsolOnuRecord[];
      networkEvents?: NetworkNotificationEventItem[];
      networkSummary: NetworkConnectionSummary;
    }>('/api/network/sync-now', { method: 'POST' }),

  loadNetworkDemoPreview: () =>
    apiFetch<{
      ok: boolean;
      message: string;
      mikrotikSessions: MikrotikSession[];
      oltOnus: VsolOnuRecord[];
      networkSummary: NetworkConnectionSummary;
    }>('/api/network/demo-preview', { method: 'POST' }),

  updateOltOnuLocation: (
    onuId: string,
    payload: {
      customerId?: string;
      ponId?: string;
      ponPort?: string;
      area?: string;
      tjNumber?: string;
      oltToTjMeters?: number | null;
      tjDistanceMeters?: number | null;
      distanceMeters?: number | null;
    }
  ) =>
    apiFetch<{
      ok: boolean;
      message: string;
      oltOnus: VsolOnuRecord[];
      customers: Customer[];
    }>(`/api/olt/onus/${encodeURIComponent(onuId)}/location`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Admin Broadcast Push & Device Subscription APIs
  getPushConfig: () =>
    apiFetch<{
      publicKey: string;
      registeredDevicesCount: number;
      isCurrentEmployeeRegistered: boolean;
      ownDevicesCount: number;
      devices: PushDevicePublic[];
      broadcasts: AdminBroadcastRecord[];
      autoPushConfig: AutoPushConfig;
    }>('/api/notifications/push-config'),

  updateAutoPushConfig: (payload: Partial<AutoPushConfig>) =>
    apiFetch<{ ok: boolean; autoPushConfig: AutoPushConfig }>('/api/notifications/auto-push-config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  subscribePushDevice: (payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    deviceLabel: string;
  }) =>
    apiFetch<{
      ok: boolean;
      subscriptionId: string;
      registeredDevicesCount: number;
      devices: PushDevicePublic[];
    }>('/api/notifications/push-subscribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  unsubscribePushDevice: (endpoint: string) =>
    apiFetch<{ ok: boolean; registeredDevicesCount: number }>('/api/notifications/push-unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),

  removePushDevice: (deviceId: string) =>
    apiFetch<{
      ok: boolean;
      registeredDevicesCount: number;
      devices: PushDevicePublic[];
    }>(`/api/notifications/push-devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    }),

  getBroadcastNotifications: () =>
    apiFetch<{
      broadcasts: AdminBroadcastRecord[];
      registeredDevicesCount: number;
      devices: PushDevicePublic[];
    }>('/api/notifications/broadcasts'),

  sendBroadcastNotification: (payload: {
    title: string;
    body: string;
    priority: BroadcastPriority;
    targetMode: BroadcastTargetMode;
    targetValue?: string;
  }) =>
    apiFetch<{
      ok: boolean;
      broadcast: AdminBroadcastRecord;
      delivery: {
        targeted: number;
        pushDelivered: number;
        pushFailed: number;
        prunedExpired: number;
      };
      registeredDevicesCount: number;
      devices: PushDevicePublic[];
    }>('/api/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteBroadcastNotification: (broadcastId: string) =>
    apiFetch<{ ok: boolean; broadcasts: AdminBroadcastRecord[] }>(
      `/api/notifications/broadcast/${encodeURIComponent(broadcastId)}`,
      { method: 'DELETE' }
    ),
};
