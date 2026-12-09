import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Radio,
  RefreshCw,
  Save,
  Terminal,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { VsolOltStatusSnapshot, VsolOnuRecord } from '../types/portal';

interface OltViewProps {
  onOnusChange?: (onus: VsolOnuRecord[]) => void;
  onNetworkUpdated?: () => void;
  onOpenOltDashboard?: () => void;
}

export function OltView({ onOnusChange, onNetworkUpdated, onOpenOltDashboard }: OltViewProps) {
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
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);

  // Action states
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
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

  function applySnapshot(next: VsolOltStatusSnapshot, syncForm = false) {
    setSnapshot(next);
    onOnusChange?.(next.onus || []);
    if (syncForm) {
      setOltModel(next.oltModel || 'VSOL EPON V1600D');
      setMode(next.mode || 'api');
      setApiUrl(next.apiUrl || '');
      setOpticalEndpointPath(next.opticalEndpointPath || '/api/olt/onus');
      setUsername(next.username || '');
      setAutoSyncEnabled(next.configured ? Boolean(next.autoSyncEnabled) : true);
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
          text: err instanceof Error ? err.message : 'Unable to load VSOL OLT API settings.',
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
        "uptime": "2d 14h 22m",
        "lastLog": "Online · Auth OK",
        "uploadBytes": 429916160,
        "downloadBytes": 1845493760,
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
      onNetworkUpdated?.();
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
      onNetworkUpdated?.();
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

  async function handleClearOnus() {
    setFeedback(null);
    setClearing(true);
    try {
      const res = await api.clearOltOnus();
      applySnapshot(res.snapshot, false);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: 'Cached VSOL OLT ONU data cleared.' });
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
      onNetworkUpdated?.();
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
      onNetworkUpdated?.();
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

  if (loading && !snapshot) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
        Loading VSOL OLT API settings...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Header — Pure API Configuration */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              VSOL OLT API Configuration · ওএলটি কানেকশন সেটআপ
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Device:{' '}
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {snapshot?.oltModel || oltModel}
              </span>
              {' · '}
              Status:{' '}
              <span
                className={`font-bold ${
                  snapshot?.configured
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {snapshot?.configured ? 'Connected' : 'Not Connected'}
              </span>
              {' · '}
              Mode:{' '}
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                {snapshot?.mode === 'push' ? 'LAN Collector Push' : 'HTTP/HTTPS API Auto-Pull'}
              </span>
              {snapshot?.lastSyncAt && (
                <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                  {' · '}Last Sync: {new Date(snapshot.lastSyncAt).toLocaleString()}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenOltDashboard && (
            <button
              type="button"
              onClick={onOpenOltDashboard}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-4 py-2 text-xs font-bold text-white shadow-sm whitespace-nowrap"
            >
              Open OLT Dashboard
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}

          {(snapshot?.onus?.length || 0) > 0 && (
            <button
              type="button"
              onClick={handleClearOnus}
              disabled={clearing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? 'Clearing...' : 'Clear Cached Data'}
            </button>
          )}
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
                Auto-fetch ONU status, dBm &amp; PON telemetry in background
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
                    Current secret:{' '}
                    <span className="font-mono-num font-bold">
                      {snapshot?.ingestSecretPreview || 'Not generated'}
                    </span>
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

      {/* Clean Redirect Note — All monitoring lives in OLT Dashboard */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          Total ONU, Online/Offline/LOS, কোন PON-এ কতগুলো চলছে, Active Alerts, Good/Weak/Critical dBm এবং ONU Ledger দেখতে{' '}
          <strong className="text-emerald-700 dark:text-emerald-300">OLT Dashboard</strong> ওপেন করুন। API পেজে শুধুমাত্র কানেকশন সেটিংস রাখা হয়েছে।
        </p>
        {onOpenOltDashboard && (
          <button
            type="button"
            onClick={onOpenOltDashboard}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 whitespace-nowrap shrink-0"
          >
            Go to OLT Dashboard
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </section>
    </div>
  );
}
