import { Banknote, CheckCircle2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Customer, PaymentMethod, PaymentReceipt } from '../types/portal';
import { addDaysToISO, formatLongDate, formatTaka, getReminderBillAmount } from '../utils/billing';

interface QuickPaymentModalProps {
  customer: Customer | null;
  referenceDate: string;
  onClose: () => void;
  onSubmitPayment: (payload: {
    customerId: string;
    custId: string;
    amount: number;
    paymentDate: string;
    extendDays: number;
    method: PaymentMethod;
  }) => Promise<PaymentReceipt>;
  onPaymentSuccess: (receipt: PaymentReceipt) => void;
}

const VALIDITY_OPTIONS = [
  { label: '1 Month (+30 Days / ৩০ দিন)', days: 30 },
  { label: '2 Months (+60 Days / ৬০ দিন)', days: 60 },
  { label: '3 Months (+90 Days / ৯০ দিন)', days: 90 },
  { label: '6 Months (+180 Days / ১৮০ দিন)', days: 180 },
  { label: '1 Year (+365 Days / ৩৬৫ দিন)', days: 365 },
];

export function QuickPaymentModal({
  customer,
  referenceDate,
  onClose,
  onSubmitPayment,
  onPaymentSuccess,
}: QuickPaymentModalProps) {
  const [paymentDate, setPaymentDate] = useState(referenceDate);
  const [amount, setAmount] = useState('');
  const [extendDays, setExtendDays] = useState(30);
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (customer) {
      setPaymentDate(referenceDate);
      setAmount(String(getReminderBillAmount(customer)));
      setExtendDays(30);
      setMethod('Cash');
      setError(null);
    }
  }, [customer, referenceDate]);

  if (!customer) return null;

  const calculatedNewExp = addDaysToISO(paymentDate, extendDays);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Please enter a valid payment amount.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const receipt = await onSubmitPayment({
        customerId: customer.id,
        custId: customer.custId,
        amount: numAmount,
        paymentDate,
        extendDays,
        method,
      });
      onClose();
      onPaymentSuccess(receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to receive payment.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-pay-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="glass-panel w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-700/70">
          <div className="flex items-center gap-2.5">
            <Banknote className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 id="quick-pay-title" className="text-base font-bold text-slate-900 dark:text-white">
                Receive Money / পেমেন্ট গ্রহণ
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {customer.name} · ID: {customer.custId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receive payment dialog"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-900/[0.03] dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800 p-3 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400">Package</span>
              <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {customer.packageName}
              </p>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">Current Balance</span>
              <p className="font-mono-num font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                {customer.balance < 0 ? `Due ${formatTaka(Math.abs(customer.balance))}` : formatTaka(customer.balance)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="quick-pay-date"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Payment Date
              </label>
              <input
                id="quick-pay-date"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
              />
            </div>

            <div>
              <label
                htmlFor="quick-pay-method"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Method
              </label>
              <select
                id="quick-pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="bKash">bKash</option>
                <option value="Nagad">Nagad</option>
                <option value="Bank">Bank</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="quick-pay-amount"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Paid Amount / পরিশোধিত টাকা (৳)
            </label>
            <input
              id="quick-pay-amount"
              type="number"
              min={1}
              step={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num font-semibold"
            />
          </div>

          <div>
            <label
              htmlFor="quick-pay-validity"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Extend Validity / মেয়াদ বৃদ্ধি
            </label>
            <select
              id="quick-pay-validity"
              value={extendDays}
              onChange={(e) => setExtendDays(Number(e.target.value))}
              className="glass-input w-full rounded-xl px-3 py-2.5 text-sm"
            >
              {VALIDITY_OPTIONS.map((opt) => (
                <option key={opt.days} value={opt.days}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-2.5 text-xs">
            <span className="text-slate-700 dark:text-slate-300 font-medium">
              New Expiry (নতুন মেয়াদ):
            </span>
            <span className="font-semibold text-emerald-700 dark:text-emerald-300">
              {formatLongDate(calculatedNewExp)}
            </span>
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors"
          >
            <CheckCircle2 className="h-4 w-4" />
            {submitting ? 'Processing...' : 'Confirm & Generate Invoice'}
          </button>
        </form>
      </div>
    </div>
  );
}
