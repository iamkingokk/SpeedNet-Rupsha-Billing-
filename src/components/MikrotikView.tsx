import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Router,
  Save,
  Terminal,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { MikrotikSession, MikrotikStatusSnapshot } from '../types/portal';

interface MikrotikViewProps {
  onSessionsChange?: (sessions: MikrotikSession[]) => void;
  onNetworkUpdated?: () => void;
  onOpenOltDashboard?: () => void;
}

export function MikrotikView({
  onSessionsChange,
  onNetworkUpdated,
  onOpenOltDashboard,
}: MikrotikViewProps) {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<MikrotikStatusSnapshot | null>(null);

  // Config form state
  const [routerName, setRouterName] = useState('SpeedNet Core MikroTik');
  const [mode, setMode] = useState<'rest' | 'push'>('rest');
  const [apiUrl, setApiUrl] = useState('');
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

  // Push / JSON ingest helper state
  const [showPushTools, setShowPushTools] = useState(false);
  const [rawJsonInput, setRawJsonInput] = useState('');
  const [ingestingJson, setIngestingJson] = useState(false);

  // Feedback banner
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  function applySnapshot(next: MikrotikStatusSnapshot, syncForm = false) {
    setSnapshot(next);
    onSessionsChange?.(next.sessions || []);
    if (syncForm) {
      setRouterName(next.routerName || 'SpeedNet Core MikroTik');
      setMode(next.mode || 'rest');
      setApiUrl(next.apiUrl || '');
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
        const res = await api.getMikrotikStatus();
        if (!active) return;
        applySnapshot(res, true);
      } catch (err) {
        if (!active) return;
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to load MikroTik API settings.',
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
    const path = snapshot?.ingestEndpoint || '/api/mikrotik/ingest';
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [snapshot?.ingestEndpoint]);

  const routerOsScriptSnippet = useMemo(() => {
    const secretPlaceholder = revealedSecret || '<YOUR_INGEST_SECRET>';
    return `# MikroTik RouterOS v7 Script — Push Active PPPoE Users every 2 min
:local url "${fullIngestUrl}";
:local secret "${secretPlaceholder}";
:local payload "[";
:local first true;
:foreach i in=[/ppp active find] do={
  :local uname [/ppp active get $i name];
  :local addr [/ppp active get $i address];
  :local mac [/ppp active get $i caller-id];
  :local up [/ppp active get $i uptime];
  :if (!$first) do={ :set payload ($payload . ","); }
  :set first false;
  :set payload ($payload . "{\\"username\\":\\"" . $uname . "\\",\\"online\\":true,\\"ipAddress\\":\\"" . $addr . "\\",\\"callerId\\":\\"" . $mac . "\\",\\"uptime\\":\\"" . $up . "\\"}");
}
:set payload ($payload . "]");
/tool fetch url=$url http-method=post http-header-field=("Content-Type: application/json,X-Ingest-Secret: " . $secret) http-data=("{\\"sessions\\":" . $payload . "}") keep-result=no;`;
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
      const res = await api.saveMikrotikConfig({
        routerName: routerName.trim() || 'SpeedNet Core MikroTik',
        mode,
        apiUrl: apiUrl.trim(),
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
        text: err instanceof Error ? err.message : 'Failed to save MikroTik configuration.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    setFeedback(null);
    setSyncing(true);
    try {
      const res = await api.syncMikrotikNow();
      applySnapshot(res.snapshot, false);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'MikroTik sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleClearSessions() {
    setFeedback(null);
    setClearing(true);
    try {
      const res = await api.clearMikrotikSessions();
      applySnapshot(res.snapshot, false);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: 'Synced MikroTik session cache cleared.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear sessions.',
      });
    } finally {
      setClearing(false);
    }
  }

  async function handleDisconnect() {
    setFeedback(null);
    setDisconnecting(true);
    try {
      const res = await api.clearMikrotikConfig();
      applySnapshot(res.snapshot, true);
      onNetworkUpdated?.();
      setRevealedSecret(null);
      setFeedback({ type: 'success', text: 'MikroTik API disconnected and cleared.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect MikroTik.',
      });
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleRotateSecret() {
    setFeedback(null);
    setRotatingSecret(true);
    try {
      const res = await api.rotateMikrotikSecret();
      applySnapshot(res.snapshot, false);
      setRevealedSecret(res.ingestSecret);
      setShowPushTools(true);
      setFeedback({
        type: 'success',
        text: 'নতুন Push Ingest Secret তৈরি হয়েছে। নিচের RouterOS স্ক্রিপ্ট থেকে এখনই কপি করে রাখুন।',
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

  async function handleIngestRawJson(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const trimmed = rawJsonInput.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'JSON সেশন ডেটা পেস্ট করুন।' });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      setFeedback({
        type: 'error',
        text: 'সঠিক JSON ফরম্যাট নয় (যেমন [{"username":"15011","online":true,"ipAddress":"10.10.1.5"}])।',
      });
      return;
    }
    setIngestingJson(true);
    try {
      const res = await api.ingestMikrotikPayload(parsed);
      applySnapshot(res.snapshot, false);
      onNetworkUpdated?.();
      setRawJsonInput('');
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to ingest MikroTik JSON.',
      });
    } finally {
      setIngestingJson(false);
    }
  }

  if (loading && !snapshot) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
        Loading MikroTik API settings...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Banner — Pure API Setup */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
            <Router className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              MikroTik API Configuration · রাউটার কানেকশন সেটআপ
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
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
              <span className="font-semibold text-sky-700 dark:text-sky-300">
                {snapshot?.mode === 'push' ? 'LAN Push Webhook' : 'RouterOS REST Auto-Pull'}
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

          {(snapshot?.sessions?.length || 0) > 0 && (
            <button
              type="button"
              onClick={handleClearSessions}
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

      {/* Connection Settings + LAN Push Tools */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
              MikroTik RouterOS Connection Settings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              পাবলিক DDNS/Cloudflare Tunnel থাকলে REST API Pull ব্যবহার করুন; লোকাল প্রাইভেট IP (192.168.x.x) হলে LAN Push Script মোড বেছে নিন। কানেক্ট থাকলে ইউজার Active/Expired স্ট্যাটাস, আপটাইম ও Upload/Download অটো-ফেচ হবে।
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowPushTools((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Terminal className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            {showPushTools ? 'Hide Push Script & JSON' : 'Push Script & JSON Import'}
          </button>
        </div>

        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div>
              <label
                htmlFor="mk-router-name"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                Router Label
              </label>
              <input
                id="mk-router-name"
                type="text"
                value={routerName}
                onChange={(e) => setRouterName(e.target.value)}
                placeholder="SpeedNet Core CCR"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="mk-mode-select"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                Connection Mode
              </label>
              <select
                id="mk-mode-select"
                value={mode}
                onChange={(e) => setMode(e.target.value === 'push' ? 'push' : 'rest')}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
              >
                <option value="rest">REST API Pull (DDNS / HTTPS)</option>
                <option value="push">LAN Push Script (/tool fetch)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="mk-api-url"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                RouterOS REST API Base URL {mode === 'push' ? '(Optional in Push Mode)' : ''}
              </label>
              <input
                id="mk-api-url"
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder="https://mikrotik.example-isp.com"
                required={mode === 'rest'}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="mk-username"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                API Username
              </label>
              <input
                id="mk-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="api-monitor"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="mk-password"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                API Password
              </label>
              <div className="relative">
                <input
                  id="mk-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={snapshot?.hasPassword ? 'Saved (leave blank to keep)' : 'Router API password'}
                  className="glass-input w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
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
                Auto-fetch live Active/Expired status &amp; telemetry in background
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

                {mode === 'rest' && (
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={syncing}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-4 py-2 text-xs sm:text-sm font-bold text-white"
                  >
                    <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync Live Now'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>

        {/* Push Script & Manual JSON Panel */}
        {showPushTools && (
          <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    RouterOS Push Webhook Endpoint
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
                    onClick={() => void handleCopyText('mk-script', routerOsScriptSnippet)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    {copiedId === 'mk-script' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Script
                      </>
                    )}
                  </button>
                </div>
              </div>

              {revealedSecret && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/[0.08] p-3 text-xs">
                  <p className="font-bold text-emerald-800 dark:text-emerald-300">
                    New Ingest Secret (copy now — shown once):
                  </p>
                  <p className="font-mono-num font-bold text-slate-900 dark:text-white break-all mt-1">
                    {revealedSecret}
                  </p>
                </div>
              )}

              <pre className="rounded-xl bg-slate-950 text-slate-100 p-3.5 text-[11px] font-mono-num overflow-x-auto leading-relaxed">
                {routerOsScriptSnippet}
              </pre>
            </div>

            <form onSubmit={handleIngestRawJson} className="space-y-3">
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Database className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  Import / Paste RouterOS `/rest/ppp/active` JSON
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  সরাসরি আপনার লোকাল MikroTik REST JSON বা কাস্টম সেশন লিস্ট পেস্ট করে সাথে সাথে আপডেট করুন।
                </p>
              </div>
              <textarea
                aria-label="Paste MikroTik PPP active JSON"
                rows={7}
                value={rawJsonInput}
                onChange={(e) => setRawJsonInput(e.target.value)}
                placeholder={'[\n  {"name": "15011", "address": "10.10.2.15", "caller-id": "A4:2B:B0:11:22:33", "uptime": "3d12h10m", "online": true}\n]'}
                className="glass-input w-full rounded-xl p-3 text-xs font-mono-num"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={ingestingJson}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-4 py-2 text-xs font-bold text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {ingestingJson ? 'Importing...' : 'Apply JSON Sessions'}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>

      {/* Clean Redirect Note — All monitoring lives in OLT Dashboard */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          সকল লাইভ PPPoE স্ট্যাটাস (Active / Expired), আপটাইম, Upload/Download এবং ONU লেজার দেখতে{' '}
          <strong className="text-emerald-700 dark:text-emerald-300">OLT Dashboard</strong> ব্যবহার করুন। API পেজে শুধুমাত্র কানেকশন সেটিংস রাখা হয়েছে।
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
