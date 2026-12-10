import {
  Activity,
  ArrowRight,
  Check,
  Copy,
  Database,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Power,
  Radio,
  RefreshCw,
  Router,
  Save,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type {
  OltConnectionMode,
  OltDevicePublic,
  OltVendor,
  OltWebProtocol,
  VsolOltStatusSnapshot,
  VsolOnuRecord,
} from '../types/portal';

interface OltViewProps {
  onOnusChange?: (onus: VsolOnuRecord[]) => void;
  onNetworkUpdated?: () => void;
  onOpenOltDashboard?: () => void;
}

const VENDORS: OltVendor[] = ['C-Data', 'HSGQ', 'VSOL', 'BDCOM'];

const SNMP_PROFILE_OPTIONS = [
  { value: 'v2c', label: 'SNMP v2c (Standard)' },
  { value: 'v1', label: 'SNMP v1 (Legacy)' },
  { value: 'C-Data EPON', label: 'C-Data EPON (SNMP v2c)' },
  { value: 'C-Data GPON', label: 'C-Data GPON (SNMP v2c)' },
  { value: 'HSGQ EPON', label: 'HSGQ EPON (SNMP v2c)' },
  { value: 'HSGQ GPON', label: 'HSGQ GPON (SNMP v2c)' },
  { value: 'VSOL EPON', label: 'VSOL EPON (SNMP v2c)' },
  { value: 'VSOL GPON', label: 'VSOL GPON (SNMP v2c)' },
  { value: 'BDCOM EPON', label: 'BDCOM EPON (SNMP v2c)' },
  { value: 'BDCOM GPON', label: 'BDCOM GPON (SNMP v2c)' },
];

const VENDOR_BADGE_CLASSES: Record<OltVendor, string> = {
  'C-Data': 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  HSGQ: 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30',
  VSOL: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  BDCOM: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30',
};

interface OltFormState {
  clientOwner: string;
  name: string;
  ipHost: string;
  vendor: OltVendor;
  snmpCommunity: string;
  snmpPort: string;
  snmpProfile: string;
  webTelnetUser: string;
  webPassword: string;
  webProtocol: OltWebProtocol;
  httpPort: string;
  httpsPort: string;
  telnetPort: string;
  enabled: boolean;
  mode: OltConnectionMode;
  opticalEndpointPath: string;
  ponPortCount: string;
}

const DEFAULT_FORM: OltFormState = {
  clientOwner: 'SpeedNet Rupsha',
  name: '',
  ipHost: '',
  vendor: 'VSOL',
  snmpCommunity: 'public',
  snmpPort: '161',
  snmpProfile: 'VSOL EPON',
  webTelnetUser: 'admin',
  webPassword: '',
  webProtocol: 'both',
  httpPort: '80',
  httpsPort: '443',
  telnetPort: '23',
  enabled: true,
  mode: 'snmp',
  opticalEndpointPath: '/api/olt/onus',
  ponPortCount: '',
};

export function OltView({ onOnusChange, onNetworkUpdated, onOpenOltDashboard }: OltViewProps) {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<VsolOltStatusSnapshot | null>(null);

  // Add / Edit OLT form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<OltFormState>(DEFAULT_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [showAdvancedMode, setShowAdvancedMode] = useState(false);

  // Action states
  const [saving, setSaving] = useState(false);
  const [testingForm, setTestingForm] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Push / Raw Import tools
  const [showPushTools, setShowPushTools] = useState(false);
  const [pushOltId, setPushOltId] = useState<string>('');
  const [rawPayloadInput, setRawPayloadInput] = useState('');
  const [ingestingPayload, setIngestingPayload] = useState(false);

  // Feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  function applySnapshot(next: VsolOltStatusSnapshot) {
    setSnapshot(next);
    onOnusChange?.(next.onus || []);
    if (next.olts && next.olts.length > 0 && !pushOltId) {
      setPushOltId(next.olts[0].id);
    }
    if ((!next.olts || next.olts.length === 0) && !showForm) {
      setShowForm(true);
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await api.getOltStatus();
        if (!active) return;
        applySnapshot(res);
      } catch (err) {
        if (!active) return;
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to load OLT API settings.',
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

  const olts = snapshot?.olts || [];
  const enabledCount = olts.filter((o) => o.enabled).length;
  const editingDevice = useMemo(
    () => (editingId ? olts.find((o) => o.id === editingId) || null : null),
    [editingId, olts]
  );
  const selectedPushOlt = useMemo(
    () => olts.find((o) => o.id === pushOltId) || olts[0] || null,
    [olts, pushOltId]
  );

  const fullIngestUrl = useMemo(() => {
    const path = snapshot?.ingestEndpoint || '/api/olt/ingest';
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [snapshot?.ingestEndpoint]);

  const collectorCurlSnippet = useMemo(() => {
    const secretPlaceholder = revealedSecret || '<YOUR_OLT_INGEST_SECRET>';
    const oltLine = selectedPushOlt ? `    "oltId": "${selectedPushOlt.id}",\n` : '';
    return `# OLT Collector Push (run via cron / LAN script)
curl -X POST "${fullIngestUrl}" \\
  -H "Content-Type: application/json" \\
  -H "X-Ingest-Secret: ${secretPlaceholder}" \\
  -d '{
${oltLine}    "onus": [
      {
        "ponPort": "EPON0/1",
        "onuId": "1",
        "macOrSn": "A4:2B:B0:15:01:01",
        "status": "Online",
        "onuRxDbm": -19.45,
        "oltRxDbm": -21.80,
        "distanceMeters": 420
      }
    ]
  }'`;
  }, [fullIngestUrl, revealedSecret, selectedPushOlt]);

  function startAddNewOlt() {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setShowPassword(false);
    setShowAdvancedMode(false);
    setShowForm(true);
    setFeedback(null);
  }

  function startEditOlt(device: OltDevicePublic) {
    setEditingId(device.id);
    setForm({
      clientOwner: device.clientOwner || '',
      name: device.name,
      ipHost: device.ipHost,
      vendor: device.vendor,
      snmpCommunity: device.snmpCommunity || 'public',
      snmpPort: String(device.snmpPort || 161),
      snmpProfile: device.snmpProfile || 'v2c',
      webTelnetUser: device.webTelnetUser || '',
      webPassword: '',
      webProtocol: device.webProtocol || 'both',
      httpPort: String(device.httpPort || 80),
      httpsPort: device.httpsPort ? String(device.httpsPort) : '',
      telnetPort: String(device.telnetPort || 23),
      enabled: Boolean(device.enabled),
      mode: device.mode || 'snmp',
      opticalEndpointPath: device.opticalEndpointPath || '/api/olt/onus',
      ponPortCount: device.ponPortCount ? String(device.ponPortCount) : '',
    });
    setShowPassword(false);
    setShowAdvancedMode(device.mode !== 'snmp');
    setShowForm(true);
    setFeedback(null);
  }

  function handleVendorChange(nextVendor: OltVendor) {
    setForm((prev) => {
      const currentLooksDefault =
        !prev.snmpProfile ||
        prev.snmpProfile === 'v2c' ||
        SNMP_PROFILE_OPTIONS.some((opt) => opt.value === prev.snmpProfile && opt.value !== 'v1');
      return {
        ...prev,
        vendor: nextVendor,
        snmpProfile: currentLooksDefault ? `${nextVendor} EPON` : prev.snmpProfile,
      };
    });
  }

  async function handleCopyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setFeedback({ type: 'error', text: 'Clipboard copy failed. Please copy manually.' });
    }
  }

  async function recoverIfStaleOltError(err: unknown): Promise<boolean> {
    const msg = err instanceof Error ? err.message : '';
    if (!msg.includes('খুঁজে পাওয়া যায়নি') && !msg.includes('এই আইডি নেই')) {
      return false;
    }
    try {
      const fresh = await api.getOltStatus();
      applySnapshot(fresh);
      setEditingId(null);
      setConfirmDeleteId(null);
      if (fresh.olts.length === 0) {
        setShowForm(true);
      }
    } catch {
      // ignore refresh error
    }
    return true;
  }

  async function handleTestFormConnection() {
    setFeedback(null);
    setTestingForm(true);
    try {
      const httpsPortNum = form.httpsPort.trim() ? Number(form.httpsPort.trim()) : null;
      const res = await api.testOltConnection({
        deviceId: editingDevice?.id,
        clientOwner: form.clientOwner.trim(),
        name: form.name.trim() || 'OLT Device',
        ipHost: form.ipHost.trim(),
        vendor: form.vendor,
        snmpCommunity: form.snmpCommunity.trim() || 'public',
        snmpPort: Number(form.snmpPort) || 161,
        snmpProfile: form.snmpProfile.trim() || 'v2c',
        webTelnetUser: form.webTelnetUser.trim(),
        webPassword: form.webPassword.trim() || undefined,
        webProtocol: form.webProtocol,
        httpPort: Number(form.httpPort) || 80,
        httpsPort: httpsPortNum,
        telnetPort: Number(form.telnetPort) || 23,
        mode: form.mode,
        opticalEndpointPath: form.opticalEndpointPath.trim() || '/api/olt/onus',
      });
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'OLT connection test failed.',
      });
    } finally {
      setTestingForm(false);
    }
  }

  async function handleSaveOlt(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const snmpPortNum = Number(form.snmpPort) || 161;
      const httpPortNum = Number(form.httpPort) || 80;
      const httpsPortNum = form.httpsPort.trim() ? Number(form.httpsPort.trim()) : null;
      const telnetPortNum = Number(form.telnetPort) || 23;
      let savedDeviceId = editingDevice?.id;
      let baseMessage = '';

      if (editingDevice) {
        const res = await api.updateOltDevice(editingDevice.id, {
          clientOwner: form.clientOwner.trim(),
          name: form.name.trim(),
          ipHost: form.ipHost.trim(),
          vendor: form.vendor,
          snmpCommunity: form.snmpCommunity.trim() || 'public',
          snmpPort: snmpPortNum,
          snmpProfile: form.snmpProfile.trim() || 'v2c',
          webTelnetUser: form.webTelnetUser.trim(),
          ...(form.webPassword.trim() ? { webPassword: form.webPassword.trim() } : {}),
          webProtocol: form.webProtocol,
          httpPort: httpPortNum,
          httpsPort: httpsPortNum,
          telnetPort: telnetPortNum,
          enabled: form.enabled,
          mode: form.mode,
          opticalEndpointPath: form.opticalEndpointPath.trim() || '/api/olt/onus',
          ponPortCount: form.ponPortCount ? Number(form.ponPortCount) : null,
        });
        applySnapshot(res.snapshot);
        savedDeviceId = res.deviceId || editingDevice.id;
        baseMessage = res.message;
      } else {
        const res = await api.createOltDevice({
          clientOwner: form.clientOwner.trim(),
          name: form.name.trim(),
          ipHost: form.ipHost.trim(),
          vendor: form.vendor,
          snmpCommunity: form.snmpCommunity.trim() || 'public',
          snmpPort: snmpPortNum,
          snmpProfile: form.snmpProfile.trim() || 'v2c',
          webTelnetUser: form.webTelnetUser.trim(),
          ...(form.webPassword.trim() ? { webPassword: form.webPassword.trim() } : {}),
          webProtocol: form.webProtocol,
          httpPort: httpPortNum,
          ...(httpsPortNum ? { httpsPort: httpsPortNum } : {}),
          telnetPort: telnetPortNum,
          enabled: form.enabled,
          mode: form.mode,
          opticalEndpointPath: form.opticalEndpointPath.trim() || '/api/olt/onus',
          ...(form.ponPortCount ? { ponPortCount: Number(form.ponPortCount) } : {}),
        });
        applySnapshot(res.snapshot);
        savedDeviceId = res.deviceId || res.snapshot.olts[res.snapshot.olts.length - 1]?.id;
        baseMessage = res.message;
        setForm(DEFAULT_FORM);
      }

      setEditingId(null);
      setShowForm(false);

      // Immediately attempt live OLT connect + ONU sync if enabled and not push-only
      if (form.enabled && form.mode !== 'push' && savedDeviceId) {
        try {
          const syncRes = await api.syncOltDevice(savedDeviceId);
          applySnapshot(syncRes.snapshot);
          onNetworkUpdated?.();
          setFeedback({ type: 'success', text: `${baseMessage} ${syncRes.message}` });
          return;
        } catch (syncErr) {
          onNetworkUpdated?.();
          try {
            const refreshed = await api.getOltStatus();
            applySnapshot(refreshed);
          } catch {
            // keep current snapshot
          }
          const syncMsg = syncErr instanceof Error ? syncErr.message : 'SNMP/API connect failed.';
          setFeedback({
            type: 'error',
            text: `${baseMessage} কিন্তু লাইভ কানেক্ট ব্যর্থ হয়েছে: ${syncMsg}`,
          });
          return;
        }
      }

      setFeedback({ type: 'success', text: baseMessage });
      onNetworkUpdated?.();
    } catch (err) {
      await recoverIfStaleOltError(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save OLT configuration.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleEnabled(device: OltDevicePublic) {
    setFeedback(null);
    setBusyDeviceId(device.id);
    try {
      const res = await api.updateOltDevice(device.id, { enabled: !device.enabled });
      applySnapshot(res.snapshot);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      await recoverIfStaleOltError(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle OLT enable state.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  }

  async function handleTestDevice(device: OltDevicePublic) {
    setFeedback(null);
    setBusyDeviceId(device.id);
    try {
      const res = await api.testOltDevice(device.id);
      applySnapshot(res.snapshot);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      await recoverIfStaleOltError(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'SNMP test failed.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  }

  async function handleSyncDevice(device: OltDevicePublic) {
    setFeedback(null);
    setBusyDeviceId(device.id);
    try {
      const res = await api.syncOltDevice(device.id);
      applySnapshot(res.snapshot);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      await recoverIfStaleOltError(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'OLT sync failed.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  }

  async function handleDeleteDevice(device: OltDevicePublic) {
    setFeedback(null);
    setBusyDeviceId(device.id);
    try {
      const res = await api.deleteOltDevice(device.id);
      applySnapshot(res.snapshot);
      setConfirmDeleteId(null);
      if (editingId === device.id) {
        setEditingId(null);
        setShowForm(false);
      }
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      await recoverIfStaleOltError(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete OLT.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  }

  async function handleSyncAllEnabled() {
    setFeedback(null);
    setSyncingAll(true);
    try {
      const res = await api.syncOltNow();
      applySnapshot(res.snapshot);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'OLT sync failed.',
      });
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleClearOnus() {
    setFeedback(null);
    setClearing(true);
    try {
      const res = await api.clearOltOnus();
      applySnapshot(res.snapshot);
      onNetworkUpdated?.();
      setFeedback({ type: 'success', text: 'Cached OLT ONU data cleared.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear ONUs.',
      });
    } finally {
      setClearing(false);
    }
  }

  async function handleRotateSecret() {
    setFeedback(null);
    try {
      const res = selectedPushOlt
        ? await api.rotateOltDeviceSecret(selectedPushOlt.id)
        : await api.rotateOltSecret();
      applySnapshot(res.snapshot);
      setRevealedSecret(res.ingestSecret);
      setShowPushTools(true);
      setFeedback({
        type: 'success',
        text: 'নতুন Collector Push Secret তৈরি হয়েছে। নিচের cURL থেকে কপি করুন।',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rotate secret.',
      });
    }
  }

  async function handleIngestRawPayload(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const trimmed = rawPayloadInput.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'JSON অথবা HTML টেবিল পেস্ট করুন।' });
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
      const res = await api.ingestOltPayload(payloadToSend, selectedPushOlt?.id);
      applySnapshot(res.snapshot);
      onNetworkUpdated?.();
      setRawPayloadInput('');
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to ingest OLT data.',
      });
    } finally {
      setIngestingPayload(false);
    }
  }

  if (loading && !snapshot) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
        Loading OLT API devices...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Summary */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              OLT Device &amp; SNMP Environment · সি-ডাটা / HSGQ / VSOL / BDCOM
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              OLTs:{' '}
              <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                {olts.length}
              </span>
              {' · '}Enabled:{' '}
              <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                {enabledCount}
              </span>
              {' · '}Synced ONUs:{' '}
              <span className="font-mono-num font-bold text-sky-700 dark:text-sky-300">
                {snapshot?.onus?.length || 0}
              </span>
              {snapshot?.allowPrivateLan && (
                <span className="ml-2 inline-flex items-center rounded-md bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                  Local LAN SNMP Ready
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={startAddNewOlt}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm"
          >
            <Plus className="h-3.5 w-3.5" />
            Add OLT
          </button>

          {olts.length > 0 && (
            <button
              type="button"
              onClick={handleSyncAllEnabled}
              disabled={syncingAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-3.5 py-2 text-xs font-bold text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'Syncing...' : 'Sync Enabled OLTs'}
            </button>
          )}

          {onOpenOltDashboard && (
            <button
              type="button"
              onClick={onOpenOltDashboard}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm"
            >
              OLT Dashboard
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}

          {(snapshot?.onus?.length || 0) > 0 && (
            <button
              type="button"
              onClick={handleClearOnus}
              disabled={clearing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? 'Clearing...' : 'Clear ONUs'}
            </button>
          )}
        </div>
      </section>

      {/* Live ONU MAC <-> MikroTik PPPoE Flow Banner */}
      <section className="glass-panel rounded-2xl px-4 py-3 border-emerald-500/30 bg-emerald-500/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
          <Router className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            <strong>Live MAC → PPPoE Match:</strong> OLT থেকে{' '}
            <span className="font-mono-num font-bold">ONU MAC</span> আসলে অটোমেটিক MikroTik-এর{' '}
            <span className="font-mono-num font-bold">caller-id</span> ম্যাচ করে{' '}
            <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300">
              PPPoE ID
            </span>{' '}
            ও কাস্টমারের লাইভ ডাটা (dBm, Distance, Status) হিট করবে।
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowPushTools((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          <Terminal className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          {showPushTools ? 'Hide Push & Import' : 'Collector Push & JSON/HTML Import'}
        </button>
      </section>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`glass-panel rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold ${
            feedback.type === 'error'
              ? 'border-rose-500/40 bg-rose-500/[0.08] text-rose-700 dark:text-rose-300'
              : 'border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Add / Edit OLT Form */}
      {showForm && (
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                {editingDevice ? `Edit OLT: ${editingDevice.name}` : 'Add New OLT Device'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Client Owner, Name, IP/Host, Vendor (C-Data / HSGQ / VSOL / BDCOM), SNMP এবং Web/Telnet তথ্য দিন।
              </p>
            </div>
            {olts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                }}
                aria-label="Close OLT form"
                className="rounded-xl p-2 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <form onSubmit={handleSaveOlt} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {/* 1. Client Owner */}
              <div>
                <label
                  htmlFor="olt-client-owner"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Client Owner
                </label>
                <input
                  id="olt-client-owner"
                  type="text"
                  value={form.clientOwner}
                  onChange={(e) => setForm((p) => ({ ...p, clientOwner: e.target.value }))}
                  placeholder="SpeedNet Rupsha"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              {/* 2. Name */}
              <div>
                <label
                  htmlFor="olt-name"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  OLT Name *
                </label>
                <input
                  id="olt-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Rupsha Main OLT-1"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              {/* 3. IP / Host */}
              <div>
                <label
                  htmlFor="olt-ip-host"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  IP / Host {form.mode === 'push' ? '(Optional)' : '*'}
                </label>
                <input
                  id="olt-ip-host"
                  type="text"
                  required={form.mode !== 'push'}
                  value={form.ipHost}
                  onChange={(e) => setForm((p) => ({ ...p, ipHost: e.target.value }))}
                  placeholder="192.168.10.2 or olt.isp.com"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>

              {/* 4. Vendor */}
              <div>
                <label
                  htmlFor="olt-vendor"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Vendor *
                </label>
                <select
                  id="olt-vendor"
                  value={form.vendor}
                  onChange={(e) => handleVendorChange(e.target.value as OltVendor)}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
                >
                  {VENDORS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              {/* 5. SNMP Community */}
              <div>
                <label
                  htmlFor="olt-snmp-community"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  SNMP Community
                </label>
                <input
                  id="olt-snmp-community"
                  type="text"
                  value={form.snmpCommunity}
                  onChange={(e) => setForm((p) => ({ ...p, snmpCommunity: e.target.value }))}
                  placeholder="public"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>

              {/* 6. SNMP Port */}
              <div>
                <label
                  htmlFor="olt-snmp-port"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  SNMP Port
                </label>
                <input
                  id="olt-snmp-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={form.snmpPort}
                  onChange={(e) => setForm((p) => ({ ...p, snmpPort: e.target.value }))}
                  placeholder="161"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>

              {/* 7. SNMP Profile */}
              <div>
                <label
                  htmlFor="olt-snmp-profile"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  SNMP Profile
                </label>
                <select
                  id="olt-snmp-profile"
                  value={form.snmpProfile}
                  onChange={(e) => setForm((p) => ({ ...p, snmpProfile: e.target.value }))}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                >
                  {SNMP_PROFILE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 8. OLT PON Port Count */}
              <div>
                <label
                  htmlFor="olt-pon-port-count"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  OLT PON Ports
                </label>
                <select
                  id="olt-pon-port-count"
                  value={form.ponPortCount}
                  onChange={(e) => setForm((p) => ({ ...p, ponPortCount: e.target.value }))}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                >
                  <option value="">Auto (Detect via SNMP)</option>
                  <option value="2">2 PON Ports</option>
                  <option value="4">4 PON Ports</option>
                  <option value="8">8 PON Ports</option>
                  <option value="16">16 PON Ports</option>
                  <option value="32">32 PON Ports</option>
                </select>
              </div>

              {/* 9. Web Protocol (HTTP / HTTPS / Both) */}
              <div>
                <label
                  htmlFor="olt-web-protocol"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Web Protocol
                </label>
                <select
                  id="olt-web-protocol"
                  value={form.webProtocol}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      webProtocol:
                        e.target.value === 'http'
                          ? 'http'
                          : e.target.value === 'https'
                            ? 'https'
                            : 'both',
                    }))
                  }
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                >
                  <option value="both">Both (HTTP + HTTPS)</option>
                  <option value="http">HTTP Only</option>
                  <option value="https">HTTPS Only</option>
                </select>
              </div>

              {/* 10. HTTP Port */}
              <div>
                <label
                  htmlFor="olt-http-port"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  HTTP Port
                </label>
                <input
                  id="olt-http-port"
                  type="number"
                  min={1}
                  max={65535}
                  disabled={form.webProtocol === 'https'}
                  value={form.httpPort}
                  onChange={(e) => setForm((p) => ({ ...p, httpPort: e.target.value }))}
                  placeholder="80"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num disabled:opacity-50"
                />
              </div>

              {/* 11. HTTPS Port */}
              <div>
                <label
                  htmlFor="olt-https-port"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  HTTPS Port
                </label>
                <input
                  id="olt-https-port"
                  type="number"
                  min={1}
                  max={65535}
                  disabled={form.webProtocol === 'http'}
                  value={form.httpsPort}
                  onChange={(e) => setForm((p) => ({ ...p, httpsPort: e.target.value }))}
                  placeholder="443 (or custom)"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num disabled:opacity-50"
                />
              </div>

              {/* 12. Telnet Port */}
              <div>
                <label
                  htmlFor="olt-telnet-port"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Telnet Port
                </label>
                <input
                  id="olt-telnet-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={form.telnetPort}
                  onChange={(e) => setForm((p) => ({ ...p, telnetPort: e.target.value }))}
                  placeholder="23"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>

              {/* 13. Web / Telnet User */}
              <div>
                <label
                  htmlFor="olt-web-telnet-user"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Web / Telnet User
                </label>
                <input
                  id="olt-web-telnet-user"
                  type="text"
                  value={form.webTelnetUser}
                  onChange={(e) => setForm((p) => ({ ...p, webTelnetUser: e.target.value }))}
                  placeholder="admin"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>

              {/* 14. Web Password */}
              <div>
                <label
                  htmlFor="olt-web-password"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Web Password
                </label>
                <div className="relative">
                  <input
                    id="olt-web-password"
                    type={showPassword ? 'text' : 'password'}
                    value={form.webPassword}
                    onChange={(e) => setForm((p) => ({ ...p, webPassword: e.target.value }))}
                    placeholder={
                      editingDevice?.hasWebPassword
                        ? 'Saved (leave blank to keep)'
                        : 'Web / Telnet password'
                    }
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

              {/* 15. Enable Toggle */}
              <div className="flex items-center pt-4">
                <label className="inline-flex items-center gap-2.5 cursor-pointer text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">
                  <input
                    id="olt-enabled-toggle"
                    type="checkbox"
                    checked={form.enabled}
                    onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))}
                    className="h-4.5 w-4.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Enable OLT Sync</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold ${
                      form.enabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-500/15 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {form.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </label>
              </div>

              {/* 16. Advanced mode link */}
              <div className="flex items-center md:justify-end pt-4">
                <button
                  type="button"
                  onClick={() => setShowAdvancedMode((p) => !p)}
                  className="text-xs font-bold text-sky-700 dark:text-sky-300 hover:underline"
                >
                  {showAdvancedMode ? 'Hide Protocol Options' : 'Protocol / HTTP Endpoint Options'}
                </button>
              </div>
            </div>

            {showAdvancedMode && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <div>
                  <label
                    htmlFor="olt-mode"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Sync Protocol
                  </label>
                  <select
                    id="olt-mode"
                    value={form.mode}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        mode:
                          e.target.value === 'push'
                            ? 'push'
                            : e.target.value === 'api'
                              ? 'api'
                              : 'snmp',
                      }))
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                  >
                    <option value="snmp">Direct SNMP Poll (Recommended)</option>
                    <option value="api">HTTP / Web API Pull</option>
                    <option value="push">LAN Collector Push</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="olt-optical-path"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Optional HTTP Optical Endpoint Path
                  </label>
                  <input
                    id="olt-optical-path"
                    type="text"
                    value={form.opticalEndpointPath}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, opticalEndpointPath: e.target.value }))
                    }
                    placeholder="/api/olt/onus"
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              {olts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                  }}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
              )}
              {form.mode !== 'push' && (
                <button
                  type="button"
                  disabled={saving || testingForm || !form.ipHost.trim()}
                  onClick={() => void handleTestFormConnection()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/70 bg-sky-50/80 dark:bg-sky-950/40 dark:border-sky-700 hover:bg-sky-100 disabled:opacity-50 px-4 py-2 text-xs sm:text-sm font-bold text-sky-800 dark:text-sky-200"
                >
                  <Activity className={`h-4 w-4 ${testingForm ? 'animate-pulse' : ''}`} />
                  {testingForm ? 'Testing...' : 'Test Connection'}
                </button>
              )}
              <button
                type="submit"
                disabled={saving || testingForm}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-xs sm:text-sm font-bold text-white shadow-sm"
              >
                <Save className="h-4 w-4" />
                {saving
                  ? 'Saving & Connecting...'
                  : editingDevice
                    ? 'Update & Connect OLT'
                    : 'Save & Connect OLT'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Configured OLT Devices List */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
            Configured OLTs ({olts.length})
          </h3>
          {!showForm && (
            <button
              type="button"
              onClick={startAddNewOlt}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300"
            >
              <Plus className="h-3.5 w-3.5" />
              New OLT
            </button>
          )}
        </div>

        {olts.length === 0 ? (
          <div className="p-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            এখনো কোনো OLT যুক্ত করা হয়নি। উপরের ফর্ম থেকে আপনার C-Data / HSGQ / VSOL / BDCOM OLT যুক্ত করুন।
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-slate-800 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                  <th className="py-3 pl-4 pr-2">Enable</th>
                  <th className="py-3 px-2.5">Owner · Name</th>
                  <th className="py-3 px-2">Vendor</th>
                  <th className="py-3 px-2.5">IP / Host · Ports</th>
                  <th className="py-3 px-2.5">SNMP</th>
                  <th className="py-3 px-2.5">Web / Telnet</th>
                  <th className="py-3 px-2.5">Status · ONUs</th>
                  <th className="py-3 pl-2 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-xs">
                {olts.map((device) => {
                  const isBusy = busyDeviceId === device.id;
                  const webProto = device.webProtocol || 'both';
                  const httpPort = device.httpPort || 80;
                  const httpsPort =
                    device.httpsPort || (httpPort !== 80 && httpPort !== 443 ? httpPort : 443);
                  const portParts = [
                    webProto !== 'https' ? `HTTP :${httpPort}` : null,
                    webProto !== 'http' ? `HTTPS :${httpsPort}` : null,
                    device.telnetPort && device.telnetPort !== 23
                      ? `Telnet :${device.telnetPort}`
                      : null,
                    device.mode.toUpperCase(),
                  ].filter(Boolean);
                  return (
                    <tr
                      key={device.id}
                      className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="py-3 pl-4 pr-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(device)}
                          title={device.enabled ? 'Click to disable' : 'Click to enable'}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-extrabold transition-colors ${
                            device.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-500/10 border-slate-400/40 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Power className="h-3 w-3" />
                          {device.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                      <td className="py-3 px-2.5 min-w-[120px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-bold text-slate-900 dark:text-white">{device.name}</p>
                          {(device.isDemoPreview || device.id === 'olt-demo') && (
                            <span className="rounded-md bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                              Demo
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          {device.clientOwner || '—'}
                          {device.sysName && device.sysName !== device.name
                            ? ` · ${device.sysName}`
                            : ''}
                        </p>
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-extrabold ${
                            VENDOR_BADGE_CLASSES[device.vendor]
                          }`}
                        >
                          {device.vendor}
                        </span>
                      </td>
                      <td className="py-3 px-2.5 font-mono-num max-w-[205px]">
                        <p className="font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {device.ipHost || 'Push Only'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          {portParts.join(' · ')}
                        </p>
                      </td>
                      <td className="py-3 px-2.5 font-mono-num whitespace-nowrap">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {device.snmpCommunity || 'public'} · :{device.snmpPort || 161}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {device.snmpProfile || 'v2c'}
                        </p>
                      </td>
                      <td className="py-3 px-2.5 font-mono-num whitespace-nowrap">
                        <p className="text-slate-800 dark:text-slate-200">
                          {device.webTelnetUser || '—'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {device.hasWebPassword ? 'Password Saved' : 'No Password'}
                        </p>
                      </td>
                      <td className="py-3 px-2.5 min-w-[125px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-mono-num font-bold text-sky-700 dark:text-sky-300">
                            {device.onuCount} ONUs
                          </p>
                          {(device.ponPortCount || (device.ponPorts && device.ponPorts.length > 0)) && (
                            <span className="rounded-md bg-emerald-500/12 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              {device.ponPortCount || device.ponPorts?.length} PON
                            </span>
                          )}
                        </div>
                        {device.lastError ? (
                          <p
                            title={device.lastError}
                            className="text-[11px] text-rose-600 dark:text-rose-400 truncate max-w-[165px]"
                          >
                            {device.lastError}
                          </p>
                        ) : device.lastSyncAt ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            {new Date(device.lastSyncAt).toLocaleString()}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400">Not synced yet</p>
                        )}
                      </td>
                      <td className="py-3 pl-2 pr-4 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          {device.mode !== 'push' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTestDevice(device)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300/80 dark:border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Activity className="h-3 w-3 text-emerald-600" />
                                Test
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSyncDevice(device)}
                                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 px-2 py-1 text-[11px] font-bold text-white"
                              >
                                <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} />
                                Sync
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEditOlt(device)}
                            aria-label={`Edit ${device.name}`}
                            className="rounded-lg border border-slate-300/80 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteId === device.id ? (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-400/70 bg-rose-50 dark:bg-rose-950/50 px-1.5 py-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteDevice(device)}
                                className="rounded bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-2 py-0.5 text-[10.5px] font-bold text-white"
                              >
                                {isBusy ? 'Deleting...' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(device.id)}
                              aria-label={`Delete ${device.name}`}
                              title="Delete OLT"
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300/80 dark:border-rose-800/70 px-2 py-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Push Collector & Raw JSON/HTML Import */}
      {showPushTools && (
        <section className="glass-panel rounded-2xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <KeyRound className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  LAN Collector Push Endpoint
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Secret:{' '}
                  <span className="font-mono-num font-bold">
                    {selectedPushOlt?.ingestSecretPreview ||
                      snapshot?.ingestSecretPreview ||
                      'Not generated'}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                {olts.length > 1 && (
                  <select
                    aria-label="Select OLT for Push"
                    value={selectedPushOlt?.id || ''}
                    onChange={(e) => setPushOltId(e.target.value)}
                    className="glass-input rounded-lg px-2 py-1 text-xs font-semibold"
                  >
                    {olts.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.vendor})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleRotateSecret}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Rotate Secret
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
                Import / Paste OLT Optical JSON or HTML Table
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                C-Data / HSGQ / VSOL / BDCOM প্যানেলের ONU Optical JSON বা `&lt;table&gt;...&lt;/table&gt;` পেস্ট করলে MAC অনুযায়ী MikroTik PPPoE ID-তে অটো ম্যাচ হবে।
              </p>
            </div>
            <textarea
              aria-label="Paste OLT JSON or HTML optical table"
              rows={7}
              value={rawPayloadInput}
              onChange={(e) => setRawPayloadInput(e.target.value)}
              placeholder={
                '[\n  {"ponPort": "EPON0/1", "onuId": "1", "macOrSn": "A4:2B:B0:15:01:01", "status": "Online", "onuRxDbm": -19.45, "oltRxDbm": -21.80, "distanceMeters": 420}\n]'
              }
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
        </section>
      )}
    </div>
  );
}
