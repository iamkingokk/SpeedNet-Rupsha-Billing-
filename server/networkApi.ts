import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type {
  Customer,
  CustomerStatus,
  MikrotikSession,
  MikrotikStatusSnapshot,
  NetworkConnectionSummary,
  VsolOltStatusSnapshot,
  VsolOnuRecord,
} from '../src/types/portal';
import {
  normalizeMacAddress,
  parseMikrotikSessionsPayload,
  parseVsolOltOnuPayload,
} from '../src/utils/network.js';

export interface StoredMikrotikConfig {
  apiUrl: string;
  username: string;
  password?: string;
  routerName: string;
  mode: 'rest' | 'push';
  autoSyncEnabled: boolean;
  ingestSecret?: string;
  lastSyncAt?: string;
  lastError?: string;
  isDemoPreview?: boolean;
}

export interface StoredOltConfig {
  apiUrl: string;
  oltModel: string;
  username: string;
  password?: string;
  opticalEndpointPath: string;
  mode: 'api' | 'push';
  autoSyncEnabled: boolean;
  ingestSecret?: string;
  lastSyncAt?: string;
  lastError?: string;
  isDemoPreview?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (cleaned === '::1' || cleaned === '::' || cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) {
    return true;
  }
  const v4MappedMatch = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(cleaned);
  const ipv4 = v4MappedMatch ? v4MappedMatch[1] : cleaned;

  if (net.isIPv4(ipv4)) {
    const parts = ipv4.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true;
    return false;
  }
  return false;
}

export function validateHardwareApiUrlSyntax(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 1024) {
    return { ok: false, error: 'অনুগ্রহ করে একটি বৈধ API URL দিন (যেমন https://router.example.com)।' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL ফরম্যাট সঠিক নয়। http:// বা https:// দিয়ে শুরু করুন।' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'শুধুমাত্র http:// অথবা https:// প্রোটোকল অনুমোদিত।' };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'URL-এর ভেতরে ইউজারনেম বা পাসওয়ার্ড লিখবেন না; আলাদা বক্সে দিন।',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return {
      ok: false,
      error:
        'লোকালহোস্ট বা ইন্টারনাল হোস্টনেম সরাসরি ক্লাউড সার্ভার থেকে অনুমোদিত নয়। পাবলিক DDNS / Tunnel URL দিন অথবা LAN Push Script ব্যবহার করুন।',
    };
  }

  if (isPrivateOrReservedIp(host)) {
    return {
      ok: false,
      error:
        'প্রাইভেট LAN IP (যেমন 192.168.x.x / 10.x.x.x) ক্লাউড সার্ভার থেকে সরাসরি কানেক্ট করা যায় না। পাবলিক IP / DDNS / Cloudflare Tunnel URL দিন, অথবা Push Script ব্যবহার করে লোকাল নেটওয়ার্ক থেকে লাইভ ডাটা পাঠান।',
    };
  }

  return { ok: true, url: parsed };
}

export async function validateExternalHardwareUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const syntaxCheck = validateHardwareApiUrlSyntax(rawUrl);
  if (!syntaxCheck.ok) return syntaxCheck;

  const host = syntaxCheck.url.hostname;
  if (!net.isIP(host)) {
    try {
      const records = await dns.lookup(host, { all: true });
      if (!records || records.length === 0) {
        return { ok: false, error: `হোস্টনেম (${host}) DNS-এ খুঁজে পাওয়া যায়নি।` };
      }
      if (records.some((r) => isPrivateOrReservedIp(r.address))) {
        return {
          ok: false,
          error:
            'উক্ত ডোমেইনটি প্রাইভেট বা রিজার্ভড IP-তে পয়েন্ট করছে। পাবলিক IP/Tunnel ব্যবহার করুন অথবা Push Script দিয়ে ডাটা পাঠান।',
        };
      }
    } catch {
      return {
        ok: false,
        error: `হোস্টনেম (${host}) রিজলভ করা যায়নি। ইন্টারনেট বা DDNS সেটিংস যাচাই করুন।`,
      };
    }
  }

  return syntaxCheck;
}

export function maskSecretPreview(secret: string | undefined): string {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function verifyConstantTimeSecret(provided: string, expected: string | undefined): boolean {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function generateIngestToken(prefix: 'mk' | 'olt'): string {
  return `${prefix}_${crypto.randomBytes(18).toString('hex')}`;
}

export function buildMikrotikPublicSnapshot(
  config: StoredMikrotikConfig | undefined,
  sessions: MikrotikSession[]
): MikrotikStatusSnapshot {
  const envUrl = String(process.env.MIKROTIK_API_URL || '').trim();
  const envUser = String(process.env.MIKROTIK_USERNAME || '').trim();
  const envPass = String(process.env.MIKROTIK_PASSWORD || '').trim();
  const envSecret = String(process.env.MIKROTIK_INGEST_SECRET || '').trim();

  const apiUrl = config?.apiUrl || envUrl;
  const username = config?.username || envUser;
  const hasPassword = Boolean(config?.password || envPass);
  const ingestSecret = config?.ingestSecret || envSecret;

  return {
    configured: Boolean(apiUrl || ingestSecret),
    apiUrl,
    username,
    hasPassword,
    routerName: config?.routerName || 'SpeedNet Core MikroTik',
    mode: config?.mode || 'rest',
    autoSyncEnabled: Boolean(config?.autoSyncEnabled),
    ingestSecretPreview: maskSecretPreview(ingestSecret),
    ingestEndpoint: '/api/mikrotik/ingest',
    lastSyncAt: config?.lastSyncAt || null,
    lastError: config?.lastError || null,
    isDemoPreview: Boolean(config?.isDemoPreview),
    sessions,
  };
}

export function buildVsolOltPublicSnapshot(
  config: StoredOltConfig | undefined,
  onus: VsolOnuRecord[]
): VsolOltStatusSnapshot {
  const envUrl = String(process.env.VSOL_OLT_API_URL || '').trim();
  const envUser = String(process.env.VSOL_OLT_USERNAME || '').trim();
  const envPass = String(process.env.VSOL_OLT_PASSWORD || '').trim();
  const envSecret = String(process.env.VSOL_OLT_INGEST_SECRET || '').trim();

  const apiUrl = config?.apiUrl || envUrl;
  const username = config?.username || envUser;
  const hasPassword = Boolean(config?.password || envPass);
  const ingestSecret = config?.ingestSecret || envSecret;

  return {
    configured: Boolean(apiUrl || ingestSecret),
    apiUrl,
    oltModel: config?.oltModel || 'VSOL EPON V1600D',
    username,
    hasPassword,
    opticalEndpointPath: config?.opticalEndpointPath || '/api/olt/onus',
    mode: config?.mode || 'api',
    autoSyncEnabled: Boolean(config?.autoSyncEnabled),
    ingestSecretPreview: maskSecretPreview(ingestSecret),
    ingestEndpoint: '/api/olt/ingest',
    lastSyncAt: config?.lastSyncAt || null,
    lastError: config?.lastError || null,
    isDemoPreview: Boolean(config?.isDemoPreview),
    onus,
  };
}

export function buildNetworkConnectionSummary(
  mikrotikConfig: StoredMikrotikConfig | undefined,
  oltConfig: StoredOltConfig | undefined
): NetworkConnectionSummary {
  const mkApiUrl = mikrotikConfig?.apiUrl || String(process.env.MIKROTIK_API_URL || '').trim();
  const mkSecret =
    mikrotikConfig?.ingestSecret || String(process.env.MIKROTIK_INGEST_SECRET || '').trim();
  const oltApiUrl = oltConfig?.apiUrl || String(process.env.VSOL_OLT_API_URL || '').trim();
  const oltSecret =
    oltConfig?.ingestSecret || String(process.env.VSOL_OLT_INGEST_SECRET || '').trim();

  return {
    mikrotikConfigured: Boolean(mkApiUrl || mkSecret),
    mikrotikRouterName: mikrotikConfig?.routerName || 'SpeedNet Core MikroTik',
    mikrotikMode: mikrotikConfig?.mode || 'rest',
    mikrotikAutoSync: Boolean(mikrotikConfig?.autoSyncEnabled),
    mikrotikLastSyncAt: mikrotikConfig?.lastSyncAt || null,
    mikrotikLastError: mikrotikConfig?.lastError || null,
    mikrotikDemo: Boolean(mikrotikConfig?.isDemoPreview),
    oltConfigured: Boolean(oltApiUrl || oltSecret),
    oltModel: oltConfig?.oltModel || 'VSOL EPON V1600D',
    oltMode: oltConfig?.mode || 'api',
    oltAutoSync: Boolean(oltConfig?.autoSyncEnabled),
    oltLastSyncAt: oltConfig?.lastSyncAt || null,
    oltLastError: oltConfig?.lastError || null,
    oltDemo: Boolean(oltConfig?.isDemoPreview),
  };
}

export async function pullMikrotikRestSessions(config: {
  apiUrl: string;
  username: string;
  password: string;
}): Promise<{ ok: true; sessions: MikrotikSession[] } | { ok: false; error: string }> {
  const validated = await validateExternalHardwareUrl(config.apiUrl);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const baseUrl = validated.url.toString().replace(/\/+$/, '');
  const restRoot = baseUrl.endsWith('/rest/ppp/active')
    ? baseUrl.slice(0, -'/ppp/active'.length)
    : baseUrl.endsWith('/rest/ppp/secret')
      ? baseUrl.slice(0, -'/ppp/secret'.length)
      : baseUrl.endsWith('/rest')
        ? baseUrl
        : `${baseUrl}/rest`;
  const activeEndpoint = `${restRoot}/ppp/active`;
  const secretEndpoint = `${restRoot}/ppp/secret`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (config.username || config.password) {
    const creds = Buffer.from(`${config.username}:${config.password}`).toString('base64');
    headers.Authorization = `Basic ${creds}`;
  }

  try {
    const [activeRes, secretRes] = await Promise.all([
      fetch(activeEndpoint, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
      }),
      fetch(secretEndpoint, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
      }).catch(() => null),
    ]);

    if (!activeRes.ok) {
      return {
        ok: false,
        error: `MikroTik REST API HTTP ${activeRes.status} — ইউজারনেম/পাসওয়ার্ড বা RouterOS v7 REST সক্রিয় আছে কিনা দেখুন।`,
      };
    }

    const activePayload = (await activeRes.json()) as unknown;
    const activeSessions = parseMikrotikSessionsPayload(activePayload);

    // Enrich with /rest/ppp/secret so we also know offline, disabled, expired-profile & last-logged-out users
    if (secretRes && secretRes.ok) {
      try {
        const secretRaw = (await secretRes.json()) as unknown;
        if (Array.isArray(secretRaw)) {
          const byUser = new Map<string, MikrotikSession>();
          for (const s of activeSessions) {
            byUser.set(s.username.trim().toLowerCase(), s);
          }
          const nowIso = new Date().toISOString();

          for (let i = 0; i < secretRaw.length; i += 1) {
            const rawItem = secretRaw[i];
            if (!rawItem || typeof rawItem !== 'object') continue;
            const sec = rawItem as Record<string, unknown>;
            const uname = String(sec.name ?? sec.username ?? '').trim();
            if (!uname) continue;
            const key = uname.toLowerCase();
            const profile = String(sec.profile ?? '').trim() || undefined;
            const isDisabled =
              sec.disabled === true ||
              String(sec.disabled ?? '').trim().toLowerCase() === 'true';
            const lastLoggedOut =
              String(sec['last-logged-out'] ?? sec.lastLoggedOut ?? '').trim() || undefined;
            const callerIdRaw = String(sec['last-caller-id'] ?? sec['caller-id'] ?? '').trim();
            const callerId = callerIdRaw ? normalizeMacAddress(callerIdRaw) : undefined;
            const accountStatus: CustomerStatus =
              isDisabled || /expire/i.test(profile || '')
                ? 'Expired'
                : /disable|block|suspend/i.test(profile || '')
                  ? 'Disabled'
                  : 'Active';

            const existingActive = byUser.get(key);
            if (existingActive) {
              if (!existingActive.profile && profile) existingActive.profile = profile;
              if (!existingActive.lastLog && lastLoggedOut) existingActive.lastLog = lastLoggedOut;
              if (isDisabled || accountStatus !== 'Active') {
                existingActive.disabled = isDisabled;
                existingActive.accountStatus = accountStatus;
              }
            } else {
              const offlineSession: MikrotikSession = {
                id: String(sec['.id'] ?? `mk-sec-${i + 1}-${uname}`),
                username: uname,
                online: false,
                ...(callerId ? { callerId } : {}),
                ...(profile ? { profile } : {}),
                service: String(sec.service ?? 'pppoe').trim() || 'pppoe',
                accountStatus,
                ...(isDisabled ? { disabled: true } : {}),
                ...(lastLoggedOut ? { lastLog: lastLoggedOut } : {}),
                lastSeenAt: nowIso,
              };
              activeSessions.push(offlineSession);
              byUser.set(key, offlineSession);
            }
          }
        }
      } catch {
        // Ignore secret parse errors and keep active sessions
      }
    }

    return { ok: true, sessions: activeSessions };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `MikroTik API সংযোগ ব্যর্থ: ${err.message}`
          : 'MikroTik রাউটারে কানেক্ট করা যায়নি।',
    };
  }
}

export function syncCustomerStatusesFromMikrotik(
  customers: Customer[],
  sessions: MikrotikSession[],
  today: string
): boolean {
  if (sessions.length === 0 || customers.length === 0) return false;
  const byUser = new Map<string, MikrotikSession>();
  const byMac = new Map<string, MikrotikSession>();
  for (const s of sessions) {
    if (s.username.trim()) byUser.set(s.username.trim().toLowerCase(), s);
    if (s.callerId) byMac.set(normalizeMacAddress(s.callerId), s);
  }

  let changed = false;
  const nowIso = new Date().toISOString();

  for (const c of customers) {
    const pppoeKey = c.pppoeUsername?.trim().toLowerCase() || '';
    const custKey = c.custId.trim().toLowerCase();
    const macKey = c.onuMac ? normalizeMacAddress(c.onuMac) : '';

    const matched =
      (pppoeKey ? byUser.get(pppoeKey) : undefined) ||
      (custKey ? byUser.get(custKey) : undefined) ||
      (macKey ? byMac.get(macKey) : undefined);

    if (!matched) continue;

    if (!c.pppoeUsername && matched.username) {
      c.pppoeUsername = matched.username;
      c.updatedAt = nowIso;
      changed = true;
    }

    if (!matched.online && matched.lastLog && c.lastLogout !== matched.lastLog) {
      c.lastLogout = matched.lastLog;
      c.updatedAt = nowIso;
      changed = true;
    }

    if (matched.disabled || matched.accountStatus === 'Expired') {
      if (c.status !== 'Disabled' && c.status !== 'Expired') {
        c.status = 'Expired';
        c.updatedAt = nowIso;
        changed = true;
      }
    } else if (matched.accountStatus === 'Disabled') {
      if (c.status !== 'Disabled') {
        c.status = 'Disabled';
        c.updatedAt = nowIso;
        changed = true;
      }
    } else if (
      matched.online &&
      matched.accountStatus === 'Active' &&
      c.status === 'Expired' &&
      c.expDate >= today
    ) {
      c.status = 'Active';
      c.updatedAt = nowIso;
      changed = true;
    }
  }

  return changed;
}

export async function pullVsolOltOnus(config: {
  apiUrl: string;
  opticalEndpointPath: string;
  username: string;
  password: string;
}): Promise<{ ok: true; onus: VsolOnuRecord[] } | { ok: false; error: string }> {
  const validated = await validateExternalHardwareUrl(config.apiUrl);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const baseOrigin = validated.url.toString().replace(/\/+$/, '');
  const cleanPath = String(config.opticalEndpointPath || '').trim();
  const targetUrl = cleanPath
    ? cleanPath.startsWith('/')
      ? `${baseOrigin}${cleanPath}`
      : `${baseOrigin}/${cleanPath}`
    : baseOrigin;

  const targetValidated = await validateExternalHardwareUrl(targetUrl);
  if (!targetValidated.ok) {
    return { ok: false, error: targetValidated.error };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/html;q=0.9',
  };
  if (config.username || config.password) {
    const creds = Buffer.from(`${config.username}:${config.password}`).toString('base64');
    headers.Authorization = `Basic ${creds}`;
  }

  try {
    const res = await fetch(targetValidated.url.toString(), {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: `VSOL OLT API HTTP ${res.status} — Endpoint Path এবং OLT ইউজার/পাসওয়ার্ড যাচাই করুন।`,
      };
    }

    const rawText = await res.text();
    const onus = parseVsolOltOnuPayload(rawText);
    return { ok: true, onus };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `VSOL OLT API সংযোগ ব্যর্থ: ${err.message}`
          : 'VSOL OLT-তে কানেক্ট করা যায়নি।',
    };
  }
}

export function buildDemoMikrotikSessions(customers: Customer[]): MikrotikSession[] {
  const baseCustomers = customers.slice(0, 10);
  const nowIso = new Date().toISOString();

  if (baseCustomers.length === 0) {
    return [
      {
        id: 'mk-demo-1',
        username: 'jakir_15011',
        online: true,
        ipAddress: '10.20.1.11',
        callerId: 'E0:67:B3:11:22:33',
        uptime: '2d 14h 22m',
        service: 'pppoe',
        profile: '50Mbps',
        rxBytes: 1845493760,
        txBytes: 429916160,
        downloadBytes: 1845493760,
        uploadBytes: 429916160,
        accountStatus: 'Active',
        lastLog: 'Connected · 2d 14h ago',
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-2',
        username: 'karim_15012',
        online: true,
        ipAddress: '10.20.1.12',
        callerId: 'B4:A5:AC:44:55:66',
        uptime: '18h 05m',
        service: 'pppoe',
        profile: '30Mbps',
        rxBytes: 642252800,
        txBytes: 158334976,
        downloadBytes: 642252800,
        uploadBytes: 158334976,
        accountStatus: 'Active',
        lastLog: 'Connected · 18h ago',
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-3',
        username: 'salam_15013',
        online: false,
        callerId: '4C:5E:0C:77:88:99',
        service: 'pppoe',
        profile: 'expired',
        disabled: true,
        accountStatus: 'Expired',
        lastLog: 'Disconnected · 2026-12-08 21:40',
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-4',
        username: 'hasan_15014',
        online: true,
        ipAddress: '10.20.2.14',
        callerId: 'A4:2B:B0:22:33:44',
        uptime: '4d 06h 11m',
        service: 'pppoe',
        profile: '40Mbps',
        rxBytes: 2450000000,
        txBytes: 512000000,
        downloadBytes: 2450000000,
        uploadBytes: 512000000,
        accountStatus: 'Active',
        lastLog: 'Connected · 4d ago',
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-5',
        username: 'rafiq_15015',
        online: false,
        callerId: 'D8:50:E6:55:66:77',
        service: 'pppoe',
        profile: '30Mbps',
        accountStatus: 'Active',
        lastLog: 'Power Off · 2026-12-09 18:10',
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-6',
        username: 'mizan_15016',
        online: true,
        ipAddress: '10.20.3.16',
        callerId: 'C0:25:E9:88:99:AA',
        uptime: '9h 42m',
        service: 'pppoe',
        profile: '60Mbps',
        rxBytes: 980000000,
        txBytes: 215000000,
        downloadBytes: 980000000,
        uploadBytes: 215000000,
        accountStatus: 'Active',
        lastLog: 'Connected · 9h ago',
        lastSeenAt: nowIso,
      },
    ];
  }

  return baseCustomers.map((c, idx) => {
    const isOffline = c.status === 'Disabled' || c.status === 'Expired' || idx % 5 === 4;
    const isExpired = c.status === 'Expired';
    const hexIdx = (16 + idx).toString(16).toUpperCase().padStart(2, '0');
    const dlBytes = (idx + 1) * 425_000_000;
    const ulBytes = (idx + 1) * 95_000_000;
    const uptimeStr = `${(idx % 4) + 1}d ${(idx * 3 + 5) % 24}h ${(idx * 11 + 12) % 60}m`;
    return {
      id: `mk-demo-${idx + 1}`,
      username: c.pppoeUsername?.trim() || c.custId,
      online: !isOffline,
      ...(isOffline ? {} : { ipAddress: `10.20.${1 + (idx % 4)}.${10 + idx}` }),
      callerId: c.onuMac ? normalizeMacAddress(c.onuMac) : `E0:67:B3:10:20:${hexIdx}`,
      ...(isOffline ? {} : { uptime: uptimeStr }),
      service: 'pppoe',
      profile: isExpired ? 'expired' : c.packageName || '30Mbps',
      accountStatus: isExpired ? 'Expired' : c.status === 'Disabled' ? 'Disabled' : 'Active',
      ...(isExpired ? { disabled: true } : {}),
      lastLog: isOffline
        ? c.lastLogout || 'Offline · Last disconnect logged'
        : `Connected · ${uptimeStr}`,
      ...(isOffline
        ? {}
        : {
            rxBytes: dlBytes,
            txBytes: ulBytes,
            downloadBytes: dlBytes,
            uploadBytes: ulBytes,
          }),
      lastSeenAt: nowIso,
    };
  });
}

export function buildDemoVsolOnus(customers: Customer[]): VsolOnuRecord[] {
  const baseCustomers = customers.slice(0, 10);
  const nowIso = new Date().toISOString();

  if (baseCustomers.length === 0) {
    return [
      {
        id: 'onu-demo-1',
        ponPort: 'EPON0/1',
        onuId: '1',
        onuName: 'Jakir-15011',
        macOrSn: 'E0:67:B3:11:22:33',
        status: 'Online',
        powerStatus: 'Power On',
        onuRxDbm: -19.45,
        oltRxDbm: -21.8,
        txPowerDbm: 2.1,
        distanceMeters: 420,
        oltToTjMeters: 365,
        tjNumber: 'TJ-01',
        tjDistanceMeters: 55,
        temperatureC: 41.2,
        uptime: '2d 14h 22m',
        lastLog: 'Online · Auth OK',
        downloadBytes: 1845493760,
        uploadBytes: 429916160,
        description: 'ID: 15011',
        custId: '15011',
        pppoeUsername: 'jakir_15011',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-2',
        ponPort: 'EPON0/1',
        onuId: '2',
        onuName: 'Karim-15012',
        macOrSn: 'B4:A5:AC:44:55:66',
        status: 'Online',
        powerStatus: 'Power On',
        onuRxDbm: -25.85,
        oltRxDbm: -27.4,
        txPowerDbm: 1.9,
        distanceMeters: 1280,
        oltToTjMeters: 1140,
        tjNumber: 'TJ-02',
        tjDistanceMeters: 140,
        temperatureC: 44.5,
        uptime: '18h 05m',
        lastLog: 'Weak Rx warning (-25.85 dBm)',
        downloadBytes: 642252800,
        uploadBytes: 158334976,
        description: 'ID: 15012',
        custId: '15012',
        pppoeUsername: 'karim_15012',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-3',
        ponPort: 'EPON0/2',
        onuId: '1',
        onuName: 'Salam-15013',
        macOrSn: '4C:5E:0C:77:88:99',
        status: 'LOS',
        powerStatus: 'LOS (No Optical)',
        onuRxDbm: -31.4,
        oltRxDbm: null,
        distanceMeters: 890,
        oltToTjMeters: 795,
        tjNumber: 'TJ-03',
        tjDistanceMeters: 95,
        lastLog: 'LOS · 2026-12-08 21:40',
        description: 'ID: 15013',
        custId: '15013',
        pppoeUsername: 'salam_15013',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-4',
        ponPort: 'EPON0/2',
        onuId: '2',
        onuName: 'Hasan-15014',
        macOrSn: 'A4:2B:B0:22:33:44',
        status: 'Online',
        powerStatus: 'Power On',
        onuRxDbm: -21.1,
        oltRxDbm: -22.9,
        txPowerDbm: 2.25,
        distanceMeters: 865,
        oltToTjMeters: 795,
        tjNumber: 'TJ-03',
        tjDistanceMeters: 70,
        temperatureC: 40.8,
        uptime: '4d 06h 11m',
        lastLog: 'Online · Stable link',
        downloadBytes: 2450000000,
        uploadBytes: 512000000,
        description: 'ID: 15014',
        custId: '15014',
        pppoeUsername: 'hasan_15014',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-5',
        ponPort: 'EPON0/3',
        onuId: '1',
        onuName: 'Rafiq-15015',
        macOrSn: 'D8:50:E6:55:66:77',
        status: 'DyingGasp',
        powerStatus: 'Power Off (DyingGasp)',
        onuRxDbm: null,
        oltRxDbm: null,
        distanceMeters: 710,
        oltToTjMeters: 630,
        tjNumber: 'TJ-04',
        tjDistanceMeters: 80,
        lastLog: 'DyingGasp · 2026-12-09 18:10',
        description: 'ID: 15015',
        custId: '15015',
        pppoeUsername: 'rafiq_15015',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-6',
        ponPort: 'EPON0/4',
        onuId: '1',
        onuName: 'Mizan-15016',
        macOrSn: 'C0:25:E9:88:99:AA',
        status: 'Online',
        powerStatus: 'Power On',
        onuRxDbm: -28.9,
        oltRxDbm: -29.6,
        txPowerDbm: 1.65,
        distanceMeters: 1850,
        oltToTjMeters: 1685,
        tjNumber: 'TJ-05',
        tjDistanceMeters: 165,
        temperatureC: 46.1,
        uptime: '9h 42m',
        lastLog: 'Critical Rx alert (-28.90 dBm)',
        downloadBytes: 980000000,
        uploadBytes: 215000000,
        description: 'ID: 15016',
        custId: '15016',
        pppoeUsername: 'mizan_15016',
        lastUpdatedAt: nowIso,
      },
    ];
  }

  const sampleSignals = [-18.4, -20.15, -23.6, -26.2, -30.5, -19.8, -21.45, -25.3, -29.1, -18.9];
  const sampleLaser = [-20.2, -22.4, -25.1, -27.9, null, -21.7, -23.1, -26.8, -29.4, -20.8];
  const sampleDistances = [245, 480, 760, 1280, 910, 355, 620, 1540, 1790, 410];
  const sampleTjDistances = [45, 70, 95, 130, 85, 55, 75, 145, 160, 60];

  return baseCustomers.map((c, idx) => {
    const isLos = idx % 5 === 4;
    const isDying = !isLos && (c.status === 'Disabled' || idx % 7 === 6);
    const status = isLos ? 'LOS' : isDying ? 'DyingGasp' : 'Online';
    const hexIdx = (16 + idx).toString(16).toUpperCase().padStart(2, '0');
    const ponNum = (idx % 4) + 1;
    const uptimeStr = `${(idx % 4) + 1}d ${(idx * 3 + 5) % 24}h ${(idx * 11 + 12) % 60}m`;
    const dlBytes = (idx + 1) * 425_000_000;
    const ulBytes = (idx + 1) * 95_000_000;
      const totalDist = sampleDistances[idx % sampleDistances.length];
      const dropDist = c.tjDistanceMeters ?? sampleTjDistances[idx % sampleTjDistances.length];
      const trunkDist =
        c.oltToTjMeters ?? (totalDist >= dropDist ? totalDist - dropDist : Math.round(totalDist * 0.85));
      return {
      id: `onu-demo-${idx + 1}`,
      ponPort: `EPON0/${ponNum}`,
      onuId: String(Math.floor(idx / 4) + 1),
      onuName: `${c.name.split(' ')[0]}-${c.custId}`,
      macOrSn: c.onuMac ? normalizeMacAddress(c.onuMac) : `E0:67:B3:10:20:${hexIdx}`,
      status,
      powerStatus:
        status === 'Online'
          ? 'Power On'
          : status === 'DyingGasp'
            ? 'Power Off (DyingGasp)'
            : 'LOS (No Optical)',
      onuRxDbm: isDying ? null : sampleSignals[idx % sampleSignals.length],
      oltRxDbm: isDying ? null : sampleLaser[idx % sampleLaser.length],
      txPowerDbm: status === 'Online' ? Number((1.8 + (idx % 3) * 0.25).toFixed(2)) : null,
      distanceMeters: c.oltToTjMeters !== undefined && c.tjDistanceMeters !== undefined ? c.oltToTjMeters + c.tjDistanceMeters : totalDist,
      oltToTjMeters: trunkDist,
      tjNumber: c.tjNumber || `TJ-0${ponNum}`,
      tjDistanceMeters: dropDist,
      temperatureC: status === 'Online' ? Number((39.5 + idx * 0.9).toFixed(1)) : null,
      ...(status === 'Online'
        ? {
            uptime: uptimeStr,
            downloadBytes: dlBytes,
            uploadBytes: ulBytes,
            lastLog: `Online · ${uptimeStr}`,
          }
        : {
            lastLog:
              c.lastLogout ||
              (status === 'DyingGasp' ? 'DyingGasp · Power off' : 'LOS · Fiber link down'),
          }),
      description: `${c.custId} · ${c.name}`,
      custId: c.custId,
      pppoeUsername: c.pppoeUsername || c.custId,
      lastUpdatedAt: nowIso,
    };
  });
}

/**
 * Merges incoming live VSOL OLT ONU snapshots with previously stored ONU metadata so
 * live optical polling/ingest never erases user-tagged TJ boxes, fiber distances, or
 * manual customer/PPPoE bindings when the OLT API does not supply them.
 */
export function mergeIncomingVsolOnus(
  existingOnus: VsolOnuRecord[] | undefined,
  incomingOnus: VsolOnuRecord[]
): VsolOnuRecord[] {
  const prevList = Array.isArray(existingOnus) ? existingOnus : [];
  if (prevList.length === 0) return incomingOnus;

  const prevByMac = new Map<string, VsolOnuRecord>();
  const prevByPortOnu = new Map<string, VsolOnuRecord>();
  const prevById = new Map<string, VsolOnuRecord>();

  for (const prev of prevList) {
    prevById.set(prev.id, prev);
    const mac = normalizeMacAddress(prev.macOrSn);
    if (mac && !mac.startsWith('ONU-')) {
      prevByMac.set(mac, prev);
    }
    const portKey = `${prev.ponPort.trim().toLowerCase()}::${prev.onuId.trim().toLowerCase()}`;
    prevByPortOnu.set(portKey, prev);
  }

  return incomingOnus.map((inc) => {
    const mac = normalizeMacAddress(inc.macOrSn);
    const portKey = `${inc.ponPort.trim().toLowerCase()}::${inc.onuId.trim().toLowerCase()}`;
    const prev =
      (mac && !mac.startsWith('ONU-') ? prevByMac.get(mac) : undefined) ||
      prevByPortOnu.get(portKey) ||
      prevById.get(inc.id);
    if (!prev) return inc;

    return {
      ...inc,
      // Keep stable ID if matched so linked edits/bookmarks stay consistent
      id: prev.id || inc.id,
      onuName: inc.onuName || prev.onuName,
      description: inc.description || prev.description,
      custId: inc.custId || prev.custId,
      pppoeUsername: inc.pppoeUsername || prev.pppoeUsername,
      tjNumber: inc.tjNumber || prev.tjNumber,
      oltToTjMeters:
        inc.oltToTjMeters !== undefined && inc.oltToTjMeters !== null
          ? inc.oltToTjMeters
          : prev.oltToTjMeters,
      tjDistanceMeters:
        inc.tjDistanceMeters !== undefined && inc.tjDistanceMeters !== null
          ? inc.tjDistanceMeters
          : prev.tjDistanceMeters,
      distanceMeters:
        inc.distanceMeters !== undefined && inc.distanceMeters !== null
          ? inc.distanceMeters
          : prev.distanceMeters,
    };
  });
}
