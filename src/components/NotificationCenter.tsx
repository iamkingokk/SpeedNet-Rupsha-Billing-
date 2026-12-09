import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  Radio,
  Send,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Customer, VsolOnuRecord } from '../types/portal';
import {
  buildActiveNetworkAlertsList,
  type NetworkNotificationEvent,
  type NetworkNotificationPrefs,
} from '../utils/networkNotifications';
import {
  getOsNotificationSupport,
  playAlertChime,
  requestOsNotificationPermission,
  showOsNotification,
  type OsNotificationPermission,
} from '../utils/osNotifications';

interface NotificationCenterProps {
  prefs: NetworkNotificationPrefs;
  onUpdatePrefs: (next: NetworkNotificationPrefs) => void;
  events: NetworkNotificationEvent[];
  unreadCount: number;
  onMarkAllRead: () => void;
  onClearEvents: () => void;
  onAddLocalEvent: (event: NetworkNotificationEvent) => void;
  oltOnus: VsolOnuRecord[];
  customers: Customer[];
  onOpenOltDashboard?: () => void;
}

const THRESHOLD_OPTIONS = [-25, -26, -27, -28];

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function NotificationCenter({
  prefs,
  onUpdatePrefs,
  events,
  unreadCount,
  onMarkAllRead,
  onClearEvents,
  onAddLocalEvent,
  oltOnus,
  customers,
  onOpenOltDashboard,
}: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'events' | 'active'>('events');
  const [permission, setPermission] = useState<OsNotificationPermission>(
    () => getOsNotificationSupport().permission
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testCounter, setTestCounter] = useState(0);

  const support = useMemo(() => getOsNotificationSupport(), [permission, open]);

  const activeAlerts = useMemo(
    () =>
      buildActiveNetworkAlertsList({
        oltOnus,
        customers,
        highLossThresholdDbm: prefs.highLossThresholdDbm,
        includeWeakDb: prefs.includeWeakDb,
      }),
    [customers, oltOnus, prefs.highLossThresholdDbm, prefs.includeWeakDb]
  );

  const isOsActive = prefs.enabled && permission === 'granted';

  async function handleToggleMaster() {
    setStatusMsg(null);
    if (prefs.enabled) {
      onUpdatePrefs({ ...prefs, enabled: false });
      setStatusMsg('লাইভ নোটিফিকেশন বন্ধ করা হয়েছে।');
      return;
    }

    const currentSupport = getOsNotificationSupport();
    if (currentSupport.needsInstallForIOS) {
      setStatusMsg(
        'iPhone-এ নোটিফিকেশন চালু করতে প্রথমে Safari → Share → Add to Home Screen দিয়ে অ্যাপ ইনস্টল করে খুলুন।'
      );
      return;
    }
    if (!currentSupport.supported) {
      setStatusMsg('এই ব্রাউজারে OS Notification সাপোর্ট নেই (Chrome/Edge ব্যবহার করুন)।');
      return;
    }

    const res = await requestOsNotificationPermission();
    setPermission(res);

    if (res === 'granted') {
      const nextPrefs = { ...prefs, enabled: true };
      onUpdatePrefs(nextPrefs);
      setStatusMsg('Windows ও Mobile নোটিফিকেশন সফলভাবে চালু হয়েছে!');
      const welcomeEvent: NetworkNotificationEvent = {
        id: `system::enabled::${Date.now()}`,
        type: 'connection_online',
        severity: 'success',
        title: 'SpeedNet Rupsha Alerts Active',
        body: 'কার কানেকশন বন্ধ হচ্ছে, কে অনলাইন হচ্ছে এবং কার dB হাই হচ্ছে — সাথে সাথে নোটিফিকেশন পাবেন।',
        customerName: 'SpeedNet Alert System',
        statusLabel: 'Alerts Enabled',
        timestamp: new Date().toISOString(),
      };
      await showOsNotification(welcomeEvent);
      if (nextPrefs.soundEnabled) playAlertChime('success');
    } else if (res === 'denied') {
      setStatusMsg(
        'ব্রাউজারে নোটিফিকেশন ব্লক করা আছে। অ্যাড্রেস বারের Lock/Settings আইকন → Notifications → Allow দিন।'
      );
    } else {
      setStatusMsg('নোটিফিকেশন পারমিশন Allow না করলে Windows/Mobile পপ-আপ আসবে না।');
    }
  }

  async function handleSendTestNotification() {
    setStatusMsg(null);
    let perm = getOsNotificationSupport().permission;
    if (perm === 'default') {
      perm = await requestOsNotificationPermission();
      setPermission(perm);
    }
    if (perm !== 'granted') {
      setStatusMsg(
        perm === 'denied'
          ? 'ব্রাউজারে Notification Blocked আছে — Settings থেকে Allow দিন।'
          : 'আগে Enable Notifications বাটনে ক্লিক করে Allow দিন।'
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const samples: NetworkNotificationEvent[] = [
      {
        id: `test::down::${Date.now()}`,
        type: 'connection_down',
        severity: 'critical',
        title: 'Connection Down — Abu Bakkar',
        body: 'bakkar15000@sp · EPON0/1 · TJ-01 · LOS / Fiber Down · -31.40 dBm',
        customerName: 'Abu Bakkar',
        pppoeUsername: 'bakkar15000@sp',
        ponPort: 'EPON0/1',
        tjLabel: 'TJ-01',
        onuRxDbm: -31.4,
        statusLabel: 'LOS / Fiber Down',
        timestamp: nowIso,
      },
      {
        id: `test::db::${Date.now()}`,
        type: 'db_high',
        severity: 'critical',
        title: 'High dB Alert — Abu Bakkar',
        body: 'bakkar15000@sp · EPON0/1 · TJ-01 · ONU Rx: -29.20 dBm (High dB Loss)',
        customerName: 'Abu Bakkar',
        pppoeUsername: 'bakkar15000@sp',
        ponPort: 'EPON0/1',
        tjLabel: 'TJ-01',
        onuRxDbm: -29.2,
        statusLabel: '-29.20 dBm',
        timestamp: nowIso,
      },
      {
        id: `test::online::${Date.now()}`,
        type: 'connection_online',
        severity: 'success',
        title: 'Back Online — Abu Bakkar',
        body: 'bakkar15000@sp · EPON0/1 · TJ-01 · ONU Online · -19.45 dBm',
        customerName: 'Abu Bakkar',
        pppoeUsername: 'bakkar15000@sp',
        ponPort: 'EPON0/1',
        tjLabel: 'TJ-01',
        onuRxDbm: -19.45,
        statusLabel: 'Online',
        timestamp: nowIso,
      },
    ];

    const sample = samples[testCounter % samples.length];
    setTestCounter((c) => c + 1);
    if (!prefs.enabled) {
      onUpdatePrefs({ ...prefs, enabled: true });
    }
    onAddLocalEvent(sample);
    const sent = await showOsNotification(sample);
    if (prefs.soundEnabled) playAlertChime(sample.severity);
    setStatusMsg(
      sent
        ? `টেস্ট নোটিফিকেশন পাঠানো হয়েছে (${sample.title}) — আপনার Windows/Mobile নোটিফিকেশন চেক করুন!`
        : 'নোটিফিকেশন ডেলিভার করা যায়নি — ব্রাউজার/Windows Do Not Disturb (Focus Assist) চেক করুন।'
    );
  }

  return (
    <>
      {/* Header Bell Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setPermission(getOsNotificationSupport().permission);
          setOpen(true);
        }}
        aria-label="Live Notifications & Alert Settings"
        title={
          isOsActive
            ? 'Live Windows & Mobile Notifications ON'
            : 'Enable Windows & Mobile Live Notifications'
        }
        className={`relative flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 shadow-xs active:scale-95 transition-all shrink-0 ${
          isOsActive
            ? 'border-emerald-500/40 bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
            : 'border-white/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-800/75 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
        }`}
      >
        {isOsActive ? (
          <BellRing className="h-4 w-4 shrink-0" />
        ) : (
          <Bell className="h-4 w-4 shrink-0" />
        )}
        <span className="hidden xl:inline text-xs font-bold whitespace-nowrap">
          {isOsActive ? 'Alerts ON' : 'Alerts'}
        </span>

        {isOsActive && unreadCount === 0 && (
          <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
        )}

        {(unreadCount > 0 || activeAlerts.length > 0) && (
          <span
            className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full font-mono-num text-[10px] font-extrabold text-white flex items-center justify-center shadow-sm ${
              unreadCount > 0 ? 'bg-rose-600' : 'bg-amber-500'
            }`}
          >
            {unreadCount > 0
              ? unreadCount > 99
                ? '99+'
                : unreadCount
              : activeAlerts.length > 99
                ? '99+'
                : activeAlerts.length}
          </span>
        )}
      </button>

      {/* Slide-Over Notification Center Modal — portaled to document.body so glass-header backdrop-filter never clips fixed positioning */}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex justify-end bg-slate-950/55 backdrop-blur-xs no-print"
            onClick={() => setOpen(false)}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live Network Notifications"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
          >
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    isOsActive
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isOsActive ? <BellRing className="h-4.5 w-4.5" /> : <Bell className="h-4.5 w-4.5" />}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    Live Alerts (Windows &amp; Mobile)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    কানেকশন বন্ধ · অনলাইন · হাই dB নোটিফিকেশন
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications panel"
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Master OS Notification Switch Card */}
              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  isOsActive
                    ? 'border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      OS Push Notifications
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {isOsActive
                        ? 'চালু আছে — Windows ও Mobile-এ লাইভ নোটিফিকেশন উঠবে'
                        : permission === 'denied'
                          ? 'ব্রাউজারে Blocked আছে — Settings থেকে Allow দিন'
                          : support.needsInstallForIOS
                            ? 'iPhone-এ প্রথমে Home Screen-এ Install করুন'
                            : 'বন্ধ আছে — চালু করতে নিচের বাটনে ক্লিক করুন'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleMaster()}
                    className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-extrabold transition-all shadow-xs ${
                      isOsActive
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {isOsActive ? 'Turn Off' : 'Enable ON'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleSendTestNotification()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-blue-500"
                  >
                    <Send className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                    Test Notification
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, soundEnabled: !prefs.soundEnabled })}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-bold ${
                      prefs.soundEnabled
                        ? 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500'
                    }`}
                  >
                    {prefs.soundEnabled ? (
                      <Volume2 className="h-3 w-3" />
                    ) : (
                      <VolumeX className="h-3 w-3" />
                    )}
                    Sound {prefs.soundEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {statusMsg && (
                  <p className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 px-3 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {statusMsg}
                  </p>
                )}
              </div>

              {/* Individual Event Toggles */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2.5">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  কোন ইভেন্টে নোটিফিকেশন উঠবে
                </p>

                <label className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <WifiOff className="h-4 w-4 text-rose-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Connection Down / Offline
                      </p>
                      <p className="text-[10.5px] text-slate-500 truncate">
                        কার কানেকশন বন্ধ হচ্ছে (LOS · DyingGasp · PPPoE Off)
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.notifyConnectionDown}
                    onChange={(e) =>
                      onUpdatePrefs({ ...prefs, notifyConnectionDown: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-600 rounded"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Wifi className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        User Back Online
                      </p>
                      <p className="text-[10.5px] text-slate-500 truncate">
                        কে অনলাইন হচ্ছে (ONU Online · PPPoE Connected)
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.notifyConnectionOnline}
                    onChange={(e) =>
                      onUpdatePrefs({ ...prefs, notifyConnectionOnline: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-600 rounded"
                  />
                </label>

                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 space-y-2">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          High / Critical Optical dB
                        </p>
                        <p className="text-[10.5px] text-slate-500 truncate">
                          কার dB হাই হচ্ছে (&gt; -8 dBm বা ≤ {prefs.highLossThresholdDbm} dBm)
                        </p>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.notifyHighDb}
                      onChange={(e) =>
                        onUpdatePrefs({ ...prefs, notifyHighDb: e.target.checked })
                      }
                      className="h-4 w-4 accent-emerald-600 rounded"
                    />
                  </label>

                  {prefs.notifyHighDb && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] font-bold text-slate-500">Alert at:</span>
                        {THRESHOLD_OPTIONS.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => onUpdatePrefs({ ...prefs, highLossThresholdDbm: t })}
                            className={`rounded-md px-1.5 py-0.5 font-mono-num text-[10px] font-bold ${
                              prefs.highLossThresholdDbm === t
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {t} dBm
                          </button>
                        ))}
                      </div>
                      <label className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefs.includeWeakDb}
                          onChange={(e) =>
                            onUpdatePrefs({ ...prefs, includeWeakDb: e.target.checked })
                          }
                          className="h-3.5 w-3.5 accent-amber-500 rounded"
                        />
                        Weak (-25)
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {/* Feed Tabs */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    <button
                      type="button"
                      onClick={() => setActiveTab('events')}
                      className={`rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                        activeTab === 'events'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Live Log ({events.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('active')}
                      className={`rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                        activeTab === 'active'
                          ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Active Issues ({activeAlerts.length})
                    </button>
                  </div>

                  {activeTab === 'events' && events.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={onMarkAllRead}
                          title="Mark all as read"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          Read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onClearEvents}
                        title="Clear notification log"
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Event Cards */}
                <div className="space-y-2">
                  {(activeTab === 'events' ? events : activeAlerts).length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center">
                      <BellOff className="h-6 w-6 mx-auto text-slate-400 mb-2" />
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        {activeTab === 'events'
                          ? 'কোনো নতুন লাইভ ইভেন্ট এখনো আসেনি'
                          : 'এই মুহূর্তে কোনো ক্রিটিক্যাল/অফলাইন এলার্ট নেই'}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {activeTab === 'events'
                          ? 'উপরের Test Notification বাটনে ক্লিক করে Windows/Mobile পপ-আপ পরীক্ষা করতে পারেন।'
                          : 'সব ONU সিগন্যাল ও কানেকশন স্বাভাবিক রয়েছে।'}
                      </p>
                    </div>
                  ) : (
                    (activeTab === 'events' ? events : activeAlerts).map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-2xl border p-3 transition-colors ${
                          item.type === 'connection_down'
                            ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/55 dark:bg-rose-950/20'
                            : item.type === 'db_high'
                              ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/55 dark:bg-amber-950/20'
                              : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/20'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                                item.type === 'connection_down'
                                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                  : item.type === 'db_high'
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {item.type === 'connection_down' ? (
                                <WifiOff className="h-3.5 w-3.5" />
                              ) : item.type === 'db_high' ? (
                                <Activity className="h-3.5 w-3.5" />
                              ) : (
                                <Wifi className="h-3.5 w-3.5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                {item.customerName}
                              </p>
                              {item.pppoeUsername && (
                                <p className="font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-400 truncate">
                                  {item.pppoeUsername}
                                </p>
                              )}
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                                {item.ponPort ? `${item.ponPort}` : ''}
                                {item.tjLabel ? ` · ${item.tjLabel}` : ''}
                                {item.ponPort || item.tjLabel ? ' · ' : ''}
                                <strong>{item.statusLabel}</strong>
                              </p>
                            </div>
                          </div>
                          <span className="font-mono-num text-[10px] font-semibold text-slate-400 shrink-0 whitespace-nowrap">
                            {formatRelativeTime(item.timestamp)}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            {onOpenOltDashboard && (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenOltDashboard();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 text-xs font-bold text-white shadow-sm"
                >
                  <Radio className="h-4 w-4" />
                  Open OLT Dashboard
                </button>
              </div>
            )}
          </div>
        </div>,
          document.body
        )}
    </>
  );
}
