import {
  Activity,
  ArrowDown,
  ArrowUp,
  BellRing,
  Clock,
  Eye,
  FlaskConical,
  MapPin,
  MessageCircle,
  Network,
  Phone,
  Power,
  Radio,
  RefreshCw,
  Router,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  Customer,
  MikrotikSession,
  NetworkConnectionSummary,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import {
  buildCustomerReminderMessage,
  formatLongDate,
  formatTaka,
  getCustomerDueAmount,
  getDaysUntilExpiry,
  sanitizePhoneForTel,
} from '../utils/billing';
import {
  buildOltDashboardSummary,
  findMatchingCustomerForSession,
  formatBpsRate,
  formatBytesCompact,
  formatDbm,
  formatDistanceMeters,
  formatDowntimeDuration,
  getCustomerLiveAccountStatus,
  type LiveBillingStatus,
  type OltLedgerRow,
} from '../utils/network';
import {
  collectUniqueAreaOptions,
  collectUniqueTjOptions,
  formatTjLabel,
  getTjsForPon,
} from '../utils/pon';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface OltDashboardViewProps {
  customers: Customer[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  mikrotikSessions: MikrotikSession[];
  oltOnus: VsolOnuRecord[];
  networkSummary?: NetworkConnectionSummary;
  referenceDate: string;
  onSyncNow: () => Promise<void>;
  onLoadDemoPreview: () => Promise<void>;
  onUpdateOnuLocation?: (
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
  ) => Promise<void>;
  onOpenMikrotikApi?: () => void;
  onOpenOltApi?: () => void;
  onOpenDiagram?: () => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

type LinkFilter = 'all' | 'online' | 'offline_los' | 'alerts';
type SignalFilter = 'all' | 'good' | 'weak' | 'critical';
type UserStatusFilter = 'all' | 'active' | 'expired';
type DashboardTab = 'ledger' | 'pppoe';

function formatRangeMeters(min: number | null, max: number | null): string {
  if (min === null && max === null) return '—';
  if (min !== null && max !== null && min !== max) {
    return `${min.toLocaleString('en-US')}–${max.toLocaleString('en-US')} m`;
  }
  return formatDistanceMeters(min ?? max);
}

function formatCompactMeters(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters) || meters < 0) {
    return '—';
  }
  const rounded = Math.round(meters);
  if (rounded >= 1000) {
    return `${(rounded / 1000).toFixed(2)} km`;
  }
  return `${rounded} m`;
}

export function OltDashboardView({
  customers,
  pons = [],
  areas = [],
  tjBoxes = [],
  mikrotikSessions,
  oltOnus,
  networkSummary,
  referenceDate,
  onSyncNow,
  onLoadDemoPreview,
  onUpdateOnuLocation,
  onOpenMikrotikApi,
  onOpenOltApi,
  onOpenDiagram,
  onOpenWhatsApp,
}: OltDashboardViewProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('ledger');
  const [search, setSearch] = useState('');
  const [ponFilter, setPonFilter] = useState<string>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [tjFilter, setTjFilter] = useState<string>('all');
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all');
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<UserStatusFilter>('all');
  const [showAllAlerts, setShowAllAlerts] = useState(false);

  // Selected ONU ID for Pop-up Modal
  const [selectedOnuId, setSelectedOnuId] = useState<string | null>(null);
  const [editPonId, setEditPonId] = useState('');
  const [editArea, setEditArea] = useState('');
  const [editTjNumber, setEditTjNumber] = useState('');
  const [editCustomTjMode, setEditCustomTjMode] = useState(false);
  const [editOltToTj, setEditOltToTj] = useState('');
  const [editTjDistance, setEditTjDistance] = useState('');
  const [editOltDistance, setEditOltDistance] = useState('');
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const summary = useMemo(
    () =>
      buildOltDashboardSummary({
        onus: oltOnus,
        mikrotikSessions,
        customers,
        pons,
        areas,
        tjBoxes,
        referenceDate,
      }),
    [areas, customers, mikrotikSessions, oltOnus, pons, referenceDate, tjBoxes]
  );

  const { totals, ponBreakdown, tjBreakdown, alerts, ledgerRows } = summary;

  const selectedRow = useMemo(
    () => (selectedOnuId ? ledgerRows.find((r) => r.onu.id === selectedOnuId) || null : null),
    [ledgerRows, selectedOnuId]
  );

  const tjOptions = useMemo(() => {
    const base = collectUniqueTjOptions({ tjBoxes, customers, areas, pons });
    const set = new Set<string>(base);
    for (const t of tjBreakdown) set.add(t.tjLabel);
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [areas, customers, pons, tjBoxes, tjBreakdown]);

  const areaOptions = useMemo(() => {
    const base = collectUniqueAreaOptions({ areas, tjBoxes, customers, pons });
    const set = new Set<string>(base);
    for (const r of ledgerRows) {
      if (r.portalAreaName?.trim()) set.add(r.portalAreaName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [areas, customers, ledgerRows, pons, tjBoxes]);

  const matchesPonFilter = (
    rowPonPort?: string | null,
    rowPortalPonId?: string | null
  ): boolean => {
    if (ponFilter === 'all') return true;
    return rowPonPort === ponFilter || rowPortalPonId === ponFilter;
  };

  const visibleTjBreakdown = useMemo(() => {
    return tjBreakdown.filter((tj) => {
      if (!matchesPonFilter(tj.ponPort, tj.portalPonId)) return false;
      if (areaFilter !== 'all') {
        if (areaFilter === '__none__') return !tj.areaName;
        if ((tj.areaName || '').toLowerCase() !== areaFilter.toLowerCase()) return false;
      }
      return true;
    });
  }, [areaFilter, ponFilter, tjBreakdown]);

  const selectedRowTjStat = useMemo(() => {
    if (!selectedRow || !selectedRow.tjLabel) return null;
    return (
      tjBreakdown.find(
        (t) =>
          t.ponPort === selectedRow.onu.ponPort &&
          t.tjLabel.toLowerCase() === selectedRow.tjLabel!.toLowerCase()
      ) || null
    );
  }, [selectedRow, tjBreakdown]);

  function openOnuModal(row: OltLedgerRow) {
    const nextPon = row.portalPonId || '';
    const ponTjs = nextPon ? getTjsForPon(tjBoxes, nextPon) : [];
    const curTj =
      row.matchedCustomer?.tjNumber || row.onu.tjNumber || row.tjLabel || '';
    const normCurTj = (formatTjLabel(curTj) || curTj).trim().toLowerCase();
    const matchedTj = normCurTj
      ? ponTjs.find((t) => t.name.trim().toLowerCase() === normCurTj)
      : undefined;

    setSelectedOnuId(row.onu.id);
    setEditPonId(nextPon);
    setEditArea(row.portalAreaName || row.matchedCustomer?.area || matchedTj?.area || '');
    setEditTjNumber(matchedTj ? matchedTj.name : curTj);
    setEditCustomTjMode(Boolean(curTj) && ponTjs.length > 0 && !matchedTj);
    setEditOltToTj(
      row.oltToTjMeters !== null && row.oltToTjMeters !== undefined
        ? String(row.oltToTjMeters)
        : ''
    );
    setEditTjDistance(
      row.tjDistanceMeters !== null && row.tjDistanceMeters !== undefined
        ? String(row.tjDistanceMeters)
        : ''
    );
    setEditOltDistance(
      row.totalOltToUserMeters !== null && row.totalOltToUserMeters !== undefined
        ? String(row.totalOltToUserMeters)
        : row.onu.distanceMeters !== null && row.onu.distanceMeters !== undefined
          ? String(row.onu.distanceMeters)
          : ''
    );
    setLocationError(null);
  }

  function handleOltToTjChange(val: string) {
    setEditOltToTj(val);
    const trunk = val.trim() ? Number(val.trim()) : Number.NaN;
    const drop = editTjDistance.trim() ? Number(editTjDistance.trim()) : Number.NaN;
    if (Number.isFinite(trunk) && trunk >= 0 && Number.isFinite(drop) && drop >= 0) {
      setEditOltDistance(String(Math.round(trunk + drop)));
    }
  }

  function handleTjDistanceChange(val: string) {
    setEditTjDistance(val);
    const trunk = editOltToTj.trim() ? Number(editOltToTj.trim()) : Number.NaN;
    const drop = val.trim() ? Number(val.trim()) : Number.NaN;
    if (Number.isFinite(trunk) && trunk >= 0 && Number.isFinite(drop) && drop >= 0) {
      setEditOltDistance(String(Math.round(trunk + drop)));
    }
  }

  async function handleSaveModalLocation(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRow || !onUpdateOnuLocation) return;
    setLocationError(null);
    setSavingLocation(true);
    try {
      const parsedOltToTj = editOltToTj.trim() ? Number(editOltToTj.trim()) : Number.NaN;
      const parsedTjDist = editTjDistance.trim() ? Number(editTjDistance.trim()) : Number.NaN;
      const parsedOltDist = editOltDistance.trim() ? Number(editOltDistance.trim()) : Number.NaN;
      const validOltToTj =
        Number.isFinite(parsedOltToTj) && parsedOltToTj >= 0 ? Math.round(parsedOltToTj) : null;
      const validTjDist =
        Number.isFinite(parsedTjDist) && parsedTjDist >= 0 ? Math.round(parsedTjDist) : null;
      const validOltDist =
        Number.isFinite(parsedOltDist) && parsedOltDist >= 0
          ? Math.round(parsedOltDist)
          : validOltToTj !== null && validTjDist !== null
            ? validOltToTj + validTjDist
            : null;
      await onUpdateOnuLocation(selectedRow.onu.id, {
        ...(selectedRow.matchedCustomer ? { customerId: selectedRow.matchedCustomer.id } : {}),
        ponId: editPonId.trim(),
        area: editArea.trim(),
        tjNumber: editTjNumber.trim(),
        oltToTjMeters: validOltToTj,
        tjDistanceMeters: validTjDist,
        distanceMeters: validOltDist,
      });
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : 'Failed to save location & distance.');
    } finally {
      setSavingLocation(false);
    }
  }

  const filteredLedgerRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledgerRows.filter((row) => {
      if (!matchesPonFilter(row.onu.ponPort, row.portalPonId)) return false;
      if (areaFilter !== 'all') {
        if (areaFilter === '__none__') {
          if (row.portalAreaName) return false;
        } else if ((row.portalAreaName || '').toLowerCase() !== areaFilter.toLowerCase()) {
          return false;
        }
      }
      if (tjFilter !== 'all') {
        if (tjFilter === '__none__') {
          if (row.tjLabel) return false;
        } else if ((row.tjLabel || '').toLowerCase() !== tjFilter.toLowerCase()) {
          return false;
        }
      }
      if (linkFilter === 'online' && row.onu.status !== 'Online') return false;
      if (linkFilter === 'offline_los' && row.onu.status === 'Online') return false;
      if (linkFilter === 'alerts' && !row.hasAlert) return false;

      if (signalFilter === 'good' && row.signalHealth.level !== 'good') return false;
      if (signalFilter === 'weak' && row.signalHealth.level !== 'weak') return false;
      if (
        signalFilter === 'critical' &&
        row.signalHealth.level !== 'critical' &&
        row.signalHealth.level !== 'high' &&
        row.onu.status !== 'LOS'
      ) {
        return false;
      }

      if (userStatusFilter === 'active') {
        if (row.userAccountStatus !== 'Active' && row.userAccountStatus !== 'Expiring Soon') {
          return false;
        }
      }
      if (userStatusFilter === 'expired' && row.userAccountStatus !== 'Expired') {
        return false;
      }

      if (!q) return true;
      return (
        row.onu.ponPort.toLowerCase().includes(q) ||
        row.onu.onuId.toLowerCase().includes(q) ||
        row.onu.macOrSn.toLowerCase().includes(q) ||
        (row.pppoeUsername || '').toLowerCase().includes(q) ||
        (row.onu.onuName || '').toLowerCase().includes(q) ||
        (row.onu.description || '').toLowerCase().includes(q) ||
        (row.matchedCustomer?.custId || '').toLowerCase().includes(q) ||
        (row.matchedCustomer?.name || '').toLowerCase().includes(q) ||
        (row.matchedCustomer?.mobile || '').toLowerCase().includes(q) ||
        (row.portalPonName || '').toLowerCase().includes(q) ||
        (row.portalAreaName || '').toLowerCase().includes(q) ||
        (row.tjLabel || '').toLowerCase().includes(q)
      );
    });
  }, [areaFilter, ledgerRows, linkFilter, ponFilter, search, signalFilter, tjFilter, userStatusFilter]);

  const ledgerBySessionId = useMemo(() => {
    const map = new Map<string, OltLedgerRow>();
    for (const r of ledgerRows) {
      if (r.matchedSession?.id) {
        map.set(r.matchedSession.id, r);
      }
    }
    return map;
  }, [ledgerRows]);

  const enrichedPppoeSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mikrotikSessions
      .map((session) => {
        const matchedCustomer = findMatchingCustomerForSession(session, customers);
        const linkedLedger = ledgerBySessionId.get(session.id);
        const liveStatus: LiveBillingStatus = matchedCustomer
          ? getCustomerLiveAccountStatus(matchedCustomer, mikrotikSessions, referenceDate)
          : session.accountStatus || 'Active';
        const uploadBytes = session.uploadBytes ?? session.txBytes ?? null;
        const downloadBytes = session.downloadBytes ?? session.rxBytes ?? null;
        const lastLog =
          session.lastLog || matchedCustomer?.lastLogout || session.lastSeenAt || null;
        const effPonPort = linkedLedger?.onu.ponPort || null;
        const effPortalPonId = linkedLedger?.portalPonId || matchedCustomer?.ponId || null;
        const effArea = linkedLedger?.portalAreaName || matchedCustomer?.area || null;
        const effTj =
          linkedLedger?.tjLabel || formatTjLabel(matchedCustomer?.tjNumber) || null;
        return {
          session,
          matchedCustomer,
          linkedLedger,
          liveStatus,
          uploadBytes,
          downloadBytes,
          lastLog,
          effPonPort,
          effPortalPonId,
          effArea,
          effTj,
        };
      })
      .filter(({ session, matchedCustomer, liveStatus, effPonPort, effPortalPonId, effArea, effTj }) => {
        if (!matchesPonFilter(effPonPort, effPortalPonId)) return false;
        if (areaFilter !== 'all') {
          if (areaFilter === '__none__') {
            if (effArea) return false;
          } else if ((effArea || '').toLowerCase() !== areaFilter.toLowerCase()) {
            return false;
          }
        }
        if (tjFilter !== 'all') {
          if (tjFilter === '__none__') {
            if (effTj) return false;
          } else if ((effTj || '').toLowerCase() !== tjFilter.toLowerCase()) {
            return false;
          }
        }
        if (linkFilter === 'online' && !session.online) return false;
        if (linkFilter === 'offline_los' && session.online) return false;
        if (linkFilter === 'alerts' && session.online && liveStatus !== 'Expired') return false;
        if (userStatusFilter === 'active' && liveStatus !== 'Active' && liveStatus !== 'Expiring Soon') {
          return false;
        }
        if (userStatusFilter === 'expired' && liveStatus !== 'Expired') return false;
        if (!q) return true;
        return (
          session.username.toLowerCase().includes(q) ||
          (session.ipAddress || '').toLowerCase().includes(q) ||
          (session.callerId || '').toLowerCase().includes(q) ||
          (matchedCustomer?.custId || '').toLowerCase().includes(q) ||
          (matchedCustomer?.name || '').toLowerCase().includes(q) ||
          (matchedCustomer?.mobile || '').toLowerCase().includes(q) ||
          (effArea || '').toLowerCase().includes(q) ||
          (effTj || '').toLowerCase().includes(q)
        );
      });
  }, [areaFilter, customers, ledgerBySessionId, linkFilter, mikrotikSessions, ponFilter, referenceDate, search, tjFilter, userStatusFilter]);

  async function handleSyncClick() {
    setSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setSyncing(false);
    }
  }

  async function handleDemoClick() {
    setLoadingDemo(true);
    try {
      await onLoadDemoPreview();
    } finally {
      setLoadingDemo(false);
    }
  }

  function openWhatsAppForCustomer(customer: Customer) {
    const isExpired = getDaysUntilExpiry(customer.expDate, referenceDate) < 0;
    onOpenWhatsApp({
      title: isExpired ? `Expired Notice — ${customer.name}` : `Due Reminder — ${customer.name}`,
      subtitle: `ID: ${customer.custId} · Mobile: ${customer.mobile} · Exp: ${formatLongDate(customer.expDate)}`,
      recipientMobile: customer.mobile,
      message: buildCustomerReminderMessage(customer, referenceDate),
    });
  }

  function getSignalBadgeClasses(
    level: OltLedgerRow['signalHealth']['level']
  ): string {
    if (level === 'good') {
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
    if (level === 'weak') {
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35';
    }
    if (level === 'critical' || level === 'high') {
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35';
    }
    return 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300/60 dark:border-slate-700';
  }

  function getPowerBadgeClasses(state: 'on' | 'dying_gasp' | 'los' | 'offline'): string {
    if (state === 'on') {
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
    if (state === 'dying_gasp') {
      return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';
    }
    return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35';
  }

  function getUserStatusClasses(status: LiveBillingStatus | null): string {
    if (status === 'Expired') {
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35';
    }
    if (status === 'Expiring Soon') {
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35';
    }
    if (status === 'Disabled') {
      return 'bg-slate-500/12 text-slate-600 dark:text-slate-400 border-slate-400/40';
    }
    if (status === 'Active') {
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
    return 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700';
  }

  const onlinePercent =
    totals.totalOnus > 0 ? Math.round((totals.onlineOnus / totals.totalOnus) * 100) : 0;

  const visibleAlerts = showAllAlerts ? alerts : alerts.slice(0, 4);
  const anyApiConnected =
    Boolean(networkSummary?.mikrotikConfigured) || Boolean(networkSummary?.oltConfigured);

  const modalPonAreas = useMemo(
    () => (editPonId ? areas.filter((a) => a.ponId === editPonId) : []),
    [areas, editPonId]
  );

  const modalPonTjs = useMemo(
    () => (editPonId ? getTjsForPon(tjBoxes, editPonId) : []),
    [editPonId, tjBoxes]
  );

  return (
    <div className="space-y-5">
      {/* Top Status & Auto-Fetch Header */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-600/25">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                OLT &amp; Network Overall Dashboard
              </h2>
              {anyApiConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Auto-Fetch Active
                </span>
              )}
              {(networkSummary?.oltDemo || networkSummary?.mikrotikDemo) && (
                <span className="inline-flex items-center rounded-full bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  Sample Preview
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                OLT:{' '}
                <strong
                  className={
                    networkSummary?.oltConfigured
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {networkSummary?.oltConfigured
                    ? `${networkSummary.oltModel} (${
                        networkSummary.oltMode === 'push'
                          ? 'Push'
                          : networkSummary.oltMode === 'snmp'
                            ? 'SNMP'
                            : 'API'
                      })`
                    : 'Not Connected'}
                </strong>
                {networkSummary?.oltLastSyncAt && (
                  <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    · {new Date(networkSummary.oltLastSyncAt).toLocaleTimeString()}
                  </span>
                )}
              </span>

              <span className="inline-flex items-center gap-1.5">
                <Router className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                MikroTik:{' '}
                <strong
                  className={
                    networkSummary?.mikrotikConfigured
                      ? 'text-sky-700 dark:text-sky-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {networkSummary?.mikrotikConfigured
                    ? `${networkSummary.mikrotikRouterName} (${
                        networkSummary.mikrotikMode === 'hybrid'
                          ? 'Hybrid'
                          : networkSummary.mikrotikMode === 'native'
                            ? 'Native'
                            : networkSummary.mikrotikMode === 'push'
                              ? 'Push'
                              : 'REST'
                      })`
                    : 'Not Connected'}
                </strong>
                {networkSummary?.mikrotikLastSyncAt && (
                  <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    · {new Date(networkSummary.mikrotikLastSyncAt).toLocaleTimeString()}
                  </span>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleSyncClick()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3.5 py-2 text-xs font-bold text-white shadow-sm whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Live Status'}
          </button>

          <button
            type="button"
            onClick={() => void handleDemoClick()}
            disabled={loadingDemo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-300 whitespace-nowrap"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {loadingDemo ? 'Loading...' : 'Sample Preview'}
          </button>

          {onOpenDiagram && (
            <button
              type="button"
              onClick={onOpenDiagram}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-bold text-white shadow-sm whitespace-nowrap"
            >
              <Network className="h-3.5 w-3.5" />
              Visual Diagram
            </button>
          )}

          {onOpenOltApi && (
            <button
              type="button"
              onClick={onOpenOltApi}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold whitespace-nowrap ${
                networkSummary?.oltConfigured
                  ? 'border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                  : 'bg-sky-600 hover:bg-sky-700 text-white shadow-sm'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              {networkSummary?.oltConfigured ? 'OLT API' : 'Connect OLT'}
            </button>
          )}

          {onOpenMikrotikApi && (
            <button
              type="button"
              onClick={onOpenMikrotikApi}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <Settings className="h-3.5 w-3.5" />
              MikroTik API
            </button>
          )}
        </div>
      </section>

      {/* Primary OLT Overview KPIs */}
      <section aria-label="OLT Overview KPIs" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => {
            setActiveTab('ledger');
            setLinkFilter('all');
            setSignalFilter('all');
            setPonFilter('all');
            setTjFilter('all');
          }}
          className="glass-panel kpi-glass-sky rounded-3xl p-4 sm:p-5 text-left transition-all hover:-translate-y-0.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Total ONU</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
              <Network className="h-4 w-4" />
            </span>
          </div>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-2">
            {totals.totalOnus}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1 truncate">
            {ponBreakdown.length} PON · {totals.tjCount} TJ · Avg {formatDistanceMeters(totals.avgDistanceMeters)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('ledger');
            setLinkFilter(linkFilter === 'online' ? 'all' : 'online');
          }}
          className={`glass-panel kpi-glass-emerald rounded-3xl p-4 sm:p-5 text-left transition-all hover:-translate-y-0.5 ${
            linkFilter === 'online' ? 'ring-2 ring-emerald-500' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Online ONUs</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <Wifi className="h-4 w-4" />
            </span>
          </div>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-2">
            {totals.onlineOnus}
            <span className="text-sm font-bold text-emerald-700/70 dark:text-emerald-300/70 ml-1.5">
              ({onlinePercent}%)
            </span>
          </p>
          <p className="text-[11px] font-semibold text-emerald-800/80 dark:text-emerald-300/80 mt-1 truncate">
            অনলাইন চলছে · Click to filter
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('ledger');
            setLinkFilter(linkFilter === 'offline_los' ? 'all' : 'offline_los');
          }}
          className={`glass-panel kpi-glass-rose rounded-3xl p-4 sm:p-5 text-left transition-all hover:-translate-y-0.5 ${
            linkFilter === 'offline_los' ? 'ring-2 ring-rose-500' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Offline / LOS</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <WifiOff className="h-4 w-4" />
            </span>
          </div>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-rose-600 dark:text-rose-400 mt-2">
            {totals.offlineOrLosTotal}
          </p>
          <p className="text-[11px] font-semibold text-rose-700/80 dark:text-rose-300/80 mt-1 truncate">
            LOS: {totals.losOnus} · DyingGasp: {totals.dyingGaspOnus} · Off: {totals.offlineOnus}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('ledger');
            setLinkFilter(linkFilter === 'alerts' ? 'all' : 'alerts');
          }}
          className={`glass-panel kpi-glass-amber rounded-3xl p-4 sm:p-5 text-left transition-all hover:-translate-y-0.5 ${
            linkFilter === 'alerts' ? 'ring-2 ring-amber-500' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Active Alerts</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <BellRing className="h-4 w-4" />
            </span>
          </div>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-amber-700 dark:text-amber-300 mt-2">
            {totals.activeAlerts}
          </p>
          <p className="text-[11px] font-semibold text-amber-800/80 dark:text-amber-300/80 mt-1 truncate">
            LOS, Critical/Weak dBm &amp; Expired
          </p>
        </button>
      </section>

      {/* Row 2: Optical Signal Health + Auto-Fetched User Status & Traffic */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Optical Signal Health (dBm)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Good (-8 to -24.9) · Weak (-25 to -27.9) · Critical (&lt; -27.9 / LOS)
              </p>
            </div>
            {signalFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSignalFilter('all')}
                className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Reset Filter
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setSignalFilter(signalFilter === 'good' ? 'all' : 'good')}
              className={`rounded-2xl border p-3 text-left transition-all ${
                signalFilter === 'good'
                  ? 'border-emerald-500 bg-emerald-500/15 ring-2 ring-emerald-500/60'
                  : 'border-emerald-500/30 bg-emerald-500/[0.06] hover:bg-emerald-500/10'
              }`}
            >
              <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                Good dBm
              </p>
              <p className="font-mono-num text-xl sm:text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
                {totals.goodDbmCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                -8 to -24.9 dBm
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSignalFilter(signalFilter === 'weak' ? 'all' : 'weak')}
              className={`rounded-2xl border p-3 text-left transition-all ${
                signalFilter === 'weak'
                  ? 'border-amber-500 bg-amber-500/15 ring-2 ring-amber-500/60'
                  : 'border-amber-500/35 bg-amber-500/[0.06] hover:bg-amber-500/10'
              }`}
            >
              <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                Weak dBm
              </p>
              <p className="font-mono-num text-xl sm:text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1">
                {totals.weakDbmCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                -25 to -27.9 dBm
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSignalFilter(signalFilter === 'critical' ? 'all' : 'critical')}
              className={`rounded-2xl border p-3 text-left transition-all ${
                signalFilter === 'critical'
                  ? 'border-rose-500 bg-rose-500/15 ring-2 ring-rose-500/60'
                  : 'border-rose-500/35 bg-rose-500/[0.06] hover:bg-rose-500/10'
              }`}
            >
              <p className="text-[11px] font-bold text-rose-800 dark:text-rose-300">
                Critical / LOS
              </p>
              <p className="font-mono-num text-xl sm:text-2xl font-extrabold text-rose-600 dark:text-rose-400 mt-1">
                {totals.criticalDbmCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                &lt; -27.9 / LOS
              </p>
            </button>
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                User Status &amp; Total Traffic (Auto-Fetched)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Active vs Expired Users · MikroTik PPPoE · Total Upload &amp; Download
              </p>
            </div>
            {userStatusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setUserStatusFilter('all')}
                className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Show All
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() =>
                setUserStatusFilter(userStatusFilter === 'active' ? 'all' : 'active')
              }
              className={`rounded-2xl border p-3 text-left transition-all ${
                userStatusFilter === 'active'
                  ? 'border-emerald-500 bg-emerald-500/15 ring-2 ring-emerald-500/60'
                  : 'border-emerald-500/30 bg-emerald-500/[0.06] hover:bg-emerald-500/10'
              }`}
            >
              <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                Active Users
              </p>
              <p className="font-mono-num text-xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
                {totals.activeUserCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                PPPoE Online: {totals.pppoeOnlineCount}
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                setUserStatusFilter(userStatusFilter === 'expired' ? 'all' : 'expired')
              }
              className={`rounded-2xl border p-3 text-left transition-all ${
                userStatusFilter === 'expired'
                  ? 'border-rose-500 bg-rose-500/15 ring-2 ring-rose-500/60'
                  : 'border-rose-500/35 bg-rose-500/[0.06] hover:bg-rose-500/10'
              }`}
            >
              <p className="text-[11px] font-bold text-rose-800 dark:text-rose-300">
                Expired Users
              </p>
              <p className="font-mono-num text-xl font-extrabold text-rose-600 dark:text-rose-400 mt-1">
                {totals.expiredUserCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                PPPoE Off: {totals.pppoeOfflineCount}
              </p>
            </button>

            <div className="rounded-2xl border border-sky-500/30 bg-sky-500/[0.06] p-3">
              <p className="text-[11px] font-bold text-sky-800 dark:text-sky-300 flex items-center gap-1">
                <ArrowUp className="h-3 w-3" />
                Total Upload
              </p>
              <p className="font-mono-num text-lg sm:text-xl font-extrabold text-sky-700 dark:text-sky-300 mt-1 truncate">
                {formatBytesCompact(totals.totalUploadBytes)}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                Upstream usage
              </p>
            </div>

            <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/[0.06] p-3">
              <p className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300 flex items-center gap-1">
                <ArrowDown className="h-3 w-3" />
                Total Download
              </p>
              <p className="font-mono-num text-lg sm:text-xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-1 truncate">
                {formatBytesCompact(totals.totalDownloadBytes)}
              </p>
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                Downstream usage
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Per-PON Port & TJ Box Distance Integration */}
      {(ponBreakdown.length > 0 || tjBreakdown.length > 0) && (
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
          {ponBreakdown.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    PON Port Status · কোন PON-এ কতগুলো চলছে ও OLT থেকে দূরত্ব
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click any PON card to filter the ONU Ledger below
                  </p>
                </div>
                {ponFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setPonFilter('all')}
                    className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Show All PONs ({ponBreakdown.length})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {ponBreakdown.map((pon) => {
                  const isSelected = ponFilter === pon.ponPort;
                  const onlineRatio =
                    pon.total > 0 ? Math.round((pon.online / pon.total) * 100) : 0;
                  return (
                    <button
                      key={pon.ponPort}
                      type="button"
                      onClick={() => setPonFilter(isSelected ? 'all' : pon.ponPort)}
                      aria-pressed={isSelected}
                      className={`rounded-2xl border p-3.5 text-left transition-all ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/12 ring-2 ring-emerald-500/70'
                          : 'border-slate-200/80 dark:border-slate-700/75 bg-white/55 dark:bg-slate-900/45 hover:border-emerald-500/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-white">
                          {pon.ponPort}
                        </span>
                        <span className="font-mono-num text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                          {pon.online} / {pon.total} চলছে
                        </span>
                      </div>

                      <div className="mt-2 h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex">
                        {pon.goodDbm > 0 && (
                          <div
                            className="bg-emerald-500 h-full"
                            style={{ width: `${(pon.goodDbm / pon.total) * 100}%` }}
                          />
                        )}
                        {pon.weakDbm > 0 && (
                          <div
                            className="bg-amber-500 h-full"
                            style={{ width: `${(pon.weakDbm / pon.total) * 100}%` }}
                          />
                        )}
                        {pon.criticalDbm > 0 && (
                          <div
                            className="bg-rose-500 h-full"
                            style={{ width: `${(pon.criticalDbm / pon.total) * 100}%` }}
                          />
                        )}
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-semibold">
                        <span className="text-slate-600 dark:text-slate-300">
                          Online: <strong className="font-mono-num">{onlineRatio}%</strong>
                          {pon.offlineOrLos > 0 && (
                            <span className="text-rose-600 dark:text-rose-400 ml-1.5">
                              · Off/LOS: {pon.offlineOrLos}
                            </span>
                          )}
                        </span>
                        {pon.alerts > 0 && (
                          <span className="font-mono-num font-bold text-amber-700 dark:text-amber-300">
                            {pon.alerts} Alert
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-[10.5px] font-mono-num text-sky-700 dark:text-sky-300 truncate">
                        From OLT: {formatRangeMeters(pon.minDistanceMeters, pon.maxDistanceMeters)}
                        {pon.tjBoxes.length > 0 ? ` · ${pon.tjBoxes.join(', ')}` : ''}
                      </p>
                      <p className="mt-0.5 text-[10.5px] font-mono-num text-slate-500 dark:text-slate-400 truncate">
                        Good: {pon.goodDbm} · Weak: {pon.weakDbm} · Crit: {pon.criticalDbm}
                        {pon.avgOnuRxDbm !== null ? ` · Avg ${pon.avgOnuRxDbm} dBm` : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TJ Box Power & Distance Map (Ready for New Connections) */}
          {tjBreakdown.length > 0 && (
            <div className="pt-3.5 border-t border-slate-200/70 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <div>
                    <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                      TJ Box Power (dBm) &amp; OLT Distance · কোন TJ-তে কত পাওয়ার আছে
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      নতুন কানেকশন দেওয়ার আগে প্রতিটি PON + Area + TJ বক্সের সিগন্যাল পাওয়ার ও OLT API দূরত্ব দেখুন
                    </p>
                  </div>
                </div>
                {(tjFilter !== 'all' || areaFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setTjFilter('all');
                      setAreaFilter('all');
                    }}
                    className="text-xs font-bold text-sky-700 dark:text-sky-300 hover:underline"
                  >
                    Reset TJ / Area ({tjBreakdown.length})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
                {visibleTjBreakdown.map((tj) => {
                  const isTjSelected =
                    tjFilter.toLowerCase() === tj.tjLabel.toLowerCase() &&
                    (ponFilter === 'all' || ponFilter === tj.ponPort);
                  const displayDbm = tj.bestOnuRxDbm ?? tj.avgOnuRxDbm ?? tj.measuredPowerDbm;
                  return (
                    <button
                      key={tj.key}
                      type="button"
                      onClick={() => {
                        if (isTjSelected) {
                          setTjFilter('all');
                        } else {
                          setTjFilter(tj.tjLabel);
                          setPonFilter(tj.ponPort);
                        }
                      }}
                      className={`rounded-xl border p-3 text-left transition-all flex flex-col justify-between gap-1.5 ${
                        isTjSelected
                          ? 'border-sky-500 bg-sky-500/12 ring-2 ring-sky-500/60'
                          : 'border-slate-200/80 dark:border-slate-700/75 bg-white/60 dark:bg-slate-900/45 hover:border-sky-500/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono-num text-xs font-extrabold text-sky-700 dark:text-sky-300">
                          {tj.tjLabel}
                        </span>
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.2 font-mono-num text-[10px] font-extrabold ${getSignalBadgeClasses(
                            tj.signalHealth.level
                          )}`}
                        >
                          {displayDbm !== null ? formatDbm(displayDbm) : tj.signalHealth.label}
                        </span>
                      </div>

                      <p className="font-mono-num text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {tj.ponPort}
                        {tj.portalPonName ? ` (${tj.portalPonName})` : ''}
                        {tj.areaName ? ` · ${tj.areaName}` : ''}
                      </p>

                      <div className="space-y-0.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/70 font-mono-num text-[10.5px]">
                        <p className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">TJ Signal:</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {tj.avgOnuRxDbm !== null ? `Avg ${formatDbm(tj.avgOnuRxDbm)}` : tj.signalHealth.label}
                          </span>
                        </p>
                        <p className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">OLT API Dist:</span>
                          <span className="font-bold text-sky-700 dark:text-sky-300">
                            {formatRangeMeters(tj.minOltDistanceMeters, tj.maxOltDistanceMeters)}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono-num pt-0.5">
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">
                          {tj.online}/{tj.total} Online
                        </span>
                        <span className="font-semibold text-slate-500 dark:text-slate-400">
                          {tj.signalHealth.level === 'good'
                            ? '● Conn Ready'
                            : tj.signalHealth.level === 'weak'
                              ? '▲ Weak Power'
                              : tj.signalHealth.level === 'critical' || tj.signalHealth.level === 'high'
                                ? '✕ Critical'
                                : '—'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Active Alerts Section — Compact 2x2 Grid */}
      {alerts.length > 0 && (
        <section className="glass-panel rounded-2xl p-4 sm:p-5 border-amber-500/35 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  Active OLT &amp; Signal Alerts ({alerts.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click any alert card to open full ONU &amp; PON/TJ path pop-up
                </p>
              </div>
            </div>

            {alerts.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllAlerts((prev) => !prev)}
                className="text-xs font-bold text-amber-700 dark:text-amber-300 hover:underline"
              >
                {showAllAlerts ? 'Show Top 4' : `View All (${alerts.length})`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {visibleAlerts.map((al) => {
              const rowMatch = ledgerRows.find((r) => r.onu.id === al.id);
              const matchedCustomer = rowMatch?.matchedCustomer;
              return (
                <div
                  key={al.id}
                  onClick={() => {
                    if (rowMatch) openOnuModal(rowMatch);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && rowMatch) {
                      e.preventDefault();
                      openOnuModal(rowMatch);
                    }
                  }}
                  className={`rounded-xl border p-3 flex flex-col justify-between gap-2 cursor-pointer transition-all hover:shadow-md ${
                    al.severity === 'critical'
                      ? 'border-rose-500/35 bg-rose-500/[0.07]'
                      : 'border-amber-500/35 bg-amber-500/[0.07]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num text-[11px] font-extrabold text-slate-800 dark:text-slate-200 truncate">
                        {al.ponPort} #{al.onuId}
                        {al.tjLabel ? ` · ${al.tjLabel}` : ''}
                      </span>
                      {matchedCustomer && (
                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <a
                            href={`tel:${sanitizePhoneForTel(matchedCustomer.mobile)}`}
                            aria-label={`Call ${matchedCustomer.name}`}
                            className="flex h-6 w-6 items-center justify-center rounded-md border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                          >
                            <Phone className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openWhatsAppForCustomer(matchedCustomer)}
                            aria-label={`WhatsApp ${matchedCustomer.name}`}
                            className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-600/15 text-emerald-700 dark:text-emerald-300"
                          >
                            <MessageCircle className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5">
                      {al.label}
                    </p>
                    <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {al.pppoeUsername ? `PPPoE: ${al.pppoeUsername}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {al.reasons.map((r) => (
                        <span
                          key={r}
                          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            al.severity === 'critical'
                              ? 'bg-rose-600/15 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-600/15 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main ONU Ledger & PPPoE Live Status Table */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 sm:p-5 border-b border-slate-200/70 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('ledger')}
                className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition-colors whitespace-nowrap ${
                  activeTab === 'ledger'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                ONU Ledger ({ledgerRows.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pppoe')}
                className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition-colors whitespace-nowrap ${
                  activeTab === 'pppoe'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                PPPoE Live Status ({mikrotikSessions.length})
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 flex-1 lg:max-w-3xl">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  aria-label="Search ONU ledger"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Name, Cust ID, PPPoE ID, TJ, PON, MAC..."
                  className="glass-input w-full rounded-xl pl-10 pr-4 py-2 text-sm"
                />
              </div>

              <select
                aria-label="Filter by PON port"
                value={ponFilter}
                onChange={(e) => setPonFilter(e.target.value)}
                className="glass-input rounded-xl px-2.5 py-2 text-xs font-bold shrink-0"
              >
                <option value="all">All PONs ({ponBreakdown.length || pons.length})</option>
                {ponBreakdown.map((p) => (
                  <option key={`port-${p.ponPort}`} value={p.ponPort}>
                    {p.ponPort} ({p.online}/{p.total})
                  </option>
                ))}
                {pons.map((p) => (
                  <option key={`group-${p.id}`} value={p.id}>
                    {p.name} (Group)
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by Area"
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="glass-input rounded-xl px-2.5 py-2 text-xs font-bold shrink-0"
              >
                <option value="all">All Areas ({areaOptions.length})</option>
                {areaOptions.map((ar) => (
                  <option key={ar} value={ar}>
                    {ar}
                  </option>
                ))}
                <option value="__none__">No Area Tagged</option>
              </select>

              <select
                aria-label="Filter by TJ box"
                value={tjFilter}
                onChange={(e) => setTjFilter(e.target.value)}
                className="glass-input rounded-xl px-2.5 py-2 text-xs font-bold shrink-0"
              >
                <option value="all">All TJs ({tjOptions.length})</option>
                {tjOptions.map((tj) => (
                  <option key={tj} value={tj}>
                    {tj}
                  </option>
                ))}
                <option value="__none__">No TJ Tagged</option>
              </select>
            </div>
          </div>

          {/* Multi-filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Links' },
                { id: 'online', label: `Online (${totals.onlineOnus})` },
                { id: 'offline_los', label: `Offline / LOS (${totals.offlineOrLosTotal})` },
                { id: 'alerts', label: `Alerts (${totals.activeAlerts})` },
              ] as { id: LinkFilter; label: string }[]
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setLinkFilter(btn.id)}
                className={`rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  linkFilter === btn.id
                    ? btn.id === 'offline_los'
                      ? 'bg-rose-600 text-white'
                      : btn.id === 'alerts'
                        ? 'bg-amber-600 text-white'
                        : 'bg-emerald-600 text-white'
                    : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {btn.label}
              </button>
            ))}

            {activeTab === 'ledger' && (
              <>
                <span className="text-slate-300 dark:text-slate-700 mx-0.5">|</span>
                {(
                  [
                    { id: 'all', label: 'All dBm' },
                    { id: 'good', label: `Good dBm (${totals.goodDbmCount})` },
                    { id: 'weak', label: `Weak (${totals.weakDbmCount})` },
                    { id: 'critical', label: `Critical (${totals.criticalDbmCount})` },
                  ] as { id: SignalFilter; label: string }[]
                ).map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setSignalFilter(btn.id)}
                    className={`rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                      signalFilter === btn.id
                        ? btn.id === 'critical'
                          ? 'bg-rose-600 text-white'
                          : btn.id === 'weak'
                            ? 'bg-amber-600 text-white'
                            : 'bg-emerald-600 text-white'
                        : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </>
            )}

            <span className="text-slate-300 dark:text-slate-700 mx-0.5">|</span>
            {(
              [
                { id: 'all', label: 'All Users' },
                { id: 'active', label: `Active (${totals.activeUserCount})` },
                { id: 'expired', label: `Expired (${totals.expiredUserCount})` },
              ] as { id: UserStatusFilter; label: string }[]
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setUserStatusFilter(btn.id)}
                className={`rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  userStatusFilter === btn.id
                    ? btn.id === 'expired'
                      ? 'bg-rose-600 text-white'
                      : 'bg-sky-600 text-white'
                    : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* TAB 1: ORGANIZED ONU LEDGER */}
        {activeTab === 'ledger' && (
          <>
            {/* Mobile Cards (< md) */}
            <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {filteredLedgerRows.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-3">
                  <Activity className="h-8 w-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                    {ledgerRows.length === 0
                      ? 'No OLT ONU data synced yet. Connect OLT API or click Sample Preview above.'
                      : 'No ONUs match your current filters.'}
                  </p>
                </div>
              ) : (
                filteredLedgerRows.map((row) => (
                  <div
                    key={row.onu.id}
                    onClick={() => openOnuModal(row)}
                    className="p-4 space-y-2.5 cursor-pointer hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                            {row.matchedCustomer
                              ? row.matchedCustomer.name
                              : row.onu.onuName || row.onu.description || row.onu.macOrSn}
                          </p>
                          {row.userAccountStatus && (
                            <span
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold ${getUserStatusClasses(
                                row.userAccountStatus
                              )}`}
                            >
                              {row.userAccountStatus}
                            </span>
                          )}
                        </div>
                        <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {row.pppoeUsername ? `PPPoE: ${row.pppoeUsername}` : ''}
                          {row.matchedCustomer ? ` · ID: ${row.matchedCustomer.custId}` : ''}
                        </p>
                        <p className="font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300 truncate mt-0.5">
                          {row.totalOltToUserMeters !== null
                            ? `${formatDistanceMeters(row.totalOltToUserMeters)} from OLT`
                            : 'OLT dist N/A'}
                          {' · '}
                          {row.onu.ponPort} #{row.onu.onuId}
                          {row.portalPonName ? ` (${row.portalPonName})` : ''}
                          {row.tjLabel ? ` → ${row.tjLabel}` : ''}
                          {row.tjDistanceMeters !== null
                            ? ` (+${formatDistanceMeters(row.tjDistanceMeters)})`
                            : ''}
                        </p>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold shrink-0 ${getPowerBadgeClasses(
                          row.power.state
                        )}`}
                      >
                        <Power className="h-2.5 w-2.5" />
                        {row.power.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                      <div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">ONU Rx</p>
                        <p className="font-mono-num font-extrabold text-slate-900 dark:text-white">
                          {formatDbm(row.onu.onuRxDbm)}
                        </p>
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.2 text-[10px] font-bold mt-0.5 ${getSignalBadgeClasses(
                            row.signalHealth.level
                          )}`}
                        >
                          {row.signalHealth.label}
                        </span>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">Laser (OLT Rx)</p>
                        <p className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatDbm(row.onu.oltRxDbm)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {row.pppoeOnline === false && row.downtime ? 'Downtime' : 'Up Time'}
                        </p>
                        <p
                          className={`font-mono-num font-bold ${
                            row.pppoeOnline === false && row.downtime
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {row.pppoeOnline === false && row.downtime
                            ? `Down ${row.downtime}`
                            : row.uptime || '—'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-800/80 text-[11px]">
                      <div className="flex items-center gap-3 font-mono-num font-bold">
                        <span className="text-sky-700 dark:text-sky-300">
                          ↑ Upload: {formatBytesCompact(row.uploadBytes)}
                        </span>
                        <span className="text-indigo-700 dark:text-indigo-300">
                          ↓ Download: {formatBytesCompact(row.downloadBytes)}
                        </span>
                      </div>
                      <span className="text-emerald-700 dark:text-emerald-300 font-bold inline-flex items-center gap-1">
                        <Eye className="h-3 w-3" />
                        Details
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Table (>= md) — Crisp Organized 7-Column Layout Fitting Cleanly Without Overflow */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/70 dark:border-slate-800 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                    <th className="py-3 px-3">Customer · PPPoE</th>
                    <th className="py-3 px-2.5">PON · TJ · Area</th>
                    <th className="py-3 px-2.5">OLT Dist</th>
                    <th className="py-3 px-2.5">Power · Uptime</th>
                    <th className="py-3 px-2.5">ONU Rx / Laser</th>
                    <th className="py-3 px-2.5 text-right">Upload / Download</th>
                    <th className="py-3 px-3">Last Log · View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-xs">
                  {filteredLedgerRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                        {ledgerRows.length === 0
                          ? 'No OLT ONU data synced yet. Connect OLT API or click Sample Preview above.'
                          : 'No ONUs match your current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredLedgerRows.map((row) => {
                      const displayName = row.matchedCustomer
                        ? row.matchedCustomer.name
                        : row.onu.onuName || row.onu.description || `ONU #${row.onu.onuId}`;
                      const shortPowerLabel =
                        row.power.state === 'dying_gasp'
                          ? 'DyingGasp'
                          : row.power.state === 'los'
                            ? 'LOS Down'
                            : row.power.state === 'offline'
                              ? 'Offline'
                              : 'Power On';
                      return (
                        <tr
                          key={row.onu.id}
                          onClick={() => openOnuModal(row)}
                          className="cursor-pointer hover:bg-emerald-500/[0.04] dark:hover:bg-white/[0.03] transition-colors"
                        >
                          {/* 1. Customer & PPPoE ID */}
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <p className="font-bold text-[13px] text-slate-900 dark:text-white whitespace-nowrap truncate max-w-[140px]">
                                {displayName}
                              </p>
                              {row.userAccountStatus && (
                                <span
                                  className={`inline-flex items-center rounded border px-1 py-0.2 text-[9.5px] font-extrabold whitespace-nowrap shrink-0 ${getUserStatusClasses(
                                    row.userAccountStatus
                                  )}`}
                                >
                                  {row.userAccountStatus}
                                </span>
                              )}
                            </div>
                            <p className="font-mono-num text-[11px] mt-0.5 whitespace-nowrap truncate max-w-[180px]">
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                {row.pppoeUsername || row.onu.macOrSn}
                              </span>
                            </p>
                            {row.matchedSession?.callerId && (
                              <p
                                title="MikroTik Caller-ID MAC matched to OLT ONU"
                                className="font-mono-num text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]"
                              >
                                MAC: {row.matchedSession.callerId}
                              </p>
                            )}
                          </td>

                          {/* 2. PON, TJ & Area */}
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <span className="font-mono-num text-[11px] font-bold text-slate-800 dark:text-slate-200">
                                {row.onu.ponPort} #{row.onu.onuId}
                              </span>
                              {row.tjLabel && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.2 font-mono-num text-[10px] font-extrabold text-sky-700 dark:text-sky-300">
                                  {row.tjLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[165px]">
                              {row.portalPonName || row.onu.oltName || 'OLT'}
                              {row.portalAreaName ? ` · ${row.portalAreaName}` : ''}
                            </p>
                          </td>

                          {/* 3. OLT API Distance */}
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            {row.totalOltToUserMeters !== null ? (
                              <span
                                title={`OLT থেকে এই ইউজার ${formatDistanceMeters(row.totalOltToUserMeters)} দূরে`}
                                className="inline-flex items-center gap-1 rounded-md bg-sky-500/12 border border-sky-500/25 px-2 py-0.5 font-mono-num text-[11px] font-extrabold text-sky-800 dark:text-sky-200"
                              >
                                <MapPin className="h-2.5 w-2.5 shrink-0" />
                                {formatCompactMeters(row.totalOltToUserMeters)}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>

                          {/* 4. Power & Uptime */}
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span
                              title={row.power.label}
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${getPowerBadgeClasses(
                                row.power.state
                              )}`}
                            >
                              <Power className="h-2.5 w-2.5" />
                              {shortPowerLabel}
                            </span>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] font-mono-num text-slate-600 dark:text-slate-300">
                              <span>
                                {row.pppoeOnline === false && row.downtime
                                  ? `Down ${row.downtime}`
                                  : row.uptime || '—'}
                              </span>
                              {row.pppoeOnline !== null && (
                                <span
                                  className={
                                    row.pppoeOnline
                                      ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                                      : 'text-rose-600 dark:text-rose-400 font-bold'
                                  }
                                >
                                  {row.pppoeOnline ? '● On' : '○ Off'}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 5. Optical Signal (ONU Rx / Laser) */}
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <span className="font-mono-num text-[11.5px] font-extrabold text-slate-900 dark:text-white">
                                {formatDbm(row.onu.onuRxDbm)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded border px-1 py-0.2 text-[9.5px] font-bold ${getSignalBadgeClasses(
                                  row.signalHealth.level
                                )}`}
                              >
                                {row.signalHealth.level === 'critical'
                                  ? 'Critical'
                                  : row.signalHealth.level === 'weak'
                                    ? 'Weak'
                                    : row.signalHealth.level === 'good'
                                      ? 'Good'
                                      : '—'}
                              </span>
                            </div>
                            <p className="font-mono-num text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Laser: <strong className="text-slate-700 dark:text-slate-200">{formatDbm(row.onu.oltRxDbm)}</strong>
                            </p>
                          </td>

                          {/* 6. Upload & Download (Bytes + live bps when streaming) */}
                          <td className="py-2.5 px-2.5 text-right font-mono-num text-[10.5px] whitespace-nowrap">
                            <p className="font-bold text-sky-700 dark:text-sky-300">
                              ↑ {formatBytesCompact(row.uploadBytes)}
                              {formatBpsRate(row.uploadRateBps) ? ` · ${formatBpsRate(row.uploadRateBps)}` : ''}
                            </p>
                            <p className="font-bold text-indigo-700 dark:text-indigo-300 mt-0.5">
                              ↓ {formatBytesCompact(row.downloadBytes)}
                              {formatBpsRate(row.downloadRateBps) ? ` · ${formatBpsRate(row.downloadRateBps)}` : ''}
                            </p>
                          </td>

                          {/* 7. Last Log & Pop-up Action */}
                          <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between gap-2">
                              <p
                                title={row.lastLog || undefined}
                                onClick={() => openOnuModal(row)}
                                className="text-[10.5px] text-slate-600 dark:text-slate-300 truncate max-w-[95px]"
                              >
                                {row.lastLog || '—'}
                              </p>
                              <button
                                type="button"
                                onClick={() => openOnuModal(row)}
                                aria-label={`Open details for ${displayName}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-1 text-[10.5px] font-bold text-emerald-800 dark:text-emerald-300 shrink-0"
                              >
                                <Eye className="h-3 w-3" />
                                View
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* TAB 2: PPPoE LIVE STATUS (Upload & Download) */}
        {activeTab === 'pppoe' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-slate-800 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                  <th className="py-3.5 px-4">Customer · PPPoE ID</th>
                  <th className="py-3.5 px-4">ID · Mobile · Profile</th>
                  <th className="py-3.5 px-4">User Status</th>
                  <th className="py-3.5 px-4">Connection</th>
                  <th className="py-3.5 px-4">IP · MAC</th>
                  <th className="py-3.5 px-4">OLT · Rx dBm</th>
                  <th className="py-3.5 px-4">Up / Downtime</th>
                  <th className="py-3.5 px-4">Last Log</th>
                  <th className="py-3.5 px-4 text-right">Upload / Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-xs">
                {enrichedPppoeSessions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      {mikrotikSessions.length === 0
                        ? 'No MikroTik PPPoE sessions synced yet. Connect MikroTik API or load Sample Preview.'
                        : 'No PPPoE sessions match your current filters.'}
                    </td>
                  </tr>
                ) : (
                  enrichedPppoeSessions.map(
                    ({ session, matchedCustomer, linkedLedger, liveStatus, uploadBytes, downloadBytes, lastLog }) => (
                      <tr
                        key={session.id}
                        className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                      >
                        <td className="py-3 px-4">
                          <p className="font-bold text-slate-900 dark:text-white">
                            {matchedCustomer ? matchedCustomer.name : session.username}
                          </p>
                          <p className="font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {session.username}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          {matchedCustomer ? (
                            <>
                              <p className="font-mono-num text-xs font-semibold text-slate-700 dark:text-slate-300">
                                ID: {matchedCustomer.custId} · {matchedCustomer.mobile}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {session.profile || matchedCustomer.packageName || 'pppoe'}
                              </p>
                            </>
                          ) : (
                            <p className="text-[11px] text-slate-400">
                              {session.profile || session.service || 'Not linked to billing'}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-extrabold ${getUserStatusClasses(
                              liveStatus
                            )}`}
                          >
                            {liveStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              session.online
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {session.online ? '● Online' : '○ Offline'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          <p>{session.ipAddress || '—'}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {session.callerId || linkedLedger?.onu.macOrSn || '—'}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono-num whitespace-nowrap">
                          {linkedLedger ? (
                            <div>
                              <p className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                                {linkedLedger.onu.ponPort} #{linkedLedger.onu.onuId}
                              </p>
                              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                                {formatDbm(linkedLedger.onu.onuRxDbm)}
                                {linkedLedger.totalOltToUserMeters !== null
                                  ? ` · ${formatCompactMeters(linkedLedger.totalOltToUserMeters)}`
                                  : ''}
                              </p>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {session.online ? (
                            <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                              {session.uptime || '—'}
                            </span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              {session.downtime
                                ? `Down ${session.downtime}`
                                : formatDowntimeDuration(session.offlineSince, session.lastLog)
                                  ? `Down ${formatDowntimeDuration(session.offlineSince, session.lastLog)}`
                                  : 'Offline'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 max-w-[180px] truncate text-slate-600 dark:text-slate-300">
                          {lastLog || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num whitespace-nowrap">
                          <p className="font-bold text-sky-700 dark:text-sky-300">
                            ↑ Upload: {formatBytesCompact(uploadBytes)}
                            {formatBpsRate(session.uploadRateBps) ? ` (${formatBpsRate(session.uploadRateBps)})` : ''}
                          </p>
                          <p className="font-bold text-indigo-700 dark:text-indigo-300 mt-0.5">
                            ↓ Download: {formatBytesCompact(downloadBytes)}
                            {formatBpsRate(session.downloadRateBps) ? ` (${formatBpsRate(session.downloadRateBps)})` : ''}
                          </p>
                        </td>
                      </tr>
                    )
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ONU & Fiber Path Detail Pop-up Modal */}
      {selectedRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="onu-detail-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3 sm:p-5"
          onClick={() => setSelectedOnuId(null)}
        >
          <div
            className="w-full max-w-3xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Polished Modal Header */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 bg-gradient-to-r from-emerald-500/[0.09] via-sky-500/[0.06] to-transparent border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="onu-detail-modal-title"
                    className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate"
                  >
                    {selectedRow.matchedCustomer
                      ? selectedRow.matchedCustomer.name
                      : selectedRow.onu.onuName ||
                        selectedRow.onu.description ||
                        `ONU #${selectedRow.onu.onuId}`}
                  </h2>
                  {selectedRow.userAccountStatus && (
                    <span
                      className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-extrabold ${getUserStatusClasses(
                        selectedRow.userAccountStatus
                      )}`}
                    >
                      {selectedRow.userAccountStatus}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${getPowerBadgeClasses(
                      selectedRow.power.state
                    )}`}
                  >
                    <Power className="h-3 w-3" />
                    {selectedRow.power.label}
                  </span>
                </div>
                {selectedRow.pppoeUsername && (
                  <p className="font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {selectedRow.pppoeUsername}
                  </p>
                )}
                <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedRow.matchedCustomer ? `Cust ID: ${selectedRow.matchedCustomer.custId} · ` : ''}
                  MAC/SN: {selectedRow.onu.macOrSn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOnuId(null)}
                aria-label="Close ONU details modal"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Integrated Visual Fiber Path: OLT -> PON -> TJ -> User */}
              <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] dark:bg-emerald-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-500/20">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                      <Network className="h-4 w-4 shrink-0" />
                      Fiber Route, TJ Power &amp; OLT API Distance
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      OLT API থেকে সরাসরি দূরত্ব এবং TJ-র সিগন্যাল পাওয়ার
                    </p>
                  </div>
                  <div className="rounded-xl bg-sky-600 text-white px-3.5 py-1.5 shadow-sm shrink-0">
                    <p className="text-[9.5px] font-bold uppercase tracking-wider text-sky-100">
                      Distance from OLT (API)
                    </p>
                    <p className="font-mono-num text-sm sm:text-base font-extrabold">
                      {selectedRow.totalOltToUserMeters !== null
                        ? `${formatDistanceMeters(selectedRow.totalOltToUserMeters)}`
                        : 'Pending OLT Sync'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      1. OLT · PON Port
                    </p>
                    <p className="font-mono-num font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {selectedRow.onu.ponPort} #{selectedRow.onu.onuId}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {selectedRow.portalPonName
                        ? `${selectedRow.portalPonName} · `
                        : ''}
                      {selectedRow.onu.oltName || networkSummary?.oltModel || 'OLT'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-sky-500/35 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                      2. TJ Box &amp; Signal Power
                    </p>
                    <p className="font-mono-num font-extrabold text-slate-900 dark:text-white mt-0.5 truncate">
                      {selectedRow.tjLabel || 'No TJ Tagged'}
                      {selectedRow.portalAreaName ? ` · ${selectedRow.portalAreaName}` : ''}
                    </p>
                    <p className="font-mono-num text-[11px] text-emerald-700 dark:text-emerald-300 font-bold mt-0.5">
                      {selectedRowTjStat?.bestOnuRxDbm !== null &&
                      selectedRowTjStat?.bestOnuRxDbm !== undefined
                        ? `TJ Power: ${formatDbm(selectedRowTjStat.bestOnuRxDbm)} (${selectedRowTjStat.signalHealth.label})`
                        : `ONU Rx: ${formatDbm(selectedRow.onu.onuRxDbm)}`}
                    </p>
                  </div>

                  <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-indigo-500/30 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                      3. User ONU Distance
                    </p>
                    <p className="font-mono-num font-extrabold text-slate-900 dark:text-white mt-0.5 truncate">
                      {selectedRow.totalOltToUserMeters !== null
                        ? `${formatDistanceMeters(selectedRow.totalOltToUserMeters)} from OLT`
                        : 'Distance N/A'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {selectedRow.tjDistanceMeters !== null
                        ? `Drop from TJ: +${formatDistanceMeters(selectedRow.tjDistanceMeters)}`
                        : `Synced via ${selectedRow.onu.vendor || 'OLT'} API`}
                    </p>
                  </div>
                </div>
              </div>

              {/* 3 Telemetry Detail Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Optical & Power */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 space-y-2 text-xs">
                  <p className="font-extrabold text-slate-900 dark:text-white">Optical &amp; Power (dBm)</p>
                  <div className="space-y-1.5 font-mono-num">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">ONU Rx:</span>
                      <span className="font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatDbm(selectedRow.onu.onuRxDbm)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Laser (OLT Rx):</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatDbm(selectedRow.onu.oltRxDbm)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">DB Status:</span>
                      <span
                        className={`rounded border px-1.5 py-0.2 text-[10px] font-bold whitespace-nowrap ${getSignalBadgeClasses(
                          selectedRow.signalHealth.level
                        )}`}
                      >
                        {selectedRow.signalHealth.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Tx / Temp:</span>
                      <span className="whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {formatDbm(selectedRow.onu.txPowerDbm)}
                        {selectedRow.onu.temperatureC ? ` · ${selectedRow.onu.temperatureC}°C` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Session, Uptime, Upload & Download */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 space-y-2 text-xs">
                  <p className="font-extrabold text-slate-900 dark:text-white">Session &amp; Bandwidth</p>
                  <div className="space-y-1.5 font-mono-num">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">
                        {selectedRow.pppoeOnline === false && selectedRow.downtime ? 'Downtime:' : 'Up Time:'}
                      </span>
                      <span
                        className={`font-bold whitespace-nowrap ${
                          selectedRow.pppoeOnline === false && selectedRow.downtime
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {selectedRow.pppoeOnline === false && selectedRow.downtime
                          ? `Down ${selectedRow.downtime}`
                          : selectedRow.uptime || '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Upload:</span>
                      <span className="font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">
                        {formatBytesCompact(selectedRow.uploadBytes)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Download:</span>
                      <span className="font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {formatBytesCompact(selectedRow.downloadBytes)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">IP Address:</span>
                      <span className="whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {selectedRow.matchedSession?.ipAddress || '—'}
                      </span>
                    </div>
                    <p className="text-[11px] font-sans text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700/80">
                      <strong>Last Log:</strong> {selectedRow.lastLog || '—'}
                    </p>
                  </div>
                </div>

                {/* Customer Billing & Actions */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 space-y-2 text-xs">
                  <p className="font-extrabold text-slate-900 dark:text-white">Customer &amp; Billing</p>
                  {selectedRow.matchedCustomer ? (
                    <div className="space-y-1.5">
                      <p className="font-mono-num text-slate-700 dark:text-slate-300">
                        Mobile: <strong>{selectedRow.matchedCustomer.mobile}</strong>
                      </p>
                      <p className="font-mono-num text-slate-700 dark:text-slate-300">
                        Plan: <strong>{selectedRow.matchedCustomer.packageName}</strong> ·{' '}
                        {formatTaka(selectedRow.matchedCustomer.netBill)}
                      </p>
                      <p className="font-mono-num text-slate-700 dark:text-slate-300">
                        Exp: <strong>{formatLongDate(selectedRow.matchedCustomer.expDate)}</strong>
                        {getCustomerDueAmount(selectedRow.matchedCustomer) > 0 && (
                          <span className="text-rose-600 dark:text-rose-400 font-bold ml-1.5">
                            Due {formatTaka(getCustomerDueAmount(selectedRow.matchedCustomer))}
                          </span>
                        )}
                      </p>
                      <div className="flex items-center gap-2 pt-1.5">
                        <a
                          href={`tel:${sanitizePhoneForTel(selectedRow.matchedCustomer.mobile)}`}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 font-bold text-slate-700 dark:text-slate-200"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          Call
                        </a>
                        <button
                          type="button"
                          onClick={() => openWhatsAppForCustomer(selectedRow.matchedCustomer!)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600/15 py-1.5 font-bold text-emerald-700 dark:text-emerald-300"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                      Not linked to a billing customer yet. Match by PPPoE ID or ONU MAC.
                    </p>
                  )}
                </div>
              </div>

              {/* Clean Assign PON, TJ Box & Area Form */}
              {onUpdateOnuLocation && (
                <form
                  onSubmit={handleSaveModalLocation}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/50 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                      Assign PON, TJ Box &amp; Area
                    </p>
                    <span className="rounded-lg bg-sky-500/12 px-2.5 py-0.5 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300">
                      OLT API Distance: {formatDistanceMeters(selectedRow.onu.distanceMeters)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        PON Group
                      </label>
                      <select
                        value={editPonId}
                        onChange={(e) => {
                          setEditPonId(e.target.value);
                          setEditCustomTjMode(false);
                        }}
                        className="glass-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                      >
                        <option value="">-- Select PON --</option>
                        {pons.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        TJ Box (inside PON)
                      </label>
                      {modalPonTjs.length > 0 && !editCustomTjMode ? (
                        <select
                          value={editTjNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '__custom__') {
                              setEditCustomTjMode(true);
                              setEditTjNumber('');
                            } else {
                              setEditTjNumber(val);
                              const chosen = modalPonTjs.find((t) => t.name === val);
                              if (chosen) {
                                if (chosen.area) setEditArea(chosen.area);
                                if (chosen.oltToTjMeters !== undefined) {
                                  handleOltToTjChange(String(chosen.oltToTjMeters));
                                }
                              }
                            }
                          }}
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono-num font-semibold"
                        >
                          <option value="">-- Select TJ --</option>
                          {modalPonTjs.map((t) => (
                            <option key={t.id} value={t.name}>
                              {t.name}
                              {t.area ? ` · ${t.area}` : ''}
                            </option>
                          ))}
                          <option value="__custom__">+ Custom TJ...</option>
                        </select>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={editTjNumber}
                            onChange={(e) => setEditTjNumber(e.target.value)}
                            placeholder="TJ-04"
                            className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono-num"
                          />
                          {modalPonTjs.length > 0 && editCustomTjMode && (
                            <button
                              type="button"
                              onClick={() => setEditCustomTjMode(false)}
                              className="rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-2 text-[10px] font-semibold"
                            >
                              List
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        Area
                      </label>
                      {modalPonAreas.length > 0 ? (
                        <select
                          value={editArea}
                          onChange={(e) => setEditArea(e.target.value)}
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                        >
                          <option value="">-- Area --</option>
                          {modalPonAreas.map((a) => (
                            <option key={a.id} value={a.name}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={editArea}
                          onChange={(e) => setEditArea(e.target.value)}
                          placeholder="Rupsha East"
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                        />
                      )}
                    </div>
                  </div>

                  {locationError && (
                    <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      {locationError}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedOnuId(null)}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={savingLocation}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-xs font-bold text-white shadow-sm"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingLocation ? 'Saving...' : 'Save PON / TJ / Area'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
