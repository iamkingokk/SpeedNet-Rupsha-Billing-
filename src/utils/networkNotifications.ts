import type { Customer, MikrotikSession, VsolOnuRecord } from '../types/portal';
import {
  findMatchingCustomerForOnu,
  findMatchingCustomerForSession,
  formatDbm,
  normalizeMacAddress,
} from './network.js';
import { formatTjLabel } from './pon.js';

export type NetworkNotificationType =
  | 'connection_down'
  | 'connection_online'
  | 'db_high'
  | 'admin_broadcast';

export interface NetworkNotificationPrefs {
  enabled: boolean;
  notifyConnectionDown: boolean;
  notifyConnectionOnline: boolean;
  notifyHighDb: boolean;
  includeWeakDb: boolean;
  /** Attenuation threshold in dBm (e.g. -28 means <= -28 dBm triggers High dB / Critical alert) */
  highLossThresholdDbm: number;
  soundEnabled: boolean;
}

export const DEFAULT_NETWORK_NOTIFICATION_PREFS: NetworkNotificationPrefs = {
  enabled: false,
  notifyConnectionDown: true,
  notifyConnectionOnline: true,
  notifyHighDb: true,
  includeWeakDb: false,
  highLossThresholdDbm: -28,
  soundEnabled: true,
};

export interface NetworkNotificationEvent {
  id: string;
  type: NetworkNotificationType;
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

type DbAlertBand = 'normal' | 'weak_loss' | 'critical_loss' | 'high_power';

export function classifyDbForNotification(
  rxDbm: number | null | undefined,
  highLossThresholdDbm = -28,
  includeWeakDb = false
): DbAlertBand {
  if (rxDbm === null || rxDbm === undefined || !Number.isFinite(rxDbm)) {
    return 'normal';
  }
  if (rxDbm > -8) return 'high_power';
  if (rxDbm <= highLossThresholdDbm) return 'critical_loss';
  if (includeWeakDb && rxDbm <= -25) return 'weak_loss';
  return 'normal';
}

function getOnuIdentityKey(onu: VsolOnuRecord): string {
  const mac = normalizeMacAddress(onu.macOrSn);
  if (mac && !mac.startsWith('ONU-')) return `mac::${mac}`;
  return `port::${onu.ponPort.trim().toLowerCase()}::${onu.onuId.trim().toLowerCase()}`;
}

function formatPowerReason(onu: VsolOnuRecord): string {
  if (onu.status === 'LOS') return 'LOS / Fiber Down';
  if (onu.status === 'DyingGasp') return 'Power Off (DyingGasp)';
  if (onu.status === 'Offline') return 'ONU Offline';
  return 'ONU Online';
}

/**
 * Compares previous vs next OLT ONU and MikroTik PPPoE snapshots to emit deduplicated
 * real-time notification events for:
 *  - Connection Down (LOS / DyingGasp / Offline / PPPoE Disconnected)
 *  - Back Online (ONU Online / PPPoE Connected)
 *  - High / Critical Optical dB (> -8 dBm high laser OR <= threshold high attenuation)
 */
export function detectNetworkTransitionEvents(params: {
  prevOnus: VsolOnuRecord[];
  nextOnus: VsolOnuRecord[];
  prevSessions: MikrotikSession[];
  nextSessions: MikrotikSession[];
  customers: Customer[];
  prefs?: Partial<NetworkNotificationPrefs>;
  nowIso?: string;
}): NetworkNotificationEvent[] {
  const {
    prevOnus,
    nextOnus,
    prevSessions,
    nextSessions,
    customers,
    nowIso = new Date().toISOString(),
  } = params;

  const prefs: NetworkNotificationPrefs = {
    ...DEFAULT_NETWORK_NOTIFICATION_PREFS,
    ...(params.prefs || {}),
  };

  const events: NetworkNotificationEvent[] = [];
  const notifiedUserKeys = new Set<string>();

  // 1. OLT ONU transitions (only compare when a previous baseline exists)
  if (prevOnus.length > 0 && nextOnus.length > 0) {
    const prevByKey = new Map<string, VsolOnuRecord>();
    for (const o of prevOnus) {
      prevByKey.set(getOnuIdentityKey(o), o);
    }

    for (const next of nextOnus) {
      const key = getOnuIdentityKey(next);
      const prev = prevByKey.get(key);
      if (!prev) continue;

      const matchedCustomer = findMatchingCustomerForOnu(next, customers);
      const customerName =
        matchedCustomer?.name || next.onuName || next.description || `ONU #${next.onuId}`;
      const pppoeUsername =
        matchedCustomer?.pppoeUsername || next.pppoeUsername || matchedCustomer?.custId;
      const tjLabel = formatTjLabel(matchedCustomer?.tjNumber || next.tjNumber) || undefined;
      const locText = [next.ponPort, tjLabel].filter(Boolean).join(' · ');
      const dbmText =
        next.onuRxDbm !== null && Number.isFinite(next.onuRxDbm)
          ? ` · ${formatDbm(next.onuRxDbm)}`
          : '';
      const pppoePrefix = pppoeUsername ? `${pppoeUsername} · ` : '';

      const wasOnline = prev.status === 'Online';
      const isOnline = next.status === 'Online';

      // A) Connection Down
      if (prefs.notifyConnectionDown && wasOnline && !isOnline) {
        const reason = formatPowerReason(next);
        events.push({
          id: `down::onu::${key}::${next.status}::${nowIso.slice(0, 16)}`,
          type: 'connection_down',
          severity: 'critical',
          title: `Connection Down — ${customerName}`,
          body: `${pppoePrefix}${locText} · ${reason}${dbmText}`,
          customerName,
          pppoeUsername,
          ponPort: next.ponPort,
          tjLabel,
          onuRxDbm: next.onuRxDbm,
          statusLabel: reason,
          timestamp: nowIso,
        });
        if (pppoeUsername) notifiedUserKeys.add(`down::${pppoeUsername.toLowerCase()}`);
      }

      // B) Back Online
      if (prefs.notifyConnectionOnline && !wasOnline && isOnline) {
        events.push({
          id: `online::onu::${key}::${nowIso.slice(0, 16)}`,
          type: 'connection_online',
          severity: 'success',
          title: `Back Online — ${customerName}`,
          body: `${pppoePrefix}${locText} · ONU Online${dbmText}`,
          customerName,
          pppoeUsername,
          ponPort: next.ponPort,
          tjLabel,
          onuRxDbm: next.onuRxDbm,
          statusLabel: 'Online',
          timestamp: nowIso,
        });
        if (pppoeUsername) notifiedUserKeys.add(`online::${pppoeUsername.toLowerCase()}`);
      }

      // C) High / Critical dB transition
      if (prefs.notifyHighDb && next.onuRxDbm !== null && Number.isFinite(next.onuRxDbm)) {
        const prevBand = classifyDbForNotification(
          prev.onuRxDbm,
          prefs.highLossThresholdDbm,
          prefs.includeWeakDb
        );
        const nextBand = classifyDbForNotification(
          next.onuRxDbm,
          prefs.highLossThresholdDbm,
          prefs.includeWeakDb
        );

        const worsenedSignificantly =
          (nextBand === 'critical_loss' || nextBand === 'high_power') &&
          prev.onuRxDbm !== null &&
          Number.isFinite(prev.onuRxDbm) &&
          Math.abs(next.onuRxDbm - prev.onuRxDbm) >= 2.0;

        const crossedIntoAlert =
          nextBand !== 'normal' &&
          (prevBand === 'normal' ||
            (prevBand === 'weak_loss' && nextBand === 'critical_loss') ||
            worsenedSignificantly);

        if (crossedIntoAlert) {
          const isHighPower = nextBand === 'high_power';
          const isWeak = nextBand === 'weak_loss';
          const bandLabel = isHighPower
            ? 'High Optical Power (> -8 dBm)'
            : isWeak
              ? 'Weak / Rising dB'
              : `High dB Loss (<= ${prefs.highLossThresholdDbm} dBm)`;

          events.push({
            id: `db::onu::${key}::${nextBand}::${Math.round(next.onuRxDbm * 10)}::${nowIso.slice(0, 16)}`,
            type: 'db_high',
            severity: isWeak ? 'warning' : 'critical',
            title: isHighPower
              ? `High Laser dB — ${customerName}`
              : `High dB Alert — ${customerName}`,
            body: `${pppoePrefix}${locText} · ONU Rx: ${formatDbm(next.onuRxDbm)} (${bandLabel})`,
            customerName,
            pppoeUsername,
            ponPort: next.ponPort,
            tjLabel,
            onuRxDbm: next.onuRxDbm,
            statusLabel: `${formatDbm(next.onuRxDbm)}`,
            timestamp: nowIso,
          });
        }
      }
    }
  }

  // 2. MikroTik PPPoE session transitions (skip users already alerted via OLT ONU in this cycle)
  if (prevSessions.length > 0 && nextSessions.length > 0) {
    const prevByUser = new Map<string, MikrotikSession>();
    for (const s of prevSessions) {
      prevByUser.set(s.username.trim().toLowerCase(), s);
    }
    const nextByUser = new Map<string, MikrotikSession>();
    for (const s of nextSessions) {
      nextByUser.set(s.username.trim().toLowerCase(), s);
    }

    // Check sessions that went offline or disappeared from active online list
    if (prefs.notifyConnectionDown) {
      for (const [uKey, prev] of prevByUser.entries()) {
        if (!prev.online) continue;
        const next = nextByUser.get(uKey);
        if (next && next.online) continue;
        if (notifiedUserKeys.has(`down::${uKey}`)) continue;

        const matchedCustomer = findMatchingCustomerForSession(next || prev, customers);
        const customerName = matchedCustomer?.name || prev.username;
        const tjLabel = formatTjLabel(matchedCustomer?.tjNumber) || undefined;
        const lastLog = next?.lastLog ? ` · ${next.lastLog}` : '';

        events.push({
          id: `down::pppoe::${uKey}::${nowIso.slice(0, 16)}`,
          type: 'connection_down',
          severity: 'critical',
          title: `Connection Off — ${customerName}`,
          body: `${prev.username}${tjLabel ? ` · ${tjLabel}` : ''} · PPPoE Disconnected${lastLog}`,
          customerName,
          pppoeUsername: prev.username,
          tjLabel,
          statusLabel: 'PPPoE Offline',
          timestamp: nowIso,
        });
      }
    }

    // Check sessions that came back online
    if (prefs.notifyConnectionOnline) {
      for (const [uKey, next] of nextByUser.entries()) {
        if (!next.online) continue;
        const prev = prevByUser.get(uKey);
        if (prev && prev.online) continue;
        if (notifiedUserKeys.has(`online::${uKey}`)) continue;

        const matchedCustomer = findMatchingCustomerForSession(next, customers);
        const customerName = matchedCustomer?.name || next.username;
        const tjLabel = formatTjLabel(matchedCustomer?.tjNumber) || undefined;
        const ipPart = next.ipAddress ? ` · IP ${next.ipAddress}` : '';

        events.push({
          id: `online::pppoe::${uKey}::${nowIso.slice(0, 16)}`,
          type: 'connection_online',
          severity: 'success',
          title: `User Online — ${customerName}`,
          body: `${next.username}${tjLabel ? ` · ${tjLabel}` : ''} · PPPoE Connected${ipPart}`,
          customerName,
          pppoeUsername: next.username,
          tjLabel,
          statusLabel: 'PPPoE Online',
          timestamp: nowIso,
        });
      }
    }
  }

  return events;
}

/**
 * Builds snapshot summary events for currently critical / down / high-dB ONUs so
 * the Notification Center always shows active issues even before a new transition fires.
 */
export function buildActiveNetworkAlertsList(params: {
  oltOnus: VsolOnuRecord[];
  customers: Customer[];
  highLossThresholdDbm?: number;
  includeWeakDb?: boolean;
}): NetworkNotificationEvent[] {
  const { oltOnus, customers, highLossThresholdDbm = -28, includeWeakDb = false } = params;
  const list: NetworkNotificationEvent[] = [];

  for (const onu of oltOnus) {
    const matchedCustomer = findMatchingCustomerForOnu(onu, customers);
    const customerName =
      matchedCustomer?.name || onu.onuName || onu.description || `ONU #${onu.onuId}`;
    const pppoeUsername =
      matchedCustomer?.pppoeUsername || onu.pppoeUsername || matchedCustomer?.custId;
    const tjLabel = formatTjLabel(matchedCustomer?.tjNumber || onu.tjNumber) || undefined;
    const locText = [onu.ponPort, tjLabel].filter(Boolean).join(' · ');
    const pppoePrefix = pppoeUsername ? `${pppoeUsername} · ` : '';

    if (onu.status !== 'Online') {
      const reason = formatPowerReason(onu);
      list.push({
        id: `active::down::${onu.id}`,
        type: 'connection_down',
        severity: 'critical',
        title: `Connection Down — ${customerName}`,
        body: `${pppoePrefix}${locText} · ${reason}`,
        customerName,
        pppoeUsername,
        ponPort: onu.ponPort,
        tjLabel,
        onuRxDbm: onu.onuRxDbm,
        statusLabel: reason,
        timestamp: onu.lastUpdatedAt || new Date().toISOString(),
      });
      continue;
    }

    const dbBand = classifyDbForNotification(
      onu.onuRxDbm,
      highLossThresholdDbm,
      includeWeakDb
    );
    if (dbBand !== 'normal' && onu.onuRxDbm !== null) {
      const isWeak = dbBand === 'weak_loss';
      list.push({
        id: `active::db::${onu.id}`,
        type: 'db_high',
        severity: isWeak ? 'warning' : 'critical',
        title:
          dbBand === 'high_power'
            ? `High Laser dB — ${customerName}`
            : `High dB Alert — ${customerName}`,
        body: `${pppoePrefix}${locText} · ONU Rx: ${formatDbm(onu.onuRxDbm)}`,
        customerName,
        pppoeUsername,
        ponPort: onu.ponPort,
        tjLabel,
        onuRxDbm: onu.onuRxDbm,
        statusLabel: formatDbm(onu.onuRxDbm),
        timestamp: onu.lastUpdatedAt || new Date().toISOString(),
      });
    }
  }

  return list;
}
