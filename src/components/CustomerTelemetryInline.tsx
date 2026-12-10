import type {
  Customer,
  MikrotikSession,
  VsolOnuRecord,
} from '../types/portal';
import {
  formatBpsRate,
  formatBytesCompact,
  formatDbm,
  formatDistanceMeters,
  getCustomerNetworkTelemetry,
} from '../utils/network';

interface CustomerTelemetryInlineProps {
  customer: Customer;
  mikrotikSessions: MikrotikSession[];
  oltOnus: VsolOnuRecord[];
}

export function CustomerTelemetryInline({
  customer,
  mikrotikSessions,
  oltOnus,
}: CustomerTelemetryInlineProps) {
  const tel = getCustomerNetworkTelemetry(customer, mikrotikSessions, oltOnus);
  const hasDistanceData =
    tel.totalOltDistanceMeters !== null || tel.tjDistanceMeters !== null;
  if (!tel.hasMikrotikMatch && !tel.hasOltMatch && !hasDistanceData) {
    return null;
  }

  const signalColor =
    tel.signalHealth.level === 'good'
      ? 'text-emerald-700 dark:text-emerald-300'
      : tel.signalHealth.level === 'weak'
        ? 'text-amber-700 dark:text-amber-300'
        : tel.signalHealth.level === 'critical' || tel.signalHealth.level === 'high'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-600 dark:text-slate-400';

  const ulRate = formatBpsRate(tel.uploadRateBps);
  const dlRate = formatBpsRate(tel.downloadRateBps);
  const effectiveMac = tel.onuMac || tel.callerId;

  return (
    <div className="mt-1 space-y-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
      <p className="truncate sm:whitespace-normal">
        {tel.online !== null && (
          <span
            className={`font-bold ${
              tel.online
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {tel.online ? '● Online' : '○ Offline'}
          </span>
        )}
        {tel.online === true && tel.uptime && (
          <span className="font-mono-num text-emerald-700/90 dark:text-emerald-300/90 font-semibold">
            {` · Up ${tel.uptime}`}
          </span>
        )}
        {tel.online === false && tel.downtime && (
          <span className="font-mono-num text-rose-600/90 dark:text-rose-400/90 font-semibold">
            {` · Down ${tel.downtime}`}
          </span>
        )}
        {(tel.uploadBytes !== null || tel.downloadBytes !== null) && (
          <span className="font-mono-num font-semibold text-sky-700 dark:text-sky-300">
            {' · '}
            {`↑ ${formatBytesCompact(tel.uploadBytes)}`}
            {ulRate ? ` (${ulRate})` : ''}
            {' / '}
            {`↓ ${formatBytesCompact(tel.downloadBytes)}`}
            {dlRate ? ` (${dlRate})` : ''}
          </span>
        )}
      </p>

      {(tel.hasOltMatch || effectiveMac || hasDistanceData || tel.tjNumber) && (
        <p className="truncate sm:whitespace-normal">
          {effectiveMac && (
            <span className="font-mono-num text-slate-600 dark:text-slate-300 font-semibold">
              MAC {effectiveMac}
            </span>
          )}
          {tel.hasOltMatch && tel.onuRxDbm !== null && (
            <>
              {effectiveMac ? ' · ' : ''}
              <span className={`font-mono-num font-bold ${signalColor}`}>
                ONU {formatDbm(tel.onuRxDbm)}
              </span>
            </>
          )}
          {tel.hasOltMatch && tel.oltRxDbm !== null && (
            <>
              {' · '}
              <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                Laser {formatDbm(tel.oltRxDbm)}
              </span>
            </>
          )}
          {tel.hasOltMatch && tel.ponPort && (
            <span className="font-mono-num text-slate-600 dark:text-slate-400">
              {` · ${tel.ponPort}${tel.onuId ? ` #${tel.onuId}` : ''}`}
            </span>
          )}
          {tel.totalOltDistanceMeters !== null && (
            <>
              {' · '}
              <span
                title={`OLT থেকে এই ইউজার ${formatDistanceMeters(tel.totalOltDistanceMeters)} দূরে`}
                className="font-mono-num font-bold text-sky-700 dark:text-sky-300"
              >
                {formatDistanceMeters(tel.totalOltDistanceMeters)} from OLT
              </span>
            </>
          )}
          {(tel.tjNumber || tel.oltToTjMeters !== null || tel.tjDistanceMeters !== null) && (
            <>
              {' · '}
              <span className="font-mono-num font-semibold text-indigo-700 dark:text-indigo-300">
                {[
                  tel.tjNumber || 'TJ',
                  tel.oltToTjMeters !== null ? `OLT→TJ ${formatDistanceMeters(tel.oltToTjMeters)}` : null,
                  tel.tjDistanceMeters !== null
                    ? `+${formatDistanceMeters(tel.tjDistanceMeters)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </>
          )}
        </p>
      )}
    </div>
  );
}
