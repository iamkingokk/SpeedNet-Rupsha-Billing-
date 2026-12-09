import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type {
  Customer,
  MikrotikSession,
  MikrotikStatusSnapshot,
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
  const endpoint = baseUrl.endsWith('/rest/ppp/active')
    ? baseUrl
    : baseUrl.endsWith('/rest')
      ? `${baseUrl}/ppp/active`
      : `${baseUrl}/rest/ppp/active`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (config.username || config.password) {
    const creds = Buffer.from(`${config.username}:${config.password}`).toString('base64');
    headers.Authorization = `Basic ${creds}`;
  }

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: `MikroTik REST API HTTP ${res.status} — ইউজারনেম/পাসওয়ার্ড বা RouterOS v7 REST সক্রিয় আছে কিনা দেখুন।`,
      };
    }

    const payload = (await res.json()) as unknown;
    const sessions = parseMikrotikSessionsPayload(payload);
    return { ok: true, sessions };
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
  const baseCustomers = customers.slice(0, 8);
  const nowIso = new Date().toISOString();

  if (baseCustomers.length === 0) {
    return [
      {
        id: 'mk-demo-1',
        username: '15011',
        online: true,
        ipAddress: '10.20.1.11',
        callerId: 'E0:67:B3:11:22:33',
        uptime: '2d 14h 22m',
        service: 'pppoe',
        profile: '50Mbps',
        rxBytes: 1845493760,
        txBytes: 429916160,
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-2',
        username: '15012',
        online: true,
        ipAddress: '10.20.1.12',
        callerId: 'B4:A5:AC:44:55:66',
        uptime: '18h 05m',
        service: 'pppoe',
        profile: '30Mbps',
        rxBytes: 642252800,
        txBytes: 158334976,
        lastSeenAt: nowIso,
      },
      {
        id: 'mk-demo-3',
        username: '15013',
        online: false,
        ipAddress: undefined,
        callerId: '4C:5E:0C:77:88:99',
        uptime: undefined,
        service: 'pppoe',
        profile: '30Mbps',
        lastSeenAt: nowIso,
      },
    ];
  }

  return baseCustomers.map((c, idx) => {
    const isOffline = c.status === 'Disabled' || idx % 5 === 4;
    const hexIdx = (16 + idx).toString(16).toUpperCase().padStart(2, '0');
    return {
      id: `mk-demo-${idx + 1}`,
      username: c.pppoeUsername?.trim() || c.custId,
      online: !isOffline,
      ...(isOffline ? {} : { ipAddress: `10.20.${1 + (idx % 4)}.${10 + idx}` }),
      callerId: c.onuMac ? normalizeMacAddress(c.onuMac) : `E0:67:B3:10:20:${hexIdx}`,
      ...(isOffline ? {} : { uptime: `${(idx % 4) + 1}d ${(idx * 3 + 5) % 24}h ${(idx * 11 + 12) % 60}m` }),
      service: 'pppoe',
      profile: c.packageName || '30Mbps',
      ...(isOffline
        ? {}
        : {
            rxBytes: (idx + 1) * 425_000_000,
            txBytes: (idx + 1) * 95_000_000,
          }),
      lastSeenAt: nowIso,
    };
  });
}

export function buildDemoVsolOnus(customers: Customer[]): VsolOnuRecord[] {
  const baseCustomers = customers.slice(0, 8);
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
        onuRxDbm: -19.45,
        oltRxDbm: -21.8,
        txPowerDbm: 2.1,
        distanceMeters: 420,
        temperatureC: 41.2,
        description: 'ID: 15011',
        custId: '15011',
        pppoeUsername: '15011',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-2',
        ponPort: 'EPON0/1',
        onuId: '2',
        onuName: 'Karim-15012',
        macOrSn: 'B4:A5:AC:44:55:66',
        status: 'Online',
        onuRxDbm: -25.85,
        oltRxDbm: -27.4,
        txPowerDbm: 1.9,
        distanceMeters: 1280,
        temperatureC: 44.5,
        description: 'ID: 15012',
        custId: '15012',
        pppoeUsername: '15012',
        lastUpdatedAt: nowIso,
      },
      {
        id: 'onu-demo-3',
        ponPort: 'EPON0/2',
        onuId: '1',
        onuName: 'Salam-15013',
        macOrSn: '4C:5E:0C:77:88:99',
        status: 'LOS',
        onuRxDbm: -31.4,
        oltRxDbm: null,
        distanceMeters: 890,
        description: 'ID: 15013',
        custId: '15013',
        pppoeUsername: '15013',
        lastUpdatedAt: nowIso,
      },
    ];
  }

  const sampleSignals = [-18.4, -20.15, -23.6, -26.2, -30.5, -19.8, -21.45, -25.3];
  const sampleLaser = [-20.2, -22.4, -25.1, -27.9, null, -21.7, -23.1, -26.8];
  const sampleDistances = [245, 480, 760, 1280, 910, 355, 620, 1540];

  return baseCustomers.map((c, idx) => {
    const isLos = c.status === 'Disabled' || idx % 5 === 4;
    const hexIdx = (16 + idx).toString(16).toUpperCase().padStart(2, '0');
    const ponNum = (idx % 4) + 1;
    return {
      id: `onu-demo-${idx + 1}`,
      ponPort: `EPON0/${ponNum}`,
      onuId: String(Math.floor(idx / 4) + 1),
      onuName: `${c.name.split(' ')[0]}-${c.custId}`,
      macOrSn: c.onuMac ? normalizeMacAddress(c.onuMac) : `E0:67:B3:10:20:${hexIdx}`,
      status: isLos ? 'LOS' : 'Online',
      onuRxDbm: sampleSignals[idx % sampleSignals.length],
      oltRxDbm: sampleLaser[idx % sampleLaser.length],
      txPowerDbm: isLos ? null : Number((1.8 + (idx % 3) * 0.25).toFixed(2)),
      distanceMeters: sampleDistances[idx % sampleDistances.length],
      temperatureC: isLos ? null : Number((39.5 + idx * 0.9).toFixed(1)),
      description: `${c.custId} · ${c.name}`,
      custId: c.custId,
      pppoeUsername: c.pppoeUsername || c.custId,
      lastUpdatedAt: nowIso,
    };
  });
}
