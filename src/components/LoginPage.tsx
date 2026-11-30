import { Eye, EyeOff, KeyRound, Moon, Phone, ShieldCheck, Sun, User, Wifi } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, setAuthToken } from '../api/client';
import type { EmployeePublic } from '../types/portal';
import { fromBengaliDigits, HELPLINE_NUMBER, normalizeBdMobile } from '../utils/billing';

interface LoginPageProps {
  needsSetup: boolean;
  adminMobileHint: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  onAuthSuccess: (employee: EmployeePublic) => void;
}

export function LoginPage({
  needsSetup,
  adminMobileHint,
  darkMode,
  onToggleTheme,
  onAuthSuccess,
}: LoginPageProps) {
  const [name, setName] = useState('আব্দুল কাদের (Admin)');
  const [mobile, setMobile] = useState(adminMobileHint || '01986068012');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (adminMobileHint) {
      setMobile(adminMobileHint);
    }
  }, [adminMobileHint]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanedMobile = normalizeBdMobile(mobile);
    const cleanedPin = fromBengaliDigits(pin).trim();

    if (cleanedMobile.length < 10) {
      setError('সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন (যেমন: 01986068012)।');
      return;
    }
    if (needsSetup && cleanedPin.length < 4) {
      setError('কমপক্ষে ৪ সংখ্যার পিন (PIN) সেট করুন।');
      return;
    }
    if (!cleanedPin) {
      setError('আপনার কর্মচারী পিন (PIN) দিন।');
      return;
    }

    setSubmitting(true);
    try {
      const result = needsSetup
        ? await api.setupAdmin({ name: name.trim(), mobile: cleanedMobile, pin: cleanedPin })
        : await api.login({ mobile: cleanedMobile, pin: cleanedPin });

      setAuthToken(result.token);
      onAuthSuccess(result.employee);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'লগইন সফল হয়নি। মোবাইল নম্বর ও পিন যাচাই করুন।');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="portal-canvas min-h-screen flex flex-col justify-between p-4 sm:p-6">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-600/30">
            <Wifi className="h-5 w-5" />
          </div>
          <div>
            <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white block leading-tight">
              SpeedNet Rupsha
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              স্পিডনেট রূপসা বিলিং পোর্টাল
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="glass-panel flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 dark:text-amber-300 hover:scale-[1.03] transition-transform"
        >
          {darkMode ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
      </div>

      <main className="flex-1 flex items-center justify-center py-8">
        <div className="glass-panel w-full max-w-md rounded-3xl p-6 sm:p-8 shadow-xl">
          <div className="mb-6">
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
              {needsSetup ? 'First-Time Admin Setup · প্রথমবার সেটআপ' : 'Employee Portal Sign In · কর্মচারী লগইন'}
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {needsSetup ? 'Create Admin Access' : 'Sign in with Mobile'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              {needsSetup
                ? 'প্রথমবার প্রবেশের জন্য নিচে আপনার মোবাইল নম্বর দিয়ে পছন্দমতো ৪+ সংখ্যার একটি পিন (PIN) সেট করুন এবং সরাসরি ড্যাশবোর্ডে প্রবেশ করুন।'
                : 'আপনার রেজিস্টার্ড কর্মচারী মোবাইল নম্বর ও পিন দিয়ে বিলিং ড্যাশবোর্ডে প্রবেশ করুন।'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {needsSetup && (
              <div>
                <label
                  htmlFor="setup-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Admin Name (অ্যাডমিনের নাম)
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="setup-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white"
                    placeholder="আব্দুল কাদের (Admin)"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="login-mobile"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Employee Mobile Number (মোবাইল নম্বর)
              </label>
              <div className="relative">
                <Phone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="login-mobile"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  required
                  className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm font-mono-num text-slate-900 dark:text-white"
                  placeholder="01986068012"
                />
              </div>
              {!needsSetup && adminMobileHint && (
                <button
                  type="button"
                  onClick={() => setMobile(adminMobileHint)}
                  className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                >
                  Use Admin Mobile: <span className="font-mono-num">{adminMobileHint}</span>
                </button>
              )}
            </div>

            <div>
              <label
                htmlFor="login-pin"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {needsSetup ? 'Set Admin PIN (নতুন পিন সেট করুন)' : 'Employee PIN (পিন কোড)'}
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="login-pin"
                  type={showPin ? 'text' : 'password'}
                  autoFocus
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  required
                  minLength={needsSetup ? 4 : 1}
                  className="glass-input w-full rounded-xl pl-10 pr-11 py-2.5 text-sm font-mono-num text-slate-900 dark:text-white"
                  placeholder={needsSetup ? 'Set 4+ digit PIN (e.g. 1234)' : 'Enter your PIN'}
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                >
                  {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-60 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-600/25 transition-all active:scale-[0.98]"
            >
              <ShieldCheck className="h-4 w-4" />
              {submitting
                ? 'Please wait...'
                : needsSetup
                  ? 'Save Admin PIN & Enter Portal'
                  : 'Login to Billing Portal'}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Role-based section access</span>
            <span className="font-mono-num">Helpline: {HELPLINE_NUMBER}</span>
          </div>
        </div>
      </main>

      <footer className="text-center text-xs text-slate-500 dark:text-slate-500">
        SpeedNet Rupsha · Broadband Billing & Customer Desk
      </footer>
    </div>
  );
}
