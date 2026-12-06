import {
  Banknote,
  CheckCircle2,
  Eye,
  FileText,
  MessageCircle,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Customer, PaymentMethod, PaymentReceipt } from '../types/portal';
import {
  addDaysToISO,
  buildPaymentConfirmationMessage,
  formatDDMMYYYY,
  formatLongDate,
  formatTaka,
  getCustomerDueAmount,
  getReminderBillAmount,
} from '../utils/billing';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface AccountsViewProps {
  customers: Customer[];
  receipts: PaymentReceipt[];
  referenceDate: string;
  onSubmitPayment: (payload: {
    customerId: string;
    custId: string;
    amount: number;
    paymentDate: string;
    extendDays: number;
    method: PaymentMethod;
  }) => Promise<PaymentReceipt>;
  onOpenInvoice: (receipt: PaymentReceipt) => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

const VALIDITY_OPTIONS = [
  { label: '1 Month (+30 Days / ৩০ দিন)', days: 30 },
  { label: '2 Months (+60 Days / ৬০ দিন)', days: 60 },
  { label: '3 Months (+90 Days / ৯০ দিন)', days: 90 },
  { label: '6 Months (+180 Days / ১৮০ দিন)', days: 180 },
  { label: '1 Year (+365 Days / ৩৬৫ দিন)', days: 365 },
];

export function AccountsView({
  customers,
  receipts,
  referenceDate,
  onSubmitPayment,
  onOpenInvoice,
  onOpenWhatsApp,
}: AccountsViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [paymentDate, setPaymentDate] = useState(referenceDate);
  const [paidAmount, setPaidAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [extendDays, setExtendDays] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchingCustomers = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return customers.slice(0, 8);
    return customers
      .filter(
        (c) =>
          c.custId.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.mobile.toLowerCase().includes(q)
      )
      .slice(0, 10);
  }, [customers, searchInput]);

  const computedNewExp = selectedCustomer ? addDaysToISO(paymentDate, extendDays) : null;

  function handleSelectCustomer(c: Customer) {
    setSelectedCustomer(c);
    setSearchInput(`${c.custId} — ${c.name}`);
    setPaidAmount(String(getReminderBillAmount(c)));
    setDropdownOpen(false);
    setError(null);
  }

  function handleClearCustomer() {
    setSelectedCustomer(null);
    setSearchInput('');
    setPaidAmount('');
    setError(null);
  }

  async function handleConfirmPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer) {
      setError('অনুগ্রহ করে প্রথমে একজন গ্রাহক সিলেক্ট করুন।');
      return;
    }
    const numAmount = Number(paidAmount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('সঠিক টাকার পরিমাণ লিখুন।');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const receipt = await onSubmitPayment({
        customerId: selectedCustomer.id,
        custId: selectedCustomer.custId,
        amount: numAmount,
        paymentDate,
        extendDays,
        method,
      });
      handleClearCustomer();
      onOpenInvoice(receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleWhatsAppReceipt(receipt: PaymentReceipt) {
    const msg = buildPaymentConfirmationMessage({
      name: receipt.customerName,
      custId: receipt.custId,
      amount: receipt.amount,
      newExpDate: receipt.newExpDate,
    });
    onOpenWhatsApp({
      title: `Payment Confirmation — ${receipt.customerName}`,
      subtitle: `Invoice: ${receipt.invoiceNo} · ID: ${receipt.custId} · Mobile: ${receipt.customerMobile}`,
      recipientMobile: receipt.customerMobile,
      message: msg,
      invoiceReceipt: receipt,
    });
  }

  return (
    <div className="space-y-6">
      {/* Top Banner matching screenshot 1 */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Wallet className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
              Accounts Desk (পেমেন্ট গ্রহণ ও ইনভয়েস রিসিট)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              গ্রাহক খুঁজুন, পূর্ববর্তী বকেয়া ও বর্তমান বিলের মোট হিসাব দেখুন, পেমেন্ট তারিখ নির্ধারণ করুন এবং ইনভয়েস জেনারেট করুন।
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
          <CheckCircle2 className="h-4 w-4" />
          Authorized to Receive
        </div>
      </section>

      {/* Main 2-column Desk matching screenshot 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Card: Receive Payment Form */}
        <section className="glass-panel lg:col-span-5 rounded-2xl p-5 sm:p-6">
          <div className="flex items-center gap-2.5 mb-1">
            <Banknote className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Receive Payment / পেমেন্ট গ্রহণ
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 pb-4 mb-4 border-b border-slate-200/70 dark:border-slate-800">
            Search by Customer ID or Name
          </p>

          <form onSubmit={handleConfirmPayment} className="space-y-4">
            {/* Search Customer */}
            <div className="relative">
              <label
                htmlFor="accounts-search-customer"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Search Customer (গ্রাহক খুঁজুন)
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="accounts-search-customer"
                  type="text"
                  value={searchInput}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    setSelectedCustomer(null);
                    setDropdownOpen(true);
                  }}
                  placeholder="Type ID (e.g. 15011) or Name..."
                  className="glass-input w-full rounded-xl pl-9 pr-9 py-2.5 text-sm text-slate-900 dark:text-white"
                  autoComplete="off"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={handleClearCustomer}
                    aria-label="Clear selected customer"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {dropdownOpen && !selectedCustomer && (
                <div className="absolute z-20 mt-1.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800">
                  {matchingCustomers.length === 0 ? (
                    <p className="p-3 text-xs text-slate-500 dark:text-slate-400">
                      No matching customers found.
                    </p>
                  ) : (
                    matchingCustomers.map((c) => {
                      const due = getCustomerDueAmount(c);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectCustomer(c)}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-500/10 transition-colors flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {c.name}
                            </p>
                            <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                              ID: {c.custId} · {c.mobile} · {c.packageName}
                            </p>
                          </div>
                          <span
                            className={`font-mono-num text-xs font-bold shrink-0 ${
                              due > 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {due > 0 ? `Due ৳${due}` : `৳${c.netBill}`}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Selected customer quick ledger summary */}
            {selectedCustomer && (
              <div className="rounded-xl bg-slate-900/[0.03] dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Package / Mobile</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono-num">
                    {selectedCustomer.packageName} · {selectedCustomer.mobile}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Current Expiry</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {formatLongDate(selectedCustomer.expDate)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Monthly Bill / Due</span>
                  <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">
                    {formatTaka(selectedCustomer.netBill)} / Due {formatTaka(getCustomerDueAmount(selectedCustomer))}
                  </span>
                </div>
              </div>
            )}

            {/* Payment Date */}
            <div>
              <label
                htmlFor="accounts-payment-date"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Payment Date (পেমেন্ট প্রদানের তারিখ)
              </label>
              <input
                id="accounts-payment-date"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num text-slate-900 dark:text-white"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                বিকাশে ২ দিন আগে দিলে সেই তারিখ সিলেক্ট করুন; নতুন মেয়াদ এই তারিখ থেকে হিসাব হবে।
              </p>
            </div>

            {/* Paid Amount & Method */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="accounts-paid-amount"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Paid Amount / পরিশোধিত টাকা (৳)
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                    ৳
                  </span>
                  <input
                    id="accounts-paid-amount"
                    type="number"
                    min={1}
                    step={1}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    required
                    placeholder="525"
                    className="glass-input w-full rounded-xl pl-8 pr-3.5 py-2.5 text-sm font-mono-num font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="accounts-method"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Method
                </label>
                <select
                  id="accounts-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className="glass-input w-full rounded-xl px-3 py-2.5 text-sm text-slate-900 dark:text-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="bKash">bKash</option>
                  <option value="Nagad">Nagad</option>
                  <option value="Bank">Bank</option>
                </select>
              </div>
            </div>

            {/* Extend Validity */}
            <div>
              <label
                htmlFor="accounts-validity"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Extend Validity / মেয়াদ বৃদ্ধি
              </label>
              <select
                id="accounts-validity"
                value={extendDays}
                onChange={(e) => setExtendDays(Number(e.target.value))}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              >
                {VALIDITY_OPTIONS.map((opt) => (
                  <option key={opt.days} value={opt.days}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Calculated New Expiry strip */}
            <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                New Expiry (নতুন মেয়াদ):
              </span>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                {computedNewExp ? formatLongDate(computedNewExp) : 'Select customer'}
              </span>
            </div>

            {error && (
              <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-3 text-xs sm:text-[13px] font-bold text-white shadow-sm transition-colors whitespace-nowrap"
            >
              <FileText className="h-4 w-4 shrink-0" />
              {submitting ? 'Generating Invoice...' : 'Confirm & Generate Invoice (পেমেন্ট নিশ্চিত)'}
            </button>
          </form>
        </section>

        {/* Right Card: Payment Receipts Log */}
        <section className="glass-panel lg:col-span-7 rounded-2xl overflow-hidden">
          <div className="px-5 py-5 border-b border-slate-200/70 dark:border-slate-800">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Payment Receipts Log (গৃহীত পেমেন্ট হিস্ট্রি)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              সকল সফল রিসিট ও ট্রানজেকশনের তালিকা (তারিখ: DD-MM-YYYY)
            </p>
          </div>

          {/* Mobile App Receipt Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {receipts.length === 0 ? (
              <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No payment receipts recorded yet.
              </p>
            ) : (
              receipts.map((r) => (
                <div key={r.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                        {r.customerName}
                      </p>
                      <p className="font-mono-num text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                        {r.invoiceNo} · ID: {r.custId}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                        {formatTaka(r.amount)}
                      </p>
                      <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDDMMYYYY(r.paymentDate)} · {r.method}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(r)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 text-xs font-bold text-sky-700 dark:text-sky-300 active:scale-95 transition-transform"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(r)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white shadow-xs active:scale-95 transition-transform"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      PDF Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWhatsAppReceipt(r)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white shadow-xs active:scale-95 transition-transform"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-slate-800 text-[11px] font-bold tracking-wide text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                  <th className="py-3 px-4">INVOICE NO</th>
                  <th className="py-3 px-4">PAYMENT DATE</th>
                  <th className="py-3 px-4">CUST ID & NAME</th>
                  <th className="py-3 px-4 text-right">AMOUNT</th>
                  <th className="py-3 px-4">METHOD</th>
                  <th className="py-3 px-4 text-right">RECEIPT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-sm">
                {receipts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      No payment receipts recorded yet.
                    </td>
                  </tr>
                ) : (
                  receipts.map((r) => (
                    <tr
                      key={r.id}
                      className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {r.invoiceNo}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatDDMMYYYY(r.paymentDate)}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-slate-900 dark:text-white leading-tight">
                          {r.customerName}
                        </p>
                        <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                          {r.custId}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-extrabold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatTaka(r.amount)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {r.method}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenInvoice(r)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-xs font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Invoice
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenInvoice(r)}
                            aria-label={`Preview and download PDF invoice ${r.invoiceNo}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => handleWhatsAppReceipt(r)}
                            aria-label={`Send payment confirmation via WhatsApp to ${r.customerName}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 transition-colors"
                          >
                            <MessageCircle className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
