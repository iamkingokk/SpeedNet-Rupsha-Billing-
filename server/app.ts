import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  createSeedData,
  ROLE_PERMISSION_PRESETS,
  type PortalDatabase,
  type StoredEmployee,
} from './seedData.js';
import {
  DEFAULT_DISCORD_SEND_HOUR,
  DEFAULT_DISCORD_SEND_MINUTE,
  DEFAULT_DISCORD_TIMEZONE,
  DEFAULT_EXPIRED_INTERVAL_DAYS,
  formatSendTimeLabel,
  getDiscordReminderTargets,
  getExpiredDiscordTargets,
  getNextIntervalSendDate,
  getResolvedDiscordWebhook,
  getResolvedExpiredDiscordWebhook,
  getZonedClockParts,
  maskDiscordWebhookUrl,
  recordCustomersSentToDiscord,
  sendDiscordReminderDigest,
  sendExpiredDiscordReminderDigest,
  shouldRunScheduledDiscordReminder,
  shouldRunScheduledExpiredDiscordReminder,
  validateDiscordWebhookUrl,
} from './discordReminder.js';
import {
  createSessionToken,
  hasStableSessionKey,
  parseSessionCookie,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  verifySessionToken,
} from './session.js';
import {
  buildSanitizedPortableDatabase,
  fetchDatabaseFromSheets,
  getConfiguredAppsScriptUrl,
  hasAppsScriptSecretConfigured,
  isSheetsDatabaseConfigured,
  pushDatabaseToSheets,
  readAppsScriptTemplate,
  sanitizeAndNormalizeDatabase,
  validateAppsScriptUrl,
} from './sheetsStorage.js';
import {
  buildDemoMikrotikSessions,
  buildDemoVsolOnus,
  buildMikrotikPublicSnapshot,
  buildNetworkConnectionSummary,
  buildOltHttpBaseUrl,
  buildVsolOltPublicSnapshot,
  correlateOltOnusWithMikrotikAndCustomers,
  DEFAULT_SYSLOG_TOPICS,
  generateIngestToken,
  mergeIncomingVsolOnus,
  parseOltPonPortCount,
  pollStoredOltDevice,
  pullMikrotikSessionsByConfig,
  pullVsolOltOnus,
  reconcileMikrotikSessionHistory,
  resolveStoredOlts,
  syncCustomerStatusesFromMikrotik,
  validateExternalHardwareUrl,
  verifyConstantTimeSecret,
  type StoredMikrotikConfig,
  type StoredOltDevice,
} from './networkApi.js';
import {
  buildSingleWebhookSessionUpdate,
  testMikrotikConnection,
} from './mikrotikClient.js';
import {
  mikrotikSyslogManager,
  parseMikrotikSyslogPacket,
  syslogMatchesTopics,
} from './mikrotikSyslog.js';
import {
  normalizeOltVendor,
  sanitizeOltHostInput,
  testOltSnmpConnection,
  validateOltHostTarget,
} from './oltSnmp.js';
import {
  buildOltWebOriginCandidates,
  normalizeOltWebProtocol,
  pollOltViaTelnetFallback,
  pollOltViaWebHttpFallback,
  probeTcpPort,
} from './oltWebTelnet.js';
import {
  createTransportHandshake,
  decryptTransportPayload,
  encryptTransportPayload,
  getTransportSessionKey,
} from './transportCrypto.js';
import {
  base64UrlDecode,
  broadcastWebPush,
  isSubscriptionTargetedByBroadcast,
  resolveVapidKeys,
  validatePushEndpointSyntax,
  type BroadcastPriority,
  type BroadcastTargetMode,
  type StoredBroadcastNotification,
  type StoredPushSubscription,
  type StoredVapidKeys,
  type WebPushPayload,
} from './webPush.js';
import type {
  AdminBroadcastRecord,
  AutoPushConfig,
  Customer,
  EmployeePublic,
  EmployeeRole,
  MikrotikConnectionMode,
  MikrotikLiveLogItem,
  MikrotikPollingIntervalSec,
  MikrotikSyslogTopic,
  NavSection,
  PaymentMethod,
  PaymentReceipt,
  PonArea,
  PonGroup,
  PonTjBox,
  PushDevicePublic,
  SectionPermissions,
} from '../src/types/portal';
import {
  addDaysToISO,
  DEFAULT_NEW_CONNECTION_DAYS,
  fromBengaliDigits,
  generateInvoiceNo,
  getBangladeshISODate as getLocalISODate,
  normalizeBdMobile,
  parseFlexibleDate,
} from '../src/utils/billing.js';
import {
  normalizeMacAddress,
  parseMikrotikSessionsPayload,
  parseVsolOltOnuPayload,
} from '../src/utils/network.js';
import {
  detectNetworkTransitionEvents,
  type NetworkNotificationEvent,
} from '../src/utils/networkNotifications.js';
import { createDefaultPonGroups, formatTjLabel } from '../src/utils/pon.js';
import { inferPaymentDateFromUpload, mergeUploadedCustomers } from '../src/utils/uploadMerge.js';

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
const ALLOW_PRIVATE_LAN = !IS_SERVERLESS;

const DATA_DIR = IS_SERVERLESS
  ? path.resolve(os.tmpdir(), 'speednet-rupsha-data')
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'speednet-db.json');
const DB_BACKUP_FILE = path.resolve(DATA_DIR, 'speednet-db.backup.json');

// Confinement check
if (!DB_FILE.startsWith(DATA_DIR + path.sep) || !DB_BACKUP_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Database path escaped data directory');
}

let lastLocalSavedAt: string | null = null;
let lastLocalWriteError: string | null = null;
let lastIntegrityRepairs: string[] = [];
let recoveredFromBackupOnBoot = false;

function normalizeMobile(mobile: string): string {
  return normalizeBdMobile(mobile);
}

function normalizePin(pin: string): string {
  return fromBengaliDigits(pin).trim();
}

function hashPin(pin: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, actualSalt, 32).toString('hex');
  return { salt: actualSalt, hash };
}

function verifyPin(pin: string, salt: unknown, expectedHash: unknown): boolean {
  const saltStr = String(salt ?? '').trim();
  const hashStr = String(expectedHash ?? '').trim();
  if (!saltStr || !hashStr) return false;
  try {
    const computed = crypto.scryptSync(pin, saltStr, 32);
    const expected = Buffer.from(hashStr, 'hex');
    if (computed.length !== expected.length) return false;
    return crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

function toPublicEmployee(emp: StoredEmployee): EmployeePublic {
  return {
    id: emp.id,
    name: emp.name,
    mobile: emp.mobile,
    role: emp.role,
    active: emp.active,
    permissions: { ...emp.permissions },
    createdAt: emp.createdAt,
  };
}

function createInitialDatabase(): PortalDatabase {
  const { customers, receipts } = createSeedData();
  const defaultAdminMobile = normalizeMobile(process.env.ADMIN_MOBILE || '');

  const envAdminPin = normalizePin(process.env.ADMIN_PIN || '');
  const adminCreds = envAdminPin ? hashPin(envAdminPin) : { salt: '', hash: '' };

  const adminEmployee: StoredEmployee = {
    id: 'emp-admin',
    name: 'আব্দুল কাদের (Admin)',
    mobile: defaultAdminMobile,
    role: 'Admin',
    active: true,
    permissions: { ...ROLE_PERMISSION_PRESETS.Admin },
    pinSalt: adminCreds.salt,
    pinHash: adminCreds.hash,
    createdAt: new Date().toISOString(),
  };

  return {
    adminClaimed: Boolean(envAdminPin),
    customers,
    receipts,
    employees: [adminEmployee],
    pons: createDefaultPonGroups(),
    areas: [],
    tjBoxes: [],
  };
}

function syncEnvAdminOverrides(database: PortalDatabase): boolean {
  let changed = false;
  if (!Array.isArray(database.pons)) {
    database.pons = createDefaultPonGroups();
    changed = true;
  }
  if (!Array.isArray(database.areas)) {
    database.areas = [];
    changed = true;
  }
  if (!Array.isArray(database.tjBoxes)) {
    database.tjBoxes = [];
    changed = true;
  }
  for (const emp of database.employees) {
    if (typeof emp.permissions?.appsScript !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        appsScript: emp.role === 'Admin' || Boolean(emp.permissions?.dataUpload),
      };
      changed = true;
    }
    if (typeof emp.permissions?.discord !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        discord: emp.role === 'Admin',
      };
      changed = true;
    }
    if (typeof emp.permissions?.pon !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        pon: emp.role === 'Admin' || Boolean(emp.permissions?.customers),
      };
      changed = true;
    }
    if (typeof emp.permissions?.mikrotik !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        mikrotik: emp.role === 'Admin' || emp.role === 'Support',
      };
      changed = true;
    }
    if (typeof emp.permissions?.olt !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        olt: emp.role === 'Admin' || emp.role === 'Support',
      };
      changed = true;
    }
    if (typeof emp.permissions?.oltDashboard !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        oltDashboard:
          emp.role === 'Admin' ||
          emp.role === 'Support' ||
          Boolean(emp.permissions?.olt) ||
          Boolean(emp.permissions?.mikrotik),
      };
      changed = true;
    }
    if (typeof emp.permissions?.networkDiagram !== 'boolean') {
      emp.permissions = {
        ...emp.permissions,
        networkDiagram:
          emp.role === 'Admin' ||
          emp.role === 'Support' ||
          Boolean(emp.permissions?.oltDashboard) ||
          Boolean(emp.permissions?.pon),
      };
      changed = true;
    }
  }
  const envMobileRaw = (process.env.ADMIN_MOBILE || '').trim();
  const envPinRaw = normalizePin(process.env.ADMIN_PIN || '');
  const admin = database.employees.find((e) => e.id === 'emp-admin');
  if (admin) {
    if (!admin.permissions.appsScript) {
      admin.permissions.appsScript = true;
      changed = true;
    }
    if (!admin.permissions.discord) {
      admin.permissions.discord = true;
      changed = true;
    }
    if (!admin.permissions.pon) {
      admin.permissions.pon = true;
      changed = true;
    }
    if (!admin.permissions.oltDashboard) {
      admin.permissions.oltDashboard = true;
      changed = true;
    }
    if (!admin.permissions.networkDiagram) {
      admin.permissions.networkDiagram = true;
      changed = true;
    }
    if (!admin.permissions.mikrotik) {
      admin.permissions.mikrotik = true;
      changed = true;
    }
    if (!admin.permissions.olt) {
      admin.permissions.olt = true;
      changed = true;
    }
    if (envMobileRaw) {
      const normalizedEnvMobile = normalizeMobile(envMobileRaw);
      if (normalizedEnvMobile.length >= 10 && admin.mobile !== normalizedEnvMobile) {
        admin.mobile = normalizedEnvMobile;
        changed = true;
      }
    }
    if (envPinRaw) {
      if (!database.adminClaimed) {
        database.adminClaimed = true;
        changed = true;
      }
      if (!admin.active) {
        admin.active = true;
        changed = true;
      }
    }
  }
  return changed;
}

function saveDatabase(database: PortalDatabase): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = JSON.stringify(database, null, 2);

    // Keep rolling backup of the previous known-good database file before atomic swap
    if (fs.existsSync(DB_FILE)) {
      try {
        const stat = fs.statSync(DB_FILE);
        if (stat.size > 20) {
          fs.copyFileSync(DB_FILE, DB_BACKUP_FILE);
        }
      } catch {
        // Best-effort rolling backup
      }
    }

    const tmpFile = path.resolve(
      DATA_DIR,
      `speednet-db.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`
    );
    fs.writeFileSync(tmpFile, serialized, 'utf-8');
    try {
      fs.renameSync(tmpFile, DB_FILE);
    } catch (renameErr) {
      // On Windows, AV/indexers can transiently lock DB_FILE with EPERM/EBUSY during rename
      const code = (renameErr as NodeJS.ErrnoException)?.code;
      if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
        fs.copyFileSync(tmpFile, DB_FILE);
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // ignore temp cleanup failure
        }
      } else {
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch {
          // ignore
        }
        throw renameErr;
      }
    }
    lastLocalSavedAt = new Date().toISOString();
    lastLocalWriteError = null;
  } catch (err) {
    // On serverless read-only environments, local disk cache is best-effort only;
    // Google Sheets is the primary persistent store.
    lastLocalWriteError = err instanceof Error ? err.message : String(err);
    console.warn('[Local Cache] Write skipped:', lastLocalWriteError);
  }
}

function tryReadDatabaseFile(filePath: string): {
  raw: string;
  database: PortalDatabase;
  repairs: string[];
} | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsedRaw = JSON.parse(raw) as PortalDatabase;
    if (!parsedRaw || !Array.isArray(parsedRaw.customers) || !Array.isArray(parsedRaw.employees)) {
      return null;
    }
    const { database, report } = sanitizeAndNormalizeDatabase(parsedRaw);
    return { raw, database, repairs: report.repairs };
  } catch {
    return null;
  }
}

function loadDatabase(): PortalDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE) && !fs.existsSync(DB_BACKUP_FILE)) {
      const initial = createInitialDatabase();
      saveDatabase(initial);
      return initial;
    }

    let loaded = tryReadDatabaseFile(DB_FILE);
    let recovered = false;
    if (!loaded) {
      loaded = tryReadDatabaseFile(DB_BACKUP_FILE);
      if (loaded) {
        recovered = true;
        recoveredFromBackupOnBoot = true;
        console.warn('[Local DB] Primary speednet-db.json was unreadable; recovered cleanly from speednet-db.backup.json.');
      }
    }
    if (!loaded) {
      const initial = createInitialDatabase();
      saveDatabase(initial);
      return initial;
    }

    const { raw, database: parsed, repairs } = loaded;
    lastIntegrityRepairs = repairs;
    const hadNonIsoDate = raw.includes('GMT+');
    const hasLegacyDemoOnus =
      Boolean(parsed.oltConfig?.isDemoPreview) &&
      Array.isArray(parsed.oltOnus) &&
      parsed.oltOnus.length > 0 &&
      parsed.oltOnus.every(
        (o) =>
          o.id.startsWith('onu-demo-') &&
          o.tjNumber === undefined &&
          o.oltToTjMeters === undefined &&
          o.tjDistanceMeters === undefined
      );
    if (hasLegacyDemoOnus) {
      parsed.oltOnus = buildDemoVsolOnus(parsed.customers);
    }
    const envChanged = syncEnvAdminOverrides(parsed);
    if (envChanged || hadNonIsoDate || hasLegacyDemoOnus || recovered || repairs.length > 0) {
      saveDatabase(parsed);
    } else if (fs.existsSync(DB_FILE)) {
      lastLocalSavedAt = fs.statSync(DB_FILE).mtime.toISOString();
    }
    return parsed;
  } catch {
    const initial = createInitialDatabase();
    saveDatabase(initial);
    return initial;
  }
}

let db: PortalDatabase = loadDatabase();
let sheetsSyncQueue: Promise<void> = Promise.resolve();
let hasHydratedFromSheets = false;
let lastHydratedAt = 0;
let hydrationInFlight: Promise<boolean> | null = null;
let lastSheetsReadError: string | null = null;
let lastSheetsWriteError: string | null = null;
let lastAppsScriptSchemaVersion: string | null = null;

const SERVERLESS_HYDRATE_TTL_MS = 120_000;

/**
 * Saves locally (write-through cache) and persists directly to Google Sheets
 * whenever GOOGLE_APPS_SCRIPT_URL is configured.
 * Awaits the Sheets write so serverless invocations (e.g. Vercel) never freeze mid-sync.
 */
async function persistDatabase(
  database: PortalDatabase
): Promise<{ ok: boolean; error?: string; schemaVersion?: string }> {
  saveDatabase(database);
  const activeUrl = database.appsScriptUrl;
  if (!isSheetsDatabaseConfigured(activeUrl)) {
    return { ok: true };
  }
  const snapshot: PortalDatabase = JSON.parse(JSON.stringify(database)) as PortalDatabase;
  let writeResult: { ok: boolean; error?: string; schemaVersion?: string } = { ok: true };

  const task = sheetsSyncQueue.then(async () => {
    const res = await pushDatabaseToSheets(snapshot, activeUrl);
    if (!res.ok) {
      lastSheetsWriteError = res.error || 'Failed to sync to Google Sheets.';
      writeResult = { ok: false, error: lastSheetsWriteError };
      console.warn('[Sheets Sync] Write warning:', lastSheetsWriteError);
    } else {
      lastSheetsWriteError = null;
      lastHydratedAt = Date.now();
      lastAppsScriptSchemaVersion = res.schemaVersion || '1.0';
      writeResult = { ok: true, schemaVersion: lastAppsScriptSchemaVersion };
    }
  });

  sheetsSyncQueue = task.catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    lastSheetsWriteError = msg;
    writeResult = { ok: false, error: msg };
    console.warn('[Sheets Sync] Unexpected error:', msg);
  });

  await task.catch(() => {
    // Error already captured in writeResult & logged above
  });

  return writeResult;
}

export async function hydrateFromSheets(pushIfEmpty = false): Promise<boolean> {
  const activeUrl = db.appsScriptUrl;
  if (!isSheetsDatabaseConfigured(activeUrl)) return false;

  const result = await fetchDatabaseFromSheets(activeUrl);
  if (!result.ok) {
    lastSheetsReadError = result.error || 'Unable to read from Google Sheets.';
    console.warn('[Sheets Sync] Read warning:', lastSheetsReadError);
    return false;
  }

  lastSheetsReadError = null;
  hasHydratedFromSheets = true;
  lastHydratedAt = Date.now();
  lastAppsScriptSchemaVersion = result.schemaVersion || '1.0';

  if (result.empty || !result.database) {
    if (pushIfEmpty) {
      await pushDatabaseToSheets(db, activeUrl);
    }
    return false;
  }

  const remote = result.database;
  if (
    Array.isArray(remote.customers) &&
    Array.isArray(remote.employees) &&
    remote.employees.length > 0
  ) {
    const hasConfiguredEmployee = remote.employees.some(
      (e) => e.active && Boolean(String(e.pinHash || '').trim())
    );
    const mergedRemoteOnus =
      Array.isArray(remote.oltOnus) && remote.oltOnus.length > 0
        ? remote.oltOnus
        : db.oltOnus || [];

    // If the deployed Apps Script is still an older v1 version (without v2 columns like PPPoE Username),
    // preserve any already-populated v2 fields from local memory so a v1 read never wipes them silently.
    const isOutdatedRemote = result.schemaVersion !== '2.0';
    const localCustById = new Map(db.customers.map((c) => [c.id, c]));
    const localCustByCustId = new Map(
      db.customers.filter((c) => c.custId).map((c) => [c.custId.toLowerCase(), c])
    );
    const mergedCustomers = isOutdatedRemote
      ? remote.customers.map((rc) => {
          const prev =
            localCustById.get(rc.id) ||
            (rc.custId ? localCustByCustId.get(rc.custId.toLowerCase()) : undefined);
          if (!prev) return rc;
          return {
            ...rc,
            pppoeUsername: rc.pppoeUsername || prev.pppoeUsername,
            onuMac: rc.onuMac || prev.onuMac,
            oltToTjMeters: rc.oltToTjMeters ?? prev.oltToTjMeters,
            tjDistanceMeters: rc.tjDistanceMeters ?? prev.tjDistanceMeters,
            lastLogout: rc.lastLogout || prev.lastLogout,
          };
        })
      : remote.customers;

    const mergedDb: PortalDatabase = {
      adminClaimed: Boolean(remote.adminClaimed) || hasConfiguredEmployee,
      appsScriptUrl: db.appsScriptUrl,
      discordWebhook: db.discordWebhook,
      discordExpiredWebhook: db.discordExpiredWebhook,
      mikrotikConfig: db.mikrotikConfig,
      oltConfig: db.oltConfig,
      olts: db.olts,
      mikrotikSessions: db.mikrotikSessions || [],
      oltOnus: mergedRemoteOnus,
      customers: mergedCustomers,
      receipts: Array.isArray(remote.receipts) ? remote.receipts : [],
      employees: remote.employees,
      pons: Array.isArray(remote.pons) ? remote.pons : db.pons || createDefaultPonGroups(),
      areas: Array.isArray(remote.areas) ? remote.areas : db.areas || [],
      tjBoxes: Array.isArray(remote.tjBoxes) ? remote.tjBoxes : db.tjBoxes || [],
      pushVapidKeys: remote.pushVapidKeys || db.pushVapidKeys,
      pushSubscriptions:
        Array.isArray(remote.pushSubscriptions) && remote.pushSubscriptions.length > 0
          ? remote.pushSubscriptions
          : db.pushSubscriptions || [],
      broadcastNotifications:
        Array.isArray(remote.broadcastNotifications) && remote.broadcastNotifications.length > 0
          ? remote.broadcastNotifications
          : db.broadcastNotifications || [],
      autoPushConfig: remote.autoPushConfig || db.autoPushConfig,
    };
    const { database: cleanMerged, report } = sanitizeAndNormalizeDatabase(mergedDb);
    db = cleanMerged;
    lastIntegrityRepairs = report.repairs;
    syncEnvAdminOverrides(db);
    initMikrotikRealtimeRuntime();
    saveDatabase(db);
    return true;
  }

  if (pushIfEmpty) {
    await pushDatabaseToSheets(db, activeUrl);
  }
  return false;
}

/**
 * Ensures the in-memory DB has hydrated from Google Sheets on cold start and stays
 * fresh across Vercel serverless invocations.
 */
export async function ensureHydrated(options?: {
  force?: boolean;
  pushIfEmpty?: boolean;
}): Promise<boolean> {
  const activeUrl = db.appsScriptUrl;
  if (!isSheetsDatabaseConfigured(activeUrl)) return false;

  const force = Boolean(options?.force);
  const isStale =
    IS_SERVERLESS && Date.now() - lastHydratedAt > SERVERLESS_HYDRATE_TTL_MS;

  if (!force && hasHydratedFromSheets && !isStale) {
    return false;
  }

  if (hydrationInFlight) {
    return hydrationInFlight;
  }

  const shouldPushIfEmpty =
    options?.pushIfEmpty !== undefined ? options.pushIfEmpty : !hasHydratedFromSheets;

  hydrationInFlight = hydrateFromSheets(shouldPushIfEmpty).finally(() => {
    hydrationInFlight = null;
  });

  return hydrationInFlight;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function setSessionCookie(res: Response, token: string, req?: Request): void {
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  const secure = req ? isHttpsRequest(req) : true;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response, req?: Request): void {
  const secure = req ? isHttpsRequest(req) : true;
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function maskAppsScriptUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const parts = parsed.pathname.split('/');
    const idx = parts.indexOf('s');
    if (idx !== -1 && parts[idx + 1]) {
      const token = parts[idx + 1];
      parts[idx + 1] =
        token.length > 8 ? `${token.slice(0, 4)}••••${token.slice(-4)}` : '••••';
    }
    return `${parsed.origin}${parts.join('/')}`;
  } catch {
    return '••••';
  }
}

function getClientIp(req: Request): string {
  const forwarded = String(req.get('x-forwarded-for') || '')
    .split(',')[0]
    .trim();
  return forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
}

function createSlidingRateLimiter(maxAttempts: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  const prune = (nowMs: number) => {
    if (buckets.size < 500) return;
    for (const [k, stamps] of buckets.entries()) {
      const active = stamps.filter((t) => nowMs - t < windowMs);
      if (active.length === 0) buckets.delete(k);
      else buckets.set(k, active);
    }
  };
  return {
    check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
      prune(nowMs);
      const list = (buckets.get(key) || []).filter((t) => nowMs - t < windowMs);
      if (list.length >= maxAttempts) {
        const oldest = list[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        return { allowed: false, retryAfterSec };
      }
      return { allowed: true, retryAfterSec: 0 };
    },
    hit(key: string, nowMs: number = Date.now()): void {
      const list = (buckets.get(key) || []).filter((t) => nowMs - t < windowMs);
      list.push(nowMs);
      buckets.set(key, list);
    },
    reset(key: string): void {
      buckets.delete(key);
    },
  };
}

function verifyCsrfForCookieMutation(req: Request): boolean {
  const requestedWith = req.get('x-requested-with');
  if (requestedWith !== 'SpeedNetPortal') {
    return false;
  }
  const originHeader = req.get('origin');
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host;
      const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
        .split(',')[0]
        .trim();
      if (expectedHost && originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function getAuthenticatedEmployee(
  req: Request
): { employee: StoredEmployee; viaCookie: boolean } | null {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token) {
      const verified = verifySessionToken(token);
      if (verified) {
        const emp = db.employees.find((e) => e.id === verified.employeeId && e.active);
        if (emp) return { employee: emp, viaCookie: false };
      }
    }
  }

  const cookieToken = parseSessionCookie(req.headers.cookie);
  if (cookieToken) {
    const verified = verifySessionToken(cookieToken);
    if (verified) {
      const emp = db.employees.find((e) => e.id === verified.employeeId && e.active);
      if (emp) return { employee: emp, viaCookie: true };
    }
  }

  return null;
}

interface AuthedRequest extends Request {
  employee?: StoredEmployee;
}

async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    let authResult = getAuthenticatedEmployee(req);
    if (authResult) {
      // Already verified locally — keep serverless data fresh in background on GET reads only
      // (never fire async hydration on mutations where it could race with a write!)
      if (!isMutation && IS_SERVERLESS && Date.now() - lastHydratedAt > SERVERLESS_HYDRATE_TTL_MS) {
        void ensureHydrated({ pushIfEmpty: false });
      }
    } else {
      await ensureHydrated({ pushIfEmpty: false });
      authResult = getAuthenticatedEmployee(req);
      if (!authResult && isSheetsDatabaseConfigured(db.appsScriptUrl)) {
        // Re-check once against live Google Sheet in case employee was added on another instance
        await ensureHydrated({ force: true, pushIfEmpty: false });
        authResult = getAuthenticatedEmployee(req);
      }
    }
    if (!authResult) {
      const errorMsg =
        IS_SERVERLESS && !hasStableSessionKey()
          ? 'সেশন বিচ্ছিন্ন হয়েছে। Vercel-এ স্থায়ী লগইন ও Google Sheet কানেকশনের জন্য Vercel Project Settings -> Environment Variables-এ GOOGLE_APPS_SCRIPT_URL যোগ করে Redeploy করুন।'
          : 'Authentication required. Please log in.';
      res.status(401).json({ error: errorMsg });
      return;
    }

    if (authResult.viaCookie && isMutation && !verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Cross-site request rejected. Please refresh the portal.' });
      return;
    }

    req.employee = authResult.employee;
    next();
  } catch (err) {
    next(err);
  }
}

function requirePermission(section: NavSection) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const emp = req.employee;
    if (!emp || !emp.permissions[section]) {
      res.status(403).json({ error: `Permission denied for section: ${section}` });
      return;
    }
    next();
  };
}

function isEnvAdminOverrideActive(): boolean {
  return Boolean(normalizePin(process.env.ADMIN_PIN || ''));
}

function sanitizePermissions(input: unknown): SectionPermissions {
  const obj = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    dashboard: Boolean(obj.dashboard),
    dueAlert: Boolean(obj.dueAlert),
    accounts: Boolean(obj.accounts),
    paidCustomers: Boolean(obj.paidCustomers),
    customers: Boolean(obj.customers),
    pon: Boolean(obj.pon),
    oltDashboard: Boolean(obj.oltDashboard),
    networkDiagram: Boolean(obj.networkDiagram),
    mikrotik: Boolean(obj.mikrotik),
    olt: Boolean(obj.olt),
    dataUpload: Boolean(obj.dataUpload),
    appsScript: Boolean(obj.appsScript),
    discord: Boolean(obj.discord),
    employees: Boolean(obj.employees),
  };
}

const VALID_METHODS: PaymentMethod[] = ['Online', 'Cash', 'bKash', 'Nagad', 'Bank'];
const VALID_ROLES: EmployeeRole[] = ['Admin', 'Accounts', 'Collector', 'Support', 'Custom'];

let discordScheduleInFlight = false;
let networkSyncInFlight = false;
const DEFAULT_AUTO_PUSH_CONFIG: AutoPushConfig = {
  enabled: true,
  notifyConnectionDown: true,
  notifyConnectionOnline: true,
  notifyHighDb: true,
  includeWeakDb: false,
  highLossThresholdDbm: -28,
};

function getResolvedAutoPushConfig(): AutoPushConfig {
  const saved = db.autoPushConfig;
  if (!saved) return { ...DEFAULT_AUTO_PUSH_CONFIG };
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULT_AUTO_PUSH_CONFIG.enabled,
    notifyConnectionDown:
      typeof saved.notifyConnectionDown === 'boolean'
        ? saved.notifyConnectionDown
        : DEFAULT_AUTO_PUSH_CONFIG.notifyConnectionDown,
    notifyConnectionOnline:
      typeof saved.notifyConnectionOnline === 'boolean'
        ? saved.notifyConnectionOnline
        : DEFAULT_AUTO_PUSH_CONFIG.notifyConnectionOnline,
    notifyHighDb:
      typeof saved.notifyHighDb === 'boolean'
        ? saved.notifyHighDb
        : DEFAULT_AUTO_PUSH_CONFIG.notifyHighDb,
    includeWeakDb:
      typeof saved.includeWeakDb === 'boolean'
        ? saved.includeWeakDb
        : DEFAULT_AUTO_PUSH_CONFIG.includeWeakDb,
    highLossThresholdDbm:
      typeof saved.highLossThresholdDbm === 'number' &&
      saved.highLossThresholdDbm <= -20 &&
      saved.highLossThresholdDbm >= -35
        ? saved.highLossThresholdDbm
        : DEFAULT_AUTO_PUSH_CONFIG.highLossThresholdDbm,
  };
}

let lastScheduledNetworkSyncAt = 0;
let lastMikrotikPollAt = 0;
let lastOltPollAt = 0;
let recentNetworkEvents: NetworkNotificationEvent[] = [];
let recentMikrotikLogs: MikrotikLiveLogItem[] = [];

const ALLOWED_SYSLOG_TOPICS: readonly MikrotikSyslogTopic[] = [
  'info',
  'error',
  'warning',
  'pppoe',
  'critical',
];

let syslogRuntimeInitialized = false;

function pushMikrotikLog(
  entry: Omit<MikrotikLiveLogItem, 'id' | 'timestamp'> & { id?: string; timestamp?: string }
): MikrotikLiveLogItem {
  const item: MikrotikLiveLogItem = {
    id: entry.id || `mklog-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    topic: entry.topic || 'info',
    level: entry.level || 'info',
    source: entry.source || 'api',
    message: entry.message,
    ...(entry.username ? { username: entry.username } : {}),
  };
  recentMikrotikLogs = [item, ...recentMikrotikLogs].slice(0, 100);
  return item;
}

function normalizeConnectionMode(raw: unknown): MikrotikConnectionMode {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'native' || s === 'hybrid' || s === 'push' || s === 'rest') {
    return s;
  }
  return 'rest';
}

function normalizePollingIntervalSec(raw: unknown): MikrotikPollingIntervalSec {
  const n = Number(raw);
  if (n === 3 || n === 5 || n === 10 || n === 30) {
    return n;
  }
  return 10;
}

function normalizeSyslogTopics(raw: unknown): MikrotikSyslogTopic[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_SYSLOG_TOPICS];
  }
  const set = new Set<MikrotikSyslogTopic>();
  for (const item of raw) {
    const t = String(item ?? '').trim().toLowerCase() as MikrotikSyslogTopic;
    if ((ALLOWED_SYSLOG_TOPICS as readonly string[]).includes(t)) {
      set.add(t);
    }
  }
  return set.size > 0 ? Array.from(set) : [...DEFAULT_SYSLOG_TOPICS];
}

function parseOptionalPort(raw: unknown, fallback: number): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

function handleIncomingSyslogPacket(parsed: ReturnType<typeof parseMikrotikSyslogPacket>): void {
  const cfg = db.mikrotikConfig;
  if (!cfg || cfg.realTimePushEnabled === false || cfg.syslogEnabled !== true) {
    return;
  }
  const topics = normalizeSyslogTopics(cfg.syslogTopics);
  if (!syslogMatchesTopics(parsed.item.topic, topics)) {
    return;
  }
  cfg.lastSyslogAt = parsed.item.timestamp;
  pushMikrotikLog(parsed.item);

  if (parsed.pppoeUser && cfg.triggerPppoeAlert !== false) {
    const prevSessions = db.mikrotikSessions || [];
    const nextSessions = buildSingleWebhookSessionUpdate({
      existingSessions: prevSessions,
      username: parsed.pppoeUser,
      online: parsed.pppoeOnline !== false,
      lastLog: parsed.item.message,
    });
    db.mikrotikSessions = nextSessions;
    recordServerNetworkTransitions({ prevSessions, nextSessions });
    syncCustomerStatusesFromMikrotik(db.customers, nextSessions, getLocalISODate());
    applyLiveOltMikrotikCorrelation();
    saveDatabase(db);
  }
}

export function initMikrotikRealtimeRuntime(): void {
  syslogRuntimeInitialized = true;
  const cfg = db.mikrotikConfig;
  const enabled = Boolean(
    !IS_SERVERLESS &&
      cfg &&
      cfg.realTimePushEnabled !== false &&
      cfg.syslogEnabled === true
  );
  const port =
    cfg?.syslogPort && Number.isInteger(cfg.syslogPort) && cfg.syslogPort >= 1 && cfg.syslogPort <= 65535
      ? cfg.syslogPort
      : 514;
  mikrotikSyslogManager.sync({
    enabled,
    port,
    isServerless: IS_SERVERLESS,
    onPacket: handleIncomingSyslogPacket,
  });
}

function getCurrentMikrotikSnapshot() {
  const syslogState = mikrotikSyslogManager.getStatus();
  return buildMikrotikPublicSnapshot(db.mikrotikConfig, db.mikrotikSessions || [], {
    syslogListening: syslogState.listening,
    syslogError: syslogState.error || undefined,
    recentLogs: recentMikrotikLogs.slice(0, 40),
  });
}

async function dispatchAutoNetworkPushEvents(freshEvents: NetworkNotificationEvent[]): Promise<void> {
  const autoCfg = getResolvedAutoPushConfig();
  if (!autoCfg.enabled) return;

  const eligible = freshEvents.filter((ev) => {
    if (ev.type === 'connection_down') return autoCfg.notifyConnectionDown;
    if (ev.type === 'connection_online') return autoCfg.notifyConnectionOnline;
    if (ev.type === 'db_high') {
      if (!autoCfg.notifyHighDb) return false;
      if (ev.severity === 'warning' && !autoCfg.includeWeakDb) return false;
      return true;
    }
    return false;
  });
  if (eligible.length === 0) return;

  const subs = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
  const { keys: vapid, created } = resolveVapidKeys(db.pushVapidKeys);
  if (created || !db.pushVapidKeys) {
    db.pushVapidKeys = vapid;
  }

  const nowIso = new Date().toISOString();
  const pushesToSend: Array<{
    id: string;
    title: string;
    body: string;
    priority: BroadcastPriority;
    severity: 'critical' | 'warning' | 'success';
  }> = [];

  if (eligible.length >= 5) {
    const downCount = eligible.filter((e) => e.type === 'connection_down').length;
    const dbCount = eligible.filter((e) => e.type === 'db_high').length;
    const onlineCount = eligible.filter((e) => e.type === 'connection_online').length;
    const parts = [
      downCount > 0 ? `${downCount} Down` : null,
      dbCount > 0 ? `${dbCount} High dB` : null,
      onlineCount > 0 ? `${onlineCount} Online` : null,
    ].filter(Boolean);
    const sampleNames = eligible
      .slice(0, 4)
      .map((e) => e.customerName)
      .join(', ');
    pushesToSend.push({
      id: `auto-batch-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
      title: `🚨 ${eligible.length} Network Alerts (${parts.join(' · ')})`,
      body: `${sampleNames}${eligible.length > 4 ? ` +${eligible.length - 4} more` : ''} — OLT Dashboard চেক করুন।`,
      priority: downCount > 0 || dbCount > 0 ? 'urgent' : 'info',
      severity: downCount > 0 || dbCount > 0 ? 'critical' : 'success',
    });
  } else {
    for (const ev of eligible) {
      pushesToSend.push({
        id: `auto-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
        title: ev.title,
        body: ev.body,
        priority: ev.severity === 'critical' ? 'urgent' : ev.severity === 'warning' ? 'warning' : 'info',
        severity: ev.severity,
      });
    }
  }

  const expiredIds = new Set<string>();
  const newRecords: StoredBroadcastNotification[] = [];

  for (const item of pushesToSend) {
    const payload: WebPushPayload = {
      title: item.title,
      body: item.body,
      tag: `broadcast-${item.id}`,
      severity: item.severity,
      priority: item.priority,
      url: '/#oltDashboard',
      broadcastId: item.id,
      sentByName: 'Auto Network Alert',
      timestamp: nowIso,
    };

    const stats =
      subs.length > 0
        ? await broadcastWebPush(subs, payload, vapid)
        : { targeted: 0, pushDelivered: 0, pushFailed: 0, expiredIds: [] };
    for (const eid of stats.expiredIds) expiredIds.add(eid);

    newRecords.push({
      id: item.id,
      title: item.title,
      body: item.body,
      priority: item.priority,
      targetMode: 'all',
      sentById: 'system-auto',
      sentByName: 'Auto Network Alert',
      createdAt: nowIso,
      delivery: {
        targeted: stats.targeted,
        pushDelivered: stats.pushDelivered,
        pushFailed: stats.pushFailed,
        prunedExpired: stats.expiredIds.length,
      },
    });
  }

  if (expiredIds.size > 0) {
    db.pushSubscriptions = subs.filter((s) => !expiredIds.has(s.id));
  }
  const prevBroadcasts = Array.isArray(db.broadcastNotifications) ? db.broadcastNotifications : [];
  db.broadcastNotifications = [...newRecords, ...prevBroadcasts].slice(0, 60);
  await persistDatabase(db).catch(() => {});
}

function recordServerNetworkTransitions(params: {
  prevOnus?: typeof db.oltOnus;
  nextOnus?: typeof db.oltOnus;
  prevSessions?: typeof db.mikrotikSessions;
  nextSessions?: typeof db.mikrotikSessions;
}): void {
  const autoCfg = getResolvedAutoPushConfig();
  const detected = detectNetworkTransitionEvents({
    prevOnus: params.prevOnus || [],
    nextOnus: params.nextOnus || [],
    prevSessions: params.prevSessions || [],
    nextSessions: params.nextSessions || [],
    customers: db.customers,
    prefs: {
      enabled: true,
      notifyConnectionDown: true,
      notifyConnectionOnline: true,
      notifyHighDb: true,
      includeWeakDb: true,
      highLossThresholdDbm: autoCfg.highLossThresholdDbm,
      soundEnabled: true,
    },
  });
  if (detected.length === 0) return;
  const existingIds = new Set(recentNetworkEvents.map((e) => e.id));
  const fresh = detected.filter((e) => !existingIds.has(e.id));
  if (fresh.length === 0) return;
  recentNetworkEvents = [...fresh, ...recentNetworkEvents].slice(0, 100);

  // Automatically trigger Web Push to ALL registered employee phones & PCs
  void dispatchAutoNetworkPushEvents(fresh).catch((err) => {
    console.warn('[Auto Network Push] Warning:', err instanceof Error ? err.message : String(err));
  });
}

function ensureOltsInitialized(): StoredOltDevice[] {
  if (!Array.isArray(db.olts)) {
    db.olts = resolveStoredOlts(db.oltConfig, undefined);
  }
  return db.olts;
}

function syncLegacyOltConfigFromList(): void {
  const olts = ensureOltsInitialized();
  const primary = olts.find((o) => o.enabled) || olts[0];
  if (!primary) {
    delete db.oltConfig;
    return;
  }
  const cleanName = primary.name
    .replace(new RegExp(`^(?:${primary.vendor}\\s*·\\s*)+`, 'i'), '')
    .trim();
  db.oltConfig = {
    apiUrl: primary.ipHost ? buildOltHttpBaseUrl(primary) : '',
    oltModel: cleanName ? `${primary.vendor} · ${cleanName}` : primary.vendor,
    username: primary.webTelnetUser || '',
    password: primary.webPassword || '',
    opticalEndpointPath: primary.opticalEndpointPath || '/api/olt/onus',
    mode: primary.mode === 'push' ? 'push' : 'api',
    autoSyncEnabled: Boolean(primary.enabled),
    ingestSecret: primary.ingestSecret,
    lastSyncAt: primary.lastSyncAt,
    lastError: primary.lastError,
    isDemoPreview: primary.isDemoPreview,
  };
}

function applyLiveOltMikrotikCorrelation(): {
  matchedPppoeCount: number;
  customersChanged: boolean;
} {
  const res = correlateOltOnusWithMikrotikAndCustomers({
    onus: db.oltOnus || [],
    mikrotikSessions: db.mikrotikSessions || [],
    customers: db.customers,
  });
  db.oltOnus = res.onus;
  return {
    matchedPppoeCount: res.matchedPppoeCount,
    customersChanged: res.customersChanged,
  };
}

export async function runScheduledNetworkSync(force = false): Promise<{
  mikrotikSynced: boolean;
  oltSynced: boolean;
  errors: string[];
}> {
  if (networkSyncInFlight) {
    return { mikrotikSynced: false, oltSynced: false, errors: [] };
  }
  if (!syslogRuntimeInitialized) {
    initMikrotikRealtimeRuntime();
  }

  const now = Date.now();
  const mkCfg = db.mikrotikConfig;
  const mkApiUrl = (mkCfg?.apiUrl || process.env.MIKROTIK_API_URL || '').trim();
  const mkMode: MikrotikConnectionMode = mkCfg?.mode || 'rest';
  const mkSupportsPull = mkMode === 'rest' || mkMode === 'native' || mkMode === 'hybrid';
  const mkPollMs = Math.max(2_500, ((mkCfg?.pollingIntervalSec as number | undefined) || 10) * 1000);
  const mkEnabled = Boolean(
    mkApiUrl &&
      mkSupportsPull &&
      mkCfg?.autoSyncEnabled !== false &&
      (force || now - lastMikrotikPollAt >= mkPollMs)
  );

  const olts = ensureOltsInitialized();
  const pollableOlts = olts.filter(
    (o) => o.enabled && o.mode !== 'push' && Boolean(o.ipHost?.trim())
  );
  const oltEnabled = Boolean(pollableOlts.length > 0 && (force || now - lastOltPollAt >= 30_000));

  if (!mkEnabled && !oltEnabled) {
    return { mikrotikSynced: false, oltSynced: false, errors: [] };
  }

  networkSyncInFlight = true;
  lastScheduledNetworkSyncAt = now;
  let mikrotikSynced = false;
  let oltSynced = false;
  let customersChanged = false;
  const errors: string[] = [];

  try {
    const today = getLocalISODate();
    if (mkEnabled) {
      lastMikrotikPollAt = Date.now();
      const effectiveCfg: StoredMikrotikConfig = {
        ...(mkCfg || {}),
        apiUrl: mkApiUrl,
        username: (mkCfg?.username || process.env.MIKROTIK_USERNAME || '').trim(),
        password: String(mkCfg?.password || process.env.MIKROTIK_PASSWORD || ''),
        routerName: mkCfg?.routerName || 'SpeedNet Core MikroTik',
        mode: mkMode,
        autoSyncEnabled: mkCfg?.autoSyncEnabled !== false,
        ingestSecret: mkCfg?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || '',
      };
      const mkRes = await pullMikrotikSessionsByConfig({
        ...effectiveCfg,
        password: String(effectiveCfg.password || ''),
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      if (mkRes.ok) {
        const nowIso = new Date().toISOString();
        const prevSessions = db.mikrotikSessions || [];
        const nextSessions = reconcileMikrotikSessionHistory(prevSessions, mkRes.sessions, nowIso);
        db.mikrotikSessions = nextSessions;
        recordServerNetworkTransitions({ prevSessions, nextSessions });
        if (db.mikrotikConfig) {
          db.mikrotikConfig.lastSyncAt = nowIso;
          db.mikrotikConfig.lastError = undefined;
          db.mikrotikConfig.isDemoPreview = false;
          if (mkRes.latencyMs !== undefined) {
            db.mikrotikConfig.lastPingMs = mkRes.latencyMs;
          }
          if (mkRes.routerInfo) {
            db.mikrotikConfig.routerInfo = mkRes.routerInfo;
          }
        }
        if (syncCustomerStatusesFromMikrotik(db.customers, nextSessions, today)) {
          customersChanged = true;
        }
        mikrotikSynced = true;
      } else {
        errors.push(mkRes.error);
        if (db.mikrotikConfig) {
          db.mikrotikConfig.lastError = mkRes.error;
        }
      }
    }

    if (oltEnabled) {
      lastOltPollAt = Date.now();
      for (const device of pollableOlts) {
        const oltRes = await pollStoredOltDevice(device, {
          allowPrivateLan: ALLOW_PRIVATE_LAN,
        });
        if (oltRes.ok) {
          const prevOnus = db.oltOnus || [];
          const mergedOnus = mergeIncomingVsolOnus(prevOnus, oltRes.onus, device.id);
          db.oltOnus = mergedOnus;
          recordServerNetworkTransitions({ prevOnus, nextOnus: mergedOnus });
          device.lastSyncAt = new Date().toISOString();
          device.lastError = undefined;
          device.isDemoPreview = false;
          if (oltRes.sysName) device.sysName = oltRes.sysName;
          if (oltRes.sysDescr) device.sysDescr = oltRes.sysDescr;
          if (oltRes.ponPorts && oltRes.ponPorts.length > 0) {
            device.ponPorts = oltRes.ponPorts;
          }
          oltSynced = true;
        } else {
          errors.push(oltRes.error);
          device.lastError = oltRes.error;
        }
      }
      syncLegacyOltConfigFromList();
    }

    if (mikrotikSynced || oltSynced) {
      const corr = applyLiveOltMikrotikCorrelation();
      if (corr.customersChanged) customersChanged = true;
    }

    if (customersChanged) {
      await persistDatabase(db);
    } else if (mikrotikSynced || oltSynced || errors.length > 0) {
      saveDatabase(db);
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'Network auto-sync failed.');
  } finally {
    networkSyncInFlight = false;
  }

  return { mikrotikSynced, oltSynced, errors };
}

export async function runScheduledDiscordCheck(): Promise<void> {
  if (discordScheduleInFlight) return;
  await ensureHydrated({ pushIfEmpty: false });

  const now = new Date();
  const resolved = getResolvedDiscordWebhook(db.discordWebhook);
  const expResolved = getResolvedExpiredDiscordWebhook(db.discordExpiredWebhook);

  const runUpcoming = shouldRunScheduledDiscordReminder(db.discordWebhook, now, resolved.url);
  const runExpired = shouldRunScheduledExpiredDiscordReminder(
    db.discordExpiredWebhook,
    now,
    expResolved.url
  );

  if (!runUpcoming && !runExpired) {
    return;
  }

  discordScheduleInFlight = true;
  try {
    if (runUpcoming && resolved.url) {
      const tz = db.discordWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
      const sendHour =
        typeof db.discordWebhook?.sendHour === 'number'
          ? db.discordWebhook.sendHour
          : DEFAULT_DISCORD_SEND_HOUR;
      const sendMinute =
        typeof db.discordWebhook?.sendMinute === 'number'
          ? db.discordWebhook.sendMinute
          : DEFAULT_DISCORD_SEND_MINUTE;
      const clock = getZonedClockParts(now, tz);

      const result = await sendDiscordReminderDigest(resolved.url, db.customers, clock.isoDate, {
        isTest: false,
        sendTimeLabel: formatSendTimeLabel(sendHour, sendMinute),
        skipIfEmpty: true,
        sentKeys: db.discordWebhook?.sentKeys,
      });

      if (!db.discordWebhook) {
        db.discordWebhook = {
          webhookUrl: '',
          enabled: true,
          sendHour,
          sendMinute,
          timezone: tz,
        };
      }

      if (result.ok) {
        const sentNowIso = new Date().toISOString();
        db.discordWebhook.lastSentDate = clock.isoDate;
        if (result.sentMessages > 0) {
          db.discordWebhook.lastSentAt = sentNowIso;
          if (result.sentCustomers.length > 0) {
            db.discordWebhook.sentKeys = recordCustomersSentToDiscord(
              db.discordWebhook.sentKeys,
              result.sentCustomers,
              sentNowIso
            );
          }
        }
        db.discordWebhook.lastError = undefined;
        saveDatabase(db);
        console.log(
          result.sentMessages > 0
            ? `[Discord Reminder] Daily ${formatSendTimeLabel(sendHour, sendMinute)} (${tz}) 1-day-before reminder sent for ${result.customerCount} new customers (skipped ${result.alreadySentCount} already sent).`
            : `[Discord Reminder] Daily ${formatSendTimeLabel(sendHour, sendMinute)} (${tz}) check: 0 unsent customers expiring tomorrow (skipped ${result.alreadySentCount} already sent).`
        );
      } else {
        db.discordWebhook.lastError = result.error;
        saveDatabase(db);
        console.warn('[Discord Reminder] Scheduled send failed:', result.error);
      }
    }

    if (runExpired && expResolved.url) {
      const tz = db.discordExpiredWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
      const sendHour =
        typeof db.discordExpiredWebhook?.sendHour === 'number'
          ? db.discordExpiredWebhook.sendHour
          : DEFAULT_DISCORD_SEND_HOUR;
      const sendMinute =
        typeof db.discordExpiredWebhook?.sendMinute === 'number'
          ? db.discordExpiredWebhook.sendMinute
          : DEFAULT_DISCORD_SEND_MINUTE;
      const intervalDays = Math.max(
        1,
        Math.min(
          30,
          Math.floor(db.discordExpiredWebhook?.intervalDays ?? DEFAULT_EXPIRED_INTERVAL_DAYS)
        )
      );
      const clock = getZonedClockParts(now, tz);

      const result = await sendExpiredDiscordReminderDigest(
        expResolved.url,
        db.customers,
        clock.isoDate,
        {
          isTest: false,
          sendTimeLabel: formatSendTimeLabel(sendHour, sendMinute),
          intervalDays,
          skipIfEmpty: true,
          sentKeys: db.discordExpiredWebhook?.sentKeys,
        }
      );

      if (!db.discordExpiredWebhook) {
        db.discordExpiredWebhook = {
          webhookUrl: '',
          enabled: true,
          sendHour,
          sendMinute,
          intervalDays,
          timezone: tz,
        };
      }

      if (result.ok) {
        const sentNowIso = new Date().toISOString();
        db.discordExpiredWebhook.lastSentDate = clock.isoDate;
        if (result.sentMessages > 0) {
          db.discordExpiredWebhook.lastSentAt = sentNowIso;
          if (result.sentCustomers.length > 0) {
            db.discordExpiredWebhook.sentKeys = recordCustomersSentToDiscord(
              db.discordExpiredWebhook.sentKeys,
              result.sentCustomers,
              sentNowIso
            );
          }
        }
        db.discordExpiredWebhook.lastError = undefined;
        saveDatabase(db);
        console.log(
          result.sentMessages > 0
            ? `[Discord Expired] Every-${intervalDays}-days ${formatSendTimeLabel(sendHour, sendMinute)} (${tz}) report sent for ${result.customerCount} new expired customers (skipped ${result.alreadySentCount} already sent).`
            : `[Discord Expired] Every-${intervalDays}-days check: 0 unsent expired customers (skipped ${result.alreadySentCount} already sent).`
        );
      } else {
        db.discordExpiredWebhook.lastError = result.error;
        saveDatabase(db);
        console.warn('[Discord Expired] Scheduled send failed:', result.error);
      }
    }
  } catch (err) {
    console.warn(
      '[Discord Reminder] Unexpected error:',
      err instanceof Error ? err.message : String(err)
    );
  } finally {
    discordScheduleInFlight = false;
  }
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  const loginFailureLimiter = createSlidingRateLimiter(8, 15 * 60 * 1000);
  const publicEndpointLimiter = createSlidingRateLimiter(120, 60 * 1000);

  // Global security headers across all responses
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (IS_SERVERLESS) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com ws: wss:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        IS_SERVERLESS ? "frame-ancestors 'self'" : "frame-ancestors 'self' vscode-webview: http://localhost:* http://127.0.0.1:*",
      ].join('; ')
    );
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  // Ephemeral ECDH P-256 + HKDF-SHA256 handshake for AES-256-GCM API payload protection
  app.post('/api/sec/handshake', (req, res) => {
    const ip = getClientIp(req);
    const rate = publicEndpointLimiter.check(`hs:${ip}`);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'অতিরিক্ত রিকোয়েস্ট। একটু পরে আবার চেষ্টা করুন।' });
      return;
    }
    publicEndpointLimiter.hit(`hs:${ip}`);

    const clientPublicKey = String(req.body?.clientPublicKey ?? '').trim();
    const result = createTransportHandshake(clientPublicKey);
    if (!result) {
      res.status(400).json({ error: 'Invalid transport handshake key.' });
      return;
    }
    res.json(result);
  });

  // Transparent AES-256-GCM transport decryption & encryption for browser sessions using X-Sec-Session
  app.use('/api', (req, res, next) => {
    if (req.path === '/sec/handshake' || req.path === '/health') {
      next();
      return;
    }
    const sid = String(req.get('x-sec-session') || '').trim();
    if (!sid) {
      next();
      return;
    }
    const sessionKey = getTransportSessionKey(sid);
    if (!sessionKey) {
      res.setHeader('X-Sec-Rehandshake', '1');
      res.status(428).json({
        error: 'Secure transport session expired. Re-handshaking...',
        rehandshake: true,
      });
      return;
    }

    if (
      req.body &&
      typeof req.body === 'object' &&
      typeof (req.body as Record<string, unknown>)._enc === 'string'
    ) {
      try {
        req.body = decryptTransportPayload(
          sessionKey,
          String((req.body as Record<string, unknown>)._enc)
        );
      } catch {
        res.status(400).json({ error: 'Encrypted request payload could not be verified.' });
        return;
      }
    }

    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent) {
        return origJson(body);
      }
      try {
        const enc = encryptTransportPayload(sessionKey, body);
        res.setHeader('X-Sec-Encrypted', '1');
        return origJson({ _enc: enc });
      } catch {
        return origJson(body);
      }
    }) as typeof res.json;

    next();
  });

  app.get('/api/health', async (req, res, next) => {
    try {
      const authResult = getAuthenticatedEmployee(req);
      if (!authResult || authResult.employee.role !== 'Admin') {
        res.json({ ok: true, status: 'healthy' });
        return;
      }
      await ensureHydrated({ pushIfEmpty: false });
      res.json({
        ok: true,
        status: 'healthy',
        runtime: IS_SERVERLESS ? 'serverless' : 'node',
        sheetsConfigured: isSheetsDatabaseConfigured(db.appsScriptUrl),
        adminClaimed: db.adminClaimed,
        counts: {
          customers: db.customers.length,
          employees: db.employees.length,
        },
        sheetsError: lastSheetsReadError || lastSheetsWriteError || null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Auth status (public) — responds fast from local cache when claimed, hydrating Sheets in background
  app.get('/api/auth/status', async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      const rate = publicEndpointLimiter.check(`status:${ip}`);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({ error: 'অতিরিক্ত রিকোয়েস্ট। অনুগ্রহ করে একটু অপেক্ষা করুন।' });
        return;
      }
      publicEndpointLimiter.hit(`status:${ip}`);
      res.setHeader('Cache-Control', 'no-store');
      const sheetsConfigured = isSheetsDatabaseConfigured(db.appsScriptUrl);
      const envActive = isEnvAdminOverrideActive();
      const hasConfiguredEmployeeLocal = db.employees.some(
        (e) => e.active && Boolean(String(e.pinHash || '').trim())
      );
      const localAuthResult = getAuthenticatedEmployee(req);

      if (localAuthResult || envActive || db.adminClaimed || hasConfiguredEmployeeLocal) {
        // Already known locally — return immediately and refresh Sheets in background if stale
        if (sheetsConfigured) {
          void ensureHydrated({ pushIfEmpty: false });
        }
      } else if (sheetsConfigured) {
        await ensureHydrated({ pushIfEmpty: false });
      }

      const hasConfiguredEmployee = db.employees.some(
        (e) => e.active && Boolean(String(e.pinHash || '').trim())
      );
      const isClaimed = envActive || db.adminClaimed || hasConfiguredEmployee;
      // If Sheets is configured on serverless but the initial read failed, do NOT falsely prompt Create Admin Access
      const readFailedOnSheets = sheetsConfigured && !hasHydratedFromSheets && Boolean(lastSheetsReadError);
      const needsSetup = !isClaimed && !readFailedOnSheets;
      const authResult = localAuthResult || getAuthenticatedEmployee(req);
      res.json({
        needsSetup,
        employee: authResult ? toPublicEmployee(authResult.employee) : null,
        sheetsConnected: sheetsConfigured && !readFailedOnSheets,
        sheetsWarning: readFailedOnSheets
          ? `Google Sheet থেকে ডেটা লোড করা যায়নি: ${lastSheetsReadError}`
          : IS_SERVERLESS && !sheetsConfigured
            ? 'Vercel-এ GOOGLE_APPS_SCRIPT_URL এনভায়রনমেন্ট ভ্যারিয়েবল সেট করা নেই—তাই প্রতিবার রিলোড হলে নতুন সেটআপ দেখাতে পারে।'
            : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // One-time first-run admin claim setup (locks permanently once claimed or when ADMIN_PIN env is set)
  app.post('/api/auth/setup', async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      const setupRate = loginFailureLimiter.check(`setup:${ip}`);
      if (!setupRate.allowed) {
        res.setHeader('Retry-After', String(setupRate.retryAfterSec));
        res.status(429).json({
          error: `অতিরিক্ত প্রচেষ্টা। ${setupRate.retryAfterSec} সেকেন্ড পরে আবার চেষ্টা করুন।`,
        });
        return;
      }
      loginFailureLimiter.hit(`setup:${ip}`);

      const sheetsConfigured = isSheetsDatabaseConfigured(db.appsScriptUrl);
      await ensureHydrated({ force: true, pushIfEmpty: false });

      if (sheetsConfigured && lastSheetsReadError && !hasHydratedFromSheets) {
        res.status(503).json({
          error: `Google Sheet-এ কানেক্ট করা যায়নি (${lastSheetsReadError})। Apps Script URL, Secret এবং "Who has access: Anyone" যাচাই করুন।`,
        });
        return;
      }

      if (isEnvAdminOverrideActive() || db.adminClaimed) {
        res.status(409).json({ error: 'Admin account is already configured. Please log in.' });
        return;
      }

      const name = String(req.body?.name ?? 'আব্দুল কাদের (Admin)').trim().slice(0, 80);
      const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
      const pin = normalizePin(String(req.body?.pin ?? ''));

      if (mobile.length < 10) {
        res.status(400).json({ error: 'Please enter a valid employee mobile number (11 digits).' });
        return;
      }
      if (pin.length < 4 || pin.length > 32) {
        res.status(400).json({ error: 'Admin PIN must be between 4 and 32 characters.' });
        return;
      }

      const { salt, hash } = hashPin(pin);
      const admin = db.employees.find((e) => e.id === 'emp-admin');
      if (admin) {
        admin.name = name || admin.name;
        admin.mobile = mobile;
        admin.pinSalt = salt;
        admin.pinHash = hash;
        admin.active = true;
        admin.permissions = { ...ROLE_PERMISSION_PRESETS.Admin };
      } else {
        db.employees.unshift({
          id: 'emp-admin',
          name: name || 'আব্দুল কাদের (Admin)',
          mobile,
          role: 'Admin',
          active: true,
          permissions: { ...ROLE_PERMISSION_PRESETS.Admin },
          pinSalt: salt,
          pinHash: hash,
          createdAt: new Date().toISOString(),
        });
      }

      db.adminClaimed = true;
      const syncRes = await persistDatabase(db);
      if (sheetsConfigured && !syncRes.ok) {
        res.status(502).json({
          error: `Google Sheet-এ অ্যাডমিন সেভ করা যায়নি: ${syncRes.error || 'Unknown error'}। Apps Script Deployment ("Who has access: Anyone") ও GOOGLE_APPS_SCRIPT_SECRET যাচাই করুন।`,
        });
        return;
      }

      const target = db.employees.find((e) => e.id === 'emp-admin')!;
      const token = createSessionToken(target.id);
      setSessionCookie(res, token, req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ token, employee: toPublicEmployee(target) });
    } catch (err) {
      next(err);
    }
  });

  // Employee mobile number + PIN login
  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
      const pin = normalizePin(String(req.body?.pin ?? ''));
      const rateKey = `login:${ip}:${mobile || 'none'}`;
      const ipRateKey = `login-ip:${ip}`;

      const mobileRate = loginFailureLimiter.check(rateKey);
      const ipRate = loginFailureLimiter.check(ipRateKey);
      if (!mobileRate.allowed || !ipRate.allowed) {
        const retrySec = Math.max(mobileRate.retryAfterSec, ipRate.retryAfterSec);
        res.setHeader('Retry-After', String(retrySec));
        res.status(429).json({
          error: `নিরাপত্তার জন্য লগইন সাময়িকভাবে সীমিত করা হয়েছে। ${retrySec} সেকেন্ড পর আবার চেষ্টা করুন।`,
        });
        return;
      }

      if (!mobile || !pin) {
        res.status(400).json({ error: 'মোবাইল নম্বর এবং পিন (PIN) উভয়ই প্রয়োজন।' });
        return;
      }

      const checkCredentials = (): { emp: StoredEmployee | null; valid: boolean } => {
        const candidate = db.employees.find((e) => normalizeMobile(e.mobile) === mobile);
        if (!candidate || !candidate.active) {
          return { emp: null, valid: false };
        }

        const envAdminPin = normalizePin(process.env.ADMIN_PIN || '');
        let valid = false;
        if (candidate.id === 'emp-admin' && envAdminPin) {
          const a = crypto.createHash('sha256').update(pin).digest();
          const b = crypto.createHash('sha256').update(envAdminPin).digest();
          valid = crypto.timingSafeEqual(a, b);
        } else {
          valid = verifyPin(pin, candidate.pinSalt, candidate.pinHash);
        }
        return { emp: candidate, valid };
      };

      let result = checkCredentials();
      if ((!result.emp || !result.valid) && isSheetsDatabaseConfigured(db.appsScriptUrl)) {
        // Force-refresh from Google Sheets once before rejecting login (handles fresh Sheet updates)
        await ensureHydrated({ force: true, pushIfEmpty: false });
        result = checkCredentials();
      }

      if (!result.emp || !result.valid) {
        loginFailureLimiter.hit(rateKey);
        loginFailureLimiter.hit(ipRateKey);
        res.status(401).json({
          error: !result.emp
            ? 'এই মোবাইল নম্বরটি রেজিস্টার্ড নয় বা অ্যাকাউন্টটি নিষ্ক্রিয়। (Unregistered or inactive mobile number)'
            : 'ভুল পিন (PIN) দিয়েছেন। সঠিক পিন দিয়ে আবার চেষ্টা করুন। (Incorrect PIN)',
        });
        return;
      }

      loginFailureLimiter.reset(rateKey);
      loginFailureLimiter.reset(ipRateKey);

      const token = createSessionToken(result.emp.id);
      setSessionCookie(res, token, req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ token, employee: toPublicEmployee(result.emp) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const header = req.headers.authorization || '';
    const hasBearer = header.startsWith('Bearer ') && Boolean(header.slice(7).trim());
    if (!hasBearer && parseSessionCookie(req.headers.cookie) && !verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Cross-site logout rejected.' });
      return;
    }
    if (hasBearer) {
      revokeSessionToken(header.slice(7).trim());
    }
    const cookieToken = parseSessionCookie(req.headers.cookie);
    if (cookieToken) {
      revokeSessionToken(cookieToken);
    }
    clearSessionCookie(res, req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ employee: toPublicEmployee(req.employee!) });
  });

  // Main portal snapshot (filtered by employee permissions; pulls live Google Sheets on refresh or cold empty start)
  app.get('/api/portal-data', requireAuth, async (req: AuthedRequest, res) => {
    if (
      isSheetsDatabaseConfigured(db.appsScriptUrl) &&
      (req.query.refresh === '1' || (!hasHydratedFromSheets && db.customers.length === 0))
    ) {
      await ensureHydrated({
        force: req.query.refresh === '1',
        pushIfEmpty: false,
      });
    }
    if (req.query.refresh === '1') {
      await runScheduledNetworkSync(true);
    }
    const emp = req.employee!;
    const canSeeFinancials =
      emp.permissions.dashboard ||
      emp.permissions.dueAlert ||
      emp.permissions.accounts ||
      emp.permissions.paidCustomers ||
      emp.permissions.customers ||
      emp.permissions.dataUpload ||
      emp.permissions.discord;
    const canSeeCustomers =
      canSeeFinancials ||
      emp.permissions.pon ||
      emp.permissions.oltDashboard ||
      emp.permissions.networkDiagram;
    const canSeeReceipts =
      emp.permissions.dashboard || emp.permissions.accounts || emp.permissions.paidCustomers;
    const canSeePon = canSeeCustomers || emp.permissions.pon || emp.permissions.networkDiagram;
    const canSeeTelemetry =
      emp.permissions.dashboard ||
      emp.permissions.customers ||
      emp.permissions.pon ||
      emp.permissions.oltDashboard ||
      emp.permissions.networkDiagram ||
      emp.permissions.mikrotik ||
      emp.permissions.olt;

    const scopedCustomers = !canSeeCustomers
      ? []
      : canSeeFinancials
        ? db.customers
        : db.customers.map((c) => ({
            ...c,
            netBill: 0,
            balance: 0,
            lastPaymentDate: undefined,
            lastInvoiceNo: undefined,
          }));

    res.json({
      customers: scopedCustomers,
      receipts: canSeeReceipts ? db.receipts : [],
      employees: emp.permissions.employees
        ? db.employees.map(toPublicEmployee)
        : [toPublicEmployee(emp)],
      pons: canSeePon ? db.pons || [] : [],
      areas: canSeePon ? db.areas || [] : [],
      tjBoxes: canSeePon ? db.tjBoxes || [] : [],
      mikrotikSessions: canSeeTelemetry ? db.mikrotikSessions || [] : [],
      oltOnus: canSeeTelemetry ? db.oltOnus || [] : [],
      networkEvents: canSeeTelemetry ? recentNetworkEvents.slice(0, 50) : [],
      broadcasts: getVisibleBroadcastsForEmployee(emp),
      networkSummary: canSeeTelemetry
        ? buildNetworkConnectionSummary(
            db.mikrotikConfig,
            db.oltConfig,
            ensureOltsInitialized(),
            db.oltOnus || []
          )
        : undefined,
      referenceDate: getLocalISODate(),
    });
  });

  // Download ready-to-deploy Google Apps Script template (Code.gs)
  app.get('/api/apps-script-template', requireAuth, (req: AuthedRequest, res) => {
    const emp = req.employee!;
    if (!emp.permissions.appsScript && !emp.permissions.dataUpload) {
      res.status(403).json({ error: 'Permission denied for Apps Script template.' });
      return;
    }
    const code = readAppsScriptTemplate();
    if (!code) {
      res.status(404).json({ error: 'Apps Script template not found.' });
      return;
    }
    res.json({ code, filename: 'Code.gs' });
  });

  // Google Sheets Apps Script connection overview
  app.get('/api/apps-script/status', requireAuth, requirePermission('appsScript'), (_req, res) => {
    const resolved = getConfiguredAppsScriptUrl(db.appsScriptUrl);
    const source = db.appsScriptUrl
      ? 'portal'
      : validateAppsScriptUrl(process.env.GOOGLE_APPS_SCRIPT_URL || '')
        ? 'env'
        : 'none';
    const rawUrlForDisplay = db.appsScriptUrl || (source === 'env' ? resolved?.toString() || '' : '');
    res.json({
      configured: Boolean(resolved),
      url: rawUrlForDisplay ? maskAppsScriptUrl(rawUrlForDisplay) : '',
      source,
      hasSecret: hasAppsScriptSecretConfigured(),
      isServerless: IS_SERVERLESS,
      counts: {
        customers: db.customers.length,
        receipts: db.receipts.length,
        employees: db.employees.length,
        pons: (db.pons || []).length,
        areas: (db.areas || []).length,
        tjBoxes: (db.tjBoxes || []).length,
        oltOnus: (db.oltOnus || []).length,
      },
      lastSheetsReadError,
      lastSheetsWriteError,
    });
  });

  // Live Database Health, Integrity Check & Local Backup Export
  app.get('/api/database/status', requireAuth, requirePermission('appsScript'), (_req, res) => {
    const { report } = sanitizeAndNormalizeDatabase(db);
    const dbExists = fs.existsSync(DB_FILE);
    const backupExists = fs.existsSync(DB_BACKUP_FILE);
    const dbSizeBytes = dbExists ? fs.statSync(DB_FILE).size : 0;
    const backupSizeBytes = backupExists ? fs.statSync(DB_BACKUP_FILE).size : 0;
    const resolvedSheets = getConfiguredAppsScriptUrl(db.appsScriptUrl);
    const sheetsSource = db.appsScriptUrl
      ? 'portal'
      : validateAppsScriptUrl(process.env.GOOGLE_APPS_SCRIPT_URL || '')
        ? 'env'
        : 'none';

    res.json({
      ok: true,
      schemaVersion: '2.0',
      storageMode: IS_SERVERLESS ? 'serverless_sheets' : 'local_json_plus_sheets',
      localFile: {
        exists: dbExists,
        sizeBytes: dbSizeBytes,
        backupExists,
        backupSizeBytes,
        lastSavedAt: lastLocalSavedAt,
        lastWriteError: lastLocalWriteError,
        recoveredFromBackupOnBoot,
      },
      sheets: {
        configured: Boolean(resolvedSheets),
        source: sheetsSource,
        hasSecret: hasAppsScriptSecretConfigured(),
        lastHydratedAt: lastHydratedAt > 0 ? new Date(lastHydratedAt).toISOString() : null,
        lastReadError: lastSheetsReadError,
        lastWriteError: lastSheetsWriteError,
      },
      integrity: {
        healthy: report.healthy && !lastLocalWriteError,
        pendingRepairs: report.repairs,
        bootRepairs: lastIntegrityRepairs,
      },
      counts: {
        customers: db.customers.length,
        receipts: db.receipts.length,
        employees: db.employees.length,
        pons: (db.pons || []).length,
        areas: (db.areas || []).length,
        tjBoxes: (db.tjBoxes || []).length,
        oltOnus: (db.oltOnus || []).length,
        mikrotikSessions: (db.mikrotikSessions || []).length,
      },
    });
  });

  app.get('/api/database/backup', requireAuth, requirePermission('appsScript'), (_req, res) => {
    const safeSnapshot = buildSanitizedPortableDatabase(db, { includePushRuntime: false });
    const exportedAt = new Date().toISOString();
    const dateStamp = getLocalISODate();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="speednet-rupsha-db-backup-${dateStamp}.json"`
    );
    res.send(
      JSON.stringify(
        {
          app: 'SpeedNet Rupsha Billing Portal',
          schemaVersion: '2.0',
          exportedAt,
          database: safeSnapshot,
        },
        null,
        2
      )
    );
  });

  // Save & connect Google Apps Script Web App URL directly from the Apps Script page
  app.post(
    '/api/apps-script/config',
    requireAuth,
    requirePermission('appsScript'),
    async (req, res, next) => {
      try {
        const rawUrl = String(req.body?.url ?? '').trim();
        const validated = validateAppsScriptUrl(rawUrl);
        if (!validated) {
          res.status(400).json({
            error:
              'সঠিক Google Apps Script Web App URL দিন। URL-টি অবশ্যই https://script.google.com/macros/s/.../exec ফরম্যাটে হতে হবে।',
          });
          return;
        }

        const normalizedUrl = validated.toString();
        db.appsScriptUrl = normalizedUrl;
        saveDatabase(db);

        // Immediately verify live connectivity and initialize empty Google Sheet with current data
        const probe = await fetchDatabaseFromSheets(normalizedUrl);
        if (!probe.ok) {
          res.json({
            ok: true,
            connected: false,
            url: maskAppsScriptUrl(normalizedUrl),
            source: 'portal',
            message: `URL সেভ হয়েছে, কিন্তু Google Sheet-এ কানেক্ট করা যায়নি: ${probe.error}`,
            counts: {
              customers: db.customers.length,
              receipts: db.receipts.length,
              employees: db.employees.length,
            },
          });
          return;
        }

        if (probe.empty) {
          const initPush = await pushDatabaseToSheets(db, normalizedUrl);
          if (!initPush.ok) {
            res.json({
              ok: true,
              connected: false,
              url: normalizedUrl,
              source: 'portal',
              message: `URL সেভ হয়েছে, তবে প্রথম সিঙ্ক ব্যর্থ হয়েছে: ${initPush.error}`,
              counts: {
                customers: db.customers.length,
                receipts: db.receipts.length,
                employees: db.employees.length,
              },
            });
            return;
          }
          res.json({
            ok: true,
            connected: true,
            url: maskAppsScriptUrl(normalizedUrl),
            source: 'portal',
            syncedAt: initPush.syncedAt || new Date().toISOString(),
            message:
              'Google Apps Script URL সফলভাবে কানেক্ট হয়েছে এবং আপনার Google Sheet-এ সব ডাটা স্বয়ংক্রিয়ভাবে সিঙ্ক হয়েছে!',
            counts: {
              customers: db.customers.length,
              receipts: db.receipts.length,
              employees: db.employees.length,
            },
          });
          return;
        }

        // Hydrate live customers, receipts, employees, PONs, Areas, TJ Splitters & ONUs from existing Google Sheet
        if (probe.database && Array.isArray(probe.database.customers)) {
          const remote = probe.database;
          const nextDb: PortalDatabase = {
            ...db,
            customers: remote.customers,
            receipts: Array.isArray(remote.receipts) ? remote.receipts : [],
            employees:
              Array.isArray(remote.employees) && remote.employees.length > 0
                ? remote.employees
                : db.employees,
            adminClaimed:
              Array.isArray(remote.employees) && remote.employees.length > 0
                ? Boolean(remote.adminClaimed)
                : db.adminClaimed,
            pons: Array.isArray(remote.pons) ? remote.pons : db.pons || createDefaultPonGroups(),
            areas: Array.isArray(remote.areas) ? remote.areas : db.areas || [],
            tjBoxes: Array.isArray(remote.tjBoxes) ? remote.tjBoxes : db.tjBoxes || [],
            oltOnus:
              Array.isArray(remote.oltOnus) && remote.oltOnus.length > 0
                ? remote.oltOnus
                : db.oltOnus || [],
          };
          const { database: cleanDb, report } = sanitizeAndNormalizeDatabase(nextDb);
          db = cleanDb;
          lastIntegrityRepairs = report.repairs;
          syncEnvAdminOverrides(db);
          hasHydratedFromSheets = true;
          lastHydratedAt = Date.now();
          saveDatabase(db);
        }

        res.json({
          ok: true,
          connected: true,
          url: maskAppsScriptUrl(normalizedUrl),
          source: 'portal',
          syncedAt: new Date().toISOString(),
          message:
            'Google Apps Script URL সফলভাবে কানেক্ট হয়েছে এবং আপনার Google Sheet থেকে সব ডাটা লোড হয়েছে!',
          counts: {
            customers: db.customers.length,
            receipts: db.receipts.length,
            employees: db.employees.length,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Disconnect saved portal Apps Script URL
  app.delete('/api/apps-script/config', requireAuth, requirePermission('appsScript'), (_req, res) => {
    delete db.appsScriptUrl;
    saveDatabase(db);
    const envFallback = validateAppsScriptUrl(process.env.GOOGLE_APPS_SCRIPT_URL || '');
    res.json({
      ok: true,
      configured: Boolean(envFallback),
      url: envFallback ? maskAppsScriptUrl(envFallback.toString()) : '',
      source: envFallback ? 'env' : 'none',
    });
  });

  // Manual two-way sync with Google Sheets Apps Script Web App
  app.post(
    '/api/apps-script/sync',
    requireAuth,
    requirePermission('appsScript'),
    async (req, res) => {
      const activeUrl = db.appsScriptUrl;
      if (!isSheetsDatabaseConfigured(activeUrl)) {
        res.status(400).json({
          error:
            'কোনো Google Apps Script URL সেট করা নেই। উপরে আপনার Web App URL (/exec) পেস্ট করে Save & Connect করুন।',
        });
        return;
      }

      const direction = req.body?.direction === 'pull' ? 'pull' : 'push';
      if (direction === 'pull') {
        const updated = await ensureHydrated({ force: true, pushIfEmpty: false });
        res.json({
          ok: true,
          direction: 'pull',
          message: updated
            ? 'Google Sheet থেকে সর্বশেষ ডাটা সফলভাবে সিঙ্ক হয়েছে।'
            : 'Google Sheet-এ কোনো নতুন রেকর্ড পাওয়া যায়নি বা শিটটি ফাঁকা রয়েছে।',
          syncedAt: new Date().toISOString(),
          counts: {
            customers: db.customers.length,
            receipts: db.receipts.length,
            employees: db.employees.length,
          },
        });
        return;
      }

      const pushResult = await pushDatabaseToSheets(db, activeUrl);
      if (!pushResult.ok) {
        res.status(502).json({
          error:
            pushResult.error ||
            'Google Sheet-এ ডাটা পাঠাতে সমস্যা হয়েছে। Web App ডিপ্লয়মেন্ট ও পারমিশন যাচাই করুন।',
        });
        return;
      }

      lastAppsScriptSchemaVersion = pushResult.schemaVersion || '1.0';
      const isOutdatedScript = lastAppsScriptSchemaVersion !== '2.0';
      res.json({
        ok: true,
        direction: 'push',
        schemaVersion: lastAppsScriptSchemaVersion,
        outdatedScript: isOutdatedScript,
        message: isOutdatedScript
          ? 'ডাটা পাঠানো হয়েছে, তবে আপনার Google Apps Script এখনো পুরোনো ভার্সন (v1)-এ আছে! PPPoE Username, TJ_Splitters ও OLT_ONUs কলাম সেভ করতে নিচের নতুন v2.0 Code.gs কপি করে Deploy → Manage deployments → Version: New version দিন।'
          : 'সকল গ্রাহক (PPPoE Username সহ), পেমেন্ট ইনভয়েস, PON/TJ/OLT ও কর্মচারী ডাটা Google Sheet-এ সফলভাবে সেভ হয়েছে।',
        syncedAt: new Date().toISOString(),
        counts: {
          customers: db.customers.length,
          receipts: db.receipts.length,
          employees: db.employees.length,
        },
      });
    }
  );

  // Discord Webhook Reminder status (never exposes raw webhook token)
  app.get('/api/discord/status', requireAuth, requirePermission('discord'), (_req, res) => {
    const resolved = getResolvedDiscordWebhook(db.discordWebhook);
    const tz = db.discordWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
    const sendHour =
      typeof db.discordWebhook?.sendHour === 'number'
        ? db.discordWebhook.sendHour
        : DEFAULT_DISCORD_SEND_HOUR;
    const sendMinute =
      typeof db.discordWebhook?.sendMinute === 'number'
        ? db.discordWebhook.sendMinute
        : DEFAULT_DISCORD_SEND_MINUTE;
    const clock = getZonedClockParts(new Date(), tz);
    const targets = getDiscordReminderTargets(
      db.customers,
      clock.isoDate,
      db.discordWebhook?.sentKeys
    );

    const expResolved = getResolvedExpiredDiscordWebhook(db.discordExpiredWebhook);
    const expTz = db.discordExpiredWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
    const expSendHour =
      typeof db.discordExpiredWebhook?.sendHour === 'number'
        ? db.discordExpiredWebhook.sendHour
        : DEFAULT_DISCORD_SEND_HOUR;
    const expSendMinute =
      typeof db.discordExpiredWebhook?.sendMinute === 'number'
        ? db.discordExpiredWebhook.sendMinute
        : DEFAULT_DISCORD_SEND_MINUTE;
    const expIntervalDays = Math.max(
      1,
      Math.min(
        30,
        Math.floor(db.discordExpiredWebhook?.intervalDays ?? DEFAULT_EXPIRED_INTERVAL_DAYS)
      )
    );
    const expClock = getZonedClockParts(new Date(), expTz);
    const expTargets = getExpiredDiscordTargets(
      db.customers,
      expClock.isoDate,
      db.discordExpiredWebhook?.sentKeys
    );

    res.json({
      configured: Boolean(resolved.url),
      maskedUrl: resolved.rawUrl ? maskDiscordWebhookUrl(resolved.rawUrl) : '',
      source: resolved.source,
      enabled: db.discordWebhook ? Boolean(db.discordWebhook.enabled) : Boolean(resolved.url),
      sendHour,
      sendMinute,
      sendTime: formatSendTimeLabel(sendHour, sendMinute),
      timezone: tz,
      lastSentDate: db.discordWebhook?.lastSentDate || null,
      lastSentAt: db.discordWebhook?.lastSentAt || null,
      lastError: db.discordWebhook?.lastError || null,
      todayDate: clock.isoDate,
      tomorrowDate: targets.tomorrowDate,
      counts: {
        tomorrowExpiring: targets.tomorrowExpiring.length,
        totalTargets: targets.totalTargets,
        alreadySentCount: targets.alreadySentCount,
        alreadySentCustIds: targets.alreadySentCustIds,
      },
      expiredChannel: {
        configured: Boolean(expResolved.url),
        maskedUrl: expResolved.rawUrl ? maskDiscordWebhookUrl(expResolved.rawUrl) : '',
        source: expResolved.source,
        enabled: db.discordExpiredWebhook
          ? Boolean(db.discordExpiredWebhook.enabled)
          : Boolean(expResolved.url),
        sendHour: expSendHour,
        sendMinute: expSendMinute,
        sendTime: formatSendTimeLabel(expSendHour, expSendMinute),
        intervalDays: expIntervalDays,
        timezone: expTz,
        lastSentDate: db.discordExpiredWebhook?.lastSentDate || null,
        lastSentAt: db.discordExpiredWebhook?.lastSentAt || null,
        lastError: db.discordExpiredWebhook?.lastError || null,
        nextSendDate: getNextIntervalSendDate(
          db.discordExpiredWebhook?.lastSentDate,
          expIntervalDays,
          expClock.isoDate
        ),
        expiredCount: expTargets.totalTargets,
        alreadySentCount: expTargets.alreadySentCount,
        alreadySentCustIds: expTargets.alreadySentCustIds,
      },
    });
  });

  // Save or update Discord Webhook URL and daily schedule (defaults to 10:00 AM Bangladesh Time)
  app.post('/api/discord/config', requireAuth, requirePermission('discord'), (req, res) => {
    const rawInputUrl = String(req.body?.webhookUrl ?? '').trim();
    const enabled = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
    const rawHour = Number(req.body?.sendHour ?? DEFAULT_DISCORD_SEND_HOUR);
    const rawMinute = Number(req.body?.sendMinute ?? DEFAULT_DISCORD_SEND_MINUTE);

    if (!Number.isInteger(rawHour) || rawHour < 0 || rawHour > 23) {
      res.status(400).json({ error: 'সঠিক ঘণ্টা (0–23) নির্বাচন করুন।' });
      return;
    }
    if (!Number.isInteger(rawMinute) || rawMinute < 0 || rawMinute > 59) {
      res.status(400).json({ error: 'সঠিক মিনিট (0–59) নির্বাচন করুন।' });
      return;
    }

    let finalUrl = db.discordWebhook?.webhookUrl || '';
    if (rawInputUrl) {
      const validated = validateDiscordWebhookUrl(rawInputUrl);
      if (!validated) {
        res.status(400).json({
          error:
            'সঠিক Discord Webhook URL দিন। URL-টি অবশ্যই https://discord.com/api/webhooks/... ফরম্যাটে হতে হবে।',
        });
        return;
      }
      finalUrl = validated.toString();
    }

    const envResolved = getResolvedDiscordWebhook(
      finalUrl
        ? {
            webhookUrl: finalUrl,
            enabled,
            sendHour: rawHour,
            sendMinute: rawMinute,
            timezone: DEFAULT_DISCORD_TIMEZONE,
          }
        : undefined
    );

    if (!envResolved.url) {
      res.status(400).json({
        error: 'অনুগ্রহ করে প্রথমে আপনার Discord Webhook URL পেস্ট করুন।',
      });
      return;
    }

    db.discordWebhook = {
      webhookUrl: finalUrl,
      enabled,
      sendHour: rawHour,
      sendMinute: rawMinute,
      timezone: DEFAULT_DISCORD_TIMEZONE,
      lastSentDate: db.discordWebhook?.lastSentDate,
      lastSentAt: db.discordWebhook?.lastSentAt,
      lastError: undefined,
      sentKeys: db.discordWebhook?.sentKeys,
    };
    saveDatabase(db);

    const timeLabel = formatSendTimeLabel(rawHour, rawMinute);
    res.json({
      ok: true,
      configured: true,
      maskedUrl: maskDiscordWebhookUrl(envResolved.rawUrl),
      source: finalUrl ? 'portal' : envResolved.source,
      enabled,
      sendHour: rawHour,
      sendMinute: rawMinute,
      sendTime: timeLabel,
      timezone: DEFAULT_DISCORD_TIMEZONE,
      message: enabled
        ? `Discord Webhook সেভ হয়েছে! প্রতিদিন সকাল ${timeLabel} (Bangladesh Time) থেকে অটো রিমাইন্ডার পাঠানো হবে।`
        : 'Discord Webhook সেভ হয়েছে (অটো শিডিউল সাময়িকভাবে বন্ধ আছে)।',
    });
  });

  // Disconnect saved portal Discord Webhook URL
  app.delete('/api/discord/config', requireAuth, requirePermission('discord'), (_req, res) => {
    delete db.discordWebhook;
    saveDatabase(db);
    const resolved = getResolvedDiscordWebhook(undefined);
    res.json({
      ok: true,
      configured: Boolean(resolved.url),
      maskedUrl: resolved.rawUrl ? maskDiscordWebhookUrl(resolved.rawUrl) : '',
      source: resolved.source,
    });
  });

  // Manually send live Due & Expiry reminder digest to Discord right now
  app.post('/api/discord/send-now', requireAuth, requirePermission('discord'), async (req, res) => {
    const resolved = getResolvedDiscordWebhook(db.discordWebhook);
    if (!resolved.url) {
      res.status(400).json({
        error: 'কোনো Discord Webhook URL সেট করা নেই। আগে Webhook URL সেভ করুন।',
      });
      return;
    }

    const isTest = Boolean(req.body?.isTest);
    const tz = db.discordWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
    const sendHour =
      typeof db.discordWebhook?.sendHour === 'number'
        ? db.discordWebhook.sendHour
        : DEFAULT_DISCORD_SEND_HOUR;
    const sendMinute =
      typeof db.discordWebhook?.sendMinute === 'number'
        ? db.discordWebhook.sendMinute
        : DEFAULT_DISCORD_SEND_MINUTE;
    const clock = getZonedClockParts(new Date(), tz);

    const result = await sendDiscordReminderDigest(resolved.url, db.customers, clock.isoDate, {
      isTest,
      sendTimeLabel: formatSendTimeLabel(sendHour, sendMinute),
      sentKeys: isTest ? undefined : db.discordWebhook?.sentKeys,
    });

    if (!result.ok) {
      if (db.discordWebhook) {
        db.discordWebhook.lastError = result.error;
        saveDatabase(db);
      }
      res.status(502).json({
        error: result.error || 'Discord-এ মেসেজ পাঠানো যায়নি। Webhook URL যাচাই করুন।',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    if (!isTest && result.sentMessages > 0 && result.sentCustomers.length > 0) {
      if (!db.discordWebhook) {
        db.discordWebhook = {
          webhookUrl: '',
          enabled: true,
          sendHour,
          sendMinute,
          timezone: tz,
        };
      }
      db.discordWebhook.sentKeys = recordCustomersSentToDiscord(
        db.discordWebhook.sentKeys,
        result.sentCustomers,
        nowIso
      );
      db.discordWebhook.lastSentAt = nowIso;
      db.discordWebhook.lastError = undefined;
      saveDatabase(db);
    } else if (db.discordWebhook && result.sentMessages > 0) {
      db.discordWebhook.lastSentAt = nowIso;
      db.discordWebhook.lastError = undefined;
      saveDatabase(db);
    }

    res.json({
      ok: true,
      sentMessages: result.sentMessages,
      customerCount: result.customerCount,
      skippedAlreadySent: result.alreadySentCount,
      sentAt: nowIso,
      message:
        result.customerCount > 0
          ? `Discord-এ আগামীকাল মেয়াদ শেষ হতে যাওয়া ${result.customerCount} জন নতুন গ্রাহকের রিমাইন্ডার পাঠানো হয়েছে!${
              result.alreadySentCount > 0
                ? ` (ইতিমধ্যে পাঠানো ${result.alreadySentCount} জন বাদ দেওয়া হয়েছে)`
                : ''
            }`
          : !isTest && result.alreadySentCount > 0
            ? `আগামীকালের সব গ্রাহক (${result.alreadySentCount} জন) ইতিমধ্যেই Discord-এ পাঠানো হয়ে গেছে — একই ডাটা ২য় বার পাঠানো হয়নি।`
            : 'আগামীকাল মেয়াদ শেষ হওয়ার মতো কোনো গ্রাহক নেই — টেস্ট কনফার্মেশন Discord-এ পাঠানো হয়েছে!',
    });
  });

  // Channel 2: Save or update Dedicated Expired Users List Discord Webhook (default every 3 days at 10:00 AM BD Time)
  app.post('/api/discord/expired/config', requireAuth, requirePermission('discord'), (req, res) => {
    const rawInputUrl = String(req.body?.webhookUrl ?? '').trim();
    const enabled = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
    const rawHour = Number(req.body?.sendHour ?? DEFAULT_DISCORD_SEND_HOUR);
    const rawMinute = Number(req.body?.sendMinute ?? DEFAULT_DISCORD_SEND_MINUTE);
    const rawInterval = Number(req.body?.intervalDays ?? DEFAULT_EXPIRED_INTERVAL_DAYS);

    if (!Number.isInteger(rawHour) || rawHour < 0 || rawHour > 23) {
      res.status(400).json({ error: 'সঠিক ঘণ্টা (0–23) নির্বাচন করুন।' });
      return;
    }
    if (!Number.isInteger(rawMinute) || rawMinute < 0 || rawMinute > 59) {
      res.status(400).json({ error: 'সঠিক মিনিট (0–59) নির্বাচন করুন।' });
      return;
    }
    if (!Number.isInteger(rawInterval) || rawInterval < 1 || rawInterval > 30) {
      res.status(400).json({ error: 'সঠিক ব্যবধান (১ থেকে ৩০ দিন) নির্বাচন করুন।' });
      return;
    }

    let finalUrl = db.discordExpiredWebhook?.webhookUrl || '';
    if (rawInputUrl) {
      const validated = validateDiscordWebhookUrl(rawInputUrl);
      if (!validated) {
        res.status(400).json({
          error:
            'সঠিক Discord Webhook URL দিন। URL-টি অবশ্যই https://discord.com/api/webhooks/... ফরম্যাটে হতে হবে।',
        });
        return;
      }
      finalUrl = validated.toString();
    }

    const envResolved = getResolvedExpiredDiscordWebhook(
      finalUrl
        ? {
            webhookUrl: finalUrl,
            enabled,
            sendHour: rawHour,
            sendMinute: rawMinute,
            intervalDays: rawInterval,
            timezone: DEFAULT_DISCORD_TIMEZONE,
          }
        : undefined
    );

    if (!envResolved.url) {
      res.status(400).json({
        error: 'অনুগ্রহ করে প্রথমে Expired List চ্যানেলের Discord Webhook URL পেস্ট করুন।',
      });
      return;
    }

    db.discordExpiredWebhook = {
      webhookUrl: finalUrl,
      enabled,
      sendHour: rawHour,
      sendMinute: rawMinute,
      intervalDays: rawInterval,
      timezone: DEFAULT_DISCORD_TIMEZONE,
      lastSentDate: db.discordExpiredWebhook?.lastSentDate,
      lastSentAt: db.discordExpiredWebhook?.lastSentAt,
      lastError: undefined,
      sentKeys: db.discordExpiredWebhook?.sentKeys,
    };
    saveDatabase(db);

    const timeLabel = formatSendTimeLabel(rawHour, rawMinute);
    const clock = getZonedClockParts(new Date(), DEFAULT_DISCORD_TIMEZONE);
    const nextSendDate = getNextIntervalSendDate(
      db.discordExpiredWebhook.lastSentDate,
      rawInterval,
      clock.isoDate
    );

    res.json({
      ok: true,
      configured: true,
      maskedUrl: maskDiscordWebhookUrl(envResolved.rawUrl),
      source: finalUrl ? 'portal' : envResolved.source,
      enabled,
      sendHour: rawHour,
      sendMinute: rawMinute,
      sendTime: timeLabel,
      intervalDays: rawInterval,
      timezone: DEFAULT_DISCORD_TIMEZONE,
      nextSendDate,
      message: enabled
        ? `Expired List Webhook সেভ হয়েছে! আজ থেকে প্রতি ${rawInterval} দিন পর পর সকাল ${timeLabel} (Bangladesh Time)-এ সকল মেয়াদোত্তীর্ণ তালিকা পাঠানো হবে।`
        : 'Expired List Webhook সেভ হয়েছে (অটো শিডিউল সাময়িকভাবে বন্ধ আছে)।',
    });
  });

  // Channel 2: Disconnect saved portal Expired List Discord Webhook
  app.delete(
    '/api/discord/expired/config',
    requireAuth,
    requirePermission('discord'),
    (_req, res) => {
      delete db.discordExpiredWebhook;
      saveDatabase(db);
      const resolved = getResolvedExpiredDiscordWebhook(undefined);
      res.json({
        ok: true,
        configured: Boolean(resolved.url),
        maskedUrl: resolved.rawUrl ? maskDiscordWebhookUrl(resolved.rawUrl) : '',
        source: resolved.source,
      });
    }
  );

  // Channel 2: Manually send All-Expired / Off-line customer list to Discord right now
  app.post(
    '/api/discord/expired/send-now',
    requireAuth,
    requirePermission('discord'),
    async (req, res) => {
      const resolved = getResolvedExpiredDiscordWebhook(db.discordExpiredWebhook);
      if (!resolved.url) {
        res.status(400).json({
          error: 'Expired List-এর কোনো Discord Webhook URL সেট করা নেই। আগে Webhook URL সেভ করুন।',
        });
        return;
      }

      const isTest = Boolean(req.body?.isTest);
      const tz = db.discordExpiredWebhook?.timezone || DEFAULT_DISCORD_TIMEZONE;
      const sendHour =
        typeof db.discordExpiredWebhook?.sendHour === 'number'
          ? db.discordExpiredWebhook.sendHour
          : DEFAULT_DISCORD_SEND_HOUR;
      const sendMinute =
        typeof db.discordExpiredWebhook?.sendMinute === 'number'
          ? db.discordExpiredWebhook.sendMinute
          : DEFAULT_DISCORD_SEND_MINUTE;
      const intervalDays = Math.max(
        1,
        Math.min(
          30,
          Math.floor(db.discordExpiredWebhook?.intervalDays ?? DEFAULT_EXPIRED_INTERVAL_DAYS)
        )
      );
      const clock = getZonedClockParts(new Date(), tz);

      const result = await sendExpiredDiscordReminderDigest(
        resolved.url,
        db.customers,
        clock.isoDate,
        {
          isTest,
          sendTimeLabel: formatSendTimeLabel(sendHour, sendMinute),
          intervalDays,
          sentKeys: isTest ? undefined : db.discordExpiredWebhook?.sentKeys,
        }
      );

      if (!result.ok) {
        if (db.discordExpiredWebhook) {
          db.discordExpiredWebhook.lastError = result.error;
          saveDatabase(db);
        }
        res.status(502).json({
          error: result.error || 'Expired List Discord-এ পাঠানো যায়নি। Webhook URL যাচাই করুন।',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      if (!isTest && result.sentMessages > 0 && result.sentCustomers.length > 0) {
        if (!db.discordExpiredWebhook) {
          db.discordExpiredWebhook = {
            webhookUrl: '',
            enabled: true,
            sendHour,
            sendMinute,
            intervalDays,
            timezone: tz,
          };
        }
        db.discordExpiredWebhook.sentKeys = recordCustomersSentToDiscord(
          db.discordExpiredWebhook.sentKeys,
          result.sentCustomers,
          nowIso
        );
        db.discordExpiredWebhook.lastSentAt = nowIso;
        db.discordExpiredWebhook.lastSentDate = clock.isoDate;
        db.discordExpiredWebhook.lastError = undefined;
        saveDatabase(db);
      } else if (db.discordExpiredWebhook && result.sentMessages > 0) {
        db.discordExpiredWebhook.lastSentAt = nowIso;
        db.discordExpiredWebhook.lastError = undefined;
        saveDatabase(db);
      }

      const nextSendDate = getNextIntervalSendDate(
        db.discordExpiredWebhook?.lastSentDate,
        intervalDays,
        clock.isoDate
      );

      res.json({
        ok: true,
        sentMessages: result.sentMessages,
        customerCount: result.customerCount,
        skippedAlreadySent: result.alreadySentCount,
        sentAt: nowIso,
        lastSentDate: db.discordExpiredWebhook?.lastSentDate || null,
        nextSendDate,
        message:
          result.customerCount > 0
            ? `Expired List চ্যানেলে ${result.customerCount} জন নতুন মেয়াদোত্তীর্ণ গ্রাহকের তালিকা (${result.sentMessages}টি মেসেজ) পাঠানো হয়েছে!${
                result.alreadySentCount > 0
                  ? ` (ইতিমধ্যে পাঠানো ${result.alreadySentCount} জন বাদ দেওয়া হয়েছে)`
                  : ''
              }`
            : !isTest && result.alreadySentCount > 0
              ? `সব মেয়াদোত্তীর্ণ গ্রাহক (${result.alreadySentCount} জন) ইতিমধ্যেই Discord-এ পাঠানো হয়ে গেছে — একই ডাটা ২য় বার পাঠানো হয়নি।`
              : 'বর্তমানে কোনো মেয়াদোত্তীর্ণ গ্রাহক নেই — টেস্ট কনফার্মেশন Discord-এ পাঠানো হয়েছে!',
      });
    }
  );

  // Customers CRUD
  app.post(
    '/api/customers',
    requireAuth,
    requirePermission('customers'),
    async (req: AuthedRequest, res) => {
      const custId = String(req.body?.custId ?? '').trim().slice(0, 40);
      const name = String(req.body?.name ?? '').trim().slice(0, 100);
      const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
      const packageName = String(req.body?.packageName ?? '30 Mbps').trim().slice(0, 60);
      const netBill = Math.max(0, Math.round(Number(req.body?.netBill ?? 0)));
      const balance = Math.round(Number(req.body?.balance ?? 0));
      const rawExpDate = String(req.body?.expDate ?? getLocalISODate()).trim();
      const expDate = parseFlexibleDate(rawExpDate) || rawExpDate;
      const rawPonId = String(req.body?.ponId ?? '').trim().slice(0, 60);
      const validPonId =
        rawPonId && (db.pons || []).some((p) => p.id === rawPonId) ? rawPonId : undefined;
      const area = String(req.body?.area ?? '').trim().slice(0, 80);
      const tjNumber = String(req.body?.tjNumber ?? '').trim().slice(0, 40);
      const rawOltToTj = req.body?.oltToTjMeters;
      const parsedOltToTj =
        rawOltToTj !== undefined && rawOltToTj !== null && rawOltToTj !== ''
          ? Number(rawOltToTj)
          : Number.NaN;
      const oltToTjMeters =
        Number.isFinite(parsedOltToTj) && parsedOltToTj >= 0 ? Math.round(parsedOltToTj) : undefined;
      const rawTjDist = req.body?.tjDistanceMeters;
      const parsedTjDist =
        rawTjDist !== undefined && rawTjDist !== null && rawTjDist !== ''
          ? Number(rawTjDist)
          : Number.NaN;
      const tjDistanceMeters =
        Number.isFinite(parsedTjDist) && parsedTjDist >= 0 ? Math.round(parsedTjDist) : undefined;
      const pppoeUsername = String(req.body?.pppoeUsername ?? '').trim().slice(0, 80);
      const rawOnuMac = String(req.body?.onuMac ?? '').trim().slice(0, 40);
      const onuMac = rawOnuMac ? normalizeMacAddress(rawOnuMac) : '';

      if (!custId || !name || mobile.length < 10) {
        res.status(400).json({ error: 'Cust ID, Name, and valid Mobile number are required.' });
        return;
      }
      if (db.customers.some((c) => c.custId.toLowerCase() === custId.toLowerCase())) {
        res.status(409).json({ error: `Customer ID ${custId} already exists.` });
        return;
      }

      const today = getLocalISODate();
      const status =
        req.body?.status === 'Disabled' ? 'Disabled' : expDate < today ? 'Expired' : 'Active';
      const rawLastPay = String(req.body?.lastPaymentDate ?? '').trim();
      const lastPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLastPay) ? rawLastPay : undefined;
      const newConnectionUntil =
        req.body?.isNewConnection === false
          ? undefined
          : addDaysToISO(today, DEFAULT_NEW_CONNECTION_DAYS);

      const customer: Customer = {
        id: `cust-${crypto.randomUUID().slice(0, 8)}`,
        custId,
        name,
        mobile,
        packageName,
        netBill,
        balance,
        expDate,
        status,
        ...(validPonId ? { ponId: validPonId } : {}),
        area,
        ...(tjNumber ? { tjNumber } : {}),
        ...(oltToTjMeters !== undefined ? { oltToTjMeters } : {}),
        ...(tjDistanceMeters !== undefined ? { tjDistanceMeters } : {}),
        ...(pppoeUsername ? { pppoeUsername } : {}),
        ...(onuMac ? { onuMac } : {}),
        ...(lastPaymentDate ? { lastPaymentDate } : {}),
        ...(newConnectionUntil ? { newConnectionUntil } : {}),
        updatedAt: new Date().toISOString(),
      };

      db.customers.unshift(customer);
      if ((db.mikrotikSessions || []).length > 0) {
        syncCustomerStatusesFromMikrotik([customer], db.mikrotikSessions || [], today);
      }
      if ((db.oltOnus || []).length > 0 || (db.mikrotikSessions || []).length > 0) {
        applyLiveOltMikrotikCorrelation();
      }
      await persistDatabase(db);
      res.status(201).json({ customer });
    }
  );

  app.put(
    '/api/customers/:id',
    requireAuth,
    requirePermission('customers'),
    async (req: AuthedRequest, res) => {
      const target = db.customers.find((c) => c.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }

      const custId = String(req.body?.custId ?? target.custId).trim().slice(0, 40);
      const name = String(req.body?.name ?? target.name).trim().slice(0, 100);
      const mobile = normalizeMobile(String(req.body?.mobile ?? target.mobile));
      const packageName = String(req.body?.packageName ?? target.packageName).trim().slice(0, 60);
      const netBill = Math.max(0, Math.round(Number(req.body?.netBill ?? target.netBill)));
      const balance = Math.round(Number(req.body?.balance ?? target.balance));
      const rawExpDate = String(req.body?.expDate ?? target.expDate).trim();
      const expDate = parseFlexibleDate(rawExpDate) || rawExpDate;
      const hasPonField = req.body?.ponId !== undefined;
      const rawPonId = hasPonField ? String(req.body.ponId ?? '').trim().slice(0, 60) : target.ponId || '';
      const validPonId =
        rawPonId && (db.pons || []).some((p) => p.id === rawPonId) ? rawPonId : undefined;
      const area = String(req.body?.area ?? target.area ?? '').trim().slice(0, 80);
      const hasTjField = req.body?.tjNumber !== undefined;
      const tjNumber = hasTjField ? String(req.body.tjNumber ?? '').trim().slice(0, 40) : target.tjNumber || '';
      const hasOltToTjField = req.body?.oltToTjMeters !== undefined;
      const parsedOltToTj =
        hasOltToTjField && req.body.oltToTjMeters !== null && req.body.oltToTjMeters !== ''
          ? Number(req.body.oltToTjMeters)
          : Number.NaN;
      const oltToTjMeters = hasOltToTjField
        ? Number.isFinite(parsedOltToTj) && parsedOltToTj >= 0
          ? Math.round(parsedOltToTj)
          : undefined
        : target.oltToTjMeters;
      const hasTjDistField = req.body?.tjDistanceMeters !== undefined;
      const parsedTjDist =
        hasTjDistField && req.body.tjDistanceMeters !== null && req.body.tjDistanceMeters !== ''
          ? Number(req.body.tjDistanceMeters)
          : Number.NaN;
      const tjDistanceMeters = hasTjDistField
        ? Number.isFinite(parsedTjDist) && parsedTjDist >= 0
          ? Math.round(parsedTjDist)
          : undefined
        : target.tjDistanceMeters;
      const hasPppoeField = req.body?.pppoeUsername !== undefined;
      const pppoeUsername = hasPppoeField
        ? String(req.body.pppoeUsername ?? '').trim().slice(0, 80)
        : target.pppoeUsername || '';
      const hasOnuMacField = req.body?.onuMac !== undefined;
      const rawOnuMac = hasOnuMacField
        ? String(req.body.onuMac ?? '').trim().slice(0, 40)
        : target.onuMac || '';
      const onuMac = rawOnuMac ? normalizeMacAddress(rawOnuMac) : '';

      if (!custId || !name || mobile.length < 10) {
        res.status(400).json({ error: 'Cust ID, Name, and valid Mobile number are required.' });
        return;
      }
      if (
        db.customers.some(
          (c) => c.id !== target.id && c.custId.toLowerCase() === custId.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `Customer ID ${custId} is already in use.` });
        return;
      }

      const today = getLocalISODate();
      const prevBalance = target.balance;
      const prevExpDate = target.expDate;
      const nextStatus =
        req.body?.status === 'Disabled' ? 'Disabled' : expDate < today ? 'Expired' : 'Active';

      target.custId = custId;
      target.name = name;
      target.mobile = mobile;
      target.packageName = packageName;
      target.netBill = netBill;
      target.balance = balance;
      target.expDate = expDate;
      if (validPonId) {
        target.ponId = validPonId;
      } else if (hasPonField) {
        delete target.ponId;
      }
      target.area = area;
      if (tjNumber) {
        target.tjNumber = tjNumber;
      } else if (hasTjField) {
        delete target.tjNumber;
      }
      if (oltToTjMeters !== undefined) {
        target.oltToTjMeters = oltToTjMeters;
      } else if (hasOltToTjField) {
        delete target.oltToTjMeters;
      }
      if (tjDistanceMeters !== undefined) {
        target.tjDistanceMeters = tjDistanceMeters;
      } else if (hasTjDistField) {
        delete target.tjDistanceMeters;
      }
      if (pppoeUsername) {
        target.pppoeUsername = pppoeUsername;
      } else if (hasPppoeField) {
        delete target.pppoeUsername;
      }
      if (onuMac) {
        target.onuMac = onuMac;
      } else if (hasOnuMacField) {
        delete target.onuMac;
      }
      target.status = nextStatus;

      const rawLastPay = req.body?.lastPaymentDate;
      if (rawLastPay !== undefined) {
        const cleanedPay = String(rawLastPay ?? '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanedPay)) {
          target.lastPaymentDate = cleanedPay;
        } else if (cleanedPay === '') {
          delete target.lastPaymentDate;
        }
      } else if (
        nextStatus !== 'Disabled' &&
        ((prevBalance < 0 && balance >= 0) || (balance >= 0 && expDate > prevExpDate))
      ) {
        target.lastPaymentDate = inferPaymentDateFromUpload({
          expDate,
          referenceDate: today,
          expExtended: expDate > prevExpDate,
        });
      }

      if (req.body?.isNewConnection === false) {
        delete target.newConnectionUntil;
      } else if (req.body?.isNewConnection === true) {
        if (!target.newConnectionUntil || target.newConnectionUntil < today) {
          target.newConnectionUntil = addDaysToISO(today, DEFAULT_NEW_CONNECTION_DAYS);
        }
      }

      target.updatedAt = new Date().toISOString();
      if ((db.mikrotikSessions || []).length > 0) {
        syncCustomerStatusesFromMikrotik([target], db.mikrotikSessions || [], today);
      }
      if ((db.oltOnus || []).length > 0 || (db.mikrotikSessions || []).length > 0) {
        applyLiveOltMikrotikCorrelation();
      }

      await persistDatabase(db);
      res.json({ customer: target });
    }
  );

  app.delete(
    '/api/customers/:id',
    requireAuth,
    requirePermission('customers'),
    async (req: AuthedRequest, res) => {
      const idx = db.customers.findIndex((c) => c.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      db.customers.splice(idx, 1);
      await persistDatabase(db);
      res.json({ ok: true });
    }
  );

  // PON & Area Group Management
  app.post(
    '/api/pons',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const name = String(req.body?.name ?? '').trim().slice(0, 60);
      const description = String(req.body?.description ?? '').trim().slice(0, 120);
      if (!name) {
        res.status(400).json({ error: 'PON name is required (e.g. PON-5).' });
        return;
      }
      const pons = db.pons || (db.pons = []);
      if (pons.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) {
        res.status(409).json({ error: `PON "${name}" already exists.` });
        return;
      }
      const pon: PonGroup = {
        id: `pon-${crypto.randomUUID().slice(0, 8)}`,
        name,
        ...(description ? { description } : {}),
        createdAt: new Date().toISOString(),
      };
      pons.push(pon);
      await persistDatabase(db);
      res.status(201).json({ pon });
    }
  );

  app.put(
    '/api/pons/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const pons = db.pons || (db.pons = []);
      const target = pons.find((p) => p.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'PON not found.' });
        return;
      }
      const name = String(req.body?.name ?? target.name).trim().slice(0, 60);
      const description =
        req.body?.description !== undefined
          ? String(req.body.description ?? '').trim().slice(0, 120)
          : target.description || '';
      if (!name) {
        res.status(400).json({ error: 'PON name cannot be empty.' });
        return;
      }
      if (
        pons.some((p) => p.id !== target.id && p.name.trim().toLowerCase() === name.toLowerCase())
      ) {
        res.status(409).json({ error: `PON "${name}" already exists.` });
        return;
      }
      target.name = name;
      if (description) {
        target.description = description;
      } else {
        delete target.description;
      }
      await persistDatabase(db);
      res.json({ pon: target });
    }
  );

  app.delete(
    '/api/pons/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const pons = db.pons || (db.pons = []);
      const idx = pons.findIndex((p) => p.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'PON not found.' });
        return;
      }
      const removedPon = pons[idx];
      pons.splice(idx, 1);

      // Remove areas & TJs under this PON and clear ponId on customers assigned to it
      db.areas = (db.areas || []).filter((a) => a.ponId !== removedPon.id);
      db.tjBoxes = (db.tjBoxes || []).filter((t) => t.ponId !== removedPon.id);
      for (const c of db.customers) {
        if (c.ponId === removedPon.id) {
          delete c.ponId;
        }
      }
      await persistDatabase(db);
      res.json({
        ok: true,
        areas: db.areas,
        tjBoxes: db.tjBoxes,
        customers: db.customers,
      });
    }
  );

  app.post(
    '/api/areas',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const ponId = String(req.body?.ponId ?? '').trim();
      const name = String(req.body?.name ?? '').trim().slice(0, 80);
      const pons = db.pons || [];
      if (!ponId || !pons.some((p) => p.id === ponId)) {
        res.status(400).json({ error: 'Please select a valid PON first.' });
        return;
      }
      if (!name) {
        res.status(400).json({ error: 'Area name is required.' });
        return;
      }
      const areas = db.areas || (db.areas = []);
      if (
        areas.some(
          (a) => a.ponId === ponId && a.name.trim().toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `Area "${name}" already exists in this PON.` });
        return;
      }
      const area: PonArea = {
        id: `area-${crypto.randomUUID().slice(0, 8)}`,
        ponId,
        name,
        createdAt: new Date().toISOString(),
      };
      areas.push(area);
      await persistDatabase(db);
      res.status(201).json({ area });
    }
  );

  app.put(
    '/api/areas/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const areas = db.areas || (db.areas = []);
      const target = areas.find((a) => a.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Area not found.' });
        return;
      }
      const ponId = String(req.body?.ponId ?? target.ponId).trim();
      const name = String(req.body?.name ?? target.name).trim().slice(0, 80);
      if (!ponId || !(db.pons || []).some((p) => p.id === ponId)) {
        res.status(400).json({ error: 'Please select a valid PON.' });
        return;
      }
      if (!name) {
        res.status(400).json({ error: 'Area name cannot be empty.' });
        return;
      }
      if (
        areas.some(
          (a) =>
            a.id !== target.id &&
            a.ponId === ponId &&
            a.name.trim().toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `Area "${name}" already exists in this PON.` });
        return;
      }

      const oldPonId = target.ponId;
      const oldNameLower = target.name.trim().toLowerCase();
      target.ponId = ponId;
      target.name = name;

      let customersUpdated = false;
      for (const c of db.customers) {
        const cAreaLower = String(c.area || '').trim().toLowerCase();
        if (cAreaLower === oldNameLower && (!c.ponId || c.ponId === oldPonId)) {
          c.ponId = ponId;
          c.area = name;
          customersUpdated = true;
        }
      }

      await persistDatabase(db);
      res.json({ area: target, ...(customersUpdated ? { customers: db.customers } : {}) });
    }
  );

  app.delete(
    '/api/areas/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const areas = db.areas || (db.areas = []);
      const idx = areas.findIndex((a) => a.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Area not found.' });
        return;
      }
      const removed = areas[idx];
      areas.splice(idx, 1);

      const removedNameLower = removed.name.trim().toLowerCase();
      for (const c of db.customers) {
        if (
          c.ponId === removed.ponId &&
          String(c.area || '').trim().toLowerCase() === removedNameLower
        ) {
          c.area = '';
        }
      }

      await persistDatabase(db);
      res.json({ ok: true, customers: db.customers });
    }
  );

  // TJ Boxes nested inside PONs
  app.post(
    '/api/tjs',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const ponId = String(req.body?.ponId ?? '').trim();
      const rawName = String(req.body?.name ?? '').trim().slice(0, 40);
      const formattedName = formatTjLabel(rawName);
      const area = String(req.body?.area ?? '').trim().slice(0, 80);
      const rawParentTjId = String(req.body?.parentTjId ?? '').trim();
      const splitterRatio = String(req.body?.splitterRatio ?? '').trim().slice(0, 16);
      const rawOltDist = req.body?.oltToTjMeters;
      const parsedOltDist =
        rawOltDist !== undefined && rawOltDist !== null && rawOltDist !== ''
          ? Number(rawOltDist)
          : Number.NaN;
      const oltToTjMeters =
        Number.isFinite(parsedOltDist) && parsedOltDist >= 0 ? Math.round(parsedOltDist) : undefined;
      const rawMeasPower = req.body?.measuredPowerDbm;
      const parsedMeasPower =
        rawMeasPower !== undefined && rawMeasPower !== null && rawMeasPower !== ''
          ? Number(rawMeasPower)
          : Number.NaN;
      const measuredPowerDbm =
        Number.isFinite(parsedMeasPower) && parsedMeasPower >= -60 && parsedMeasPower <= 15
          ? Number(parsedMeasPower.toFixed(2))
          : undefined;

      if (!ponId || !(db.pons || []).some((p) => p.id === ponId)) {
        res.status(400).json({ error: 'Please select a valid PON first.' });
        return;
      }
      if (!formattedName) {
        res.status(400).json({ error: 'TJ Box name/number is required (e.g. TJ-01).' });
        return;
      }
      const tjBoxes = db.tjBoxes || (db.tjBoxes = []);
      if (
        tjBoxes.some(
          (t) => t.ponId === ponId && t.name.trim().toLowerCase() === formattedName.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `${formattedName} already exists inside this PON.` });
        return;
      }
      const validParentTj = rawParentTjId
        ? tjBoxes.find((t) => t.id === rawParentTjId && t.ponId === ponId)
        : undefined;
      if (rawParentTjId && !validParentTj) {
        res.status(400).json({ error: 'Selected parent TJ/Splitter must belong to the same PON.' });
        return;
      }

      const tjBox: PonTjBox = {
        id: `tj-${crypto.randomUUID().slice(0, 8)}`,
        ponId,
        name: formattedName,
        ...(area ? { area } : {}),
        ...(validParentTj ? { parentTjId: validParentTj.id } : {}),
        ...(splitterRatio ? { splitterRatio } : {}),
        ...(oltToTjMeters !== undefined ? { oltToTjMeters } : {}),
        ...(measuredPowerDbm !== undefined ? { measuredPowerDbm } : {}),
        createdAt: new Date().toISOString(),
      };
      tjBoxes.push(tjBox);
      await persistDatabase(db);
      res.status(201).json({ tjBox });
    }
  );

  app.put(
    '/api/tjs/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const tjBoxes = db.tjBoxes || (db.tjBoxes = []);
      const target = tjBoxes.find((t) => t.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'TJ Box not found.' });
        return;
      }

      const ponId = String(req.body?.ponId ?? target.ponId).trim();
      const rawName = String(req.body?.name ?? target.name).trim().slice(0, 40);
      const formattedName = formatTjLabel(rawName);
      const area =
        req.body?.area !== undefined
          ? String(req.body.area ?? '').trim().slice(0, 80)
          : target.area || '';
      const hasParentTjId = req.body?.parentTjId !== undefined;
      const requestedParentTjId = hasParentTjId
        ? String(req.body.parentTjId ?? '').trim()
        : target.parentTjId || '';
      const hasSplitterRatio = req.body?.splitterRatio !== undefined;
      const splitterRatio = hasSplitterRatio
        ? String(req.body.splitterRatio ?? '').trim().slice(0, 16)
        : target.splitterRatio || '';
      const hasOltDist = req.body?.oltToTjMeters !== undefined;
      const parsedOltDist =
        hasOltDist && req.body.oltToTjMeters !== null && req.body.oltToTjMeters !== ''
          ? Number(req.body.oltToTjMeters)
          : Number.NaN;
      const oltToTjMeters = hasOltDist
        ? Number.isFinite(parsedOltDist) && parsedOltDist >= 0
          ? Math.round(parsedOltDist)
          : undefined
        : target.oltToTjMeters;
      const hasMeasPower = req.body?.measuredPowerDbm !== undefined;
      const parsedMeasPower =
        hasMeasPower && req.body.measuredPowerDbm !== null && req.body.measuredPowerDbm !== ''
          ? Number(req.body.measuredPowerDbm)
          : Number.NaN;
      const measuredPowerDbm = hasMeasPower
        ? Number.isFinite(parsedMeasPower) && parsedMeasPower >= -60 && parsedMeasPower <= 15
          ? Number(parsedMeasPower.toFixed(2))
          : undefined
        : target.measuredPowerDbm;

      if (!ponId || !(db.pons || []).some((p) => p.id === ponId)) {
        res.status(400).json({ error: 'Please select a valid PON.' });
        return;
      }
      if (!formattedName) {
        res.status(400).json({ error: 'TJ Box name cannot be empty.' });
        return;
      }
      if (
        tjBoxes.some(
          (t) =>
            t.id !== target.id &&
            t.ponId === ponId &&
            t.name.trim().toLowerCase() === formattedName.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `${formattedName} already exists inside this PON.` });
        return;
      }
      if (requestedParentTjId) {
        if (requestedParentTjId === target.id) {
          res.status(400).json({ error: 'A TJ/Splitter cannot be its own parent.' });
          return;
        }
        const parentTj = tjBoxes.find(
          (t) => t.id === requestedParentTjId && t.ponId === ponId
        );
        if (!parentTj) {
          res.status(400).json({ error: 'Parent TJ/Splitter must exist in the same PON.' });
          return;
        }
        // Prevent cycles up the parentTjId chain
        const seenAncestors = new Set<string>([target.id]);
        let cursor: PonTjBox | undefined = parentTj;
        while (cursor) {
          if (seenAncestors.has(cursor.id)) {
            res.status(400).json({ error: 'Circular parent TJ/Splitter reference is not allowed.' });
            return;
          }
          seenAncestors.add(cursor.id);
          cursor = cursor.parentTjId ? tjBoxes.find((t) => t.id === cursor?.parentTjId) : undefined;
        }
      }

      const oldPonId = target.ponId;
      const oldTjLower = target.name.trim().toLowerCase();
      target.ponId = ponId;
      target.name = formattedName;
      if (area) target.area = area;
      else delete target.area;
      if (requestedParentTjId) target.parentTjId = requestedParentTjId;
      else delete target.parentTjId;
      if (splitterRatio) target.splitterRatio = splitterRatio;
      else delete target.splitterRatio;
      if (oltToTjMeters !== undefined) target.oltToTjMeters = oltToTjMeters;
      else delete target.oltToTjMeters;
      if (measuredPowerDbm !== undefined) target.measuredPowerDbm = measuredPowerDbm;
      else delete target.measuredPowerDbm;

      // Sync linked customers who belonged to old (ponId, tjNumber)
      let customersUpdated = false;
      for (const c of db.customers) {
        const custTj = formatTjLabel(c.tjNumber)?.toLowerCase() || '';
        if (custTj === oldTjLower && (!c.ponId || c.ponId === oldPonId)) {
          c.ponId = ponId;
          c.tjNumber = formattedName;
          if (area) c.area = area;
          if (oltToTjMeters !== undefined) c.oltToTjMeters = oltToTjMeters;
          else if (hasOltDist) delete c.oltToTjMeters;
          customersUpdated = true;
        }
      }

      await persistDatabase(db);
      res.json({ tjBox: target, ...(customersUpdated ? { customers: db.customers } : {}) });
    }
  );

  app.delete(
    '/api/tjs/:id',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const tjBoxes = db.tjBoxes || (db.tjBoxes = []);
      const idx = tjBoxes.findIndex((t) => t.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'TJ Box not found.' });
        return;
      }
      const removed = tjBoxes[idx];
      tjBoxes.splice(idx, 1);
      for (const child of tjBoxes) {
        if (child.parentTjId === removed.id) {
          if (removed.parentTjId) child.parentTjId = removed.parentTjId;
          else delete child.parentTjId;
        }
      }

      const removedLower = removed.name.trim().toLowerCase();
      for (const c of db.customers) {
        const custTj = formatTjLabel(c.tjNumber)?.toLowerCase() || '';
        if (c.ponId === removed.ponId && custTj === removedLower) {
          delete c.tjNumber;
        }
      }

      await persistDatabase(db);
      res.json({ ok: true, customers: db.customers });
    }
  );

  app.post(
    '/api/pon/assign-customers',
    requireAuth,
    requirePermission('pon'),
    async (req: AuthedRequest, res) => {
      const customerIds = Array.isArray(req.body?.customerIds)
        ? req.body.customerIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
        : [];
      const ponId = String(req.body?.ponId ?? '').trim();
      const hasArea = req.body?.area !== undefined;
      const areaName = hasArea ? String(req.body.area ?? '').trim().slice(0, 80) : undefined;
      const hasTj = req.body?.tjNumber !== undefined;
      const tjNumber = hasTj ? String(req.body.tjNumber ?? '').trim().slice(0, 40) : undefined;
      const hasOltToTj = req.body?.oltToTjMeters !== undefined;
      const parsedOltToTj =
        hasOltToTj && req.body.oltToTjMeters !== null && req.body.oltToTjMeters !== ''
          ? Number(req.body.oltToTjMeters)
          : Number.NaN;
      const oltToTjMeters =
        hasOltToTj && Number.isFinite(parsedOltToTj) && parsedOltToTj >= 0
          ? Math.round(parsedOltToTj)
          : undefined;
      const hasTjDist = req.body?.tjDistanceMeters !== undefined;
      const parsedTjDist =
        hasTjDist && req.body.tjDistanceMeters !== null && req.body.tjDistanceMeters !== ''
          ? Number(req.body.tjDistanceMeters)
          : Number.NaN;
      const tjDistanceMeters =
        hasTjDist && Number.isFinite(parsedTjDist) && parsedTjDist >= 0
          ? Math.round(parsedTjDist)
          : undefined;

      if (customerIds.length === 0) {
        res.status(400).json({ error: 'Please select at least one customer to assign.' });
        return;
      }
      if (ponId && !(db.pons || []).some((p) => p.id === ponId)) {
        res.status(400).json({ error: 'Selected PON not found.' });
        return;
      }

      const idSet = new Set(customerIds);
      const nowIso = new Date().toISOString();
      let updatedCount = 0;

      for (const c of db.customers) {
        if (!idSet.has(c.id)) continue;
        if (ponId) {
          c.ponId = ponId;
        } else {
          delete c.ponId;
        }
        if (hasArea) {
          c.area = areaName || '';
        }
        if (hasTj) {
          if (tjNumber) {
            c.tjNumber = tjNumber;
          } else {
            delete c.tjNumber;
          }
        }
        if (hasOltToTj) {
          if (oltToTjMeters !== undefined) {
            c.oltToTjMeters = oltToTjMeters;
          } else {
            delete c.oltToTjMeters;
          }
        }
        if (hasTjDist) {
          if (tjDistanceMeters !== undefined) {
            c.tjDistanceMeters = tjDistanceMeters;
          } else {
            delete c.tjDistanceMeters;
          }
        }
        c.updatedAt = nowIso;
        updatedCount += 1;
      }

      if (updatedCount > 0) {
        await persistDatabase(db);
      }

      res.json({ updatedCount, customers: db.customers });
    }
  );

  // Receive Payment & Generate Invoice
  app.post(
    '/api/payments',
    requireAuth,
    requirePermission('accounts'),
    async (req: AuthedRequest, res) => {
      const emp = req.employee!;
      const customerId = String(req.body?.customerId ?? '').trim();
      const custId = String(req.body?.custId ?? '').trim();
      const amount = Math.round(Number(req.body?.amount ?? 0));
      const paymentDate = String(req.body?.paymentDate ?? getLocalISODate()).trim();
      const extendDays = Math.max(
        1,
        Math.min(730, Math.round(Number(req.body?.extendDays ?? 30)))
      );
      const methodRaw = String(req.body?.method ?? 'Online') as PaymentMethod;
      const method: PaymentMethod = VALID_METHODS.includes(methodRaw) ? methodRaw : 'Online';

      const customer = db.customers.find(
        (c) => (customerId && c.id === customerId) || (custId && c.custId === custId)
      );
      if (!customer) {
        res.status(404).json({ error: 'Selected customer not found.' });
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ error: 'Paid amount must be greater than 0.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
        res.status(400).json({ error: 'Payment date must be in YYYY-MM-DD format.' });
        return;
      }

      const existingNos = new Set(db.receipts.map((r) => r.invoiceNo));
      const invoiceNo = generateInvoiceNo(paymentDate, existingNos);
      const previousExpDate = customer.expDate;
      const newExpDate = addDaysToISO(paymentDate, extendDays);

      // Update customer ledger
      customer.balance = customer.balance < 0 ? Math.min(0, customer.balance + amount) : 0;
      if (amount >= Math.abs(customer.balance)) {
        customer.balance = 0;
      }
      customer.expDate = newExpDate;
      customer.status = 'Active';
      customer.lastPaymentDate = paymentDate;
      customer.lastInvoiceNo = invoiceNo;
      customer.updatedAt = new Date().toISOString();

      const receipt: PaymentReceipt = {
        id: `rcpt-${crypto.randomUUID().slice(0, 8)}`,
        invoiceNo,
        custId: customer.custId,
        customerName: customer.name,
        customerMobile: customer.mobile,
        packageName: customer.packageName,
        amount,
        method,
        paymentDate,
        extendDays,
        previousExpDate,
        newExpDate,
        receivedBy: emp.name,
        receivedById: emp.id,
        createdAt: new Date().toISOString(),
      };

      db.receipts.unshift(receipt);
      await persistDatabase(db);
      res.status(201).json({ receipt, customer });
    }
  );

  // Bulk Data Upload Sync (29-column parsed rows)
  app.post(
    '/api/upload-sync',
    requireAuth,
    requirePermission('dataUpload'),
    async (req: AuthedRequest, res) => {
      const incoming = req.body?.rows;
      if (!Array.isArray(incoming) || incoming.length === 0) {
        res.status(400).json({ error: 'No valid rows provided for sync.' });
        return;
      }
      if (incoming.length > 5000) {
        res.status(400).json({ error: 'Maximum 5,000 rows per upload batch.' });
        return;
      }

      if (IS_SERVERLESS && !hasHydratedFromSheets) {
        await ensureHydrated({ pushIfEmpty: false });
      }

      const today = getLocalISODate();
      const nowIso = new Date().toISOString();
      const { added, updated, unchanged, skipped, paymentsDetected } = mergeUploadedCustomers(
        db.customers,
        incoming,
        {
          today,
          nowIso,
          createId: () => `cust-${crypto.randomUUID().slice(0, 8)}`,
        }
      );

      let corrChanged = false;
      if ((db.mikrotikSessions || []).length > 0) {
        if (syncCustomerStatusesFromMikrotik(db.customers, db.mikrotikSessions || [], today)) {
          corrChanged = true;
        }
      }
      if ((db.oltOnus || []).length > 0 || (db.mikrotikSessions || []).length > 0) {
        const corr = applyLiveOltMikrotikCorrelation();
        if (corr.customersChanged) corrChanged = true;
      }

      let sheetsSaved = true;
      let sheetsWarning: string | undefined;
      if (added > 0 || updated > 0 || corrChanged) {
        const persistRes = await persistDatabase(db);
        if (!persistRes.ok) {
          sheetsSaved = false;
          sheetsWarning = `Google Sheet-এ সেভ করতে সমস্যা হয়েছে: ${persistRes.error || 'Unknown error'}`;
        } else if (
          isSheetsDatabaseConfigured(db.appsScriptUrl) &&
          persistRes.schemaVersion !== '2.0'
        ) {
          sheetsSaved = false;
          sheetsWarning =
            'আপনার Google Apps Script এখনো পুরোনো ভার্সন (v1)-এ চলছে — তাই Google Sheet-এ PPPoE Username কলাম সেভ হয়নি! Apps Script পেজ থেকে নতুন v2.0 Code.gs কপি করে Deploy → Manage deployments → Version: New version দিয়ে আপডেট করুন, তারপর Sync বাটনে ক্লিক করুন।';
        }
      }
      res.json({
        added,
        updated,
        unchanged,
        skipped,
        paymentsDetected,
        sheetsSaved,
        ...(sheetsWarning ? { sheetsWarning } : {}),
        appsScriptSchemaVersion: lastAppsScriptSchemaVersion,
        customers: db.customers,
      });
    }
  );

  // Employee Management & Per-Section RBAC
  app.post(
    '/api/employees',
    requireAuth,
    requirePermission('employees'),
    async (req: AuthedRequest, res) => {
      const name = String(req.body?.name ?? '').trim().slice(0, 80);
      const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
      const pin = normalizePin(String(req.body?.pin ?? ''));
      const roleRaw = String(req.body?.role ?? 'Collector') as EmployeeRole;
      const role: EmployeeRole = VALID_ROLES.includes(roleRaw) ? roleRaw : 'Custom';
      const permissions = sanitizePermissions(req.body?.permissions);

      if (!name || mobile.length < 10) {
        res
          .status(400)
          .json({ error: 'Employee Name and valid 11-digit Mobile Number are required.' });
        return;
      }
      if (pin.length < 4 || pin.length > 32) {
        res.status(400).json({ error: 'Employee PIN must be at least 4 characters.' });
        return;
      }
      if (db.employees.some((e) => normalizeMobile(e.mobile) === mobile)) {
        res
          .status(409)
          .json({ error: `Mobile number ${mobile} is already registered to an employee.` });
        return;
      }

      const { salt, hash } = hashPin(pin);
      const employee: StoredEmployee = {
        id: `emp-${crypto.randomUUID().slice(0, 8)}`,
        name,
        mobile,
        role,
        active: req.body?.active !== false,
        permissions,
        pinSalt: salt,
        pinHash: hash,
        createdAt: new Date().toISOString(),
      };

      db.employees.push(employee);
      await persistDatabase(db);
      res.status(201).json({ employee: toPublicEmployee(employee) });
    }
  );

  app.put(
    '/api/employees/:id',
    requireAuth,
    requirePermission('employees'),
    async (req: AuthedRequest, res) => {
      const target = db.employees.find((e) => e.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Employee not found.' });
        return;
      }

      const name = String(req.body?.name ?? target.name).trim().slice(0, 80);
      const mobile = normalizeMobile(String(req.body?.mobile ?? target.mobile));
      const roleRaw = String(req.body?.role ?? target.role) as EmployeeRole;
      const role: EmployeeRole = VALID_ROLES.includes(roleRaw) ? roleRaw : 'Custom';
      const permissions = sanitizePermissions(req.body?.permissions ?? target.permissions);
      const active = req.body?.active !== undefined ? Boolean(req.body.active) : target.active;
      const newPin = normalizePin(String(req.body?.pin ?? ''));

      if (!name || mobile.length < 10) {
        res.status(400).json({ error: 'Valid Employee Name and Mobile Number are required.' });
        return;
      }
      if (
        db.employees.some((e) => e.id !== target.id && normalizeMobile(e.mobile) === mobile)
      ) {
        res.status(409).json({ error: `Mobile number ${mobile} is already assigned.` });
        return;
      }

      const otherActiveAdmins = db.employees.filter(
        (e) => e.id !== target.id && e.active && e.permissions.employees
      );
      if ((!active || !permissions.employees) && otherActiveAdmins.length === 0) {
        res
          .status(400)
          .json({ error: 'At least one active Admin with Employee access must remain.' });
        return;
      }

      target.name = name;
      target.mobile = mobile;
      target.role = role;
      target.permissions = permissions;
      target.active = active;

      if (newPin) {
        if (newPin.length < 4 || newPin.length > 32) {
          res.status(400).json({ error: 'New PIN must be between 4 and 32 characters.' });
          return;
        }
        const { salt, hash } = hashPin(newPin);
        target.pinSalt = salt;
        target.pinHash = hash;
      }

      await persistDatabase(db);
      res.json({ employee: toPublicEmployee(target) });
    }
  );

  app.delete(
    '/api/employees/:id',
    requireAuth,
    requirePermission('employees'),
    async (req: AuthedRequest, res) => {
      const idx = db.employees.findIndex((e) => e.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Employee not found.' });
        return;
      }
      const target = db.employees[idx];
      if (target.id === req.employee!.id) {
        res.status(400).json({ error: 'You cannot delete your own active account.' });
        return;
      }
      const otherActiveAdmins = db.employees.filter(
        (e) => e.id !== target.id && e.active && e.permissions.employees
      );
      if (target.permissions.employees && otherActiveAdmins.length === 0) {
        res.status(400).json({ error: 'At least one active Admin must remain.' });
        return;
      }

      db.employees.splice(idx, 1);
      await persistDatabase(db);
      res.json({ ok: true });
    }
  );

  // ============================================================================
  // MikroTik RouterOS API, Native TCP/TLS, Real-Time Webhooks & Syslog Telemetry
  // ============================================================================
  const validateMikrotikTargetInput = async (
    mode: MikrotikConnectionMode,
    rawTarget: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const trimmed = rawTarget.trim();
    if (!trimmed) return { ok: true };
    if (mode === 'rest') {
      const check = await validateExternalHardwareUrl(trimmed, {
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      return check.ok ? { ok: true } : { ok: false, error: check.error };
    }
    if (/^https?:\/\//i.test(trimmed)) {
      const check = await validateExternalHardwareUrl(trimmed, {
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      return check.ok ? { ok: true } : { ok: false, error: check.error };
    }
    const cleanHost = sanitizeOltHostInput(trimmed);
    const hostCheck = await validateOltHostTarget(cleanHost, {
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });
    return hostCheck.ok ? { ok: true } : { ok: false, error: hostCheck.error };
  };

  app.get('/api/mikrotik/status', requireAuth, requirePermission('mikrotik'), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getCurrentMikrotikSnapshot());
  });

  app.post(
    '/api/mikrotik/config',
    requireAuth,
    requirePermission('mikrotik'),
    async (req, res) => {
      const mode = normalizeConnectionMode(req.body?.mode);
      const apiUrl = String(req.body?.apiUrl ?? '').trim().slice(0, 500);
      const useSsl = Boolean(req.body?.useSsl);
      const apiPort = parseOptionalPort(req.body?.apiPort, useSsl ? 8729 : 8728);
      if (apiPort === null) {
        res.status(400).json({ error: 'API Port 1 থেকে 65535 এর মধ্যে হতে হবে।' });
        return;
      }
      const username = String(req.body?.username ?? '').trim().slice(0, 80);
      const newPassword =
        req.body?.password !== undefined ? String(req.body.password).slice(0, 120) : undefined;
      const routerName = String(req.body?.routerName ?? 'SpeedNet Core MikroTik')
        .trim()
        .slice(0, 80);
      const autoSyncEnabled =
        req.body?.autoSyncEnabled === undefined ? true : Boolean(req.body.autoSyncEnabled);

      const realTimePushEnabled =
        req.body?.realTimePushEnabled === undefined
          ? mode === 'hybrid' || mode === 'push'
          : Boolean(req.body.realTimePushEnabled);
      const triggerPppoeAlert =
        req.body?.triggerPppoeAlert === undefined ? true : Boolean(req.body.triggerPppoeAlert);
      const triggerNetwatchAlert =
        req.body?.triggerNetwatchAlert === undefined ? true : Boolean(req.body.triggerNetwatchAlert);
      const triggerBandwidthTelemetry =
        req.body?.triggerBandwidthTelemetry === undefined
          ? true
          : Boolean(req.body.triggerBandwidthTelemetry);

      const syslogEnabled = Boolean(req.body?.syslogEnabled);
      const syslogHost = String(req.body?.syslogHost ?? '').trim().slice(0, 120);
      const syslogPort = parseOptionalPort(req.body?.syslogPort, 514);
      if (syslogPort === null) {
        res.status(400).json({ error: 'Syslog UDP Port 1 থেকে 65535 এর মধ্যে হতে হবে।' });
        return;
      }
      const syslogTopics = normalizeSyslogTopics(req.body?.syslogTopics);
      const pollingIntervalSec = normalizePollingIntervalSec(req.body?.pollingIntervalSec);

      if ((mode === 'rest' || mode === 'native' || mode === 'hybrid') && apiUrl) {
        const check = await validateMikrotikTargetInput(mode, apiUrl);
        if (!check.ok) {
          res.status(400).json({ error: check.error });
          return;
        }
      }

      const prev = db.mikrotikConfig;
      const ingestSecret =
        prev?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || generateIngestToken('mk');
      const resolvedPassword =
        newPassword && newPassword.trim() !== '' ? newPassword : prev?.password || '';

      db.mikrotikConfig = {
        apiUrl,
        apiPort,
        useSsl,
        username,
        password: resolvedPassword,
        routerName: routerName || 'SpeedNet Core MikroTik',
        mode,
        autoSyncEnabled,
        realTimePushEnabled,
        triggerPppoeAlert,
        triggerNetwatchAlert,
        triggerBandwidthTelemetry,
        syslogEnabled,
        syslogHost,
        syslogPort,
        syslogTopics,
        pollingIntervalSec,
        ingestSecret,
        lastSyncAt: prev?.lastSyncAt,
        lastWebhookAt: prev?.lastWebhookAt,
        lastSyslogAt: prev?.lastSyslogAt,
        lastPingMs: prev?.lastPingMs,
        routerInfo: prev?.routerInfo,
        lastError: undefined,
        isDemoPreview: prev?.isDemoPreview,
      };
      initMikrotikRealtimeRuntime();
      saveDatabase(db);

      res.json({
        ok: true,
        message: 'MikroTik Real-Time API কনফিগারেশন সেভ হয়েছে।',
        snapshot: getCurrentMikrotikSnapshot(),
      });
    }
  );

  app.delete('/api/mikrotik/config', requireAuth, requirePermission('mikrotik'), (_req, res) => {
    delete db.mikrotikConfig;
    db.mikrotikSessions = [];
    recentMikrotikLogs = [];
    initMikrotikRealtimeRuntime();
    saveDatabase(db);
    res.json({
      ok: true,
      snapshot: getCurrentMikrotikSnapshot(),
    });
  });

  app.post(
    '/api/mikrotik/rotate-secret',
    requireAuth,
    requirePermission('mikrotik'),
    (_req, res) => {
      const secret = generateIngestToken('mk');
      const prev = db.mikrotikConfig;
      db.mikrotikConfig = {
        ...(prev || {}),
        apiUrl: prev?.apiUrl || '',
        username: prev?.username || '',
        password: prev?.password || '',
        routerName: prev?.routerName || 'SpeedNet Core MikroTik',
        mode: prev?.mode || 'hybrid',
        autoSyncEnabled: Boolean(prev?.autoSyncEnabled),
        ingestSecret: secret,
      };
      saveDatabase(db);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        ingestSecret: secret,
        snapshot: getCurrentMikrotikSnapshot(),
      });
    }
  );

  app.post('/api/mikrotik/test', requireAuth, requirePermission('mikrotik'), async (req, res) => {
    const saved = db.mikrotikConfig;
    const mode = req.body?.mode ? normalizeConnectionMode(req.body.mode) : saved?.mode || 'rest';
    const apiUrl = String(req.body?.apiUrl ?? saved?.apiUrl ?? process.env.MIKROTIK_API_URL ?? '')
      .trim()
      .slice(0, 500);
    const useSsl = req.body?.useSsl !== undefined ? Boolean(req.body.useSsl) : Boolean(saved?.useSsl);
    const parsedPort = parseOptionalPort(
      req.body?.apiPort !== undefined ? req.body.apiPort : saved?.apiPort,
      useSsl ? 8729 : 8728
    );
    if (parsedPort === null) {
      res.status(400).json({ error: 'API Port 1 থেকে 65535 এর মধ্যে হতে হবে।' });
      return;
    }
    const username = String(
      req.body?.username ?? saved?.username ?? process.env.MIKROTIK_USERNAME ?? ''
    ).trim();
    const rawPassword =
      req.body?.password !== undefined && String(req.body.password).trim() !== ''
        ? String(req.body.password)
        : saved?.password || process.env.MIKROTIK_PASSWORD || '';

    if (!apiUrl) {
      res.status(400).json({ error: 'প্রথমে MikroTik Router IP / REST URL লিখুন।' });
      return;
    }

    const check = await validateMikrotikTargetInput(mode, apiUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const testCfg: StoredMikrotikConfig = {
      ...(saved || {}),
      apiUrl,
      apiPort: parsedPort,
      useSsl,
      username,
      password: String(rawPassword || ''),
      routerName: saved?.routerName || 'SpeedNet Core MikroTik',
      mode,
      autoSyncEnabled: saved?.autoSyncEnabled !== false,
      ingestSecret: saved?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || '',
    };

    const result = await testMikrotikConnection({
      ...testCfg,
      password: String(testCfg.password || ''),
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });

    if (!result.ok) {
      if (db.mikrotikConfig) {
        db.mikrotikConfig.lastError = result.error;
        if (result.latencyMs !== undefined) db.mikrotikConfig.lastPingMs = result.latencyMs;
        saveDatabase(db);
      }
      pushMikrotikLog({
        timestamp: new Date().toISOString(),
        topic: 'error',
        level: 'error',
        source: 'api',
        message: `Connection test failed: ${result.error}`,
      });
      res.status(502).json({
        ok: false,
        error: result.error,
        latencyMs: result.latencyMs,
        snapshot: getCurrentMikrotikSnapshot(),
      });
      return;
    }

    if (db.mikrotikConfig) {
      db.mikrotikConfig.lastError = undefined;
      if (result.latencyMs !== undefined) db.mikrotikConfig.lastPingMs = result.latencyMs;
      if (result.routerInfo) db.mikrotikConfig.routerInfo = result.routerInfo;
      saveDatabase(db);
    }

    const infoParts = [
      result.routerInfo?.version ? `RouterOS ${result.routerInfo.version}` : null,
      result.routerInfo?.boardName || null,
      result.routerInfo?.uptime ? `Uptime ${result.routerInfo.uptime}` : null,
      result.latencyMs !== undefined ? `${result.latencyMs}ms` : null,
    ].filter(Boolean);

    pushMikrotikLog({
      timestamp: new Date().toISOString(),
      topic: 'info',
      level: 'info',
      source: 'api',
      message: `Connection verified (${infoParts.join(' · ') || 'OK'})`,
    });

    res.json({
      ok: true,
      latencyMs: result.latencyMs,
      routerInfo: result.routerInfo,
      message: `MikroTik কানেকশন সফল (${infoParts.join(' · ') || 'Connected'})`,
      snapshot: getCurrentMikrotikSnapshot(),
    });
  });

  app.post('/api/mikrotik/sync', requireAuth, requirePermission('mikrotik'), async (_req, res) => {
    const cfg = db.mikrotikConfig;
    const mode: MikrotikConnectionMode = cfg?.mode || 'rest';
    const apiUrl = (cfg?.apiUrl || process.env.MIKROTIK_API_URL || '').trim();
    const username = (cfg?.username || process.env.MIKROTIK_USERNAME || '').trim();
    const password = cfg?.password || process.env.MIKROTIK_PASSWORD || '';

    if (!apiUrl || mode === 'push') {
      res.status(400).json({
        error: 'প্রথমে MikroTik REST/Native API Address সেভ করুন অথবা Push Script / Sample Preview ব্যবহার করুন।',
      });
      return;
    }

    const effectiveCfg: StoredMikrotikConfig = {
      ...(cfg || {}),
      apiUrl,
      username,
      password: String(password || ''),
      routerName: cfg?.routerName || 'SpeedNet Core MikroTik',
      mode,
      autoSyncEnabled: cfg?.autoSyncEnabled !== false,
      ingestSecret: cfg?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || '',
    };

    const result = await pullMikrotikSessionsByConfig({
      ...effectiveCfg,
      password: String(effectiveCfg.password || ''),
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });
    const nowIso = new Date().toISOString();
    if (!result.ok) {
      if (db.mikrotikConfig) {
        db.mikrotikConfig.lastError = result.error;
        saveDatabase(db);
      }
      pushMikrotikLog({
        timestamp: nowIso,
        topic: 'error',
        level: 'error',
        source: 'api',
        message: `Live sync failed: ${result.error}`,
      });
      res.status(502).json({
        error: result.error,
        snapshot: getCurrentMikrotikSnapshot(),
      });
      return;
    }

    const prevSessions = db.mikrotikSessions || [];
    const nextSessions = reconcileMikrotikSessionHistory(prevSessions, result.sessions, nowIso);
    db.mikrotikSessions = nextSessions;
    recordServerNetworkTransitions({ prevSessions, nextSessions });
    if (db.mikrotikConfig) {
      db.mikrotikConfig.lastSyncAt = nowIso;
      db.mikrotikConfig.lastError = undefined;
      db.mikrotikConfig.isDemoPreview = false;
      if (result.latencyMs !== undefined) db.mikrotikConfig.lastPingMs = result.latencyMs;
      if (result.routerInfo) db.mikrotikConfig.routerInfo = result.routerInfo;
    }
    const custUpdated = syncCustomerStatusesFromMikrotik(
      db.customers,
      nextSessions,
      getLocalISODate()
    );
    const corr = applyLiveOltMikrotikCorrelation();
    pushMikrotikLog({
      timestamp: nowIso,
      topic: 'info',
      level: 'info',
      source: 'api',
      message: `Synced ${nextSessions.length} PPPoE sessions (${corr.matchedPppoeCount} OLT MAC matches${result.latencyMs !== undefined ? `, ${result.latencyMs}ms` : ''}).`,
    });
    if (custUpdated || corr.customersChanged) {
      await persistDatabase(db);
    } else {
      saveDatabase(db);
    }

    res.json({
      ok: true,
      count: nextSessions.length,
      matchedOltOnus: corr.matchedPppoeCount,
      message: `MikroTik থেকে ${nextSessions.length}টি লাইভ PPPoE সেশন সিঙ্ক হয়েছে (${corr.matchedPppoeCount}টি OLT ONU-এর সাথে MAC ম্যাচ)।`,
      snapshot: getCurrentMikrotikSnapshot(),
    });
  });

  app.post(
    '/api/mikrotik/demo-preview',
    requireAuth,
    requirePermission('mikrotik'),
    (_req, res) => {
      const sessions = buildDemoMikrotikSessions(db.customers);
      const nowIso = new Date().toISOString();
      const prevSessions = db.mikrotikSessions || [];
      db.mikrotikSessions = sessions;
      recordServerNetworkTransitions({ prevSessions, nextSessions: sessions });
      const prev = db.mikrotikConfig;
      db.mikrotikConfig = {
        ...(prev || {}),
        apiUrl: prev?.apiUrl || '',
        apiPort: prev?.apiPort ?? 8728,
        useSsl: Boolean(prev?.useSsl),
        username: prev?.username || 'api-read',
        password: prev?.password || '',
        routerName: prev?.routerName || 'SpeedNet Core MikroTik',
        mode: prev?.mode || 'hybrid',
        autoSyncEnabled: prev?.autoSyncEnabled ?? true,
        realTimePushEnabled: prev?.realTimePushEnabled ?? true,
        triggerPppoeAlert: prev?.triggerPppoeAlert ?? true,
        triggerNetwatchAlert: prev?.triggerNetwatchAlert ?? true,
        triggerBandwidthTelemetry: prev?.triggerBandwidthTelemetry ?? true,
        syslogEnabled: prev?.syslogEnabled ?? false,
        syslogPort: prev?.syslogPort ?? 514,
        syslogTopics: prev?.syslogTopics || [...DEFAULT_SYSLOG_TOPICS],
        pollingIntervalSec: prev?.pollingIntervalSec || 10,
        ingestSecret:
          prev?.ingestSecret ||
          process.env.MIKROTIK_INGEST_SECRET ||
          generateIngestToken('mk'),
        lastSyncAt: nowIso,
        lastPingMs: 9,
        routerInfo: {
          routerIdentity: prev?.routerName || 'SpeedNet Core MikroTik',
          boardName: 'CCR2004-1G-12S+2XS',
          version: '7.16.2 (stable)',
          cpuLoad: 14,
          uptime: '18d 06:42:11',
          checkedAt: nowIso,
        },
        lastError: undefined,
        isDemoPreview: true,
      };
      pushMikrotikLog({
        timestamp: nowIso,
        topic: 'pppoe',
        level: 'info',
        source: 'webhook',
        message: `Demo Real-Time Stream ready (${sessions.length} active PPPoE sessions loaded).`,
      });
      applyLiveOltMikrotikCorrelation();
      saveDatabase(db);
      res.json({
        ok: true,
        message: `${sessions.length} জন কাস্টমারের জন্য MikroTik স্যাম্পল প্রিভিউ লোড হয়েছে।`,
        snapshot: getCurrentMikrotikSnapshot(),
      });
    }
  );

  app.delete(
    '/api/mikrotik/sessions',
    requireAuth,
    requirePermission('mikrotik'),
    (_req, res) => {
      db.mikrotikSessions = [];
      recentMikrotikLogs = [];
      if (db.mikrotikConfig) {
        db.mikrotikConfig.isDemoPreview = false;
        db.mikrotikConfig.lastError = undefined;
      }
      saveDatabase(db);
      res.json({
        ok: true,
        snapshot: getCurrentMikrotikSnapshot(),
      });
    }
  );

  // Instant RouterOS /tool fetch Webhook receiver (PPPoE on-up/on-down, Netwatch, Bandwidth telemetry)
  const handleMikrotikWebhook = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const providedToken = String(
        req.query?.token ??
          req.get('x-webhook-token') ??
          req.get('x-ingest-secret') ??
          req.body?.token ??
          req.body?.secret ??
          ''
      ).trim();
      const expectedSecret =
        db.mikrotikConfig?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || '';
      const tokenOk = Boolean(
        providedToken && expectedSecret && verifyConstantTimeSecret(providedToken, expectedSecret)
      );

      if (!tokenOk) {
        const authResult = getAuthenticatedEmployee(req);
        if (!authResult || !authResult.employee.permissions.mikrotik) {
          res.status(401).json({ error: 'Invalid or missing MikroTik webhook token.' });
          return;
        }
        if (authResult.viaCookie && !verifyCsrfForCookieMutation(req)) {
          res.status(403).json({ error: 'CSRF validation failed.' });
          return;
        }
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawEvent = String(
        body.event ?? req.query?.event ?? body.type ?? req.query?.type ?? 'up'
      )
        .trim()
        .toLowerCase();
      const user = String(
        body.user ??
          body.username ??
          body.pppoeId ??
          req.query?.user ??
          req.query?.username ??
          ''
      )
        .trim()
        .slice(0, 80);
      const mac = String(
        body.mac ??
          body.callerId ??
          body['caller-id'] ??
          req.query?.mac ??
          req.query?.callerId ??
          ''
      )
        .trim()
        .slice(0, 40);
      const ip = String(
        body.ip ??
          body.address ??
          body['remote-address'] ??
          req.query?.ip ??
          req.query?.address ??
          ''
      )
        .trim()
        .slice(0, 64);
      const uptime = String(body.uptime ?? req.query?.uptime ?? '').trim().slice(0, 48);
      const target = String(
        body.target ?? body.host ?? body.comment ?? req.query?.host ?? req.query?.target ?? ''
      )
        .trim()
        .slice(0, 100);
      const rxBps = Number(body.rxBps ?? body.rxRate ?? req.query?.rxBps ?? 0);
      const txBps = Number(body.txBps ?? body.txRate ?? req.query?.txBps ?? 0);
      const customMessage = String(body.message ?? req.query?.message ?? '').trim().slice(0, 240);

      const nowIso = new Date().toISOString();
      if (!db.mikrotikConfig) {
        db.mikrotikConfig = {
          apiUrl: '',
          username: '',
          password: '',
          routerName: 'SpeedNet Core MikroTik',
          mode: 'hybrid',
          autoSyncEnabled: false,
          realTimePushEnabled: true,
          triggerPppoeAlert: true,
          triggerNetwatchAlert: true,
          triggerBandwidthTelemetry: true,
          ingestSecret: expectedSecret || generateIngestToken('mk'),
        };
      }
      db.mikrotikConfig.lastWebhookAt = nowIso;
      db.mikrotikConfig.lastSyncAt = nowIso;
      db.mikrotikConfig.lastError = undefined;
      db.mikrotikConfig.isDemoPreview = false;

      if (rawEvent === 'netwatch-up' || rawEvent === 'netwatch-down' || rawEvent === 'netwatch') {
        const isDown =
          rawEvent === 'netwatch-down' ||
          String(body.status ?? req.query?.status ?? '').toLowerCase() === 'down';
        const label = target || 'POP / OLT Node';
        const logMsg = customMessage || `Netwatch ${label} is ${isDown ? 'DOWN (Host Unreachable)' : 'UP (Recovered)'}`;
        pushMikrotikLog({
          timestamp: nowIso,
          topic: isDown ? 'critical' : 'info',
          level: isDown ? 'error' : 'info',
          source: 'netwatch',
          message: logMsg,
        });
        if (db.mikrotikConfig.triggerNetwatchAlert !== false) {
          const netEv: NetworkNotificationEvent = {
            id: `netwatch-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${isDown ? 'down' : 'up'}-${Math.floor(Date.now() / 5000)}`,
            type: isDown ? 'connection_down' : 'connection_online',
            severity: isDown ? 'critical' : 'success',
            title: isDown ? `⚠️ POP/OLT Down: ${label}` : `✅ POP/OLT Online: ${label}`,
            body: logMsg,
            customerName: label,
            pppoeUsername: target || undefined,
            statusLabel: isDown ? 'Netwatch Down' : 'Netwatch Up',
            timestamp: nowIso,
          };
          recentNetworkEvents = [netEv, ...recentNetworkEvents].slice(0, 100);
          void dispatchAutoNetworkPushEvents([netEv]).catch(() => {});
        }
        saveDatabase(db);
        res.json({ ok: true, event: isDown ? 'netwatch-down' : 'netwatch-up', snapshot: getCurrentMikrotikSnapshot() });
        return;
      }

      if (rawEvent === 'bandwidth' || rawEvent === 'telemetry') {
        const cpuLoad = Number(body.cpuLoad ?? req.query?.cpuLoad);
        if (Number.isFinite(cpuLoad)) {
          db.mikrotikConfig.routerInfo = {
            ...(db.mikrotikConfig.routerInfo || {}),
            cpuLoad: Math.max(0, Math.min(100, Math.round(cpuLoad))),
            ...(uptime ? { uptime } : {}),
            checkedAt: nowIso,
          };
        }
        if (user && Array.isArray(db.mikrotikSessions)) {
          db.mikrotikSessions = db.mikrotikSessions.map((s) =>
            s.username.toLowerCase() === user.toLowerCase()
              ? {
                  ...s,
                  ...(Number.isFinite(rxBps) && rxBps >= 0 ? { rxBytes: rxBps, downloadBytes: rxBps } : {}),
                  ...(Number.isFinite(txBps) && txBps >= 0 ? { txBytes: txBps, uploadBytes: txBps } : {}),
                  ...(uptime ? { uptime } : {}),
                  lastSeenAt: nowIso,
                }
              : s
          );
        }
        if (db.mikrotikConfig.triggerBandwidthTelemetry !== false) {
          pushMikrotikLog({
            timestamp: nowIso,
            topic: 'info',
            level: 'info',
            source: 'webhook',
            ...(user ? { username: user } : {}),
            message:
              customMessage ||
              `Telemetry update${user ? ` (${user})` : ''}${Number.isFinite(cpuLoad) ? ` · CPU ${Math.round(cpuLoad)}%` : ''}`,
          });
        }
        saveDatabase(db);
        res.json({ ok: true, event: 'telemetry', snapshot: getCurrentMikrotikSnapshot() });
        return;
      }

      // Default: PPPoE on-up / on-down event
      const isDownEvent = rawEvent === 'down' || rawEvent === 'on-down' || rawEvent === 'offline';
      let matchedPppoeCount = 0;
      let custUpdated = false;
      if (user) {
        const prevSessions = db.mikrotikSessions || [];
        const nextSessions = buildSingleWebhookSessionUpdate({
          existingSessions: prevSessions,
          username: user,
          online: !isDownEvent,
          ipAddress: ip || undefined,
          callerId: mac || undefined,
          uptime: uptime || undefined,
          rxBytes: Number.isFinite(rxBps) && rxBps > 0 ? rxBps : undefined,
          txBytes: Number.isFinite(txBps) && txBps > 0 ? txBps : undefined,
        });
        db.mikrotikSessions = nextSessions;
        if (db.mikrotikConfig.triggerPppoeAlert !== false) {
          recordServerNetworkTransitions({ prevSessions, nextSessions });
        }
        custUpdated = syncCustomerStatusesFromMikrotik(
          db.customers,
          nextSessions,
          getLocalISODate()
        );
        const corr = applyLiveOltMikrotikCorrelation();
        matchedPppoeCount = corr.matchedPppoeCount;
        if (corr.customersChanged) custUpdated = true;
      }

      pushMikrotikLog({
        timestamp: nowIso,
        topic: 'pppoe',
        level: isDownEvent ? 'warning' : 'info',
        source: 'webhook',
        ...(user ? { username: user } : {}),
        message:
          customMessage ||
          `PPPoE ${user || 'session'} ${isDownEvent ? 'disconnected (on-down)' : 'connected (on-up)'}${ip ? ` · ${ip}` : ''}${mac ? ` · ${mac}` : ''}`,
      });

      if (custUpdated) {
        await persistDatabase(db);
      } else {
        saveDatabase(db);
      }

      res.json({
        ok: true,
        event: isDownEvent ? 'on-down' : 'on-up',
        user,
        matchedOltOnus: matchedPppoeCount,
        snapshot: getCurrentMikrotikSnapshot(),
      });
    } catch (err) {
      next(err);
    }
  };

  app.post('/api/mikrotik/webhook', handleMikrotikWebhook);
  app.get('/api/mikrotik/webhook', handleMikrotikWebhook);

  // Accepts either authenticated portal user (mikrotik perm) OR MikroTik /tool fetch webhook with X-Ingest-Secret
  app.post('/api/mikrotik/ingest', async (req: AuthedRequest, res, next) => {
    try {
      const providedSecret = String(
        req.get('x-ingest-secret') ?? req.body?.secret ?? ''
      ).trim();
      const expectedSecret =
        db.mikrotikConfig?.ingestSecret || process.env.MIKROTIK_INGEST_SECRET || '';
      const secretOk = Boolean(
        providedSecret && expectedSecret && verifyConstantTimeSecret(providedSecret, expectedSecret)
      );

      if (!secretOk) {
        const authResult = getAuthenticatedEmployee(req);
        if (!authResult || !authResult.employee.permissions.mikrotik) {
          res.status(401).json({ error: 'Unauthorized MikroTik ingest token or session.' });
          return;
        }
        if (authResult.viaCookie && !verifyCsrfForCookieMutation(req)) {
          res.status(403).json({ error: 'Cross-site request rejected.' });
          return;
        }
      }

      const rawPayload = req.body?.sessions ?? req.body?.data ?? req.body;
      const sessions = parseMikrotikSessionsPayload(rawPayload);
      const nowIso = new Date().toISOString();

      const prevSessions = db.mikrotikSessions || [];
      const nextSessions = reconcileMikrotikSessionHistory(prevSessions, sessions, nowIso);
      db.mikrotikSessions = nextSessions;
      recordServerNetworkTransitions({ prevSessions, nextSessions });
      db.mikrotikConfig = {
        ...(db.mikrotikConfig || {}),
        apiUrl: db.mikrotikConfig?.apiUrl || '',
        username: db.mikrotikConfig?.username || '',
        password: db.mikrotikConfig?.password || '',
        routerName: db.mikrotikConfig?.routerName || 'SpeedNet Core MikroTik',
        mode: db.mikrotikConfig?.mode || 'push',
        autoSyncEnabled: Boolean(db.mikrotikConfig?.autoSyncEnabled),
        ingestSecret: expectedSecret || generateIngestToken('mk'),
        lastSyncAt: nowIso,
        lastError: undefined,
        isDemoPreview: false,
      };
      const custUpdated = syncCustomerStatusesFromMikrotik(
        db.customers,
        nextSessions,
        getLocalISODate()
      );
      const corr = applyLiveOltMikrotikCorrelation();
      pushMikrotikLog({
        timestamp: nowIso,
        topic: 'pppoe',
        level: 'info',
        source: 'webhook',
        message: `Batch ingest synced ${nextSessions.length} PPPoE sessions (${corr.matchedPppoeCount} OLT MAC matches).`,
      });
      if (custUpdated || corr.customersChanged) {
        await persistDatabase(db);
      } else {
        saveDatabase(db);
      }

      res.json({
        ok: true,
        count: nextSessions.length,
        matchedOltOnus: corr.matchedPppoeCount,
        message: `${nextSessions.length}টি MikroTik PPPoE সেশন আপডেট হয়েছে (${corr.matchedPppoeCount}টি OLT ONU-এর সাথে MAC ম্যাচ)।`,
        snapshot: getCurrentMikrotikSnapshot(),
      });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // Multi-Vendor OLT API (C-Data / HSGQ / VSOL / BDCOM) & SNMP / Push Ingest
  // ============================================================================
  const buildCurrentOltSnapshot = () =>
    buildVsolOltPublicSnapshot(db.oltConfig, db.oltOnus || [], ensureOltsInitialized(), {
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });

  const parseOltPort = (raw: unknown, fallback: number): number | null => {
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
    return n;
  };

  const parseOptionalOltPort = (raw: unknown): number | undefined | null => {
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
    return n;
  };

  const testStoredOrDraftOlt = async (device: {
    id: string;
    name: string;
    clientOwner?: string;
    ipHost: string;
    vendor: ReturnType<typeof normalizeOltVendor>;
    snmpCommunity: string;
    snmpPort: number;
    snmpProfile: string;
    webTelnetUser: string;
    webPassword: string;
    webProtocol?: 'both' | 'http' | 'https';
    httpPort: number;
    httpsPort?: number;
    telnetPort?: number;
    mode: 'snmp' | 'api' | 'push';
    opticalEndpointPath?: string;
  }): Promise<
    | { ok: true; sysName: string; sysDescr: string; transport: 'snmp' | 'api' | 'telnet' }
    | { ok: false; error: string }
  > => {
    if (device.mode === 'push') {
      return {
        ok: false,
        error: `${device.name} Push মোডে আছে — Collector Script বা JSON/HTML Import ব্যবহার করুন।`,
      };
    }
    if (!device.ipHost) {
      return { ok: false, error: `${device.name}-এর IP/Host সেট করা নেই।` };
    }

    const runTelnetTest = async (ports: Array<number | undefined>) => {
      if (!device.webTelnetUser?.trim()) return null;
      const uniq = Array.from(
        new Set(ports.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 65535))
      );
      const errs: string[] = [];
      for (const p of uniq) {
        const t = await pollOltViaTelnetFallback({
          host: device.ipHost,
          port: p,
          vendor: device.vendor,
          username: device.webTelnetUser || '',
          password: device.webPassword || '',
        });
        if (t.ok) return t;
        errs.push(t.error);
      }
      return errs.length > 0 ? { ok: false as const, error: errs.join(' · ') } : null;
    };

    if (device.mode === 'api') {
      const origins = buildOltWebOriginCandidates({
        host: device.ipHost,
        webProtocol: device.webProtocol,
        httpPort: device.httpPort,
        httpsPort: device.httpsPort,
      });
      const apiErrors: string[] = [];
      for (const orig of origins) {
        const apiRes = await pullVsolOltOnus({
          apiUrl: orig.origin,
          opticalEndpointPath: device.opticalEndpointPath || '/api/olt/onus',
          username: device.webTelnetUser || '',
          password: device.webPassword || '',
          allowPrivateLan: ALLOW_PRIVATE_LAN,
        });
        if (apiRes.ok) {
          return {
            ok: true,
            sysName: device.name,
            sysDescr: `${device.vendor} ${orig.scheme.toUpperCase()} API (${apiRes.onus.length} ONUs)`,
            transport: 'api',
          };
        }
        apiErrors.push(apiRes.error);
      }

      const webRes = await pollOltViaWebHttpFallback({
        host: device.ipHost,
        webProtocol: device.webProtocol,
        httpPort: Number(device.httpPort) || 80,
        httpsPort: device.httpsPort ?? null,
        vendor: device.vendor,
        username: device.webTelnetUser || '',
        password: device.webPassword || '',
        customPath: device.opticalEndpointPath,
      });
      if (webRes.ok) {
        return {
          ok: true,
          sysName: device.name,
          sysDescr: `${device.vendor} Web (${webRes.matchedUrl} · ${webRes.onus.length} ONUs)`,
          transport: 'api',
        };
      }
      if (webRes.detectedTelnetPort || (device.telnetPort && device.telnetPort !== 23)) {
        const telRes = await runTelnetTest([webRes.detectedTelnetPort, device.telnetPort || 23]);
        if (telRes?.ok) {
          return {
            ok: true,
            sysName: device.name,
            sysDescr: `${device.vendor} Telnet CLI (:${telRes.portUsed} · ${telRes.onus.length} ONUs)`,
            transport: 'telnet',
          };
        }
      }
      return { ok: false, error: [apiErrors[0], webRes.error].filter(Boolean).join(' | ') };
    }

    const snmpRes = await testOltSnmpConnection(
      {
        id: device.id,
        name: device.name,
        clientOwner: device.clientOwner,
        ipHost: device.ipHost,
        vendor: device.vendor,
        snmpCommunity: device.snmpCommunity || 'public',
        snmpPort: Number(device.snmpPort) || 161,
        snmpProfile: device.snmpProfile || 'v2c',
      },
      { allowPrivateLan: ALLOW_PRIVATE_LAN }
    );
    if (snmpRes.ok) {
      return { ok: true, sysName: snmpRes.sysName, sysDescr: snmpRes.sysDescr, transport: 'snmp' };
    }

    // Automatic HTTP / HTTPS Web & Telnet fallback check when SNMP times out
    const httpFallback = await pollOltViaWebHttpFallback({
      host: device.ipHost,
      webProtocol: device.webProtocol,
      httpPort: Number(device.httpPort) || 80,
      httpsPort: device.httpsPort ?? null,
      vendor: device.vendor,
      username: device.webTelnetUser || '',
      password: device.webPassword || '',
      customPath: device.opticalEndpointPath,
    });
    if (httpFallback.ok) {
      return {
        ok: true,
        sysName: device.name,
        sysDescr: `${device.vendor} Web Fallback (${httpFallback.matchedUrl} · ${httpFallback.onus.length} ONUs)`,
        transport: 'api',
      };
    }

    const telnetPorts = httpFallback.detectedTelnetPort
      ? [httpFallback.detectedTelnetPort, ...(device.telnetPort && device.telnetPort !== 23 ? [device.telnetPort] : [])]
      : [device.telnetPort || 23];
    const telnetFallback = await runTelnetTest(telnetPorts);
    if (telnetFallback?.ok) {
      return {
        ok: true,
        sysName: device.name,
        sysDescr: `${device.vendor} Telnet Fallback (:${telnetFallback.portUsed} · ${telnetFallback.onus.length} ONUs)`,
        transport: 'telnet',
      };
    }

    const webProto = normalizeOltWebProtocol(device.webProtocol);
    const probeHttp = webProto !== 'https';
    const probeHttps = webProto !== 'http';
    const httpPortNum = Number(device.httpPort) || 80;
    const httpsPortNum = device.httpsPort || (httpPortNum !== 80 ? httpPortNum : 443);
    const telnetPortNum = Number(device.telnetPort) || 23;

    const [httpReachable, httpsReachable, telnetReachable] = await Promise.all([
      probeHttp ? probeTcpPort(device.ipHost, httpPortNum) : Promise.resolve(false),
      probeHttps
        ? httpsPortNum === httpPortNum && probeHttp
          ? Promise.resolve(false)
          : probeTcpPort(device.ipHost, httpsPortNum)
        : Promise.resolve(false),
      probeTcpPort(device.ipHost, telnetPortNum),
    ]);
    if (httpReachable || httpsReachable || telnetReachable || httpFallback.detectedTelnetPort) {
      const openParts = [
        httpFallback.detectedTelnetPort
          ? `Telnet/CLI :${httpFallback.detectedTelnetPort} Open`
          : httpReachable
            ? `HTTP :${httpPortNum} Open`
            : null,
        httpsReachable ? `HTTPS :${httpsPortNum} Open` : null,
        telnetReachable ? `Telnet :${telnetPortNum} Open` : null,
      ].filter(Boolean);
      const extraDetails = [
        httpFallback.error,
        telnetFallback && !telnetFallback.ok ? telnetFallback.error : null,
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        ok: false,
        error: `${snmpRes.error} — তবে ${openParts.join(' / ')} পাওয়া গেছে!${
          extraDetails ? ` (${extraDetails})` : ''
        } OLT-তে SNMP/Web/Telnet ইউজার-পাসওয়ার্ড ও পোর্ট যাচাই করুন।`,
      };
    }

    return {
      ok: false,
      error: `${snmpRes.error} — OLT (${device.ipHost}) এই সার্ভার থেকে নেটওয়ার্কে রিচেবল নয় (পাবলিক পোর্ট ফরোয়ার্ডিং বা LAN Push Script চেক করুন)।`,
    };
  };

  app.get('/api/olt/status', requireAuth, requirePermission('olt'), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildCurrentOltSnapshot());
  });

  app.post('/api/olt/test', requireAuth, requirePermission('olt'), async (req, res) => {
    const rawHost = String(req.body?.ipHost ?? '').trim().slice(0, 255);
    const name = String(req.body?.name ?? 'OLT Device').trim().slice(0, 80) || 'OLT Device';
    const vendor = normalizeOltVendor(req.body?.vendor);
    const snmpPort = parseOltPort(req.body?.snmpPort, 161);
    const httpPort = parseOltPort(req.body?.httpPort, 80);
    const httpsPort = parseOptionalOltPort(req.body?.httpsPort);
    const telnetPort = parseOltPort(req.body?.telnetPort, 23);
    if (snmpPort === null || httpPort === null || httpsPort === null || telnetPort === null) {
      res.status(400).json({ error: 'SNMP, HTTP, HTTPS ও Telnet Port অবশ্যই 1 থেকে 65535 এর মধ্যে হতে হবে।' });
      return;
    }
    const rawMode = String(req.body?.mode ?? 'snmp').trim().toLowerCase();
    const mode = rawMode === 'push' ? 'push' : rawMode === 'api' ? 'api' : 'snmp';

    const existingId = String(req.body?.deviceId ?? '').trim();
    const existingDevice = existingId
      ? ensureOltsInitialized().find((d) => d.id === existingId)
      : undefined;
    const webProtocol = normalizeOltWebProtocol(req.body?.webProtocol ?? existingDevice?.webProtocol);

    const hostCheck = await validateOltHostTarget(rawHost, {
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });
    if (!hostCheck.ok) {
      res.status(400).json({ error: hostCheck.error });
      return;
    }

    const snmpCommunity =
      String(req.body?.snmpCommunity ?? '').trim().slice(0, 80) ||
      existingDevice?.snmpCommunity ||
      'public';
    const webPassword =
      req.body?.webPassword !== undefined && String(req.body.webPassword).trim() !== ''
        ? String(req.body.webPassword).slice(0, 120)
        : existingDevice?.webPassword || '';

    const testRes = await testStoredOrDraftOlt({
      id: existingDevice?.id || 'olt-draft',
      name,
      clientOwner: String(req.body?.clientOwner ?? existingDevice?.clientOwner ?? '').trim(),
      ipHost: hostCheck.host,
      vendor,
      snmpCommunity,
      snmpPort,
      snmpProfile: String(req.body?.snmpProfile ?? existingDevice?.snmpProfile ?? 'v2c').trim() || 'v2c',
      webTelnetUser: String(req.body?.webTelnetUser ?? existingDevice?.webTelnetUser ?? '').trim(),
      webPassword,
      webProtocol,
      httpPort,
      httpsPort: httpsPort ?? existingDevice?.httpsPort,
      telnetPort: req.body?.telnetPort !== undefined ? telnetPort : existingDevice?.telnetPort ?? 23,
      mode,
      opticalEndpointPath:
        String(req.body?.opticalEndpointPath ?? existingDevice?.opticalEndpointPath ?? '/api/olt/onus').trim() ||
        '/api/olt/onus',
    });

    if (!testRes.ok) {
      res.status(502).json({ error: testRes.error });
      return;
    }

    res.json({
      ok: true,
      sysName: testRes.sysName,
      sysDescr: testRes.sysDescr,
      message: `${testRes.transport.toUpperCase()} কানেকশন সফল (${testRes.sysName} — ${testRes.sysDescr}).`,
    });
  });

  app.post('/api/olt/devices', requireAuth, requirePermission('olt'), async (req, res) => {
    const clientOwner = String(req.body?.clientOwner ?? '').trim().slice(0, 80);
    const name = String(req.body?.name ?? '').trim().slice(0, 80);
    const rawHost = String(req.body?.ipHost ?? '').trim().slice(0, 255);
    const vendor = normalizeOltVendor(req.body?.vendor);
    const snmpCommunity = String(req.body?.snmpCommunity ?? 'public').trim().slice(0, 80) || 'public';
    const snmpPort = parseOltPort(req.body?.snmpPort, 161);
    const snmpProfile = String(req.body?.snmpProfile ?? 'v2c').trim().slice(0, 60) || 'v2c';
    const webTelnetUser = String(req.body?.webTelnetUser ?? '').trim().slice(0, 80);
    const webPassword =
      req.body?.webPassword !== undefined ? String(req.body.webPassword).slice(0, 120) : '';
    const webProtocol = normalizeOltWebProtocol(req.body?.webProtocol);
    const httpPort = parseOltPort(req.body?.httpPort, 80);
    const httpsPort = parseOptionalOltPort(req.body?.httpsPort);
    const telnetPort = parseOltPort(req.body?.telnetPort, 23);
    const enabled = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
    const rawMode = String(req.body?.mode ?? 'snmp').trim().toLowerCase();
    const mode = rawMode === 'push' ? 'push' : rawMode === 'api' ? 'api' : 'snmp';
    const opticalEndpointPath =
      String(req.body?.opticalEndpointPath ?? '/api/olt/onus').trim().slice(0, 200) ||
      '/api/olt/onus';
    const ponPortCount = parseOltPonPortCount(req.body?.ponPortCount);

    if (!name) {
      res.status(400).json({ error: 'OLT Name লিখুন।' });
      return;
    }
    if (snmpPort === null || httpPort === null || httpsPort === null || telnetPort === null) {
      res.status(400).json({ error: 'SNMP, HTTP, HTTPS ও Telnet Port অবশ্যই 1 থেকে 65535 এর মধ্যে হতে হবে।' });
      return;
    }

    let ipHost = sanitizeOltHostInput(rawHost);
    if (mode !== 'push' || ipHost) {
      const hostCheck = await validateOltHostTarget(rawHost, {
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      if (!hostCheck.ok) {
        res.status(400).json({ error: hostCheck.error });
        return;
      }
      ipHost = hostCheck.host;
    }

    const nowIso = new Date().toISOString();
    const device: StoredOltDevice = {
      id: `olt-${crypto.randomUUID().slice(0, 8)}`,
      clientOwner,
      name,
      ipHost,
      vendor,
      snmpCommunity,
      snmpPort,
      snmpProfile,
      webTelnetUser,
      webPassword,
      webProtocol,
      httpPort,
      ...(httpsPort ? { httpsPort } : {}),
      telnetPort,
      enabled,
      mode,
      opticalEndpointPath,
      ...(ponPortCount ? { ponPortCount } : {}),
      ingestSecret: generateIngestToken('olt'),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const list = ensureOltsInitialized();
    list.push(device);
    syncLegacyOltConfigFromList();
    await persistDatabase(db);

    res.status(201).json({
      ok: true,
      deviceId: device.id,
      message: `${device.vendor} OLT "${device.name}" যুক্ত হয়েছে।`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.put('/api/olt/devices/:id', requireAuth, requirePermission('olt'), async (req, res) => {
    const list = ensureOltsInitialized();
    const device = list.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({
        error: 'OLT ডিভাইস খুঁজে পাওয়া যায়নি (সার্ভারে এই আইডি নেই)। তালিকা রিফ্রেশ করে নতুন করে Save করুন।',
        staleOlt: true,
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }

    const hasOwn = (k: string) => Object.prototype.hasOwnProperty.call(req.body || {}, k);
    const nextName = hasOwn('name') ? String(req.body.name ?? '').trim().slice(0, 80) : device.name;
    if (!nextName) {
      res.status(400).json({ error: 'OLT Name খালি রাখা যাবে না।' });
      return;
    }

    const snmpPort = hasOwn('snmpPort')
      ? parseOltPort(req.body.snmpPort, 161)
      : device.snmpPort;
    const httpPort = hasOwn('httpPort')
      ? parseOltPort(req.body.httpPort, 80)
      : device.httpPort;
    const httpsPort = hasOwn('httpsPort')
      ? parseOptionalOltPort(req.body.httpsPort)
      : device.httpsPort;
    const telnetPort = hasOwn('telnetPort')
      ? parseOltPort(req.body.telnetPort, 23)
      : device.telnetPort ?? 23;
    if (snmpPort === null || httpPort === null || httpsPort === null || telnetPort === null) {
      res.status(400).json({ error: 'SNMP, HTTP, HTTPS ও Telnet Port অবশ্যই 1 থেকে 65535 এর মধ্যে হতে হবে।' });
      return;
    }

    const rawMode = hasOwn('mode')
      ? String(req.body.mode ?? '').trim().toLowerCase()
      : device.mode;
    const mode = rawMode === 'push' ? 'push' : rawMode === 'api' ? 'api' : 'snmp';

    let nextIpHost = device.ipHost;
    if (hasOwn('ipHost')) {
      const rawHost = String(req.body.ipHost ?? '').trim().slice(0, 255);
      if (mode !== 'push' || rawHost) {
        const hostCheck = await validateOltHostTarget(rawHost, {
          allowPrivateLan: ALLOW_PRIVATE_LAN,
        });
        if (!hostCheck.ok) {
          res.status(400).json({ error: hostCheck.error });
          return;
        }
        nextIpHost = hostCheck.host;
      } else {
        nextIpHost = '';
      }
    }

    if (hasOwn('clientOwner')) {
      device.clientOwner = String(req.body.clientOwner ?? '').trim().slice(0, 80);
    }
    device.name = nextName;
    device.ipHost = nextIpHost;
    if (hasOwn('vendor')) device.vendor = normalizeOltVendor(req.body.vendor);
    if (hasOwn('snmpCommunity') && String(req.body.snmpCommunity ?? '').trim() !== '') {
      device.snmpCommunity =
        String(req.body.snmpCommunity).trim().slice(0, 80) || device.snmpCommunity;
    }
    device.snmpPort = snmpPort;
    if (hasOwn('snmpProfile')) {
      device.snmpProfile = String(req.body.snmpProfile ?? '').trim().slice(0, 60) || 'v2c';
    }
    if (hasOwn('webTelnetUser')) {
      device.webTelnetUser = String(req.body.webTelnetUser ?? '').trim().slice(0, 80);
    }
    if (hasOwn('webPassword') && String(req.body.webPassword ?? '').trim() !== '') {
      device.webPassword = String(req.body.webPassword).slice(0, 120);
    }
    if (hasOwn('webProtocol')) {
      device.webProtocol = normalizeOltWebProtocol(req.body.webProtocol);
    }
    device.httpPort = httpPort;
    if (hasOwn('httpsPort')) {
      if (httpsPort) device.httpsPort = httpsPort;
      else delete device.httpsPort;
    }
    device.telnetPort = telnetPort;
    if (hasOwn('enabled')) device.enabled = Boolean(req.body.enabled);
    device.mode = mode;
    if (hasOwn('opticalEndpointPath')) {
      device.opticalEndpointPath =
        String(req.body.opticalEndpointPath ?? '/api/olt/onus').trim().slice(0, 200) ||
        '/api/olt/onus';
    }
    if (hasOwn('ponPortCount')) {
      const nextCount = parseOltPonPortCount(req.body.ponPortCount);
      if (nextCount) device.ponPortCount = nextCount;
      else delete device.ponPortCount;
    }
    device.lastError = undefined;
    device.updatedAt = new Date().toISOString();

    syncLegacyOltConfigFromList();
    await persistDatabase(db);

    res.json({
      ok: true,
      deviceId: device.id,
      message: `${device.vendor} OLT "${device.name}" আপডেট হয়েছে।`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.delete('/api/olt/devices/:id', requireAuth, requirePermission('olt'), async (req, res) => {
    const list = ensureOltsInitialized();
    const idx = list.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'OLT ডিভাইস খুঁজে পাওয়া যায়নি।' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    db.olts = list;
    db.oltOnus = (db.oltOnus || []).filter((o) => o.oltId !== removed.id);
    if (list.length === 0) {
      db.oltOnus = [];
      delete db.oltConfig;
    } else {
      syncLegacyOltConfigFromList();
    }
    await persistDatabase(db);

    res.json({
      ok: true,
      message: `OLT "${removed.name}" মুছে ফেলা হয়েছে।`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post('/api/olt/devices/:id/test', requireAuth, requirePermission('olt'), async (req, res) => {
    const list = ensureOltsInitialized();
    const device = list.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({
        error: 'OLT ডিভাইস খুঁজে পাওয়া যায়নি। তালিকা রিফ্রেশ করে আবার চেষ্টা করুন।',
        staleOlt: true,
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }
    if (!device.ipHost) {
      res.status(400).json({ error: `${device.name}-এর IP/Host সেট করা নেই।` });
      return;
    }

    const testRes = await testStoredOrDraftOlt({
      id: device.id,
      name: device.name,
      clientOwner: device.clientOwner,
      ipHost: device.ipHost,
      vendor: device.vendor,
      snmpCommunity: device.snmpCommunity || 'public',
      snmpPort: Number(device.snmpPort) || 161,
      snmpProfile: device.snmpProfile || 'v2c',
      webTelnetUser: device.webTelnetUser || '',
      webPassword: device.webPassword || '',
      webProtocol: device.webProtocol,
      httpPort: Number(device.httpPort) || 80,
      httpsPort: device.httpsPort,
      telnetPort: device.telnetPort || 23,
      mode: device.mode,
      opticalEndpointPath: device.opticalEndpointPath,
    });

    if (!testRes.ok) {
      device.lastError = testRes.error;
      syncLegacyOltConfigFromList();
      await persistDatabase(db);
      res.status(502).json({
        error: testRes.error,
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }

    device.sysName = testRes.sysName;
    device.sysDescr = testRes.sysDescr;
    device.lastError = undefined;
    device.updatedAt = new Date().toISOString();
    syncLegacyOltConfigFromList();
    await persistDatabase(db);

    res.json({
      ok: true,
      sysName: testRes.sysName,
      sysDescr: testRes.sysDescr,
      message: `${testRes.transport.toUpperCase()} কানেকশন সফল (${testRes.sysName} — ${testRes.sysDescr}).`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post('/api/olt/devices/:id/sync', requireAuth, requirePermission('olt'), async (req, res) => {
    const list = ensureOltsInitialized();
    const device = list.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({
        error: 'OLT ডিভাইস খুঁজে পাওয়া যায়নি। তালিকা রিফ্রেশ করে আবার চেষ্টা করুন।',
        staleOlt: true,
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }

    const result = await pollStoredOltDevice(device, {
      allowPrivateLan: ALLOW_PRIVATE_LAN,
    });
    const nowIso = new Date().toISOString();

    if (!result.ok) {
      device.lastError = result.error;
      syncLegacyOltConfigFromList();
      saveDatabase(db);
      res.status(502).json({
        error: result.error,
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }

    const prevOnus = db.oltOnus || [];
    const mergedOnus = mergeIncomingVsolOnus(prevOnus, result.onus, device.id);
    db.oltOnus = mergedOnus;
    const corr = applyLiveOltMikrotikCorrelation();
    recordServerNetworkTransitions({ prevOnus, nextOnus: db.oltOnus });

    device.lastSyncAt = nowIso;
    device.lastError = undefined;
    device.isDemoPreview = false;
    if (result.sysName) device.sysName = result.sysName;
    if (result.sysDescr) device.sysDescr = result.sysDescr;
    if (result.ponPorts && result.ponPorts.length > 0) {
      device.ponPorts = result.ponPorts;
    }
    device.updatedAt = nowIso;
    syncLegacyOltConfigFromList();

    if (corr.customersChanged) {
      await persistDatabase(db);
    } else {
      saveDatabase(db);
    }

    res.json({
      ok: true,
      count: result.onus.length,
      matchedPppoeCount: corr.matchedPppoeCount,
      message: `${device.name} (${device.vendor}) থেকে ${result.onus.length}টি ONU সিঙ্ক হয়েছে (${corr.matchedPppoeCount}টি MikroTik PPPoE ID-তে ম্যাচ)।`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post(
    '/api/olt/devices/:id/rotate-secret',
    requireAuth,
    requirePermission('olt'),
    (req, res) => {
      const list = ensureOltsInitialized();
      const device = list.find((d) => d.id === req.params.id);
      if (!device) {
        res.status(404).json({ error: 'OLT ডিভাইস খুঁজে পাওয়া যায়নি।' });
        return;
      }
      const secret = generateIngestToken('olt');
      device.ingestSecret = secret;
      device.updatedAt = new Date().toISOString();
      syncLegacyOltConfigFromList();
      saveDatabase(db);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        ingestSecret: secret,
        snapshot: buildCurrentOltSnapshot(),
      });
    }
  );

  app.post('/api/olt/config', requireAuth, requirePermission('olt'), async (req, res) => {
    const rawMode = String(req.body?.mode ?? 'api').trim().toLowerCase();
    const mode = rawMode === 'push' ? 'push' : rawMode === 'snmp' ? 'snmp' : 'api';
    const apiUrl = String(req.body?.apiUrl ?? '').trim().slice(0, 500);
    const oltModel = String(req.body?.oltModel ?? 'VSOL EPON V1600D').trim().slice(0, 80);
    const username = String(req.body?.username ?? '').trim().slice(0, 80);
    const newPassword =
      req.body?.password !== undefined ? String(req.body.password).slice(0, 120) : undefined;
    const opticalEndpointPath = String(req.body?.opticalEndpointPath ?? '/api/olt/onus')
      .trim()
      .slice(0, 200);
    const autoSyncEnabled = Boolean(req.body?.autoSyncEnabled);

    if (mode === 'api' && apiUrl) {
      const check = await validateExternalHardwareUrl(apiUrl, {
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    const prev = db.oltConfig;
    const ingestSecret =
      prev?.ingestSecret || process.env.VSOL_OLT_INGEST_SECRET || generateIngestToken('olt');
    const resolvedPassword =
      newPassword && newPassword.trim() !== '' ? newPassword : prev?.password || '';

    db.oltConfig = {
      apiUrl,
      oltModel: oltModel || 'VSOL EPON V1600D',
      username,
      password: resolvedPassword,
      opticalEndpointPath: opticalEndpointPath || '/api/olt/onus',
      mode: mode === 'push' ? 'push' : 'api',
      autoSyncEnabled,
      ingestSecret,
      lastSyncAt: prev?.lastSyncAt,
      lastError: undefined,
      isDemoPreview: prev?.isDemoPreview,
    };

    const list = ensureOltsInitialized();
    const host = sanitizeOltHostInput(apiUrl);
    let httpPort = 80;
    try {
      if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
        const u = new URL(apiUrl);
        httpPort = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
      }
    } catch {
      // ignore
    }
    const nowIso = new Date().toISOString();
    if (list.length === 0) {
      list.push({
        id: 'olt-primary',
        clientOwner: 'SpeedNet Rupsha',
        name: oltModel || 'Primary OLT',
        ipHost: host,
        vendor: normalizeOltVendor(oltModel),
        snmpCommunity: 'public',
        snmpPort: 161,
        snmpProfile: 'v2c',
        webTelnetUser: username,
        webPassword: resolvedPassword,
        httpPort: Number.isFinite(httpPort) && httpPort > 0 ? httpPort : 80,
        enabled: autoSyncEnabled,
        mode,
        opticalEndpointPath: opticalEndpointPath || '/api/olt/onus',
        ingestSecret,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    saveDatabase(db);

    res.json({
      ok: true,
      message: 'OLT API কনফিগারেশন সেভ হয়েছে।',
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.delete('/api/olt/config', requireAuth, requirePermission('olt'), async (_req, res) => {
    delete db.oltConfig;
    db.olts = [];
    db.oltOnus = [];
    await persistDatabase(db);
    res.json({
      ok: true,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post('/api/olt/rotate-secret', requireAuth, requirePermission('olt'), (_req, res) => {
    const secret = generateIngestToken('olt');
    const list = ensureOltsInitialized();
    if (list.length > 0) {
      list[0].ingestSecret = secret;
      list[0].updatedAt = new Date().toISOString();
      syncLegacyOltConfigFromList();
    } else {
      db.oltConfig = {
        apiUrl: db.oltConfig?.apiUrl || '',
        oltModel: db.oltConfig?.oltModel || 'VSOL EPON V1600D',
        username: db.oltConfig?.username || '',
        password: db.oltConfig?.password || '',
        opticalEndpointPath: db.oltConfig?.opticalEndpointPath || '/api/olt/onus',
        mode: db.oltConfig?.mode || 'push',
        autoSyncEnabled: Boolean(db.oltConfig?.autoSyncEnabled),
        ingestSecret: secret,
        lastSyncAt: db.oltConfig?.lastSyncAt,
        lastError: db.oltConfig?.lastError,
        isDemoPreview: db.oltConfig?.isDemoPreview,
      };
    }
    saveDatabase(db);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ingestSecret: secret,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post('/api/olt/sync', requireAuth, requirePermission('olt'), async (_req, res) => {
    const list = ensureOltsInitialized();
    const pollable = list.filter((d) => d.enabled && d.mode !== 'push' && d.ipHost);

    if (pollable.length === 0) {
      res.status(400).json({
        error:
          list.length === 0
            ? 'প্রথমে অন্তত একটি OLT ডিভাইস যুক্ত করুন অথবা Push Collector / Sample Preview ব্যবহার করুন।'
            : 'কোনো Enabled OLT (SNMP/API মোডে) পাওয়া যায়নি। OLT Enable অন করুন অথবা Push Collector ব্যবহার করুন।',
      });
      return;
    }

    let totalSyncedOnus = 0;
    const syncedNames: string[] = [];
    const errors: string[] = [];
    const nowIso = new Date().toISOString();

    for (const device of pollable) {
      const result = await pollStoredOltDevice(device, {
        allowPrivateLan: ALLOW_PRIVATE_LAN,
      });
      if (result.ok) {
        const prevOnus = db.oltOnus || [];
        const mergedOnus = mergeIncomingVsolOnus(prevOnus, result.onus, device.id);
        db.oltOnus = mergedOnus;
        device.lastSyncAt = nowIso;
        device.lastError = undefined;
        device.isDemoPreview = false;
        if (result.sysName) device.sysName = result.sysName;
        if (result.sysDescr) device.sysDescr = result.sysDescr;
        if (result.ponPorts && result.ponPorts.length > 0) {
          device.ponPorts = result.ponPorts;
        }
        device.updatedAt = nowIso;
        totalSyncedOnus += result.onus.length;
        syncedNames.push(device.name);
      } else {
        device.lastError = result.error;
        errors.push(result.error);
      }
    }

    const prevOnus = db.oltOnus || [];
    const corr = applyLiveOltMikrotikCorrelation();
    recordServerNetworkTransitions({ prevOnus, nextOnus: db.oltOnus || [] });
    syncLegacyOltConfigFromList();

    if (corr.customersChanged) {
      await persistDatabase(db);
    } else {
      saveDatabase(db);
    }

    if (syncedNames.length === 0 && errors.length > 0) {
      res.status(502).json({
        error: errors.join(' | '),
        snapshot: buildCurrentOltSnapshot(),
      });
      return;
    }

    res.json({
      ok: errors.length === 0,
      count: totalSyncedOnus,
      matchedPppoeCount: corr.matchedPppoeCount,
      errors,
      message: `${syncedNames.join(', ')} থেকে মোট ${totalSyncedOnus}টি ONU সিঙ্ক হয়েছে (${corr.matchedPppoeCount}টি MikroTik PPPoE ID-তে ম্যাচ)।${
        errors.length > 0 ? ` ত্রুটি: ${errors.join(' | ')}` : ''
      }`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.post('/api/olt/demo-preview', requireAuth, requirePermission('olt'), (_req, res) => {
    const list = ensureOltsInitialized();
    const nowIso = new Date().toISOString();
    if (list.length === 0) {
      list.push({
        id: 'olt-demo',
        clientOwner: 'SpeedNet Rupsha',
        name: 'Rupsha Demo OLT',
        ipHost: '192.168.10.2',
        vendor: 'VSOL',
        snmpCommunity: 'public',
        snmpPort: 161,
        snmpProfile: 'VSOL EPON',
        webTelnetUser: 'admin',
        webPassword: '',
        httpPort: 80,
        enabled: true,
        mode: 'snmp',
        opticalEndpointPath: '/api/olt/onus',
        ingestSecret: process.env.VSOL_OLT_INGEST_SECRET || generateIngestToken('olt'),
        lastSyncAt: nowIso,
        isDemoPreview: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } else {
      list[0].lastSyncAt = nowIso;
      list[0].lastError = undefined;
      list[0].isDemoPreview = true;
    }

    const targetOlt = list[0];
    const onus = buildDemoVsolOnus(db.customers).map((o) => ({
      ...o,
      oltId: targetOlt.id,
      oltName: targetOlt.name,
      vendor: targetOlt.vendor,
      ...(targetOlt.clientOwner ? { clientOwner: targetOlt.clientOwner } : {}),
    }));
    db.oltOnus = onus;
    applyLiveOltMikrotikCorrelation();
    syncLegacyOltConfigFromList();
    saveDatabase(db);
    res.json({
      ok: true,
      message: `${onus.length}টি ONU-এর অপটিক্যাল স্যাম্পল প্রিভিউ (dBm, Laser, Distance) লোড হয়েছে।`,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  app.delete('/api/olt/onus', requireAuth, requirePermission('olt'), (_req, res) => {
    db.oltOnus = [];
    for (const d of ensureOltsInitialized()) {
      d.isDemoPreview = false;
      d.lastError = undefined;
    }
    if (db.oltConfig) {
      db.oltConfig.isDemoPreview = false;
      db.oltConfig.lastError = undefined;
    }
    saveDatabase(db);
    res.json({
      ok: true,
      snapshot: buildCurrentOltSnapshot(),
    });
  });

  // Accepts either authenticated portal user (olt perm) OR LAN OLT collector with X-Ingest-Secret
  app.post('/api/olt/ingest', async (req: AuthedRequest, res, next) => {
    try {
      const providedSecret = String(
        req.get('x-ingest-secret') ?? req.body?.secret ?? ''
      ).trim();
      const list = ensureOltsInitialized();
      const requestedOltId = String(req.body?.oltId ?? req.query?.oltId ?? '').trim();

      let matchedDevice: StoredOltDevice | undefined;
      if (providedSecret) {
        matchedDevice = list.find(
          (d) => d.ingestSecret && verifyConstantTimeSecret(providedSecret, d.ingestSecret)
        );
      }
      const fallbackExpected =
        db.oltConfig?.ingestSecret || process.env.VSOL_OLT_INGEST_SECRET || '';
      const secretOk = Boolean(
        matchedDevice ||
          (providedSecret &&
            fallbackExpected &&
            verifyConstantTimeSecret(providedSecret, fallbackExpected))
      );

      if (!secretOk) {
        const authResult = getAuthenticatedEmployee(req);
        if (!authResult || !authResult.employee.permissions.olt) {
          res.status(401).json({ error: 'Unauthorized OLT ingest token or session.' });
          return;
        }
        if (authResult.viaCookie && !verifyCsrfForCookieMutation(req)) {
          res.status(403).json({ error: 'Cross-site request rejected.' });
          return;
        }
      }

      if (!matchedDevice && requestedOltId) {
        matchedDevice = list.find((d) => d.id === requestedOltId);
      }
      if (!matchedDevice && list.length > 0) {
        matchedDevice = list[0];
      }

      const rawPayload = req.body?.onus ?? req.body?.data ?? req.body;
      const parsedOnus = parseVsolOltOnuPayload(rawPayload);
      const stampedOnus = matchedDevice
        ? parsedOnus.map((o) => ({
            ...o,
            oltId: matchedDevice!.id,
            oltName: matchedDevice!.name,
            vendor: matchedDevice!.vendor,
            ...(matchedDevice!.clientOwner ? { clientOwner: matchedDevice!.clientOwner } : {}),
          }))
        : parsedOnus;
      const nowIso = new Date().toISOString();

      const prevOnus = db.oltOnus || [];
      const mergedOnus = mergeIncomingVsolOnus(prevOnus, stampedOnus, matchedDevice?.id);
      db.oltOnus = mergedOnus;
      const corr = applyLiveOltMikrotikCorrelation();
      recordServerNetworkTransitions({ prevOnus, nextOnus: db.oltOnus });

      if (matchedDevice) {
        matchedDevice.lastSyncAt = nowIso;
        matchedDevice.lastError = undefined;
        matchedDevice.isDemoPreview = false;
        matchedDevice.updatedAt = nowIso;
      }
      syncLegacyOltConfigFromList();

      if (corr.customersChanged) {
        await persistDatabase(db);
      } else {
        saveDatabase(db);
      }

      res.json({
        ok: true,
        count: stampedOnus.length,
        matchedPppoeCount: corr.matchedPppoeCount,
        message: `${stampedOnus.length}টি OLT ONU অপটিক্যাল ডাটা আপডেট হয়েছে (${corr.matchedPppoeCount}টি PPPoE ID-তে ম্যাচ)।`,
        snapshot: buildCurrentOltSnapshot(),
      });
    } catch (err) {
      next(err);
    }
  });

  // Unified Network / OLT Dashboard Sync & Demo endpoints
  app.post('/api/network/sync-now', requireAuth, async (req: AuthedRequest, res) => {
    const emp = req.employee!;
    if (
      !emp.permissions.oltDashboard &&
      !emp.permissions.networkDiagram &&
      !emp.permissions.olt &&
      !emp.permissions.mikrotik
    ) {
      res.status(403).json({ error: 'Permission denied for network dashboard sync.' });
      return;
    }

    const syncRes = await runScheduledNetworkSync(true);
    res.json({
      ok: syncRes.errors.length === 0,
      mikrotikSynced: syncRes.mikrotikSynced,
      oltSynced: syncRes.oltSynced,
      errors: syncRes.errors,
      message:
        syncRes.mikrotikSynced || syncRes.oltSynced
          ? 'MikroTik ও OLT লাইভ স্ট্যাটাস সফলভাবে সিঙ্ক হয়েছে।'
          : syncRes.errors.length > 0
            ? syncRes.errors.join(' | ')
            : 'কোনো Enabled OLT/MikroTik কানেকশন পাওয়া যায়নি।',
      customers: db.customers,
      mikrotikSessions: db.mikrotikSessions || [],
      oltOnus: db.oltOnus || [],
      networkEvents: recentNetworkEvents.slice(0, 50),
      networkSummary: buildNetworkConnectionSummary(
        db.mikrotikConfig,
        db.oltConfig,
        ensureOltsInitialized(),
        db.oltOnus || []
      ),
    });
  });

  app.post('/api/network/demo-preview', requireAuth, (req: AuthedRequest, res) => {
    const emp = req.employee!;
    if (!emp.permissions.oltDashboard && !emp.permissions.olt && !emp.permissions.mikrotik) {
      res.status(403).json({ error: 'Permission denied for network preview.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const sessions = buildDemoMikrotikSessions(db.customers);
    const list = ensureOltsInitialized();
    if (list.length === 0) {
      list.push({
        id: 'olt-demo',
        clientOwner: 'SpeedNet Rupsha',
        name: 'Rupsha Demo OLT',
        ipHost: '192.168.10.2',
        vendor: 'VSOL',
        snmpCommunity: 'public',
        snmpPort: 161,
        snmpProfile: 'VSOL EPON',
        webTelnetUser: 'admin',
        webPassword: '',
        httpPort: 80,
        enabled: true,
        mode: 'snmp',
        opticalEndpointPath: '/api/olt/onus',
        ingestSecret: process.env.VSOL_OLT_INGEST_SECRET || generateIngestToken('olt'),
        lastSyncAt: nowIso,
        isDemoPreview: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } else {
      list[0].lastSyncAt = nowIso;
      list[0].lastError = undefined;
      list[0].isDemoPreview = true;
    }
    const targetOlt = list[0];
    const onus = buildDemoVsolOnus(db.customers).map((o) => ({
      ...o,
      oltId: targetOlt.id,
      oltName: targetOlt.name,
      vendor: targetOlt.vendor,
      ...(targetOlt.clientOwner ? { clientOwner: targetOlt.clientOwner } : {}),
    }));

    db.mikrotikSessions = sessions;
    db.mikrotikConfig = {
      ...(db.mikrotikConfig || {}),
      apiUrl: db.mikrotikConfig?.apiUrl || '',
      username: db.mikrotikConfig?.username || 'api-read',
      password: db.mikrotikConfig?.password || '',
      routerName: db.mikrotikConfig?.routerName || 'SpeedNet Core MikroTik',
      mode: db.mikrotikConfig?.mode || 'hybrid',
      autoSyncEnabled: db.mikrotikConfig?.autoSyncEnabled ?? true,
      ingestSecret:
        db.mikrotikConfig?.ingestSecret ||
        process.env.MIKROTIK_INGEST_SECRET ||
        generateIngestToken('mk'),
      lastSyncAt: nowIso,
      lastPingMs: 9,
      lastError: undefined,
      isDemoPreview: true,
    };

    db.oltOnus = onus;
    applyLiveOltMikrotikCorrelation();
    syncLegacyOltConfigFromList();

    saveDatabase(db);
    res.json({
      ok: true,
      message: `${onus.length}টি ONU ও ${sessions.length}টি PPPoE সেশনের স্যাম্পল প্রিভিউ লোড হয়েছে।`,
      mikrotikSessions: db.mikrotikSessions,
      oltOnus: db.oltOnus,
      networkSummary: buildNetworkConnectionSummary(
        db.mikrotikConfig,
        db.oltConfig,
        ensureOltsInitialized(),
        db.oltOnus || []
      ),
    });
  });

  // Update PON / Area / TJ Box / Distance directly from OLT Dashboard Pop-up Modal
  app.put('/api/olt/onus/:id/location', requireAuth, async (req: AuthedRequest, res) => {
    const emp = req.employee!;
    if (
      !emp.permissions.oltDashboard &&
      !emp.permissions.networkDiagram &&
      !emp.permissions.olt &&
      !emp.permissions.pon &&
      !emp.permissions.customers
    ) {
      res.status(403).json({ error: 'Permission denied to update ONU PON/TJ location.' });
      return;
    }

    const onu = (db.oltOnus || []).find((o) => o.id === req.params.id);
    if (!onu) {
      res.status(404).json({ error: 'ONU record not found.' });
      return;
    }

    const ponId = String(req.body?.ponId ?? '').trim().slice(0, 60);
    if (ponId && !(db.pons || []).some((p) => p.id === ponId)) {
      res.status(400).json({ error: 'Selected PON group not found.' });
      return;
    }

    const area =
      req.body?.area !== undefined ? String(req.body.area ?? '').trim().slice(0, 80) : undefined;
    const tjNumber =
      req.body?.tjNumber !== undefined
        ? String(req.body.tjNumber ?? '').trim().slice(0, 40)
        : undefined;
    const rawOltToTj = req.body?.oltToTjMeters;
    const parsedOltToTj =
      rawOltToTj !== undefined && rawOltToTj !== null && rawOltToTj !== ''
        ? Number(rawOltToTj)
        : Number.NaN;
    const oltToTjMeters =
      rawOltToTj !== undefined
        ? Number.isFinite(parsedOltToTj) && parsedOltToTj >= 0
          ? Math.round(parsedOltToTj)
          : null
        : undefined;
    const rawTjDist = req.body?.tjDistanceMeters;
    const parsedTjDist =
      rawTjDist !== undefined && rawTjDist !== null && rawTjDist !== ''
        ? Number(rawTjDist)
        : Number.NaN;
    const tjDistanceMeters =
      rawTjDist !== undefined
        ? Number.isFinite(parsedTjDist) && parsedTjDist >= 0
          ? Math.round(parsedTjDist)
          : null
        : undefined;

    const rawOltDist = req.body?.distanceMeters;
    const parsedOltDist =
      rawOltDist !== undefined && rawOltDist !== null && rawOltDist !== ''
        ? Number(rawOltDist)
        : Number.NaN;
    const distanceMeters =
      rawOltDist !== undefined
        ? Number.isFinite(parsedOltDist) && parsedOltDist >= 0
          ? Math.round(parsedOltDist)
          : null
        : undefined;

    const ponPort =
      req.body?.ponPort !== undefined
        ? String(req.body.ponPort ?? '').trim().slice(0, 40)
        : undefined;

    if (ponPort) onu.ponPort = ponPort;
    if (tjNumber !== undefined) {
      if (tjNumber) onu.tjNumber = tjNumber;
      else delete onu.tjNumber;
    }
    if (oltToTjMeters !== undefined) {
      onu.oltToTjMeters = oltToTjMeters;
    }
    if (tjDistanceMeters !== undefined) {
      onu.tjDistanceMeters = tjDistanceMeters;
    }
    if (distanceMeters !== undefined) {
      onu.distanceMeters = distanceMeters;
    } else if (oltToTjMeters !== undefined && oltToTjMeters !== null && tjDistanceMeters !== undefined && tjDistanceMeters !== null) {
      onu.distanceMeters = oltToTjMeters + tjDistanceMeters;
    }

    const matchedCustId = String(req.body?.customerId ?? '').trim();
    const targetCustomer = matchedCustId
      ? db.customers.find((c) => c.id === matchedCustId)
      : db.customers.find(
          (c) =>
            (onu.custId && c.custId.toLowerCase() === onu.custId.toLowerCase()) ||
            (onu.pppoeUsername &&
              c.pppoeUsername?.toLowerCase() === onu.pppoeUsername.toLowerCase()) ||
            (c.onuMac &&
              normalizeMacAddress(c.onuMac) === normalizeMacAddress(onu.macOrSn))
        );

    const nowIso = new Date().toISOString();
    if (targetCustomer) {
      if (req.body?.ponId !== undefined) {
        if (ponId) targetCustomer.ponId = ponId;
        else delete targetCustomer.ponId;
      }
      if (area !== undefined) targetCustomer.area = area;
      if (tjNumber !== undefined) {
        if (tjNumber) targetCustomer.tjNumber = tjNumber;
        else delete targetCustomer.tjNumber;
      }
      if (oltToTjMeters !== undefined) {
        if (oltToTjMeters !== null) targetCustomer.oltToTjMeters = oltToTjMeters;
        else delete targetCustomer.oltToTjMeters;
      }
      if (tjDistanceMeters !== undefined) {
        if (tjDistanceMeters !== null) targetCustomer.tjDistanceMeters = tjDistanceMeters;
        else delete targetCustomer.tjDistanceMeters;
      }
      targetCustomer.updatedAt = nowIso;
    }

    await persistDatabase(db);
    res.json({
      ok: true,
      message: 'PON, TJ Box ও দূরত্বের তথ্য সেভ হয়েছে।',
      oltOnus: db.oltOnus || [],
      customers: db.customers,
    });
  });

  // ---------------------------------------------------------------------------
  // Admin Broadcast Push Notifications & PWA Device Subscriptions (Web Push VAPID)
  // ---------------------------------------------------------------------------
  function toPublicPushDevice(sub: StoredPushSubscription): PushDevicePublic {
    let endpointHost = 'push-service';
    try {
      endpointHost = new URL(sub.endpoint).hostname;
    } catch {
      // ignore
    }
    return {
      id: sub.id,
      employeeId: sub.employeeId,
      employeeName: sub.employeeName,
      employeeRole: sub.employeeRole,
      deviceLabel: sub.deviceLabel,
      endpointHost,
      createdAt: sub.createdAt,
      lastUsedAt: sub.lastUsedAt,
    };
  }

  function getVisibleBroadcastsForEmployee(emp: StoredEmployee): AdminBroadcastRecord[] {
    const all = Array.isArray(db.broadcastNotifications) ? db.broadcastNotifications : [];
    if (emp.role === 'Admin') {
      return all.slice(0, 50);
    }
    return all
      .filter((b) =>
        isSubscriptionTargetedByBroadcast(
          { employeeId: emp.id, employeeRole: emp.role },
          b.targetMode,
          b.targetValue
        )
      )
      .slice(0, 50);
  }

  async function ensureVapidKeysReady(): Promise<StoredVapidKeys> {
    if (IS_SERVERLESS && !hasHydratedFromSheets) {
      await ensureHydrated({ pushIfEmpty: false });
    }
    const { keys, created } = resolveVapidKeys(db.pushVapidKeys);
    if (created || !db.pushVapidKeys || db.pushVapidKeys.publicKey !== keys.publicKey) {
      db.pushVapidKeys = keys;
      await persistDatabase(db);
    }
    return keys;
  }

  app.get('/api/notifications/push-config', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      const vapid = await ensureVapidKeysReady();
      const subs = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
      const ownSubs = subs.filter((s) => s.employeeId === emp.id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        publicKey: vapid.publicKey,
        registeredDevicesCount: subs.length,
        isCurrentEmployeeRegistered: ownSubs.length > 0,
        ownDevicesCount: ownSubs.length,
        devices: (emp.role === 'Admin' ? subs : ownSubs).map(toPublicPushDevice),
        broadcasts: getVisibleBroadcastsForEmployee(emp),
        autoPushConfig: getResolvedAutoPushConfig(),
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/notifications/auto-push-config', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (emp.role !== 'Admin') {
        res.status(403).json({ error: 'Only Admin can update auto-push alert settings.' });
        return;
      }
      const cur = getResolvedAutoPushConfig();
      const body = req.body || {};
      const nextCfg: AutoPushConfig = {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : cur.enabled,
        notifyConnectionDown:
          typeof body.notifyConnectionDown === 'boolean'
            ? body.notifyConnectionDown
            : cur.notifyConnectionDown,
        notifyConnectionOnline:
          typeof body.notifyConnectionOnline === 'boolean'
            ? body.notifyConnectionOnline
            : cur.notifyConnectionOnline,
        notifyHighDb:
          typeof body.notifyHighDb === 'boolean' ? body.notifyHighDb : cur.notifyHighDb,
        includeWeakDb:
          typeof body.includeWeakDb === 'boolean' ? body.includeWeakDb : cur.includeWeakDb,
        highLossThresholdDbm:
          typeof body.highLossThresholdDbm === 'number' &&
          body.highLossThresholdDbm <= -20 &&
          body.highLossThresholdDbm >= -35
            ? body.highLossThresholdDbm
            : cur.highLossThresholdDbm,
      };
      db.autoPushConfig = nextCfg;
      await persistDatabase(db);
      res.json({ ok: true, autoPushConfig: nextCfg });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/push-subscribe', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (IS_SERVERLESS && !hasHydratedFromSheets) {
        await ensureHydrated({ pushIfEmpty: false });
      }
      const endpoint = String(req.body?.endpoint ?? '').trim();
      const p256dh = String(req.body?.keys?.p256dh ?? '').trim();
      const auth = String(req.body?.keys?.auth ?? '').trim();
      const deviceLabel = String(req.body?.deviceLabel ?? 'Web Device').trim().slice(0, 80);

      if (!validatePushEndpointSyntax(endpoint)) {
        res.status(400).json({ error: 'Invalid or insecure Web Push endpoint URL.' });
        return;
      }
      try {
        const pubBuf = base64UrlDecode(p256dh);
        const authBuf = base64UrlDecode(auth);
        if (pubBuf.length !== 65 || pubBuf[0] !== 0x04 || authBuf.length !== 16) {
          res.status(400).json({ error: 'Invalid Web Push encryption keys (p256dh/auth).' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Malformed Web Push subscription keys.' });
        return;
      }

      await ensureVapidKeysReady();
      const nowIso = new Date().toISOString();
      const subs = Array.isArray(db.pushSubscriptions) ? [...db.pushSubscriptions] : [];
      const existingIdx = subs.findIndex((s) => s.endpoint === endpoint);
      const userAgent = String(req.get('user-agent') || '').slice(0, 180);

      let subId: string;
      if (existingIdx !== -1) {
        subId = subs[existingIdx].id;
        subs[existingIdx] = {
          ...subs[existingIdx],
          keys: { p256dh, auth },
          employeeId: emp.id,
          employeeName: emp.name,
          employeeRole: emp.role,
          deviceLabel: deviceLabel || subs[existingIdx].deviceLabel,
          userAgent,
          lastUsedAt: nowIso,
        };
      } else {
        subId = `push-${crypto.randomUUID().slice(0, 10)}`;
        subs.unshift({
          id: subId,
          endpoint,
          keys: { p256dh, auth },
          employeeId: emp.id,
          employeeName: emp.name,
          employeeRole: emp.role,
          deviceLabel: deviceLabel || 'Web Device',
          userAgent,
          createdAt: nowIso,
          lastUsedAt: nowIso,
        });
      }

      db.pushSubscriptions = subs.slice(0, 150);
      await persistDatabase(db);

      res.json({
        ok: true,
        subscriptionId: subId,
        registeredDevicesCount: db.pushSubscriptions.length,
        devices: (emp.role === 'Admin'
          ? db.pushSubscriptions
          : db.pushSubscriptions.filter((s) => s.employeeId === emp.id)
        ).map(toPublicPushDevice),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/push-unsubscribe', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      const endpoint = String(req.body?.endpoint ?? '').trim();
      if (!endpoint) {
        res.status(400).json({ error: 'Push endpoint is required.' });
        return;
      }
      const prev = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
      const nextSubs = prev.filter((s) => {
        if (s.endpoint !== endpoint) return true;
        return emp.role !== 'Admin' && s.employeeId !== emp.id;
      });
      if (nextSubs.length !== prev.length) {
        db.pushSubscriptions = nextSubs;
        await persistDatabase(db);
      }
      res.json({ ok: true, registeredDevicesCount: (db.pushSubscriptions || []).length });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/notifications/push-devices/:id', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (emp.role !== 'Admin') {
        res.status(403).json({ error: 'Only Admin can remove registered notification devices.' });
        return;
      }
      const targetId = String(req.params.id || '').trim();
      const prev = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
      db.pushSubscriptions = prev.filter((s) => s.id !== targetId);
      await persistDatabase(db);
      res.json({
        ok: true,
        registeredDevicesCount: db.pushSubscriptions.length,
        devices: db.pushSubscriptions.map(toPublicPushDevice),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/notifications/broadcasts', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (IS_SERVERLESS && Date.now() - lastHydratedAt > 30_000) {
        await ensureHydrated({ pushIfEmpty: false });
      }
      const subs = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        broadcasts: getVisibleBroadcastsForEmployee(emp),
        registeredDevicesCount: subs.length,
        devices: (emp.role === 'Admin'
          ? subs
          : subs.filter((s) => s.employeeId === emp.id)
        ).map(toPublicPushDevice),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/broadcast', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (emp.role !== 'Admin') {
        res.status(403).json({ error: 'শুধুমাত্র Admin অ্যাকাউন্ট থেকে ব্রডকাস্ট নোটিফিকেশন পাঠানো যাবে।' });
        return;
      }

      if (IS_SERVERLESS && isSheetsDatabaseConfigured(db.appsScriptUrl)) {
        // Pull latest registered phone subscriptions across serverless instances before sending
        await ensureHydrated({ force: true, pushIfEmpty: false });
      }

      const title = String(req.body?.title ?? '').trim().slice(0, 120);
      const body = String(req.body?.body ?? '').trim().slice(0, 600);
      const rawPriority = String(req.body?.priority ?? 'info').trim();
      const priority: BroadcastPriority =
        rawPriority === 'urgent' || rawPriority === 'warning' ? rawPriority : 'info';
      const rawTargetMode = String(req.body?.targetMode ?? 'all').trim();
      const targetMode: BroadcastTargetMode =
        rawTargetMode === 'role' || rawTargetMode === 'employee' ? rawTargetMode : 'all';
      const targetValue = String(req.body?.targetValue ?? '').trim().slice(0, 80) || undefined;

      if (!title || !body) {
        res.status(400).json({ error: 'নোটিফিকেশনের Title এবং Message দুটিই লিখুন।' });
        return;
      }
      if (targetMode !== 'all' && !targetValue) {
        res.status(400).json({ error: 'টার্গেট রোল অথবা কর্মচারী সিলেক্ট করুন।' });
        return;
      }

      const vapid = await ensureVapidKeysReady();
      const nowIso = new Date().toISOString();
      const broadcastId = `bc-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;

      const allSubs = Array.isArray(db.pushSubscriptions) ? db.pushSubscriptions : [];
      const targetSubs = allSubs.filter((s) =>
        isSubscriptionTargetedByBroadcast(s, targetMode, targetValue)
      );

      const severity: 'critical' | 'warning' | 'success' =
        priority === 'urgent' ? 'critical' : priority === 'warning' ? 'warning' : 'success';

      const pushPayload: WebPushPayload = {
        title,
        body,
        tag: `broadcast-${broadcastId}`,
        severity,
        priority,
        url: '/#dashboard',
        broadcastId,
        sentByName: emp.name,
        timestamp: nowIso,
      };

      const pushStats = await broadcastWebPush(targetSubs, pushPayload, vapid);

      // Prune expired (404 / 410) device subscriptions cleanly
      if (pushStats.expiredIds.length > 0) {
        const expiredSet = new Set(pushStats.expiredIds);
        db.pushSubscriptions = allSubs.filter((s) => !expiredSet.has(s.id));
      }

      const record: StoredBroadcastNotification = {
        id: broadcastId,
        title,
        body,
        priority,
        targetMode,
        ...(targetValue ? { targetValue } : {}),
        sentById: emp.id,
        sentByName: emp.name,
        createdAt: nowIso,
        delivery: {
          targeted: pushStats.targeted,
          pushDelivered: pushStats.pushDelivered,
          pushFailed: pushStats.pushFailed,
          prunedExpired: pushStats.expiredIds.length,
        },
      };

      const prevBroadcasts = Array.isArray(db.broadcastNotifications)
        ? db.broadcastNotifications
        : [];
      db.broadcastNotifications = [record, ...prevBroadcasts].slice(0, 60);
      await persistDatabase(db);

      res.status(201).json({
        ok: true,
        broadcast: record,
        delivery: record.delivery,
        registeredDevicesCount: (db.pushSubscriptions || []).length,
        devices: (db.pushSubscriptions || []).map(toPublicPushDevice),
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/notifications/broadcast/:id', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const emp = req.employee!;
      if (emp.role !== 'Admin') {
        res.status(403).json({ error: 'Only Admin can delete broadcast notifications.' });
        return;
      }
      const targetId = String(req.params.id || '').trim();
      const prev = Array.isArray(db.broadcastNotifications) ? db.broadcastNotifications : [];
      db.broadcastNotifications = prev.filter((b) => b.id !== targetId);
      await persistDatabase(db);
      res.json({ ok: true, broadcasts: getVisibleBroadcastsForEmployee(emp) });
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Express JSON error fallback so serverless routes never return opaque blank 500 HTML
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    if (res.headersSent) return;
    const hideInternal = IS_SERVERLESS || process.env.NODE_ENV === 'production';
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({
      error: hideInternal ? 'সার্ভার ত্রুটি হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।' : `সার্ভার ত্রুটি: ${message}`,
    });
  });

  return app;
}
