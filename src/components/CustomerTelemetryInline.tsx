import type {
  Customer,
  MikrotikSession,
  VsolOnuRecord,
} from '../types/portal';
import {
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

  return (
    <p className="text-[11px] leading-snug text-slate-600 dark:text-slate-400 mt-0.5 truncate sm:whitespace-normal">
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
      {tel.hasOltMatch && tel.onuRxDbm !== null && (
        <>
          {tel.online !== null ? ' · ' : ''}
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
      {tel.totalOltDistanceMeters !== null && (
        <>
          {tel.online !== null || tel.onuRxDbm !== null || tel.oltRxDbm !== null ? ' · ' : ''}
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
          {tel.totalOltDistanceMeters !== null ||
          tel.online !== null ||
          tel.onuRxDbm !== null ||
          tel.oltRxDbm !== null
            ? ' · '
            : ''}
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
  );
}
