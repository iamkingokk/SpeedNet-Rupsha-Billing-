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
import type { Customer, PaymentReceipt, PonArea, PonGroup, PonTjBox } from '../types/portal';
import {
  buildPaymentConfirmationMessage,
  calculatePaidMetrics,
  compareExpDateAscending,
  formatLongDate,
  formatMonthYear,
  formatTaka,
  getCustomerPaymentAgoLabel,
  getNewConnectionRemainingDays,
  getRunningMonthPaidBreakdown,
  getYearMonthKey,
  isCustomerPaid,
  isNewConnectionCustomer,
  NEW_CONNECTION_TAG_LABEL,
  resolveCustomerPaymentDate,
  REVENUE_SHARE_RATE,
  toBengaliDigits,
} from '../utils/billing';
import {
  collectUniqueAreaOptions,
  filterCustomersByPonAndArea,
  getCustomerLocationTagParts,
} from '../utils/pon';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface PaidCustomersViewProps {
  customers: Customer[];
  receipts: PaymentReceipt[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  referenceDate: string;
  onRefresh: () => void;
  onOpenInvoice: (receipt: PaymentReceipt) => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

type PaidViewTab = 'paid' | 'runningMonth' | 'history';

export function PaidCustomersView({
  customers,
  receipts,
  pons = [],
  areas = [],
  tjBoxes = [],
  referenceDate,
  onRefresh,
  onOpenInvoice,
  onOpenWhatsApp,
}: PaidCustomersViewProps) {
  const [search, setSearch] = useState('');
  const [ponFilter, setPonFilter] = useState<string>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [tab, setTab] = useState<PaidViewTab>('paid');

  const areaOptions = useMemo(
    () =>
      collectUniqueAreaOptions({
        areas,
        tjBoxes,
        customers,
        pons,
        ponId: ponFilter,
      }),
    [areas, customers, ponFilter, pons, tjBoxes]
  );

  const paidMetrics = useMemo(
    () => calculatePaidMetrics(customers, receipts, referenceDate),
    [customers, receipts, referenceDate]
  );

  const runningMonthLabel = useMemo(() => formatMonthYear(referenceDate), [referenceDate]);
  const runningMonthKey = useMemo(() => getYearMonthKey(referenceDate), [referenceDate]);

  const runningMonthBreakdown = useMemo(
    () => getRunningMonthPaidBreakdown(customers, receipts, referenceDate),
    [customers, receipts, referenceDate]
  );

  const receiptsByCustKey = useMemo(() => {
    const map = new Map<string, PaymentReceipt>();
    for (const r of receipts) {
      const key = String(r.custId || '').trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, r);
      }
    }
    return map;
  }, [receipts]);

  const runningMonthReceiptsByCustKey = useMemo(() => {
    const map = new Map<string, PaymentReceipt>();
    if (!runningMonthKey) return map;
    for (const r of receipts) {
      if (getYearMonthKey(r.paymentDate) !== runningMonthKey) continue;
      const key = String(r.custId || '').trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, r);
      }
    }
    return map;
  }, [receipts, runningMonthKey]);

  const paidCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const basePaid = customers.filter((c) => isCustomerPaid(c, referenceDate));
    const ponAreaFiltered = filterCustomersByPonAndArea({
      customers: basePaid,
      pons,
      areas,
      tjBoxes,
      selectedPonId: ponFilter,
      selectedAreaName: areaFilter,
    });
    if (!q) return ponAreaFiltered;
    return ponAreaFiltered.filter((c) => {
      const inv = c.lastInvoiceNo || `SPNET-${c.custId}`;
      const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
      return (
        c.custId.toLowerCase().includes(q) ||
        (c.pppoeUsername || '').toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        inv.toLowerCase().includes(q) ||
        (ponName || '').toLowerCase().includes(q) ||
        (areaName || '').toLowerCase().includes(q) ||
        (c.tjNumber || '').toLowerCase().includes(q) ||
        (tjLabel || '').toLowerCase().includes(q)
      );
    });
  }, [areaFilter, areas, customers, ponFilter, pons, referenceDate, search, tjBoxes]);

  const runningMonthCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const baseRunning = customers.filter((c) =>
      runningMonthBreakdown.paidCustKeys.has(c.custId.trim().toLowerCase())
    );
    const ponAreaFiltered = filterCustomersByPonAndArea({
      customers: baseRunning,
      pons,
      areas,
      tjBoxes,
      selectedPonId: ponFilter,
      selectedAreaName: areaFilter,
    });
    if (!q) return ponAreaFiltered;
    return ponAreaFiltered.filter((c) => {
      const inv = c.lastInvoiceNo || `SPNET-${c.custId}`;
      const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
      return (
        c.custId.toLowerCase().includes(q) ||
        (c.pppoeUsername || '').toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        inv.toLowerCase().includes(q) ||
        (ponName || '').toLowerCase().includes(q) ||
        (areaName || '').toLowerCase().includes(q) ||
        (c.tjNumber || '').toLowerCase().includes(q) ||
        (tjLabel || '').toLowerCase().includes(q)
      );
    });
  }, [
    areaFilter,
    areas,
    customers,
    ponFilter,
    pons,
    runningMonthBreakdown.paidCustKeys,
    search,
    tjBoxes,
  ]);

  const filteredReceipts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = receipts.filter((r) => {
      if (!q) return true;
      return (
        r.custId.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerMobile.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q)
      );
    });
    return [...matched].sort((a, b) => compareExpDateAscending(a.newExpDate, b.newExpDate));
  }, [receipts, search]);

  function getRowPaidAmount(c: Customer, isRunningMonthTab: boolean): number {
    if (isRunningMonthTab) {
      const key = c.custId.trim().toLowerCase();
      return runningMonthBreakdown.customerAmounts.get(key) ?? c.netBill;
    }
    return c.netBill;
  }

  function resolveCustomerReceipt(c: Customer, preferRunningMonth = false): PaymentReceipt {
    const key = c.custId.trim().toLowerCase();
    const runningReceipt = runningMonthReceiptsByCustKey.get(key);
    if (preferRunningMonth && runningReceipt) {
      return runningReceipt.method === 'Cash'
        ? { ...runningReceipt, method: 'Online' }
        : runningReceipt;
    }

    const existing = receiptsByCustKey.get(key);
    if (existing) {
      return existing.method === 'Cash' ? { ...existing, method: 'Online' } : existing;
    }

    const amount = preferRunningMonth
      ? runningMonthBreakdown.customerAmounts.get(key) ?? c.netBill
      : c.netBill;

    return {
      id: `inv-${c.custId}`,
      invoiceNo: c.lastInvoiceNo || `SPNET-${c.custId}`,
      custId: c.custId,
      customerName: c.name,
      customerMobile: c.mobile,
      packageName: c.packageName,
      amount,
      method: 'Online',
      paymentDate: resolveCustomerPaymentDate(c, referenceDate, receipts) || referenceDate,
      extendDays: 30,
      previousExpDate: c.lastPaymentDate || referenceDate,
      newExpDate: c.expDate,
      receivedBy: 'SpeedNet Desk',
      receivedById: 'emp-admin',
      createdAt: c.updatedAt,
    };
  }

  function openCustomerInvoice(c: Customer, preferRunningMonth = false) {
    onOpenInvoice(resolveCustomerReceipt(c, preferRunningMonth));
  }

  function normalizeHistoryReceipt(r: PaymentReceipt): PaymentReceipt {
    return r.method === 'Cash' ? { ...r, method: 'Online' } : r;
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

  const activeCustomerList = tab === 'runningMonth' ? runningMonthCustomers : paidCustomers;
  const activeGrossTotal = useMemo(
    () =>
      activeCustomerList.reduce(
        (sum, c) => sum + Math.max(0, Math.round(getRowPaidAmount(c, tab === 'runningMonth'))),
        0
      ),
    [activeCustomerList, tab, runningMonthBreakdown.customerAmounts]
  );
  const runningMonthShare = Math.round(
    runningMonthBreakdown.grossPaidAmount * REVENUE_SHARE_RATE
  );

  const runningMonthCompact = `${runningMonthLabel.slice(0, 3)} ${runningMonthLabel.slice(-4)}`;

  return (
    <div className="space-y-5">
      {/* Top Banner */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Receipt className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white truncate">
              <span className="sm:hidden">Paid Customers & Invoices</span>
              <span className="hidden sm:inline">Paid Customers & Invoices (পরিশোধিত গ্রাহক ও ইনভয়েস)</span>
            </h2>
            <p className="text-[11px] sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 truncate sm:whitespace-normal">
              <span className="sm:hidden">চলতি মাস ({runningMonthCompact}), ইনভয়েস ও হোয়াটসঅ্যাপ</span>
              <span className="hidden sm:inline">
                সকল পেইড গ্রাহক, চলতি মাসের ({runningMonthLabel}) বিল, পিডিএফ ইনভয়েস ও হোয়াটসঅ্যাপ নিশ্চিতকরণ বার্তা।
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 no-print">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-sm whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            Print List
          </button>
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-emerald-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 truncate whitespace-nowrap">
              মোট পেইড গ্রাহক
            </span>
            <Users className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-slate-900 dark:text-white mt-2">
            {paidMetrics.paidCustomersCount}
          </p>
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-1.5 truncate whitespace-nowrap">
            <span className="sm:hidden">বকেয়াহীন সচল</span>
            <span className="hidden sm:inline">বকেয়াহীন সচল গ্রাহক</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => setTab('runningMonth')}
          className={`glass-panel rounded-2xl p-3.5 sm:p-5 border-teal-400/40 flex flex-col justify-between min-w-0 text-left transition-all hover:-translate-y-0.5 ${
            tab === 'runningMonth' ? 'ring-2 ring-emerald-500/80' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 w-full">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 truncate whitespace-nowrap">
              <span className="sm:hidden">চলতি মাস ({runningMonthCompact})</span>
              <span className="hidden sm:inline">চলতি মাস ({runningMonthLabel})</span>
            </span>
            <span className="font-mono-num text-sm font-extrabold text-teal-600 dark:text-teal-400 shrink-0">
              ৳
            </span>
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-emerald-700 dark:text-emerald-400 mt-2">
            {formatTaka(runningMonthBreakdown.grossPaidAmount)}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-semibold mt-1.5 truncate whitespace-nowrap w-full">
            <span className="sm:hidden">
              {runningMonthBreakdown.paidCustKeys.size} জন · {formatTaka(runningMonthShare)}
            </span>
            <span className="hidden sm:inline">
              {runningMonthBreakdown.paidCustKeys.size} জন পেইড · ৫০%: {formatTaka(runningMonthShare)}
            </span>
          </p>
        </button>

        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-sky-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 truncate whitespace-nowrap">
              <span className="sm:hidden">মোট পরিশোধিত বিল</span>
              <span className="hidden sm:inline">সর্বমোট পরিশোধিত বিল</span>
            </span>
            <FileText className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-sky-600 dark:text-sky-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-sky-700 dark:text-sky-400 mt-2">
            {formatTaka(paidMetrics.paidBillsTotal)}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5 truncate whitespace-nowrap">
            <span className="sm:hidden">{paidMetrics.totalReceiptsCount} টি ইনভয়েস</span>
            <span className="hidden sm:inline">{paidMetrics.totalReceiptsCount} টি সংরক্ষিত ইনভয়েস</span>
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-3.5 sm:p-5 border-violet-400/40 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 truncate whitespace-nowrap">
              <span className="sm:hidden">আজকের বিল</span>
              <span className="hidden sm:inline">আজকের সংগৃহীত বিল</span>
            </span>
            <CalendarCheck className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-violet-600 dark:text-violet-400 shrink-0" />
          </div>
          <p className="font-mono-num text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight whitespace-nowrap text-violet-700 dark:text-violet-400 mt-2">
            {formatTaka(paidMetrics.todayCollectedAmount)}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5 truncate whitespace-nowrap">
            <span className="sm:hidden">{paidMetrics.todayTransactionsCount} টি পেমেন্ট</span>
            <span className="hidden sm:inline">{paidMetrics.todayTransactionsCount} টি আজকের ট্রানজেকশন</span>
          </p>
        </div>
      </section>

      {/* Search + PON & Area Filter + Segmented Toggle Bar */}
      <section className="glass-panel rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 no-print">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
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

          <select
            aria-label="Filter paid customers by PON"
            value={ponFilter}
            onChange={(e) => {
              setPonFilter(e.target.value);
              setAreaFilter('all');
            }}
            className="glass-input rounded-xl px-2.5 py-2.5 text-xs font-bold shrink-0"
          >
            <option value="all">All PONs ({pons.length})</option>
            {pons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="unassigned">Unassigned</option>
          </select>

          <select
            aria-label="Filter paid customers by Area"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="glass-input rounded-xl px-2.5 py-2.5 text-xs font-bold shrink-0"
          >
            <option value="all">All Areas ({areaOptions.length})</option>
            {areaOptions.map((ar) => (
              <option key={ar} value={ar}>
                {ar}
              </option>
            ))}
            <option value="__none__">No Area Tagged</option>
          </select>
        </div>

        <div className="flex items-center overflow-x-auto no-scrollbar sm:inline-flex sm:flex-wrap rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] p-1 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setTab('runningMonth')}
            className={`rounded-lg px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              tab === 'runningMonth'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span className="sm:hidden">Running ({runningMonthLabel.slice(0, 3)}) · {runningMonthBreakdown.paidCustKeys.size}</span>
            <span className="hidden sm:inline">Running Month ({runningMonthLabel}) · {runningMonthBreakdown.paidCustKeys.size}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('paid')}
            className={`rounded-lg px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              tab === 'paid'
                ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span className="sm:hidden">সকল পেইড ({paidMetrics.paidCustomersCount})</span>
            <span className="hidden sm:inline">সকল পেইড গ্রাহক ({paidMetrics.paidCustomersCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`rounded-lg px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              tab === 'history'
                ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span className="sm:hidden">হিস্ট্রি ({paidMetrics.totalReceiptsCount})</span>
            <span className="hidden sm:inline">ইনভয়েস হিস্ট্রি ({paidMetrics.totalReceiptsCount})</span>
          </button>
        </div>
      </section>

      {/* Running Month Summary Strip */}
      {tab === 'runningMonth' && (
        <section className="glass-panel rounded-2xl px-4 py-3 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-emerald-500/35 bg-emerald-500/[0.06]">
          <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
            <span className="sm:hidden">চলতি মাস ({runningMonthCompact}) — {activeCustomerList.length} জন</span>
            <span className="hidden sm:inline">চলতি মাস ({runningMonthLabel}) পেইড তালিকা — {activeCustomerList.length} জন গ্রাহক (সিরিয়াল অনুযায়ী মেয়াদ)</span>
          </div>
          <div className="flex items-center gap-3 text-xs sm:text-sm font-extrabold font-mono-num whitespace-nowrap">
            <span className="text-slate-800 dark:text-slate-100">
              মোট: {formatTaka(activeGrossTotal)}/-
            </span>
            <span className="text-emerald-700 dark:text-emerald-400">
              My Share: {formatTaka(Math.round(activeGrossTotal * REVENUE_SHARE_RATE))}
            </span>
          </div>
        </section>
      )}

      {/* Paid Customers Cards (Mobile) & Table (Desktop) */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {tab === 'paid' || tab === 'runningMonth' ? (
            activeCustomerList.length === 0 ? (
              <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                {tab === 'runningMonth'
                  ? `No paid customers found for ${runningMonthLabel}.`
                  : 'No paid customers matched your search.'}
              </p>
            ) : (
              activeCustomerList.map((c) => {
                const isRunningTab = tab === 'runningMonth';
                const rowReceipt = resolveCustomerReceipt(c, isRunningTab);
                const invNo = rowReceipt.invoiceNo;
                const rowAmount = getRowPaidAmount(c, isRunningTab);
                const paymentAgo = getCustomerPaymentAgoLabel(c, referenceDate, receipts);
                const newConnDays = getNewConnectionRemainingDays(c, referenceDate);
                const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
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
                        {c.pppoeUsername && (
                          <p className="font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                            {c.pppoeUsername}
                          </p>
                        )}
                        <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          ID: {c.custId} · {c.mobile} · {c.packageName}
                        </p>
                        {(ponName || areaName || tjLabel) && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                            {ponName && (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                {ponName}
                              </span>
                            )}
                            {ponName && areaName ? ' · ' : ''}
                            {areaName}
                            {(ponName || areaName) && tjLabel ? ' · ' : ''}
                            {tjLabel && (
                              <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                                {tjLabel}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                      <p className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap">
                        {formatTaka(rowAmount)}/-
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs">
                      <p className="text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                        Exp: <span className="font-semibold">{formatLongDate(c.expDate)}</span>
                      </p>
                      {paymentAgo && (
                        <span className="font-semibold text-teal-700 dark:text-teal-400 truncate">
                          {paymentAgo.bengali}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomerInvoice(c, isRunningTab)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300 active:scale-95 transition-transform truncate px-1.5 whitespace-nowrap"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{invNo}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCustomerInvoice(c, isRunningTab)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-[11px] sm:text-xs font-bold text-white shadow-xs active:scale-95 transition-transform whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                        Invoice
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSendPaidConfirmation({
                            name: c.name,
                            custId: c.custId,
                            mobile: c.mobile,
                            amount: rowAmount,
                            expDate: c.expDate,
                            invoiceReceipt: rowReceipt,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-[11px] sm:text-xs font-bold text-white shadow-xs active:scale-95 transition-transform whitespace-nowrap"
                      >
                        <MessageCircle className="h-3.5 w-3.5 shrink-0" />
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
              filteredReceipts.map((rawReceipt) => {
                const r = normalizeHistoryReceipt(rawReceipt);
                return (
              <div key={r.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                      {r.customerName}
                    </p>
                    <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400 truncate">
                      ID: {r.custId} · {r.customerMobile} · {r.method}
                    </p>
                  </div>
                  <p className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap">
                    {formatTaka(r.amount)}/-
                  </p>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap truncate">
                  Next Exp: <span className="font-semibold">{formatLongDate(r.newExpDate)}</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(r)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 py-2 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300 active:scale-95 transition-transform truncate px-1.5 whitespace-nowrap"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{r.invoiceNo}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(r)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-[11px] sm:text-xs font-bold text-white shadow-xs active:scale-95 transition-transform whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5 shrink-0" />
                    Invoice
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
                    className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 text-[11px] sm:text-xs font-bold text-white shadow-xs active:scale-95 transition-transform whitespace-nowrap"
                  >
                    <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                    WhatsApp
                  </button>
                </div>
              </div>
                );
              })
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
              {tab === 'paid' || tab === 'runningMonth' ? (
                activeCustomerList.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      {tab === 'runningMonth'
                        ? `No paid customers found for ${runningMonthLabel}.`
                        : 'No paid customers matched your search.'}
                    </td>
                  </tr>
                ) : (
                  activeCustomerList.map((c, idx) => {
                    const isRunningTab = tab === 'runningMonth';
                    const rowReceipt = resolveCustomerReceipt(c, isRunningTab);
                    const invNo = rowReceipt.invoiceNo;
                    const rowAmount = getRowPaidAmount(c, isRunningTab);
                    const paymentAgo = getCustomerPaymentAgoLabel(c, referenceDate, receipts);
                    const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(
                      c,
                      pons,
                      areas
                    );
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
                          {c.pppoeUsername && (
                            <p className="font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                              {c.pppoeUsername}
                            </p>
                          )}
                          <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                            ID: {c.custId}
                          </p>
                          {(ponName || areaName || tjLabel) && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {ponName && (
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  {ponName}
                                </span>
                              )}
                              {ponName && areaName ? ' · ' : ''}
                              {areaName}
                              {(ponName || areaName) && tjLabel ? ' · ' : ''}
                              {tjLabel && (
                                <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                                  {tjLabel}
                                </span>
                              )}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-slate-700 dark:text-slate-300">
                          {c.mobile}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {c.packageName}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatTaka(rowAmount)}/-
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
                              onClick={() => openCustomerInvoice(c, isRunningTab)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 font-mono-num text-xs font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {invNo}
                            </button>
                            <button
                              type="button"
                              onClick={() => openCustomerInvoice(c, isRunningTab)}
                              aria-label={`Preview and share invoice for ${c.name}`}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Invoice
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
                                amount: rowAmount,
                                expDate: c.expDate,
                                invoiceReceipt: rowReceipt,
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
                filteredReceipts.map((rawReceipt, idx) => {
                  const r = normalizeHistoryReceipt(rawReceipt);
                  return (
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
                          aria-label={`Preview and share invoice ${r.invoiceNo}`}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Invoice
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
                  );
                })
              )}
            </tbody>
            {(tab === 'paid' || tab === 'runningMonth') && activeCustomerList.length > 0 && (
              <tfoot>
                <tr className="border-t border-emerald-500/30 bg-emerald-500/[0.08] text-xs font-extrabold text-slate-900 dark:text-white">
                  <td colSpan={4} className="py-3.5 px-4">
                    {tab === 'runningMonth'
                      ? `চলতি মাস (${runningMonthLabel}) মোট — ${activeCustomerList.length} জন পেইড`
                      : `সকল পেইড মোট — ${activeCustomerList.length} জন গ্রাহক`}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-num text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                    {formatTaka(activeGrossTotal)}/-
                  </td>
                  <td
                    colSpan={3}
                    className="py-3.5 px-4 text-right font-mono-num text-emerald-700 dark:text-emerald-300"
                  >
                    My Revenue (50%): {formatTaka(Math.round(activeGrossTotal * REVENUE_SHARE_RATE))}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
