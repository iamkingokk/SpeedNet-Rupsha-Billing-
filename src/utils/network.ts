import type {
  Customer,
  CustomerStatus,
  MikrotikSession,
  OnuLinkStatus,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import { getEffectiveCustomerStatus } from './billing.js';
import { formatTjLabel, getCustomerLocationTagParts } from './pon.js';

export type SignalHealthLevel = 'good' | 'weak' | 'critical' | 'high' | 'unknown';

export interface SignalHealthInfo {
  level: SignalHealthLevel;
  label: string;
  labelBn: string;
}

export interface FiberDistanceBreakdown {
  /** Live optical distance reported directly by OLT (OLT -> User ONU) */
  oltOpticalMeters: number | null;
  /** Distance from OLT (PON port) to TJ Box in meters */
  oltToTjMeters: number | null;
  /** Drop cable distance from TJ Box to User ONU in meters */
  tjToUserMeters: number | null;
  /** Integrated total distance from OLT to this user ("OLT থেকে ইউজার কত দূরে") */
  totalOltToUserMeters: number | null;
  source: 'olt' | 'calculated' | 'tj_only' | 'none';
}

/**
 * Reconciles OLT optical ranging, OLT->TJ trunk distance, and TJ->User drop distance
 * into one unified total distance from the OLT to the user.
 */
export function resolveFiberDistanceBreakdown(params: {
  oltOpticalMeters?: number | null;
  oltToTjMeters?: number | null;
  tjToUserMeters?: number | null;
}): FiberDistanceBreakdown {
  const clean = (v: number | null | undefined): number | null =>
    v !== null && v !== undefined && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

  const oltOpticalMeters = clean(params.oltOpticalMeters);
  const explicitOltToTj = clean(params.oltToTjMeters);
  const tjToUserMeters = clean(params.tjToUserMeters);

  if (oltOpticalMeters !== null) {
    const inferredOltToTj =
      explicitOltToTj !== null
        ? explicitOltToTj
        : tjToUserMeters !== null && oltOpticalMeters >= tjToUserMeters
          ? oltOpticalMeters - tjToUserMeters
          : null;
    return {
      oltOpticalMeters,
      oltToTjMeters: inferredOltToTj,
      tjToUserMeters,
      totalOltToUserMeters: oltOpticalMeters,
      source: 'olt',
    };
  }

  if (explicitOltToTj !== null && tjToUserMeters !== null) {
    return {
      oltOpticalMeters: null,
      oltToTjMeters: explicitOltToTj,
      tjToUserMeters,
      totalOltToUserMeters: explicitOltToTj + tjToUserMeters,
      source: 'calculated',
    };
  }

  if (explicitOltToTj !== null) {
    return {
      oltOpticalMeters: null,
      oltToTjMeters: explicitOltToTj,
      tjToUserMeters: null,
      totalOltToUserMeters: explicitOltToTj,
      source: 'calculated',
    };
  }

  if (tjToUserMeters !== null) {
    return {
      oltOpticalMeters: null,
      oltToTjMeters: null,
      tjToUserMeters,
      totalOltToUserMeters: null,
      source: 'tj_only',
    };
  }

  return {
    oltOpticalMeters: null,
    oltToTjMeters: null,
    tjToUserMeters: null,
    totalOltToUserMeters: null,
    source: 'none',
  };
}

export interface CustomerNetworkTelemetry {
  online: boolean | null;
  pppoeUsername?: string;
  accountStatus?: CustomerStatus;
  mikrotikDisabled?: boolean;
  uptime?: string;
  ipAddress?: string;
  callerId?: string;
  onuStatus?: OnuLinkStatus;
  powerStatus?: string;
  onuRxDbm: number | null;
  oltRxDbm: number | null;
  /** Raw OLT optical ranging distance if matched */
  distanceMeters: number | null;
  /** Integrated total distance from OLT to user (OLT optical or OLT->TJ + TJ->User) */
  totalOltDistanceMeters: number | null;
  oltToTjMeters: number | null;
  distanceSource: FiberDistanceBreakdown['source'];
  ponPort?: string;
  onuId?: string;
  onuMac?: string;
  tjNumber?: string;
  tjDistanceMeters?: number | null;
  uploadBytes: number | null;
  downloadBytes: number | null;
  lastLog?: string;
  signalHealth: SignalHealthInfo;
  hasMikrotikMatch: boolean;
  hasOltMatch: boolean;
}

export function normalizeMacAddress(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-F0-9]/g, '');
  if (cleaned.length !== 12) return String(raw || '').trim().toUpperCase();
  return cleaned.match(/.{1,2}/g)?.join(':') || cleaned;
}

export function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const str = String(val)
    .replace(/dBm|dbm|meters?|meter|m\b|km\b|°C/gi, '')
    .trim();
  if (!str || str === '--' || str === 'N/A' || str === '-') return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

export function classifyOpticalSignal(rxDbm: number | null | undefined): SignalHealthInfo {
  if (rxDbm === null || rxDbm === undefined || !Number.isFinite(rxDbm)) {
    return { level: 'unknown', label: 'No Signal', labelBn: 'সিগন্যাল নেই' };
  }
  if (rxDbm > -8) {
    return { level: 'high', label: 'Too High', labelBn: 'অতিরিক্ত পাওয়ার' };
  }
  if (rxDbm >= -24.9) {
    return { level: 'good', label: 'Good', labelBn: 'ভালো সিগন্যাল' };
  }
  if (rxDbm >= -27.9) {
    return { level: 'weak', label: 'Weak', labelBn: 'দুর্বল সিগন্যাল' };
  }
  return { level: 'critical', label: 'Critical / LOS', labelBn: 'খুবই কম (LOS)' };
}

export function formatDbm(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)} dBm`;
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters) || meters < 0) {
    return '—';
  }
  const rounded = Math.round(meters);
  if (rounded >= 1000) {
    const km = (rounded / 1000).toFixed(2);
    return `${rounded.toLocaleString('en-US')} m (${km} km)`;
  }
  return `${rounded} m`;
}

export function formatBytesCompact(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function normalizeToken(val: string | undefined): string {
  return String(val || '').trim().toLowerCase();
}

function descriptionContainsCustId(desc: string | undefined, custId: string): boolean {
  const hay = normalizeToken(desc);
  const needle = normalizeToken(custId);
  if (!hay || !needle) return false;
  if (hay === needle) return true;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(hay);
}

export function findMatchingCustomerForSession(
  session: MikrotikSession,
  customers: Customer[]
): Customer | undefined {
  const userToken = normalizeToken(session.username);
  const macToken = session.callerId ? normalizeMacAddress(session.callerId) : '';
  return customers.find((c) => {
    const pppoe = normalizeToken(c.pppoeUsername);
    const custId = normalizeToken(c.custId);
    const custMac = c.onuMac ? normalizeMacAddress(c.onuMac) : '';
    if (pppoe && userToken && pppoe === userToken) return true;
    if (custId && userToken && custId === userToken) return true;
    if (custMac && macToken && custMac === macToken) return true;
    return false;
  });
}

export function findMatchingCustomerForOnu(
  onu: VsolOnuRecord,
  customers: Customer[]
): Customer | undefined {
  const onuMac = onu.macOrSn ? normalizeMacAddress(onu.macOrSn) : '';
  const onuCustId = normalizeToken(onu.custId);
  const onuPppoe = normalizeToken(onu.pppoeUsername);

  return customers.find((c) => {
    const custMac = c.onuMac ? normalizeMacAddress(c.onuMac) : '';
    const custId = normalizeToken(c.custId);
    const pppoe = normalizeToken(c.pppoeUsername);

    if (custMac && onuMac && custMac === onuMac) return true;
    if (onuCustId && custId && onuCustId === custId) return true;
    if (onuPppoe && pppoe && onuPppoe === pppoe) return true;
    if (onuPppoe && custId && onuPppoe === custId) return true;
    if (descriptionContainsCustId(onu.description, c.custId)) return true;
    if (descriptionContainsCustId(onu.onuName, c.custId)) return true;
    if (pppoe && descriptionContainsCustId(onu.description, pppoe)) return true;
    return false;
  });
}

export function getCustomerNetworkTelemetry(
  customer: Customer,
  mikrotikSessions: MikrotikSession[],
  oltOnus: VsolOnuRecord[]
): CustomerNetworkTelemetry {
  const custPppoe = normalizeToken(customer.pppoeUsername);
  const custId = normalizeToken(customer.custId);
  const custMac = customer.onuMac ? normalizeMacAddress(customer.onuMac) : '';

  const matchedSession = mikrotikSessions.find((s) => {
    const sUser = normalizeToken(s.username);
    const sMac = s.callerId ? normalizeMacAddress(s.callerId) : '';
    if (custPppoe && sUser === custPppoe) return true;
    if (custId && sUser === custId) return true;
    if (custMac && sMac && sMac === custMac) return true;
    return false;
  });

  const matchedOnu = oltOnus.find((o) => {
    const oMac = o.macOrSn ? normalizeMacAddress(o.macOrSn) : '';
    const oCust = normalizeToken(o.custId);
    const oPppoe = normalizeToken(o.pppoeUsername);
    if (custMac && oMac && oMac === custMac) return true;
    if (custId && oCust && oCust === custId) return true;
    if (custPppoe && oPppoe && oPppoe === custPppoe) return true;
    if (custId && oPppoe && oPppoe === custId) return true;
    if (descriptionContainsCustId(o.description, customer.custId)) return true;
    if (descriptionContainsCustId(o.onuName, customer.custId)) return true;
    if (custPppoe && descriptionContainsCustId(o.description, custPppoe)) return true;
    return false;
  });

  const hasMikrotikData = mikrotikSessions.length > 0;
  const online = matchedSession
    ? Boolean(matchedSession.online)
    : matchedOnu
      ? matchedOnu.status === 'Online'
      : hasMikrotikData
        ? false
        : null;

  const onuRxDbm = matchedOnu ? matchedOnu.onuRxDbm : null;
  const oltRxDbm = matchedOnu ? matchedOnu.oltRxDbm : null;
  const distanceMeters = matchedOnu ? matchedOnu.distanceMeters : null;
  const uploadBytes =
    matchedOnu?.uploadBytes ??
    matchedSession?.uploadBytes ??
    matchedSession?.txBytes ??
    null;
  const downloadBytes =
    matchedOnu?.downloadBytes ??
    matchedSession?.downloadBytes ??
    matchedSession?.rxBytes ??
    null;
  const lastLog =
    matchedOnu?.lastLog ||
    matchedSession?.lastLog ||
    customer.lastLogout ||
    matchedOnu?.lastUpdatedAt ||
    matchedSession?.lastSeenAt;

  let accountStatus: CustomerStatus = customer.status;
  if (customer.status === 'Disabled' || matchedSession?.accountStatus === 'Disabled') {
    accountStatus = 'Disabled';
  } else if (matchedSession?.accountStatus === 'Expired' || matchedSession?.disabled) {
    accountStatus = 'Expired';
  }

  const distBreakdown = resolveFiberDistanceBreakdown({
    oltOpticalMeters: matchedOnu ? matchedOnu.distanceMeters : null,
    oltToTjMeters: customer.oltToTjMeters ?? matchedOnu?.oltToTjMeters ?? null,
    tjToUserMeters: customer.tjDistanceMeters ?? matchedOnu?.tjDistanceMeters ?? null,
  });

  return {
    online,
    pppoeUsername: matchedSession?.username || customer.pppoeUsername || matchedOnu?.pppoeUsername,
    accountStatus,
    mikrotikDisabled: Boolean(matchedSession?.disabled),
    uptime: matchedOnu?.uptime || matchedSession?.uptime,
    ipAddress: matchedSession?.ipAddress,
    callerId: matchedSession?.callerId,
    onuStatus: matchedOnu?.status,
    powerStatus: matchedOnu ? getEffectivePowerStatus(matchedOnu).label : undefined,
    onuRxDbm,
    oltRxDbm,
    distanceMeters,
    totalOltDistanceMeters: distBreakdown.totalOltToUserMeters,
    oltToTjMeters: distBreakdown.oltToTjMeters,
    distanceSource: distBreakdown.source,
    ponPort: matchedOnu?.ponPort,
    onuId: matchedOnu?.onuId,
    onuMac: matchedOnu?.macOrSn || customer.onuMac,
    tjNumber: formatTjLabel(customer.tjNumber || matchedOnu?.tjNumber) || undefined,
    tjDistanceMeters: distBreakdown.tjToUserMeters,
    uploadBytes,
    downloadBytes,
    lastLog,
    signalHealth: classifyOpticalSignal(onuRxDbm),
    hasMikrotikMatch: Boolean(matchedSession),
    hasOltMatch: Boolean(matchedOnu),
  };
}

export function parseMikrotikSessionsPayload(payload: unknown): MikrotikSession[] {
  const list = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as Record<string, unknown>).sessions)
      ? ((payload as Record<string, unknown>).sessions as unknown[])
      : payload &&
          typeof payload === 'object' &&
          Array.isArray((payload as Record<string, unknown>).data)
        ? ((payload as Record<string, unknown>).data as unknown[])
        : [];

  const sessions: MikrotikSession[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const username = String(
      item.username ?? item.name ?? item.user ?? item.pppoe ?? ''
    ).trim();
    if (!username) continue;
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const statusRaw = String(item.status ?? item.online ?? '').trim().toLowerCase();
    const online =
      typeof item.online === 'boolean'
        ? item.online
        : statusRaw === 'offline' || statusRaw === 'false' || statusRaw === 'down'
          ? false
          : true;

    const ipAddress = String(item.ipAddress ?? item.address ?? item.ip ?? '').trim() || undefined;
    const callerIdRaw = String(
      item.callerId ?? item['caller-id'] ?? item.mac ?? item.macAddress ?? ''
    ).trim();
    const callerId = callerIdRaw ? normalizeMacAddress(callerIdRaw) : undefined;
    const uptime = String(item.uptime ?? '').trim() || undefined;
    const service = String(item.service ?? 'pppoe').trim() || undefined;
    const profile = String(item.profile ?? '').trim() || undefined;
    const rxBytes = parseNullableNumber(item.rxBytes ?? item['rx-byte'] ?? item.rx);
    const txBytes = parseNullableNumber(item.txBytes ?? item['tx-byte'] ?? item.tx);
    const downloadBytes =
      parseNullableNumber(item.downloadBytes ?? item.download ?? item.downBytes ?? item.down) ??
      rxBytes;
    const uploadBytes =
      parseNullableNumber(item.uploadBytes ?? item.upload ?? item.upBytes ?? item.up) ??
      txBytes;
    const disabled =
      item.disabled === true ||
      String(item.disabled ?? '').trim().toLowerCase() === 'true';
    const rawAccStatus = String(
      item.accountStatus ?? item.userStatus ?? item.billingStatus ?? ''
    )
      .trim()
      .toLowerCase();
    let accountStatus: CustomerStatus = 'Active';
    if (rawAccStatus === 'disabled' || /disable|block|suspend/i.test(profile || '')) {
      accountStatus = 'Disabled';
    } else if (
      rawAccStatus === 'expired' ||
      disabled ||
      /expire/i.test(profile || '')
    ) {
      accountStatus = 'Expired';
    } else if (!online && statusRaw === 'expired') {
      accountStatus = 'Expired';
    }
    const lastLog =
      String(
        item.lastLog ??
          item.last_log ??
          item['last-logged-out'] ??
          item.lastLogout ??
          item.lastDisconnectedAt ??
          ''
      ).trim() || undefined;

    sessions.push({
      id: String(item['.id'] ?? item.id ?? `mk-${i + 1}-${username}`),
      username,
      online,
      ...(ipAddress ? { ipAddress } : {}),
      ...(callerId ? { callerId } : {}),
      ...(uptime ? { uptime } : {}),
      ...(service ? { service } : {}),
      ...(profile ? { profile } : {}),
      ...(rxBytes !== null ? { rxBytes } : {}),
      ...(txBytes !== null ? { txBytes } : {}),
      ...(uploadBytes !== null ? { uploadBytes } : {}),
      ...(downloadBytes !== null ? { downloadBytes } : {}),
      accountStatus,
      ...(disabled ? { disabled } : {}),
      ...(lastLog ? { lastLog } : {}),
      lastSeenAt: new Date().toISOString(),
    });
  }

  return sessions;
}

function normalizeOnuStatus(raw: unknown): OnuLinkStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'los' || s.includes('los')) return 'LOS';
  if (s.includes('dying') || s.includes('power')) return 'DyingGasp';
  if (s === 'offline' || s === 'down' || s === '0' || s === 'false' || s === 'disconnected') {
    return 'Offline';
  }
  return 'Online';
}

export function parseVsolOltOnuPayload(payload: unknown): VsolOnuRecord[] {
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return parseVsolOltOnuPayload(JSON.parse(trimmed));
      } catch {
        // fall through to HTML / line parser
      }
    }
    return parseVsolHtmlOrTextTable(trimmed);
  }

  const list = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as Record<string, unknown>).onus)
      ? ((payload as Record<string, unknown>).onus as unknown[])
      : payload &&
          typeof payload === 'object' &&
          Array.isArray((payload as Record<string, unknown>).data)
        ? ((payload as Record<string, unknown>).data as unknown[])
        : payload &&
            typeof payload === 'object' &&
            Array.isArray((payload as Record<string, unknown>).list)
          ? ((payload as Record<string, unknown>).list as unknown[])
          : [];

  const onus: VsolOnuRecord[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;

    const ponPort =
      String(
        item.ponPort ?? item.pon_port ?? item.pon ?? item.port ?? item.ponId ?? 'EPON0/1'
      ).trim() || 'EPON0/1';
    const onuId = String(item.onuId ?? item.onu_id ?? item.onuNo ?? item.id ?? i + 1).trim();
    const macRaw = String(
      item.macOrSn ?? item.mac ?? item.macAddress ?? item.sn ?? item.serial ?? ''
    ).trim();
    const macOrSn = macRaw ? normalizeMacAddress(macRaw) : `ONU-${ponPort}-${onuId}`;

    const onuRxDbm = parseNullableNumber(
      item.onuRxDbm ??
        item.rxPower ??
        item.rx_power ??
        item.onuRxPower ??
        item.onuDbm ??
        item.rx_dbm ??
        item.rx
    );
    const oltRxDbm = parseNullableNumber(
      item.oltRxDbm ??
        item.oltRxPower ??
        item.olt_rx ??
        item.laserPower ??
        item.laserDbm ??
        item.txPower ??
        item.tx_power ??
        item.oltRx
    );
    const txPowerDbm = parseNullableNumber(item.txPowerDbm ?? item.onuTxPower);
    let distanceMeters = parseNullableNumber(
      item.distanceMeters ?? item.distance ?? item.distanceM ?? item.distance_m ?? item.dist
    );
    if (
      distanceMeters !== null &&
      typeof item.distance === 'string' &&
      /km/i.test(item.distance)
    ) {
      distanceMeters = Math.round(distanceMeters * 1000);
    }

    const temperatureC = parseNullableNumber(item.temperatureC ?? item.temp ?? item.temperature);
    const onuName = String(item.onuName ?? item.name ?? '').trim() || undefined;
    const description =
      String(item.description ?? item.desc ?? item.remark ?? '').trim() || undefined;
    const custId = String(item.custId ?? item.customerId ?? '').trim() || undefined;
    const pppoeUsername = String(item.pppoeUsername ?? item.pppoe ?? item.username ?? '').trim() || undefined;
    const powerStatus =
      String(item.powerStatus ?? item.power_status ?? item.power ?? item.powerState ?? '').trim() ||
      undefined;
    const uptime =
      String(item.uptime ?? item.onlineTime ?? item.online_time ?? item.runTime ?? item.aliveTime ?? '').trim() ||
      undefined;
    const lastLog =
      String(
        item.lastLog ??
          item.last_log ??
          item.lastDownTime ??
          item.last_down_time ??
          item.lastDeregisterTime ??
          item.deregisterReason ??
          item.lastOffline ??
          item.lastLogout ??
          ''
      ).trim() || undefined;
    const downloadBytes = parseNullableNumber(
      item.downloadBytes ?? item.download ?? item.downBytes ?? item.down_bytes ?? item.rxBytes ?? item.rx_bytes
    );
    const uploadBytes = parseNullableNumber(
      item.uploadBytes ?? item.upload ?? item.upBytes ?? item.up_bytes ?? item.txBytes ?? item.tx_bytes
    );
    const tjNumber =
      String(item.tjNumber ?? item.tj ?? item.tjBox ?? item.tjNo ?? '').trim().slice(0, 40) ||
      undefined;
    const tjDistanceMeters = parseNullableNumber(
      item.tjDistanceMeters ?? item.tjDistance ?? item.tj_distance ?? item.dropDistance
    );

    onus.push({
      id: `onu-${ponPort}-${onuId}-${macOrSn}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      ponPort,
      onuId,
      ...(onuName ? { onuName } : {}),
      macOrSn,
      status: normalizeOnuStatus(item.status ?? item.state ?? item.online ?? 'Online'),
      onuRxDbm,
      oltRxDbm,
      ...(txPowerDbm !== null ? { txPowerDbm } : {}),
      distanceMeters,
      ...(tjNumber ? { tjNumber } : {}),
      ...(tjDistanceMeters !== null ? { tjDistanceMeters } : {}),
      ...(temperatureC !== null ? { temperatureC } : {}),
      ...(description ? { description } : {}),
      ...(custId ? { custId } : {}),
      ...(pppoeUsername ? { pppoeUsername } : {}),
      ...(powerStatus ? { powerStatus } : {}),
      ...(uptime ? { uptime } : {}),
      ...(lastLog ? { lastLog } : {}),
      ...(uploadBytes !== null ? { uploadBytes } : {}),
      ...(downloadBytes !== null ? { downloadBytes } : {}),
      lastUpdatedAt: new Date().toISOString(),
    });
  }

  return onus;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseVsolHtmlOrTextTable(rawHtml: string): VsolOnuRecord[] {
  const onus: VsolOnuRecord[] = [];
  const rowMatches = rawHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];

  for (let i = 0; i < rowMatches.length; i += 1) {
    const cellMatches = rowMatches[i].match(/<td[^>]*>[\s\S]*?<\/td>/gi);
    if (!cellMatches || cellMatches.length < 4) continue;
    const cells = cellMatches.map(stripHtmlTags);
    const joined = cells.join(' ');
    const macMatch = joined.match(/([0-9a-f]{2}[:-]){5}[0-9a-f]{2}|[A-Z0-9]{12,16}/i);
    if (!macMatch && !/epon|gpon|pon/i.test(cells[0] || '')) continue;

    const dbmVals = cells
      .map((c) => {
        const trimmedCell = c.trim();
        const explicitDbm = trimmedCell.match(/^([+-]?\d+(?:\.\d+)?)\s*dBm$/i);
        const signedNegativeFloat = trimmedCell.match(/^(-\d+(?:\.\d+)?)$/);
        const matched = explicitDbm || signedNegativeFloat;
        if (!matched) return null;
        const n = Number(matched[1]);
        return Number.isFinite(n) && n <= 10 && n >= -50 ? n : null;
      })
      .filter((v): v is number => v !== null);

    const distCell = cells.find((c) => /\d+(?:\.\d+)?\s*(?:m|km)\b/i.test(c)) || '';
    let distNum = parseNullableNumber(distCell);
    if (distNum !== null && /km\b/i.test(distCell)) {
      distNum = Math.round(distNum * 1000);
    }
    const statusCell = cells.find((c) => /online|offline|los|dying|up|down/i.test(c)) || 'Online';

    onus.push({
      id: `onu-html-${i + 1}`,
      ponPort: cells[0] || 'EPON0/1',
      onuId: cells[1] || String(i + 1),
      macOrSn: macMatch ? normalizeMacAddress(macMatch[0]) : `ONU-${i + 1}`,
      status: normalizeOnuStatus(statusCell),
      onuRxDbm: dbmVals[0] ?? null,
      oltRxDbm: dbmVals[1] ?? null,
      distanceMeters: distNum,
      description: cells.find(
        (c, idx) =>
          idx >= 2 &&
          c.length > 2 &&
          !/^-?\d/.test(c) &&
          !/^(?:online|offline|los|dying\s*gasp)$/i.test(c.trim()) &&
          (!macMatch || c.toUpperCase() !== macMatch[0].toUpperCase())
      ),
      lastUpdatedAt: new Date().toISOString(),
    });
  }

  return onus;
}

export interface EffectivePowerInfo {
  state: 'on' | 'dying_gasp' | 'los' | 'offline';
  label: string;
  labelBn: string;
}

export function getEffectivePowerStatus(onu: Pick<VsolOnuRecord, 'status' | 'powerStatus'>): EffectivePowerInfo {
  if (onu.status === 'Online') {
    return {
      state: 'on',
      label: onu.powerStatus || 'Power On',
      labelBn: 'পাওয়ার অন',
    };
  }
  if (onu.status === 'DyingGasp') {
    return {
      state: 'dying_gasp',
      label: onu.powerStatus || 'Power Off (DyingGasp)',
      labelBn: 'পাওয়ার অফ (DyingGasp)',
    };
  }
  if (onu.status === 'LOS') {
    return {
      state: 'los',
      label: onu.powerStatus || 'LOS (No Optical)',
      labelBn: 'ফাইবার এলওএস',
    };
  }
  return {
    state: 'offline',
    label: onu.powerStatus || 'Power Off / Offline',
    labelBn: 'অফলাইন',
  };
}

export type LiveBillingStatus = 'Active' | 'Expiring Soon' | 'Expired' | 'Disabled';

export function getCustomerLiveAccountStatus(
  customer: Pick<Customer, 'expDate' | 'status' | 'custId' | 'pppoeUsername' | 'onuMac'>,
  mikrotikSessions: MikrotikSession[],
  referenceDate: string
): LiveBillingStatus {
  const baseStatus = getEffectiveCustomerStatus(customer, referenceDate);
  if (baseStatus === 'Disabled') return 'Disabled';

  const custPppoe = normalizeToken(customer.pppoeUsername);
  const custId = normalizeToken(customer.custId);
  const custMac = customer.onuMac ? normalizeMacAddress(customer.onuMac) : '';
  const matched = mikrotikSessions.find((s) => {
    const sUser = normalizeToken(s.username);
    const sMac = s.callerId ? normalizeMacAddress(s.callerId) : '';
    if (custPppoe && sUser === custPppoe) return true;
    if (custId && sUser === custId) return true;
    if (custMac && sMac && sMac === custMac) return true;
    return false;
  });

  if (matched?.accountStatus === 'Disabled') return 'Disabled';
  if (matched?.accountStatus === 'Expired' || matched?.disabled) return 'Expired';
  return baseStatus;
}

export function findMatchingSessionForOnu(
  onu: VsolOnuRecord,
  matchedCustomer: Customer | undefined,
  mikrotikSessions: MikrotikSession[]
): MikrotikSession | undefined {
  const onuMac = onu.macOrSn ? normalizeMacAddress(onu.macOrSn) : '';
  const onuPppoe = normalizeToken(onu.pppoeUsername);
  const onuCustId = normalizeToken(onu.custId);
  const custPppoe = normalizeToken(matchedCustomer?.pppoeUsername);
  const custId = normalizeToken(matchedCustomer?.custId);
  const custMac = matchedCustomer?.onuMac ? normalizeMacAddress(matchedCustomer.onuMac) : '';

  return mikrotikSessions.find((s) => {
    const sUser = normalizeToken(s.username);
    const sMac = s.callerId ? normalizeMacAddress(s.callerId) : '';
    if (custPppoe && sUser === custPppoe) return true;
    if (onuPppoe && sUser === onuPppoe) return true;
    if (custId && sUser === custId) return true;
    if (onuCustId && sUser === onuCustId) return true;
    if (onuMac && sMac && sMac === onuMac) return true;
    if (custMac && sMac && sMac === custMac) return true;
    return false;
  });
}

export interface PonPortBreakdown {
  ponPort: string;
  total: number;
  online: number;
  offlineOrLos: number;
  losCount: number;
  dyingGaspCount: number;
  alerts: number;
  goodDbm: number;
  weakDbm: number;
  criticalDbm: number;
  avgOnuRxDbm: number | null;
  minDistanceMeters: number | null;
  maxDistanceMeters: number | null;
  avgDistanceMeters: number | null;
  tjBoxes: string[];
}

export interface TjBoxBreakdown {
  key: string;
  ponPort: string;
  portalPonId: string | null;
  portalPonName: string | null;
  areaName: string | null;
  tjLabel: string;
  total: number;
  online: number;
  offlineOrLos: number;
  alerts: number;
  oltToTjMeters: number | null;
  minOltDistanceMeters: number | null;
  maxOltDistanceMeters: number | null;
  avgOltDistanceMeters: number | null;
  minTjDistanceMeters: number | null;
  maxTjDistanceMeters: number | null;
  avgTjDistanceMeters: number | null;
  avgOnuRxDbm: number | null;
  bestOnuRxDbm: number | null;
  worstOnuRxDbm: number | null;
  avgOltRxDbm: number | null;
  measuredPowerDbm: number | null;
  signalHealth: SignalHealthInfo;
}

export interface OltAlertItem {
  id: string;
  ponPort: string;
  onuId: string;
  label: string;
  custId?: string;
  pppoeUsername?: string;
  tjLabel?: string | null;
  mobile?: string;
  severity: 'critical' | 'warning';
  reasons: string[];
  status: OnuLinkStatus;
  onuRxDbm: number | null;
  lastLog: string | null;
}

export interface OltLedgerRow {
  onu: VsolOnuRecord;
  matchedCustomer?: Customer;
  matchedSession?: MikrotikSession;
  pppoeUsername?: string;
  userAccountStatus: LiveBillingStatus | null;
  pppoeOnline: boolean | null;
  power: EffectivePowerInfo;
  signalHealth: SignalHealthInfo;
  uptime: string | null;
  lastLog: string | null;
  uploadBytes: number | null;
  downloadBytes: number | null;
  portalPonId: string | null;
  portalPonName: string | null;
  portalAreaName: string | null;
  tjLabel: string | null;
  oltToTjMeters: number | null;
  tjDistanceMeters: number | null;
  totalOltToUserMeters: number | null;
  distanceSource: FiberDistanceBreakdown['source'];
  alertReasons: string[];
  hasAlert: boolean;
}

export interface OltDashboardTotals {
  totalOnus: number;
  onlineOnus: number;
  offlineOnus: number;
  losOnus: number;
  dyingGaspOnus: number;
  offlineOrLosTotal: number;
  activeAlerts: number;
  goodDbmCount: number;
  weakDbmCount: number;
  criticalDbmCount: number;
  activeUserCount: number;
  expiredUserCount: number;
  pppoeOnlineCount: number;
  pppoeOfflineCount: number;
  totalUploadBytes: number;
  totalDownloadBytes: number;
  avgDistanceMeters: number | null;
  tjCount: number;
}

export interface OltDashboardSummary {
  totals: OltDashboardTotals;
  ponBreakdown: PonPortBreakdown[];
  tjBreakdown: TjBoxBreakdown[];
  alerts: OltAlertItem[];
  ledgerRows: OltLedgerRow[];
}

export function buildOltDashboardSummary(params: {
  onus: VsolOnuRecord[];
  mikrotikSessions: MikrotikSession[];
  customers: Customer[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  referenceDate: string;
}): OltDashboardSummary {
  const {
    onus,
    mikrotikSessions,
    customers,
    pons = [],
    areas = [],
    tjBoxes = [],
    referenceDate,
  } = params;

  const ledgerRows: OltLedgerRow[] = [];
  const alerts: OltAlertItem[] = [];
  const ponAccMap = new Map<
    string,
    Omit<PonPortBreakdown, 'avgOnuRxDbm' | 'minDistanceMeters' | 'maxDistanceMeters' | 'avgDistanceMeters' | 'tjBoxes'> & {
      rxSum: number;
      rxCount: number;
      distMin: number | null;
      distMax: number | null;
      distSum: number;
      distCount: number;
      tjSet: Set<string>;
    }
  >();

  const tjAccMap = new Map<
    string,
    {
      key: string;
      ponPort: string;
      portalPonId: string | null;
      portalPonName: string | null;
      areaName: string | null;
      tjLabel: string;
      total: number;
      online: number;
      offlineOrLos: number;
      alerts: number;
      oltToTjSum: number;
      oltToTjCount: number;
      oltMin: number | null;
      oltMax: number | null;
      oltSum: number;
      oltCount: number;
      tjMin: number | null;
      tjMax: number | null;
      tjSum: number;
      tjCount: number;
      onuRxSum: number;
      onuRxCount: number;
      onuRxBest: number | null;
      onuRxWorst: number | null;
      oltRxSum: number;
      oltRxCount: number;
      measuredPowerDbm: number | null;
    }
  >();

  // Pre-pass: collect known OLT->TJ trunk distances per (ponPort, TJ) from saved PonTjBox
  // records and ONUs so users sharing a TJ inherit the TJ's distance from the OLT.
  const ponNameById = new Map<string, string>();
  for (const p of pons) ponNameById.set(p.id, p.name);
  const tjBoxByPonAndLabel = new Map<string, PonTjBox>();
  const tjBoxMatchesByLabel = new Map<string, PonTjBox[]>();
  for (const tb of tjBoxes) {
    const lbl = (formatTjLabel(tb.name) || tb.name.trim()).toLowerCase();
    if (!lbl) continue;
    tjBoxByPonAndLabel.set(`${tb.ponId}::${lbl}`, tb);
    const list = tjBoxMatchesByLabel.get(lbl) || [];
    list.push(tb);
    tjBoxMatchesByLabel.set(lbl, list);
  }

  const sharedOltToTjMap = new Map<string, { sum: number; count: number }>();
  for (const onu of onus) {
    const mc = findMatchingCustomerForOnu(onu, customers);
    const tjLbl = formatTjLabel(mc?.tjNumber || onu.tjNumber);
    if (!tjLbl) continue;
    const rawBreakdown = resolveFiberDistanceBreakdown({
      oltOpticalMeters: onu.distanceMeters,
      oltToTjMeters: mc?.oltToTjMeters ?? onu.oltToTjMeters ?? null,
      tjToUserMeters: mc?.tjDistanceMeters ?? onu.tjDistanceMeters ?? null,
    });
    if (rawBreakdown.oltToTjMeters !== null) {
      const k = `${onu.ponPort}::${tjLbl.toLowerCase()}`;
      const acc = sharedOltToTjMap.get(k) || { sum: 0, count: 0 };
      acc.sum += rawBreakdown.oltToTjMeters;
      acc.count += 1;
      sharedOltToTjMap.set(k, acc);
    }
  }

  let onlineOnus = 0;
  let offlineOnus = 0;
  let losOnus = 0;
  let dyingGaspOnus = 0;
  let goodDbmCount = 0;
  let weakDbmCount = 0;
  let criticalDbmCount = 0;
  let activeAlerts = 0;
  let totalUploadBytes = 0;
  let totalDownloadBytes = 0;
  let distanceSum = 0;
  let distanceCount = 0;
  const globalTjSet = new Set<string>();

  for (const onu of onus) {
    const matchedCustomer = findMatchingCustomerForOnu(onu, customers);
    const matchedSession = findMatchingSessionForOnu(onu, matchedCustomer, mikrotikSessions);
    const signalHealth = classifyOpticalSignal(onu.onuRxDbm);
    const power = getEffectivePowerStatus(onu);
    const userAccountStatus = matchedCustomer
      ? getCustomerLiveAccountStatus(matchedCustomer, mikrotikSessions, referenceDate)
      : matchedSession?.accountStatus || null;
    const pppoeUsername =
      matchedCustomer?.pppoeUsername ||
      matchedSession?.username ||
      onu.pppoeUsername ||
      matchedCustomer?.custId;
    const pppoeOnline = matchedSession
      ? Boolean(matchedSession.online)
      : mikrotikSessions.length > 0
        ? false
        : null;
    const uptime = onu.uptime || matchedSession?.uptime || null;
    const lastLog =
      onu.lastLog ||
      matchedSession?.lastLog ||
      matchedCustomer?.lastLogout ||
      onu.lastUpdatedAt ||
      matchedSession?.lastSeenAt ||
      null;
    const uploadBytes =
      onu.uploadBytes ?? matchedSession?.uploadBytes ?? matchedSession?.txBytes ?? null;
    const downloadBytes =
      onu.downloadBytes ?? matchedSession?.downloadBytes ?? matchedSession?.rxBytes ?? null;

    const loc = matchedCustomer
      ? getCustomerLocationTagParts(matchedCustomer, pons, areas)
      : { ponId: null, ponName: null, areaName: null, tjLabel: null };
    const tjLabel = formatTjLabel(matchedCustomer?.tjNumber || onu.tjNumber);
    const tjKeyLower = tjLabel ? tjLabel.toLowerCase() : '';
    const uniqueTjMatches = tjKeyLower ? tjBoxMatchesByLabel.get(tjKeyLower) || [] : [];
    const matchedTjBox =
      (loc.ponId && tjKeyLower ? tjBoxByPonAndLabel.get(`${loc.ponId}::${tjKeyLower}`) : undefined) ||
      (uniqueTjMatches.length === 1 ? uniqueTjMatches[0] : undefined);

    const effectivePonId = loc.ponId || matchedTjBox?.ponId || null;
    const effectivePonName =
      loc.ponName || (effectivePonId ? ponNameById.get(effectivePonId) || null : null);
    const effectiveAreaName = loc.areaName || matchedTjBox?.area || null;

    const sharedOltToTjAcc = tjLabel
      ? sharedOltToTjMap.get(`${onu.ponPort}::${tjLabel.toLowerCase()}`)
      : undefined;
    const inferredSharedOltToTj =
      sharedOltToTjAcc && sharedOltToTjAcc.count > 0
        ? Math.round(sharedOltToTjAcc.sum / sharedOltToTjAcc.count)
        : null;

    const distBreakdown = resolveFiberDistanceBreakdown({
      oltOpticalMeters: onu.distanceMeters,
      oltToTjMeters:
        matchedCustomer?.oltToTjMeters ??
        onu.oltToTjMeters ??
        matchedTjBox?.oltToTjMeters ??
        inferredSharedOltToTj,
      tjToUserMeters: matchedCustomer?.tjDistanceMeters ?? onu.tjDistanceMeters ?? null,
    });

    if (uploadBytes !== null && Number.isFinite(uploadBytes)) totalUploadBytes += uploadBytes;
    if (downloadBytes !== null && Number.isFinite(downloadBytes)) totalDownloadBytes += downloadBytes;
    if (distBreakdown.totalOltToUserMeters !== null) {
      distanceSum += distBreakdown.totalOltToUserMeters;
      distanceCount += 1;
    }

    if (onu.status === 'Online') onlineOnus += 1;
    else if (onu.status === 'LOS') losOnus += 1;
    else if (onu.status === 'DyingGasp') dyingGaspOnus += 1;
    else offlineOnus += 1;

    const isGoodSignal = signalHealth.level === 'good';
    const isWeakSignal = signalHealth.level === 'weak';
    const isCriticalSignal =
      signalHealth.level === 'critical' ||
      signalHealth.level === 'high' ||
      onu.status === 'LOS';

    if (isGoodSignal) goodDbmCount += 1;
    else if (isWeakSignal) weakDbmCount += 1;
    else if (isCriticalSignal || onu.status !== 'Online') criticalDbmCount += 1;

    const oltToTjMeters = distBreakdown.oltToTjMeters;
    const tjDistanceMeters = distBreakdown.tjToUserMeters;
    const totalOltToUserMeters = distBreakdown.totalOltToUserMeters;
    const distanceSource = distBreakdown.source;

    const alertReasons: string[] = [];
    let severity: 'critical' | 'warning' = 'warning';
    if (onu.status === 'LOS') {
      alertReasons.push('LOS / Fiber Down');
      severity = 'critical';
    } else if (onu.status === 'DyingGasp') {
      alertReasons.push('Power Off (DyingGasp)');
      severity = 'critical';
    } else if (onu.status === 'Offline') {
      alertReasons.push('ONU Offline');
      severity = 'critical';
    }
    if (signalHealth.level === 'critical') {
      alertReasons.push(`Critical dBm (${formatDbm(onu.onuRxDbm)})`);
      severity = 'critical';
    } else if (signalHealth.level === 'high') {
      alertReasons.push(`High Power (${formatDbm(onu.onuRxDbm)})`);
      severity = 'critical';
    } else if (signalHealth.level === 'weak') {
      alertReasons.push(`Weak dBm (${formatDbm(onu.onuRxDbm)})`);
    }
    if (userAccountStatus === 'Expired') {
      alertReasons.push('User Expired');
    }

    const hasAlert = alertReasons.length > 0;
    if (hasAlert) {
      activeAlerts += 1;
      alerts.push({
        id: onu.id,
        ponPort: onu.ponPort,
        onuId: onu.onuId,
        label: matchedCustomer?.name || onu.onuName || onu.description || onu.macOrSn,
        custId: matchedCustomer?.custId || onu.custId,
        pppoeUsername,
        tjLabel,
        mobile: matchedCustomer?.mobile,
        severity,
        reasons: alertReasons,
        status: onu.status,
        onuRxDbm: onu.onuRxDbm,
        lastLog,
      });
    }

    ledgerRows.push({
      onu,
      matchedCustomer,
      matchedSession,
      pppoeUsername,
      userAccountStatus,
      pppoeOnline,
      power,
      signalHealth,
      uptime,
      lastLog,
      uploadBytes,
      downloadBytes,
      portalPonId: effectivePonId,
      portalPonName: effectivePonName,
      portalAreaName: effectiveAreaName,
      tjLabel,
      oltToTjMeters,
      tjDistanceMeters,
      totalOltToUserMeters,
      distanceSource,
      alertReasons,
      hasAlert,
    });

    const ponAcc = ponAccMap.get(onu.ponPort) || {
      ponPort: onu.ponPort,
      total: 0,
      online: 0,
      offlineOrLos: 0,
      losCount: 0,
      dyingGaspCount: 0,
      alerts: 0,
      goodDbm: 0,
      weakDbm: 0,
      criticalDbm: 0,
      rxSum: 0,
      rxCount: 0,
      distMin: null,
      distMax: null,
      distSum: 0,
      distCount: 0,
      tjSet: new Set<string>(),
    };

    ponAcc.total += 1;
    if (onu.status === 'Online') {
      ponAcc.online += 1;
    } else {
      ponAcc.offlineOrLos += 1;
      if (onu.status === 'LOS') ponAcc.losCount += 1;
      if (onu.status === 'DyingGasp') ponAcc.dyingGaspCount += 1;
    }
    if (hasAlert) ponAcc.alerts += 1;
    if (isGoodSignal) ponAcc.goodDbm += 1;
    else if (isWeakSignal) ponAcc.weakDbm += 1;
    else if (isCriticalSignal || onu.status !== 'Online') ponAcc.criticalDbm += 1;

    if (onu.onuRxDbm !== null && Number.isFinite(onu.onuRxDbm)) {
      ponAcc.rxSum += onu.onuRxDbm;
      ponAcc.rxCount += 1;
    }
    if (totalOltToUserMeters !== null && Number.isFinite(totalOltToUserMeters)) {
      ponAcc.distMin =
        ponAcc.distMin === null
          ? totalOltToUserMeters
          : Math.min(ponAcc.distMin, totalOltToUserMeters);
      ponAcc.distMax =
        ponAcc.distMax === null
          ? totalOltToUserMeters
          : Math.max(ponAcc.distMax, totalOltToUserMeters);
      ponAcc.distSum += totalOltToUserMeters;
      ponAcc.distCount += 1;
    }
    if (tjLabel) {
      ponAcc.tjSet.add(tjLabel);
      globalTjSet.add(tjLabel);

      const tjKey = `${onu.ponPort}::${tjLabel.toLowerCase()}`;
      const tjAcc = tjAccMap.get(tjKey) || {
        key: tjKey,
        ponPort: onu.ponPort,
        portalPonId: effectivePonId,
        portalPonName: effectivePonName,
        areaName: effectiveAreaName,
        tjLabel,
        total: 0,
        online: 0,
        offlineOrLos: 0,
        alerts: 0,
        oltToTjSum: 0,
        oltToTjCount: 0,
        oltMin: null,
        oltMax: null,
        oltSum: 0,
        oltCount: 0,
        tjMin: null,
        tjMax: null,
        tjSum: 0,
        tjCount: 0,
        onuRxSum: 0,
        onuRxCount: 0,
        onuRxBest: null,
        onuRxWorst: null,
        oltRxSum: 0,
        oltRxCount: 0,
        measuredPowerDbm: matchedTjBox?.measuredPowerDbm ?? null,
      };
      if (!tjAcc.portalPonId && effectivePonId) tjAcc.portalPonId = effectivePonId;
      if (!tjAcc.portalPonName && effectivePonName) tjAcc.portalPonName = effectivePonName;
      if (!tjAcc.areaName && effectiveAreaName) tjAcc.areaName = effectiveAreaName;
      if (tjAcc.measuredPowerDbm === null && matchedTjBox?.measuredPowerDbm !== undefined) {
        tjAcc.measuredPowerDbm = matchedTjBox.measuredPowerDbm;
      }
      tjAcc.total += 1;
      if (onu.status === 'Online') tjAcc.online += 1;
      else tjAcc.offlineOrLos += 1;
      if (hasAlert) tjAcc.alerts += 1;
      if (oltToTjMeters !== null && Number.isFinite(oltToTjMeters)) {
        tjAcc.oltToTjSum += oltToTjMeters;
        tjAcc.oltToTjCount += 1;
      }
      if (totalOltToUserMeters !== null && Number.isFinite(totalOltToUserMeters)) {
        tjAcc.oltMin =
          tjAcc.oltMin === null
            ? totalOltToUserMeters
            : Math.min(tjAcc.oltMin, totalOltToUserMeters);
        tjAcc.oltMax =
          tjAcc.oltMax === null
            ? totalOltToUserMeters
            : Math.max(tjAcc.oltMax, totalOltToUserMeters);
        tjAcc.oltSum += totalOltToUserMeters;
        tjAcc.oltCount += 1;
      }
      if (tjDistanceMeters !== null && Number.isFinite(tjDistanceMeters)) {
        tjAcc.tjMin =
          tjAcc.tjMin === null ? tjDistanceMeters : Math.min(tjAcc.tjMin, tjDistanceMeters);
        tjAcc.tjMax =
          tjAcc.tjMax === null ? tjDistanceMeters : Math.max(tjAcc.tjMax, tjDistanceMeters);
        tjAcc.tjSum += tjDistanceMeters;
        tjAcc.tjCount += 1;
      }
      if (onu.onuRxDbm !== null && Number.isFinite(onu.onuRxDbm)) {
        tjAcc.onuRxSum += onu.onuRxDbm;
        tjAcc.onuRxCount += 1;
        tjAcc.onuRxBest =
          tjAcc.onuRxBest === null ? onu.onuRxDbm : Math.max(tjAcc.onuRxBest, onu.onuRxDbm);
        tjAcc.onuRxWorst =
          tjAcc.onuRxWorst === null ? onu.onuRxDbm : Math.min(tjAcc.onuRxWorst, onu.onuRxDbm);
      }
      if (onu.oltRxDbm !== null && Number.isFinite(onu.oltRxDbm)) {
        tjAcc.oltRxSum += onu.oltRxDbm;
        tjAcc.oltRxCount += 1;
      }
      tjAccMap.set(tjKey, tjAcc);
    }

    ponAccMap.set(onu.ponPort, ponAcc);
  }

  const ponBreakdown: PonPortBreakdown[] = Array.from(ponAccMap.values())
    .sort((a, b) => a.ponPort.localeCompare(b.ponPort, undefined, { numeric: true }))
    .map(({ rxSum, rxCount, distMin, distMax, distSum, distCount, tjSet, ...rest }) => ({
      ...rest,
      avgOnuRxDbm: rxCount > 0 ? Number((rxSum / rxCount).toFixed(2)) : null,
      minDistanceMeters: distMin !== null ? Math.round(distMin) : null,
      maxDistanceMeters: distMax !== null ? Math.round(distMax) : null,
      avgDistanceMeters: distCount > 0 ? Math.round(distSum / distCount) : null,
      tjBoxes: Array.from(tjSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    }));

  const tjBreakdown: TjBoxBreakdown[] = Array.from(tjAccMap.values())
    .sort((a, b) => {
      const pCmp = a.ponPort.localeCompare(b.ponPort, undefined, { numeric: true });
      if (pCmp !== 0) return pCmp;
      return a.tjLabel.localeCompare(b.tjLabel, undefined, { numeric: true });
    })
    .map(
      ({
        oltToTjSum,
        oltToTjCount,
        oltMin,
        oltMax,
        oltSum,
        oltCount,
        tjMin,
        tjMax,
        tjSum,
        tjCount,
        onuRxSum,
        onuRxCount,
        onuRxBest,
        onuRxWorst,
        oltRxSum,
        oltRxCount,
        measuredPowerDbm,
        ...rest
      }) => {
        const avgOnuRxDbm =
          onuRxCount > 0 ? Number((onuRxSum / onuRxCount).toFixed(2)) : null;
        const bestOnuRxDbm = onuRxBest !== null ? Number(onuRxBest.toFixed(2)) : null;
        const worstOnuRxDbm = onuRxWorst !== null ? Number(onuRxWorst.toFixed(2)) : null;
        const avgOltRxDbm =
          oltRxCount > 0 ? Number((oltRxSum / oltRxCount).toFixed(2)) : null;
        const effectiveDbmForHealth = bestOnuRxDbm ?? avgOnuRxDbm ?? measuredPowerDbm;
        return {
          ...rest,
          oltToTjMeters: oltToTjCount > 0 ? Math.round(oltToTjSum / oltToTjCount) : null,
          minOltDistanceMeters: oltMin !== null ? Math.round(oltMin) : null,
          maxOltDistanceMeters: oltMax !== null ? Math.round(oltMax) : null,
          avgOltDistanceMeters: oltCount > 0 ? Math.round(oltSum / oltCount) : null,
          minTjDistanceMeters: tjMin !== null ? Math.round(tjMin) : null,
          maxTjDistanceMeters: tjMax !== null ? Math.round(tjMax) : null,
          avgTjDistanceMeters: tjCount > 0 ? Math.round(tjSum / tjCount) : null,
          avgOnuRxDbm,
          bestOnuRxDbm,
          worstOnuRxDbm,
          avgOltRxDbm,
          measuredPowerDbm,
          signalHealth: classifyOpticalSignal(effectiveDbmForHealth),
        };
      }
    );

  // Compute overall customer Active vs Expired counts + PPPoE online/offline
  let activeUserCount = 0;
  let expiredUserCount = 0;
  if (customers.length > 0) {
    for (const c of customers) {
      const st = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
      if (st === 'Expired') expiredUserCount += 1;
      else if (st === 'Active' || st === 'Expiring Soon') activeUserCount += 1;
    }
  } else {
    for (const s of mikrotikSessions) {
      if (s.accountStatus === 'Expired' || s.disabled) expiredUserCount += 1;
      else activeUserCount += 1;
    }
  }

  let pppoeOnlineCount = 0;
  let pppoeOfflineCount = 0;
  for (const s of mikrotikSessions) {
    if (s.online) pppoeOnlineCount += 1;
    else pppoeOfflineCount += 1;
  }

  // Sort critical alerts first
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    return a.ponPort.localeCompare(b.ponPort, undefined, { numeric: true });
  });

  return {
    totals: {
      totalOnus: onus.length,
      onlineOnus,
      offlineOnus,
      losOnus,
      dyingGaspOnus,
      offlineOrLosTotal: offlineOnus + losOnus + dyingGaspOnus,
      activeAlerts,
      goodDbmCount,
      weakDbmCount,
      criticalDbmCount,
      activeUserCount,
      expiredUserCount,
      pppoeOnlineCount,
      pppoeOfflineCount,
      totalUploadBytes,
      totalDownloadBytes,
      avgDistanceMeters: distanceCount > 0 ? Math.round(distanceSum / distanceCount) : null,
      tjCount: globalTjSet.size,
    },
    ponBreakdown,
    tjBreakdown,
    alerts,
    ledgerRows,
  };
}
