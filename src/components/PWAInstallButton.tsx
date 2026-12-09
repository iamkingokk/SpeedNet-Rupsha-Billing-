import { Download, MonitorDown, Share, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'login';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const {
    canNativeInstall,
    isInstalled,
    isIOS,
    showFloatingBanner,
    dismissFloatingBanner,
    promptInstall,
  } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [installing, setInstalling] = useState(false);

  if (isInstalled) return null;

  async function handleInstallClick() {
    if (canNativeInstall) {
      setInstalling(true);
      try {
        const outcome = await promptInstall();
        if (outcome === 'unavailable') {
          setShowGuideModal(true);
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuideModal(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        disabled={installing}
        aria-label="Install SpeedNet Rupsha App Shortcut"
        title="Install as Desktop / Mobile App Shortcut"
        className={
          variant === 'login'
            ? 'glass-panel inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-white dark:hover:bg-slate-800/90 active:scale-95 transition-all whitespace-nowrap'
            : 'inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-50/85 dark:bg-emerald-950/50 px-2.5 sm:px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 active:scale-95 transition-all whitespace-nowrap shrink-0'
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className={variant === 'login' ? 'inline' : 'hidden sm:inline'}>
          {installing ? 'Installing...' : 'Install App'}
        </span>
      </button>

      {showFloatingBanner &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="region"
            aria-label="App install shortcut prompt"
            className="fixed bottom-24 lg:bottom-5 right-4 z-[90] max-w-xs rounded-2xl bg-white dark:bg-slate-900 p-3.5 shadow-2xl border border-emerald-500/35 flex items-start gap-3 no-print"
          >
            <img
              src="/icon.svg"
              alt="SpeedNet Rupsha WiFi icon"
              className="h-10 w-10 rounded-xl shrink-0 shadow-sm"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-tight">
                Install SpeedNet App
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                ব্রাউজার থেকে সরাসরি হোম স্ক্রিন বা ডেস্কটপ শর্টকাট তৈরি করুন।
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstallClick()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm hover:from-emerald-700 hover:to-teal-700"
                >
                  <Download className="h-3 w-3" />
                  Install Now
                </button>
                <button
                  type="button"
                  onClick={dismissFloatingBanner}
                  className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Later
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissFloatingBanner}
              aria-label="Close install prompt"
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>,
          document.body
        )}

      {showGuideModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 no-print"
            onClick={() => setShowGuideModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pwa-install-guide-title"
              className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-slate-200 dark:border-slate-700"
              onClick={(e) => e.stopPropagation()}
            >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/icon.svg"
                  alt="SpeedNet Rupsha icon"
                  className="h-11 w-11 rounded-2xl shadow-md"
                />
                <div>
                  <h2
                    id="pwa-install-guide-title"
                    className="text-base font-extrabold text-slate-900 dark:text-white"
                  >
                    অ্যাপ শর্টকাট ইনস্টল করুন
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Add SpeedNet Rupsha to Home Screen / Desktop
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install instructions"
                className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3 text-xs text-slate-700 dark:text-slate-300">
              {isIOS ? (
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                    <Smartphone className="h-4 w-4" />
                    <span>iPhone / iPad (Safari)</span>
                  </div>
                  <p className="leading-relaxed">
                    ১. নিচের Safari মেনু থেকে <Share className="inline h-3.5 w-3.5 mx-0.5 text-emerald-600" />{' '}
                    <strong>Share</strong> আইকনে ট্যাপ করুন।
                  </p>
                  <p className="leading-relaxed">
                    ২. স্ক্রল করে <strong>&ldquo;Add to Home Screen&rdquo;</strong> সিলেক্ট করে{' '}
                    <strong>Add</strong> চাপুন।
                  </p>
                </div>
              ) : (
                <>
                  <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 p-4 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                      <Smartphone className="h-4 w-4" />
                      <span>Android Chrome / Edge</span>
                    </div>
                    <p className="leading-relaxed">
                      ব্রাউজারের ডানদিকে উপরের <strong>⋮ (Menu)</strong> বাটনে ক্লিক করে{' '}
                      <strong>&ldquo;Install app&rdquo;</strong> অথবা{' '}
                      <strong>&ldquo;Add to Home screen&rdquo;</strong> চাপুন।
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-white/60 dark:bg-slate-900/50 p-4 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                      <MonitorDown className="h-4 w-4 text-emerald-600" />
                      <span>PC / Laptop (Chrome বা Edge)</span>
                    </div>
                    <p className="leading-relaxed">
                      অ্যাড্রেস বারের ডানদিকের <strong>Install App</strong> আইকন অথবা ব্রাউজার মেনু →{' '}
                      <strong>Cast, save, and share → Install page as app</strong> /{' '}
                      <strong>Create shortcut</strong> ক্লিক করুন।
                    </p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 w-full rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-emerald-600/20"
            >
              বুঝেছি
            </button>
          </div>
        </div>,
          document.body
        )}
    </>
  );
}
