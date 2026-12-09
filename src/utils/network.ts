import type {
  Customer,
  MikrotikSession,
  OnuLinkStatus,
  VsolOnuRecord,
} from '../types/portal';

export type SignalHealthLevel = 'good' | 'weak' | 'critical' | 'high' | 'unknown';

export interface SignalHealthInfo {
  level: SignalHealthLevel;
  label: string;
  labelBn: string;
}

export interface CustomerNetworkTelemetry {
  online: boolean | null;
  pppoeUsername?: string;
  uptime?: string;
  ipAddress?: string;
  callerId?: string;
  onuStatus?: OnuLinkStatus;
  onuRxDbm: number | null;
  oltRxDbm: number | null;
  distanceMeters: number | null;
  ponPort?: string;
  onuId?: string;
  onuMac?: string;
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

  return {
    online,
    pppoeUsername: matchedSession?.username || customer.pppoeUsername || matchedOnu?.pppoeUsername,
    uptime: matchedSession?.uptime,
    ipAddress: matchedSession?.ipAddress,
    callerId: matchedSession?.callerId,
    onuStatus: matchedOnu?.status,
    onuRxDbm,
    oltRxDbm,
    distanceMeters,
    ponPort: matchedOnu?.ponPort,
    onuId: matchedOnu?.onuId,
    onuMac: matchedOnu?.macOrSn || customer.onuMac,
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
    const pppoeUsername = String(item.pppoeUsername ?? item.pppoe ?? '').trim() || undefined;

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
      ...(temperatureC !== null ? { temperatureC } : {}),
      ...(description ? { description } : {}),
      ...(custId ? { custId } : {}),
      ...(pppoeUsername ? { pppoeUsername } : {}),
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
