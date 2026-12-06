import {
  CalendarCheck,
  Eye,
  FileText,
  MessageCircle,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Customer, PaymentReceipt } from '../types/portal';
import {
  buildPaymentConfirmationMessage,
  calculatePaidMetrics,
  formatLongDate,
  formatTaka,
  getNewConnectionRemainingDays,
  getPaymentAgoLabel,
  isCustomerPaid,
  isNewConnectionCustomer,
  NEW_CONNECTION_TAG_LABEL,
  toBengaliDigits,
} from '../utils/billing';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface PaidCustomersViewProps {
  customers: Customer[];
  receipts: PaymentReceipt[];
  referenceDate: string;
  onRefresh: () => void;
  onOpenInvoice: (receipt: PaymentReceipt) => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

export function PaidCustomersView({
  customers,
  receipts,
  referenceDate,
  onRefresh,
  onOpenInvoice,
  onOpenWhatsApp,
}: PaidCustomersViewProps) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'paid' | 'history'>('paid');

  const paidMetrics = useMemo(
    () => calculatePaidMetrics(customers, receipts, referenceDate),
    [customers, receipts, referenceDate]
  );

  const receiptsByCustId = useMemo(() => {
    const map = new Map<string, PaymentReceipt>();
    for (const r of receipts) {
      if (!map.has(r.custId)) {
        map.set(r.custId, r);
      }
    }
    return map;
  }, [receipts]);

  const paidCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => isCustomerPaid(c, referenceDate))
      .filter((c) => {
        if (!q) return true;
        const inv = c.lastInvoiceNo || `SPNET-${c.custId}`;
        return (
          c.custId.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.mobile.toLowerCase().includes(q) ||
          inv.toLowerCase().includes(q)
        );
      });
  }, [customers, referenceDate, search]);

  const filteredReceipts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r) => {
      if (!q) return true;
      return (
        r.custId.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerMobile.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q)
      );
    });
  }, [receipts, search]);

  function resolveCustomerReceipt(c: Customer): PaymentReceipt {
    const existing = receiptsByCustId.get(c.custId);
    if (existing) return existing;
    return {
      id: `inv-${c.custId}`,
      invoiceNo: c.lastInvoiceNo || `SPNET-${c.custId}`,
      custId: c.custId,
      customerName: c.name,
      customerMobile: c.mobile,
      packageName: c.packageName,
      amount: c.netBill,
      method: 'Cash',
      paymentDate: c.lastPaymentDate || referenceDate,
      extendDays: 30,
      previousExpDate: c.lastPaymentDate || referenceDate,
      newExpDate: c.expDate,
      receivedBy: 'SpeedNet Desk',
      receivedById: 'emp-admin',
      createdAt: c.updatedAt,
    };
  }

  function openCustomerInvoice(c: Customer) {
    onOpenInvoice(resolveCustomerReceipt(c));
  }

  function handleSendPaidConfirmation(params: {
    name: string;
    custId: string;
    mobile: string;
    amount: number;
    expDate: string;
    invoiceReceipt: PaymentReceipt;
  }) {
    const msg = buildPaymentConfirmationMessage({
      name: params.name,
      custId: params.custId,
      amount: params.amount,
      newExpDate: params.expDate,
    });
    onOpenWhatsApp({
      title: `Payment Confirmation — ${params.name}`,
      subtitle: `ID: ${params.custId} · Mobile: ${params.mobile}`,
      recipientMobile: params.mobile,
      message: msg,
      invoiceReceipt: params.invoiceReceipt,
    });
  }

  return (
    <div className="space-y-5">
      {/* Banner matching screenshot 2 */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Receipt className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
              Paid Customers & Invoices (পরিশোধিত গ্রাহক ও ইনভয়েস)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              যেসকল গ্রাহকদের বিল পরিশোধিত হয়েছে তাদের তালিকা, ইনভয়েস দেখা এবং এক ক্লিকে হোয়াটসঅ্যাপে পেমেন্ট নিশ্চিতকরণ বার্তা পাঠানো।
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 no-print">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-sm"
          >
            <Printer className="h-3.5 w-3.5" />
            Print List
          </button>
        </div>
      </section>

      {/* 4 KPI Cards matching screenshot 2 — 2x2 mobile app grid */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-emerald-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 leading-snug">
              মোট পেইড গ্রাহক
            </span>
            <Users className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-slate-900 dark:text-white mt-2">
            {paidMetrics.paidCustomersCount}
          </p>
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-1.5">
            বকেয়াহীন গ্রাহক
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-teal-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 leading-snug">
              পরিশোধিত বিলের পরিমাণ
            </span>
            <span className="font-mono-num text-sm font-extrabold text-teal-600 dark:text-teal-400 shrink-0">
              ৳
            </span>
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-emerald-700 dark:text-emerald-400 mt-2">
            {formatTaka(paidMetrics.paidBillsTotal)}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            পেইড গ্রাহকদের মোট বিল
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-sky-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 leading-snug">
              মোট পেমেন্ট রিসিট
            </span>
            <FileText className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-sky-600 dark:text-sky-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-sky-700 dark:text-sky-400 mt-2">
            {paidMetrics.totalReceiptsCount}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            তৈরিকৃত ইনভয়েস
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-violet-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 leading-snug">
              আজকের সংগৃহীত বিল
            </span>
            <CalendarCheck className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-violet-600 dark:text-violet-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-violet-700 dark:text-violet-400 mt-2">
            {formatTaka(paidMetrics.todayCollectedAmount)}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            {paidMetrics.todayTransactionsCount} টি আজকের ট্রানজেকশন
          </p>
        </div>
      </section>

      {/* Search + Segmented Toggle Bar matching screenshot 2 */}
      <section className="glass-panel rounded-2xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 no-print">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            aria-label="Search paid customers or invoices"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="গ্রাহক আইডি, নাম, মোবাইল বা ইনভয়েস নং দিয়ে খুঁজুন..."
            className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white"
          />
        </div>

        <div className="inline-flex items-center rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] p-1 shrink-0">
          <button
            type="button"
            onClick={() => setTab('paid')}
            className={`rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
              tab === 'paid'
                ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            সকল পেইড গ্রাহক ({paidMetrics.paidCustomersCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
              tab === 'history'
                ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            ইনভয়েস হিস্ট্রি ({paidMetrics.totalReceiptsCount})
          </button>
        </div>
      </section>

      {/* Paid Customers Cards (Mobile) & Table (Desktop) */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {tab === 'paid' ? (
            paidCustomers.length === 0 ? (
              <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No paid customers matched your search.
              </p>
            ) : (
              paidCustomers.map((c) => {
                const invNo = c.lastInvoiceNo || `SPNET-${c.custId}`;
                const paymentAgo = getPaymentAgoLabel(c.lastPaymentDate, referenceDate);
                const newConnDays = getNewConnectionRemainingDays(c, referenceDate);
                return (
                  <div key={c.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                            {c.name}
                          </p>
                          {newConnDays !== null && (
                            <span
                              title={`${NEW_CONNECTION_TAG_LABEL} · আরও ${toBengaliDigits(newConnDays)} দিন (${formatLongDate(c.newConnectionUntil || '')} পর্যন্ত)`}
                              className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 shrink-0 whitespace-nowrap"
                            >
                              {NEW_CONNECTION_TAG_LABEL}
                            </span>
                          )}
                        </div>
                        <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                          ID: {c.custId} · {c.mobile} · {c.packageName}
                        </p>
                      </div>
                      <p className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {formatTaka(c.netBill)}/-
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                      <p className="text-slate-600 dark:text-slate-300">
                        Next Exp: <span className="font-semibold">{formatLongDate(c.expDate)}</span>
                      </p>
                      {paymentAgo && (
                        <span className="font-semibold text-teal-700 dark:text-teal-400">
                          {paymentAgo.bengali}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomerInvoice(c)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300 active:scale-95 transition-transform truncate px-1.5"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{invNo}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCustomerInvoice(c)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white shadow-xs active:scale-95 transition-transform"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        PDF Preview
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSendPaidConfirmation({
                            name: c.name,
                            custId: c.custId,
                            mobile: c.mobile,
                            amount: c.netBill,
                            expDate: c.expDate,
                            invoiceReceipt: resolveCustomerReceipt(c),
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white shadow-xs active:scale-95 transition-transform"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : filteredReceipts.length === 0 ? (
            <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
              No invoice history records matched your search.
            </p>
          ) : (
            filteredReceipts.map((r) => (
              <div key={r.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                      {r.customerName}
                    </p>
                    <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                      ID: {r.custId} · {r.customerMobile} · {r.method}
                    </p>
                  </div>
                  <p className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400 shrink-0">
                    {formatTaka(r.amount)}/-
                  </p>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Next Exp: <span className="font-semibold">{formatLongDate(r.newExpDate)}</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(r)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300 active:scale-95 transition-transform truncate px-1.5"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{r.invoiceNo}</span>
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
                    onClick={() =>
                      handleSendPaidConfirmation({
                        name: r.customerName,
                        custId: r.custId,
                        mobile: r.customerMobile,
                        amount: r.amount,
                        expDate: r.newExpDate,
                        invoiceReceipt: r,
                      })
                    }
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
              <tr className="border-b border-slate-200/70 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                <th className="py-3.5 px-4">#</th>
                <th className="py-3.5 px-4">গ্রাহকের তথ্য</th>
                <th className="py-3.5 px-4">মোবাইল</th>
                <th className="py-3.5 px-4">প্যাকেজ</th>
                <th className="py-3.5 px-4 text-right">পরিশোধিত বিল</th>
                <th className="py-3.5 px-4">পরবর্তী মেয়াদ</th>
                <th className="py-3.5 px-4">ইনভয়েস (INVOICE)</th>
                <th className="py-3.5 px-4 text-right no-print">হোয়াটসঅ্যাপ (WHATSAPP)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-sm">
              {tab === 'paid' ? (
                paidCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      No paid customers matched your search.
                    </td>
                  </tr>
                ) : (
                  paidCustomers.map((c, idx) => {
                    const invNo = c.lastInvoiceNo || `SPNET-${c.custId}`;
                    const paymentAgo = getPaymentAgoLabel(c.lastPaymentDate, referenceDate);
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                      >
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-bold text-slate-900 dark:text-white">{c.name}</p>
                            {isNewConnectionCustomer(c, referenceDate) && (
                              <span
                                title={`${NEW_CONNECTION_TAG_LABEL} (${formatLongDate(c.newConnectionUntil || '')} পর্যন্ত)`}
                                className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                              >
                                {NEW_CONNECTION_TAG_LABEL}
                              </span>
                            )}
                          </div>
                          <p className="font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            ID: {c.custId}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-slate-700 dark:text-slate-300">
                          {c.mobile}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {c.packageName}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatTaka(c.netBill)}/-
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {formatLongDate(c.expDate)}
                          </p>
                          {paymentAgo ? (
                            <p className="text-xs mt-0.5">
                              <span className="font-semibold text-teal-700 dark:text-teal-400">
                                {paymentAgo.bengali}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {' '}· {paymentAgo.dateFormatted}
                              </span>
                            </p>
                          ) : (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              তারিখ: Paid / সচল
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openCustomerInvoice(c)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 font-mono-num text-xs font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {invNo}
                            </button>
                            <button
                              type="button"
                              onClick={() => openCustomerInvoice(c)}
                              aria-label={`Preview and download PDF invoice for ${c.name}`}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              PDF
                            </button>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right no-print">
                          <button
                            type="button"
                            onClick={() =>
                              handleSendPaidConfirmation({
                                name: c.name,
                                custId: c.custId,
                                mobile: c.mobile,
                                amount: c.netBill,
                                expDate: c.expDate,
                                invoiceReceipt: resolveCustomerReceipt(c),
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            WhatsApp
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )
              ) : filteredReceipts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No invoice history records matched your search.
                  </td>
                </tr>
              ) : (
                filteredReceipts.map((r, idx) => (
                  <tr
                    key={r.id}
                    className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                  >
                    <td className="py-3.5 px-4 font-mono-num text-xs text-slate-500">{idx + 1}</td>
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-900 dark:text-white">{r.customerName}</p>
                      <p className="font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        ID: {r.custId}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono-num text-slate-700 dark:text-slate-300">
                      {r.customerMobile}
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                      {r.packageName}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {formatTaka(r.amount)}/-
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatLongDate(r.newExpDate)}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        তারিখ: {formatLongDate(r.paymentDate)} · {r.method}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenInvoice(r)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 font-mono-num text-xs font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          {r.invoiceNo}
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
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right no-print">
                      <button
                        type="button"
                        onClick={() =>
                          handleSendPaidConfirmation({
                            name: r.customerName,
                            custId: r.custId,
                            mobile: r.customerMobile,
                            amount: r.amount,
                            expDate: r.newExpDate,
                            invoiceReceipt: r,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </button>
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
