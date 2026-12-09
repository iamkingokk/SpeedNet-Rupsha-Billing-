import {
  Activity,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Radio,
  RefreshCw,
  Save,
  Search,
  Terminal,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type {
  Customer,
  VsolOltStatusSnapshot,
  VsolOnuRecord,
} from '../types/portal';
import {
  classifyOpticalSignal,
  findMatchingCustomerForOnu,
  formatDbm,
  formatDistanceMeters,
} from '../utils/network';

interface OltViewProps {
  customers: Customer[];
  onOnusChange?: (onus: VsolOnuRecord[]) => void;
}

type OpticalFilter = 'all' | 'online' | 'good' | 'weak' | 'critical';

export function OltView({ customers, onOnusChange }: OltViewProps) {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<VsolOltStatusSnapshot | null>(null);

  // Config form state
  const [oltModel, setOltModel] = useState('VSOL EPON V1600D');
  const [mode, setMode] = useState<'api' | 'push'>('api');
  const [apiUrl, setApiUrl] = useState('');
  const [opticalEndpointPath, setOpticalEndpointPath] = useState('/api/olt/onus');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);

  // Action states
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [rotatingSecret, setRotatingSecret] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Collector Push & Raw JSON / VSOL HTML paste
  const [showPushTools, setShowPushTools] = useState(false);
  const [rawPayloadInput, setRawPayloadInput] = useState('');
  const [ingestingPayload, setIngestingPayload] = useState(false);

  // Feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Filters
  const [search, setSearch] = useState('');
  const [signalFilter, setSignalFilter] = useState<OpticalFilter>('all');
  const [ponPortFilter, setPonPortFilter] = useState<string>('all');

  function applySnapshot(next: VsolOltStatusSnapshot, syncForm = false) {
    setSnapshot(next);
    onOnusChange?.(next.onus || []);
    if (syncForm) {
      setOltModel(next.oltModel || 'VSOL EPON V1600D');
      setMode(next.mode || 'api');
      setApiUrl(next.apiUrl || '');
      setOpticalEndpointPath(next.opticalEndpointPath || '/api/olt/onus');
      setUsername(next.username || '');
      setAutoSyncEnabled(Boolean(next.autoSyncEnabled));
      setPassword('');
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await api.getOltStatus();
        if (!active) return;
        applySnapshot(res, true);
      } catch (err) {
        if (!active) return;
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to load VSOL OLT status.',
        });
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onus = snapshot?.onus || [];

  const enrichedOnus = useMemo(() => {
    return onus.map((onu) => {
      const matchedCustomer = findMatchingCustomerForOnu(onu, customers);
      const signalHealth = classifyOpticalSignal(onu.onuRxDbm);
      return {
        onu,
        matchedCustomer,
        signalHealth,
      };
    });
  }, [customers, onus]);

  const ponPortOptions = useMemo(() => {
    const set = new Set<string>();
    for (const o of onus) {
      if (o.ponPort) set.add(o.ponPort);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [onus]);

  const metrics = useMemo(() => {
    let onlineCount = 0;
    let weakOrCriticalCount = 0;
    let offlineOrLosCount = 0;
    let distanceSum = 0;
    let distanceCount = 0;
    let goodCount = 0;
    let weakOnlyCount = 0;
    let criticalOnlyCount = 0;

    for (const item of enrichedOnus) {
      const { onu, signalHealth } = item;
      if (onu.status === 'Online') onlineCount += 1;
      else offlineOrLosCount += 1;

      if (signalHealth.level === 'good' || signalHealth.level === 'high') {
        goodCount += 1;
      } else if (signalHealth.level === 'weak') {
        weakOnlyCount += 1;
        weakOrCriticalCount += 1;
      } else if (signalHealth.level === 'critical') {
        criticalOnlyCount += 1;
        weakOrCriticalCount += 1;
      } else if (onu.status !== 'Online') {
        criticalOnlyCount += 1;
      }

      if (onu.distanceMeters !== null && Number.isFinite(onu.distanceMeters)) {
        distanceSum += onu.distanceMeters;
        distanceCount += 1;
      }
    }

    return {
      total: enrichedOnus.length,
      onlineCount,
      weakOrCriticalCount,
      offlineOrLosCount,
      goodCount,
      weakOnlyCount,
      criticalOnlyCount,
      avgDistanceMeters: distanceCount > 0 ? Math.round(distanceSum / distanceCount) : null,
    };
  }, [enrichedOnus]);

  const filteredOnus = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedOnus.filter(({ onu, matchedCustomer, signalHealth }) => {
      if (ponPortFilter !== 'all' && onu.ponPort !== ponPortFilter) return false;
      if (signalFilter === 'online' && onu.status !== 'Online') return false;
      if (signalFilter === 'good' && signalHealth.level !== 'good' && signalHealth.level !== 'high') {
        return false;
      }
      if (signalFilter === 'weak' && signalHealth.level !== 'weak') return false;
      if (
        signalFilter === 'critical' &&
        onu.status === 'Online' &&
        signalHealth.level !== 'critical'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        onu.ponPort.toLowerCase().includes(q) ||
        onu.onuId.toLowerCase().includes(q) ||
        onu.macOrSn.toLowerCase().includes(q) ||
        (onu.description || '').toLowerCase().includes(q) ||
        (onu.onuName || '').toLowerCase().includes(q) ||
        (onu.custId || '').toLowerCase().includes(q) ||
        (matchedCustomer?.custId || '').toLowerCase().includes(q) ||
        (matchedCustomer?.name || '').toLowerCase().includes(q) ||
        (matchedCustomer?.mobile || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedOnus, ponPortFilter, search, signalFilter]);

  const fullIngestUrl = useMemo(() => {
    const path = snapshot?.ingestEndpoint || '/api/olt/ingest';
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [snapshot?.ingestEndpoint]);

  const collectorCurlSnippet = useMemo(() => {
    const secretPlaceholder = revealedSecret || '<YOUR_OLT_INGEST_SECRET>';
    return `# VSOL OLT Collector Push (run via cron / local collector script every 3 min)
curl -X POST "${fullIngestUrl}" \\
  -H "Content-Type: application/json" \\
  -H "X-Ingest-Secret: ${secretPlaceholder}" \\
  -d '{
    "onus": [
      {
        "ponPort": "EPON0/1",
        "onuId": "1",
        "macOrSn": "A4:2B:B0:15:01:01",
        "status": "Online",
        "onuRxDbm": -19.45,
        "oltRxDbm": -21.80,
        "distanceMeters": 420,
        "custId": "15011",
        "description": "15011-Jakir"
      }
    ]
  }'`;
  }, [fullIngestUrl, revealedSecret]);

  async function handleCopyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setFeedback({ type: 'error', text: 'Clipboard copy failed. Please copy manually.' });
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const res = await api.saveOltConfig({
        oltModel: oltModel.trim() || 'VSOL EPON V1600D',
        mode,
        apiUrl: apiUrl.trim(),
        opticalEndpointPath: opticalEndpointPath.trim() || '/api/olt/onus',
        username: username.trim(),
        ...(password.trim() ? { password: password.trim() } : {}),
        autoSyncEnabled,
      });
      applySnapshot(res.snapshot, true);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save VSOL OLT configuration.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    setFeedback(null);
    setSyncing(true);
    try {
      const res = await api.syncOltNow();
      applySnapshot(res.snapshot, false);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'VSOL OLT sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleLoadSamplePreview() {
    setFeedback(null);
    setLoadingSample(true);
    try {
      const res = await api.loadOltDemoPreview();
      applySnapshot(res.snapshot, false);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load OLT sample preview.',
      });
    } finally {
      setLoadingSample(false);
    }
  }

  async function handleClearOnus() {
    setFeedback(null);
    setClearing(true);
    try {
      const res = await api.clearOltOnus();
      applySnapshot(res.snapshot, false);
      setFeedback({ type: 'success', text: 'VSOL OLT ONU table cleared.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear ONUs.',
      });
    } finally {
      setClearing(false);
    }
  }

  async function handleDisconnect() {
    setFeedback(null);
    setDisconnecting(true);
    try {
      const res = await api.clearOltConfig();
      applySnapshot(res.snapshot, true);
      setRevealedSecret(null);
      setFeedback({ type: 'success', text: 'VSOL OLT API disconnected and cleared.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect OLT.',
      });
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleRotateSecret() {
    setFeedback(null);
    setRotatingSecret(true);
    try {
      const res = await api.rotateOltSecret();
      applySnapshot(res.snapshot, false);
      setRevealedSecret(res.ingestSecret);
      setShowPushTools(true);
      setFeedback({
        type: 'success',
        text: 'নতুন VSOL Collector Push Secret তৈরি হয়েছে। নিচের cURL কমান্ড থেকে কপি করুন।',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rotate secret.',
      });
    } finally {
      setRotatingSecret(false);
    }
  }

  async function handleIngestRawPayload(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const trimmed = rawPayloadInput.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'JSON অথবা VSOL HTML টেবিল পেস্ট করুন।' });
      return;
    }

    let payloadToSend: unknown = trimmed;
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        payloadToSend = JSON.parse(trimmed);
      } catch {
        setFeedback({
          type: 'error',
          text: 'সঠিক JSON অথবা <table>...</table> HTML ফরম্যাট দিন।',
        });
        return;
      }
    }

    setIngestingPayload(true);
    try {
      const res = await api.ingestOltPayload(payloadToSend);
      applySnapshot(res.snapshot, false);
      setRawPayloadInput('');
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to ingest VSOL OLT data.',
      });
    } finally {
      setIngestingPayload(false);
    }
  }

  function getSignalTextColor(level: ReturnType<typeof classifyOpticalSignal>['level']): string {
    if (level === 'good') return 'text-emerald-700 dark:text-emerald-300';
    if (level === 'weak') return 'text-amber-700 dark:text-amber-300';
    if (level === 'critical' || level === 'high') return 'text-rose-600 dark:text-rose-400';
    return 'text-slate-500 dark:text-slate-400';
  }

  function getOnuStatusTextColor(status: VsolOnuRecord['status']): string {
    if (status === 'Online') return 'text-emerald-700 dark:text-emerald-300';
    if (status === 'DyingGasp') return 'text-amber-700 dark:text-amber-300';
    return 'text-rose-600 dark:text-rose-400';
  }

  if (loading && !snapshot) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
        Loading VSOL OLT optical telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Header & Actions */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              VSOL OLT Optical Monitor · ONU dBm, Laser ও দূরত্ব (m)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Device: <span className="font-bold text-slate-800 dark:text-slate-200">{snapshot?.oltModel || oltModel}</span>
              {' · '}
              Mode: <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                {snapshot?.mode === 'push' ? 'LAN Collector Push' : 'HTTP/HTTPS API Pull'}
              </span>
              {snapshot?.isDemoPreview && (
                <span className="font-bold text-amber-700 dark:text-amber-300"> · Sample Preview Mode</span>
              )}
              {snapshot?.lastSyncAt && (
                <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                  {' · '}Last Sync: {new Date(snapshot.lastSyncAt).toLocaleString()}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleLoadSamplePreview}
            disabled={loadingSample}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-300 whitespace-nowrap"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {loadingSample ? 'Loading...' : 'Load Sample Preview'}
          </button>

          {onus.length > 0 && (
            <button
              type="button"
              onClick={handleClearOnus}
              disabled={clearing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? 'Clearing...' : 'Clear ONUs'}
            </button>
          )}
        </div>
      </section>

      {/* 4 KPI Strip */}
      <section aria-label="VSOL OLT optical summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="glass-panel kpi-glass-emerald rounded-2xl p-4">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Online ONUs</p>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1.5">
            {metrics.onlineCount}
            <span className="text-sm font-bold text-slate-500 dark:text-slate-400">
              {' '}
              / {metrics.total}
            </span>
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1">
            Optical link active
          </p>
        </div>

        <div className="glass-panel kpi-glass-amber rounded-2xl p-4">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
            Weak / Low Signal (&le; -25 dBm)
          </p>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-amber-700 dark:text-amber-300 mt-1.5">
            {metrics.weakOrCriticalCount}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1">
            Weak: {metrics.weakOnlyCount} · Critical: {metrics.criticalOnlyCount}
          </p>
        </div>

        <div className="glass-panel kpi-glass-sky rounded-2xl p-4">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
            Average Fiber Distance
          </p>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-sky-700 dark:text-sky-300 mt-1.5">
            {formatDistanceMeters(metrics.avgDistanceMeters)}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1">
            OLT থেকে গড় দূরত্ব
          </p>
        </div>

        <div className="glass-panel kpi-glass-rose rounded-2xl p-4">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">LOS / Offline ONUs</p>
          <p className="font-mono-num text-2xl sm:text-3xl font-extrabold text-rose-600 dark:text-rose-400 mt-1.5">
            {metrics.offlineOrLosCount}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-1">
            Fiber break or power off
          </p>
        </div>
      </section>

      {/* Feedback Banner */}
      {(feedback || snapshot?.lastError) && (
        <div
          role={feedback?.type === 'error' || snapshot?.lastError ? 'alert' : 'status'}
          className={`glass-panel rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold ${
            feedback?.type === 'error' || (!feedback && snapshot?.lastError)
              ? 'border-rose-500/40 bg-rose-500/[0.08] text-rose-700 dark:text-rose-300'
              : 'border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback ? feedback.text : `Last sync error: ${snapshot?.lastError}`}
        </div>
      )}

      {/* OLT Connection Config */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
              VSOL OLT API Connection Settings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              পাবলিক HTTPS/DDNS API থাকলে সরাসরি Pull করুন, অথবা লোকাল LAN OLT থেকে Push Collector / HTML-JSON Import ব্যবহার করুন।
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowPushTools((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Terminal className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            {showPushTools ? 'Hide Collector Push & Import' : 'Collector Push & JSON/HTML Import'}
          </button>
        </div>

        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div>
              <label
                htmlFor="olt-model-select"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                VSOL OLT Model
              </label>
              <select
                id="olt-model-select"
                value={oltModel}
                onChange={(e) => setOltModel(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
              >
                <option value="VSOL EPON V1600D">VSOL EPON V1600D</option>
                <option value="VSOL GPON V1600G">VSOL GPON V1600G</option>
                <option value="VSOL EPON V1600D4/D8">VSOL EPON V1600D4/D8</option>
                <option value="VSOL Custom EPON/GPON">VSOL Custom EPON/GPON</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="olt-mode-select"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                Connection Mode
              </label>
              <select
                id="olt-mode-select"
                value={mode}
                onChange={(e) => setMode(e.target.value === 'push' ? 'push' : 'api')}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
              >
                <option value="api">HTTP/HTTPS API Pull</option>
                <option value="push">LAN Collector Push</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="olt-api-url"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                VSOL OLT Base URL {mode === 'push' ? '(Optional)' : ''}
              </label>
              <input
                id="olt-api-url"
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder="https://olt.example-isp.com"
                required={mode === 'api'}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="olt-endpoint-path"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                Optical Table / API Path
              </label>
              <input
                id="olt-endpoint-path"
                type="text"
                value={opticalEndpointPath}
                onChange={(e) => setOpticalEndpointPath(e.target.value)}
                placeholder="/api/olt/onus"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="olt-username"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                OLT Username
              </label>
              <input
                id="olt-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="olt-password"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                OLT Password
              </label>
              <div className="relative">
                <input
                  id="olt-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={snapshot?.hasPassword ? 'Saved (leave blank to keep)' : 'OLT password'}
                  className="glass-input w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide OLT password' : 'Show OLT password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Show ONU dBm, Laser &amp; Distance inside Customer &amp; PON views
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {snapshot?.configured && (
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    disabled={disconnecting}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-800/70 px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    {disconnecting ? 'Disconnecting...' : 'Disconnect'}
                  </button>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-xs sm:text-sm font-bold text-white"
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Saving...' : 'Save Config'}
                </button>

                {mode === 'api' && (
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={syncing}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-4 py-2 text-xs sm:text-sm font-bold text-white"
                  >
                    <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync OLT Now'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>

        {/* Push Collector & Raw JSON/HTML Import */}
        {showPushTools && (
          <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    LAN Collector Push Endpoint
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Current secret: <span className="font-mono-num font-bold">{snapshot?.ingestSecretPreview || 'Not generated'}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRotateSecret}
                    disabled={rotatingSecret}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {rotatingSecret ? 'Generating...' : 'Rotate Secret'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('olt-curl', collectorCurlSnippet)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    {copiedId === 'olt-curl' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy cURL
                      </>
                    )}
                  </button>
                </div>
              </div>

              {revealedSecret && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/[0.08] p-3 text-xs">
                  <p className="font-bold text-emerald-800 dark:text-emerald-300">
                    New Collector Secret (copy now — shown once):
                  </p>
                  <p className="font-mono-num font-bold text-slate-900 dark:text-white break-all mt-1">
                    {revealedSecret}
                  </p>
                </div>
              )}

              <pre className="rounded-xl bg-slate-950 text-slate-100 p-3.5 text-[11px] font-mono-num overflow-x-auto leading-relaxed">
                {collectorCurlSnippet}
              </pre>
            </div>

            <form onSubmit={handleIngestRawPayload} className="space-y-3">
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Database className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  Import / Paste VSOL Optical JSON or HTML Table
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  VSOL OLT প্যানেলের ONU Optical Info JSON অথবা `&lt;table&gt;...&lt;/table&gt;` সোর্স পেস্ট করলে অটোমেটিক dBm, Laser ও দূরত্ব পড়া হবে।
                </p>
              </div>
              <textarea
                aria-label="Paste VSOL OLT JSON or HTML optical table"
                rows={7}
                value={rawPayloadInput}
                onChange={(e) => setRawPayloadInput(e.target.value)}
                placeholder={'[\n  {"ponPort": "EPON0/1", "onuId": "1", "macOrSn": "A4:2B:B0:15:01:01", "status": "Online", "onuRxDbm": -19.45, "oltRxDbm": -21.80, "distanceMeters": 420, "custId": "15011"}\n]'}
                className="glass-input w-full rounded-xl p-3 text-xs font-mono-num"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={ingestingPayload}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-4 py-2 text-xs font-bold text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {ingestingPayload ? 'Importing...' : 'Apply Optical Data'}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>

      {/* Filter Toolbar + Live ONU Optical Directory */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200/70 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                aria-label="Search ONUs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Customer, Cust ID, MAC/SN, PON Port..."
                className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm"
              />
            </div>

            {ponPortOptions.length > 0 && (
              <select
                aria-label="Filter by OLT PON port"
                value={ponPortFilter}
                onChange={(e) => setPonPortFilter(e.target.value)}
                className="glass-input rounded-xl px-3 py-2.5 text-xs font-bold shrink-0"
              >
                <option value="all">All PON Ports ({ponPortOptions.length})</option>
                {ponPortOptions.map((port) => (
                  <option key={port} value={port}>
                    {port}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0">
            {(
              [
                { id: 'all', label: `All (${metrics.total})` },
                { id: 'online', label: `Online (${metrics.onlineCount})` },
                { id: 'good', label: `Good dBm (${metrics.goodCount})` },
                { id: 'weak', label: `Weak (${metrics.weakOnlyCount})` },
                { id: 'critical', label: `Critical / LOS (${metrics.criticalOnlyCount})` },
              ] as { id: OpticalFilter; label: string }[]
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setSignalFilter(btn.id)}
                className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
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
          </div>
        </div>

        {/* Optical Reference Legend */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200/60 dark:border-slate-800/70 bg-slate-900/[0.02] dark:bg-white/[0.02] flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
          <span>
            <strong className="text-emerald-700 dark:text-emerald-300">Good Signal:</strong> -8 to -24.9 dBm
          </span>
          <span>
            <strong className="text-amber-700 dark:text-amber-300">Weak Signal:</strong> -25 to -27.9 dBm
          </span>
          <span>
            <strong className="text-rose-600 dark:text-rose-400">Critical / LOS:</strong> &lt; -27.9 dBm
          </span>
          <span>
            <strong>Laser Power:</strong> OLT Rx optical return (dBm)
          </span>
        </div>

        {/* Mobile Cards (< md) */}
        <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {filteredOnus.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <Activity className="h-8 w-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                {onus.length === 0
                  ? 'No VSOL OLT ONU telemetry synced yet. Connect your OLT API or click Load Sample Preview.'
                  : 'No ONUs match your current filter.'}
              </p>
            </div>
          ) : (
            filteredOnus.map(({ onu, matchedCustomer, signalHealth }) => (
              <div key={onu.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-slate-900 dark:text-white truncate">
                      {matchedCustomer ? matchedCustomer.name : onu.onuName || onu.description || onu.macOrSn}
                    </p>
                    <p className="font-mono-num text-xs text-slate-600 dark:text-slate-400 truncate">
                      {matchedCustomer ? `ID: ${matchedCustomer.custId} · ` : ''}
                      {onu.ponPort} · ONU #{onu.onuId} · {onu.macOrSn}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-extrabold whitespace-nowrap shrink-0 ${getOnuStatusTextColor(
                      onu.status
                    )}`}
                  >
                    {onu.status === 'Online' ? '● Online' : `○ ${onu.status}`}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">ONU Rx (dB)</p>
                    <p className={`font-mono-num font-extrabold ${getSignalTextColor(signalHealth.level)}`}>
                      {formatDbm(onu.onuRxDbm)}
                    </p>
                    <p className={`text-[10px] font-bold ${getSignalTextColor(signalHealth.level)}`}>
                      {signalHealth.label}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Laser (OLT Rx)</p>
                    <p className="font-mono-num font-bold text-slate-900 dark:text-white">
                      {formatDbm(onu.oltRxDbm)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">OLT Distance</p>
                    <p className="font-mono-num font-bold text-sky-700 dark:text-sky-300">
                      {formatDistanceMeters(onu.distanceMeters)}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/70 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                <th className="py-3.5 px-4">Customer / ONU Label</th>
                <th className="py-3.5 px-4">PON Port · ONU ID</th>
                <th className="py-3.5 px-4">MAC / SN</th>
                <th className="py-3.5 px-4">ONU Status</th>
                <th className="py-3.5 px-4 text-right">ONU Rx (dBm)</th>
                <th className="py-3.5 px-4 text-right">Laser (OLT Rx)</th>
                <th className="py-3.5 px-4 text-right">OLT Distance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-sm">
              {filteredOnus.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    {onus.length === 0
                      ? 'No VSOL OLT ONU telemetry synced yet. Connect your OLT API or click Load Sample Preview.'
                      : 'No ONUs match your current filter.'}
                  </td>
                </tr>
              ) : (
                filteredOnus.map(({ onu, matchedCustomer, signalHealth }) => (
                  <tr
                    key={onu.id}
                    className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                  >
                    <td className="py-3.5 px-4">
                      {matchedCustomer ? (
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {matchedCustomer.name}
                          </p>
                          <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                            ID: {matchedCustomer.custId} · {matchedCustomer.mobile}
                            {onu.description ? ` · ${onu.description}` : ''}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {onu.onuName || onu.description || `ONU #${onu.onuId}`}
                          </p>
                          {onu.custId && (
                            <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                              Ref ID: {onu.custId}
                            </p>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {onu.ponPort} · #{onu.onuId}
                    </td>
                    <td className="py-3.5 px-4 font-mono-num text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {onu.macOrSn}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className={`text-xs font-extrabold ${getOnuStatusTextColor(onu.status)}`}>
                        {onu.status === 'Online' ? '● Online' : `○ ${onu.status}`}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <p className={`font-mono-num text-xs font-extrabold ${getSignalTextColor(signalHealth.level)}`}>
                        {formatDbm(onu.onuRxDbm)}
                      </p>
                      <p className={`text-[11px] font-bold ${getSignalTextColor(signalHealth.level)}`}>
                        {signalHealth.label}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatDbm(onu.oltRxDbm)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-xs font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">
                      {formatDistanceMeters(onu.distanceMeters)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
