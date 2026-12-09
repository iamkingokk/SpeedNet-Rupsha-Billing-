import {
  Edit3,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  Customer,
  CustomerStatus,
  MikrotikSession,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import {
  addDaysToISO,
  buildCustomerReminderMessage,
  DEFAULT_NEW_CONNECTION_DAYS,
  formatLongDate,
  formatTaka,
  getCustomerDueAmount,
  getCustomerPaymentAgoLabel,
  getDaysUntilExpiry,
  getNewConnectionRemainingDays,
  getPaymentAgoLabel,
  isCustomerPaid,
  isNewConnectionCustomer,
  NEW_CONNECTION_TAG_LABEL,
  sanitizePhoneForTel,
  sortCustomersByExpiryAsc,
  toBengaliDigits,
} from '../utils/billing';
import { getCustomerLiveAccountStatus } from '../utils/network';
import {
  collectUniqueAreaOptions,
  collectUniqueTjOptions,
  formatTjLabel,
  getAreasForPon,
  getCustomerLocationTagParts,
  getTjsForPon,
  resolveCustomerPonId,
} from '../utils/pon';
import { CustomerTelemetryInline } from './CustomerTelemetryInline';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface CustomersViewProps {
  customers: Customer[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  mikrotikSessions?: MikrotikSession[];
  oltOnus?: VsolOnuRecord[];
  referenceDate: string;
  onCreateCustomer: (payload: {
    custId: string;
    name: string;
    mobile: string;
    packageName: string;
    netBill: number;
    balance: number;
    expDate: string;
    status: CustomerStatus;
    ponId?: string;
    area?: string;
    tjNumber?: string;
    oltToTjMeters?: number;
    tjDistanceMeters?: number;
    pppoeUsername?: string;
    onuMac?: string;
    lastPaymentDate?: string;
    isNewConnection?: boolean;
  }) => Promise<void>;
  onUpdateCustomer: (
    id: string,
    payload: {
      custId: string;
      name: string;
      mobile: string;
      packageName: string;
      netBill: number;
      balance: number;
      expDate: string;
      status: CustomerStatus;
      ponId?: string;
      area?: string;
      tjNumber?: string;
      oltToTjMeters?: number;
      tjDistanceMeters?: number;
      pppoeUsername?: string;
      onuMac?: string;
      lastPaymentDate?: string;
      isNewConnection?: boolean;
    }
  ) => Promise<void>;
  onDeleteCustomer: (id: string) => Promise<void>;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

type StatusFilter = 'all' | 'New Connection' | 'Active' | 'Expiring Soon' | 'Expired' | 'Due';

export function CustomersView({
  customers,
  pons = [],
  areas = [],
  tjBoxes = [],
  mikrotikSessions = [],
  oltOnus = [],
  referenceDate,
  onCreateCustomer,
  onUpdateCustomer,
  onDeleteCustomer,
  onOpenWhatsApp,
}: CustomersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [ponFilter, setPonFilter] = useState<string>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [tjFilter, setTjFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Form state
  const [custId, setCustId] = useState('');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [packageName, setPackageName] = useState('50 Mbps');
  const [netBill, setNetBill] = useState('525');
  const [balance, setBalance] = useState('-525');
  const [expDate, setExpDate] = useState(referenceDate);
  const [status, setStatus] = useState<CustomerStatus>('Active');
  const [ponId, setPonId] = useState('');
  const [area, setArea] = useState('');
  const [tjNumber, setTjNumber] = useState('');
  const [oltToTjMeters, setOltToTjMeters] = useState('');
  const [tjDistanceMeters, setTjDistanceMeters] = useState('');
  const [pppoeUsername, setPppoeUsername] = useState('');
  const [onuMac, setOnuMac] = useState('');
  const [customAreaMode, setCustomAreaMode] = useState(false);
  const [customTjMode, setCustomTjMode] = useState(false);
  const [lastPaymentDate, setLastPaymentDate] = useState('');
  const [isNewConnection, setIsNewConnection] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const modalPonAreas = useMemo(
    () => (ponId ? getAreasForPon(areas, ponId) : []),
    [areas, ponId]
  );

  const modalPonTjs = useMemo(
    () => (ponId ? getTjsForPon(tjBoxes, ponId) : []),
    [tjBoxes, ponId]
  );

  const areaOptions = useMemo(
    () => collectUniqueAreaOptions({ areas, tjBoxes, customers, pons, ponId: ponFilter }),
    [areas, customers, ponFilter, pons, tjBoxes]
  );

  const tjOptions = useMemo(
    () => collectUniqueTjOptions({ tjBoxes, customers, areas, pons, ponId: ponFilter }),
    [areas, customers, ponFilter, pons, tjBoxes]
  );

  const newConnectionCount = useMemo(
    () => customers.filter((c) => isNewConnectionCustomer(c, referenceDate)).length,
    [customers, referenceDate]
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = customers.filter((c) => {
      const effective = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
      if (statusFilter === 'Due' && getCustomerDueAmount(c) <= 0) return false;
      if (statusFilter === 'New Connection' && !isNewConnectionCustomer(c, referenceDate)) {
        return false;
      }
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'Due' &&
        statusFilter !== 'New Connection' &&
        effective !== statusFilter
      ) {
        return false;
      }
      if (ponFilter !== 'all') {
        const resolvedPon = resolveCustomerPonId(c, pons, areas, tjBoxes);
        if (ponFilter === 'unassigned') {
          if (resolvedPon !== null) return false;
        } else if (resolvedPon !== ponFilter) {
          return false;
        }
      }
      if (areaFilter !== 'all') {
        const custAreaNorm = String(c.area || '').trim().toLowerCase();
        if (areaFilter === '__none__') {
          if (custAreaNorm) return false;
        } else if (custAreaNorm !== areaFilter.trim().toLowerCase()) {
          return false;
        }
      }
      if (tjFilter !== 'all') {
        const custTjNorm = (formatTjLabel(c.tjNumber) || '').toLowerCase();
        if (tjFilter === '__none__') {
          if (custTjNorm) return false;
        } else if (custTjNorm !== tjFilter.trim().toLowerCase()) {
          return false;
        }
      }
      if (!q) return true;
      const { ponName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
      return (
        c.custId.toLowerCase().includes(q) ||
        (c.pppoeUsername || '').toLowerCase().includes(q) ||
        (c.onuMac || '').toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.packageName.toLowerCase().includes(q) ||
        (c.area || '').toLowerCase().includes(q) ||
        (ponName || '').toLowerCase().includes(q) ||
        (c.tjNumber || '').toLowerCase().includes(q) ||
        (tjLabel || '').toLowerCase().includes(q)
      );
    });
    return sortCustomersByExpiryAsc(matched);
  }, [
    areaFilter,
    areas,
    customers,
    mikrotikSessions,
    ponFilter,
    pons,
    referenceDate,
    search,
    statusFilter,
    tjBoxes,
    tjFilter,
  ]);

  function openAddModal() {
    setEditing(null);
    setCustId('');
    setName('');
    setMobile('');
    setPackageName('50 Mbps');
    setNetBill('525');
    setBalance('-525');
    setExpDate(referenceDate);
    setStatus('Active');
    setPonId('');
    setArea('');
    setTjNumber('');
    setOltToTjMeters('');
    setTjDistanceMeters('');
    setPppoeUsername('');
    setOnuMac('');
    setCustomAreaMode(false);
    setCustomTjMode(false);
    setLastPaymentDate('');
    setIsNewConnection(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(c: Customer) {
    const resolvedPon = resolveCustomerPonId(c, pons, areas, tjBoxes) || '';
    const ponAreas = resolvedPon ? getAreasForPon(areas, resolvedPon) : [];
    const ponTjs = resolvedPon ? getTjsForPon(tjBoxes, resolvedPon) : [];
    const curArea = c.area || '';
    const curTj = formatTjLabel(c.tjNumber) || c.tjNumber || '';
    const matchesDefinedArea =
      !curArea ||
      ponAreas.some((a) => a.name.trim().toLowerCase() === curArea.trim().toLowerCase());
    const matchesDefinedTj =
      !curTj ||
      ponTjs.some((t) => t.name.trim().toLowerCase() === curTj.trim().toLowerCase());

    setEditing(c);
    setCustId(c.custId);
    setName(c.name);
    setMobile(c.mobile);
    setPackageName(c.packageName);
    setNetBill(String(c.netBill));
    setBalance(String(c.balance));
    setExpDate(c.expDate);
    setStatus(c.status);
    setPonId(resolvedPon);
    setArea(curArea);
    setTjNumber(curTj);
    setOltToTjMeters(
      c.oltToTjMeters !== undefined && c.oltToTjMeters !== null ? String(c.oltToTjMeters) : ''
    );
    setTjDistanceMeters(
      c.tjDistanceMeters !== undefined && c.tjDistanceMeters !== null
        ? String(c.tjDistanceMeters)
        : ''
    );
    setPppoeUsername(c.pppoeUsername || '');
    setOnuMac(c.onuMac || '');
    setCustomAreaMode(Boolean(curArea) && !matchesDefinedArea);
    setCustomTjMode(Boolean(curTj) && ponTjs.length > 0 && !matchesDefinedTj);
    setLastPaymentDate(c.lastPaymentDate || '');
    setIsNewConnection(isNewConnectionCustomer(c, referenceDate));
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        custId: custId.trim(),
        name: name.trim(),
        mobile: mobile.trim(),
        packageName: packageName.trim(),
        netBill: Number(netBill) || 0,
        balance: Number(balance) || 0,
        expDate,
        status,
        ponId: ponId.trim(),
        area: area.trim(),
        tjNumber: tjNumber.trim(),
        ...(oltToTjMeters.trim() ? { oltToTjMeters: Number(oltToTjMeters) } : {}),
        ...(tjDistanceMeters.trim() ? { tjDistanceMeters: Number(tjDistanceMeters) } : {}),
        pppoeUsername: pppoeUsername.trim(),
        onuMac: onuMac.trim(),
        ...(lastPaymentDate.trim() ? { lastPaymentDate: lastPaymentDate.trim() } : {}),
        isNewConnection,
      };
      if (editing) {
        await onUpdateCustomer(editing.id, payload);
      } else {
        await onCreateCustomer(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  }

  function handleWhatsApp(c: Customer) {
    const isExpired = getDaysUntilExpiry(c.expDate, referenceDate) < 0;
    onOpenWhatsApp({
      title: isExpired ? `Expired Notice — ${c.name}` : `Due Reminder — ${c.name}`,
      subtitle: `ID: ${c.custId} · Mobile: ${c.mobile}`,
      recipientMobile: c.mobile,
      message: buildCustomerReminderMessage(c, referenceDate),
    });
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              aria-label="Search customers"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, Name, Mobile, Area, TJ..."
              className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <select
            aria-label="Filter by PON group"
            value={ponFilter}
            onChange={(e) => {
              setPonFilter(e.target.value);
              setAreaFilter('all');
              setTjFilter('all');
            }}
            className="glass-input rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 shrink-0"
          >
            <option value="all">All PONs ({pons.length})</option>
            {pons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="unassigned">Unassigned PON</option>
          </select>

          <select
            aria-label="Filter by Area"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="glass-input rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 shrink-0"
          >
            <option value="all">All Areas ({areaOptions.length})</option>
            {areaOptions.map((ar) => (
              <option key={ar} value={ar}>
                {ar}
              </option>
            ))}
            <option value="__none__">No Area Tagged</option>
          </select>

          {tjOptions.length > 0 && (
            <select
              aria-label="Filter by TJ"
              value={tjFilter}
              onChange={(e) => setTjFilter(e.target.value)}
              className="glass-input rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 shrink-0"
            >
              <option value="all">All TJs ({tjOptions.length})</option>
              {tjOptions.map((tj) => (
                <option key={tj} value={tj}>
                  {tj}
                </option>
              ))}
              <option value="__none__">No TJ Tagged</option>
            </select>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0">
            {(['all', 'New Connection', 'Active', 'Expiring Soon', 'Expired', 'Due'] as StatusFilter[]).map(
              (sf) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setStatusFilter(sf)}
                  className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === sf
                      ? sf === 'New Connection'
                        ? 'bg-sky-600 text-white'
                        : 'bg-emerald-600 text-white'
                      : 'bg-white/70 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-emerald-500/40'
                  }`}
                >
                  {sf === 'all'
                    ? `All (${customers.length})`
                    : sf === 'New Connection'
                      ? `${NEW_CONNECTION_TAG_LABEL} (${newConnectionCount})`
                      : sf}
                </button>
              )
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Add Customer
        </button>
      </section>

      {/* Customer Directory Cards (Mobile) & Table (Desktop) */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {filteredCustomers.length === 0 ? (
            <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
              No customers match your current filter.
            </p>
          ) : (
            filteredCustomers.map((c) => {
              const effective = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
              const isExpired = effective === 'Expired';
              const isExpiringSoon = effective === 'Expiring Soon';
              const paid = isCustomerPaid(c, referenceDate);
              const paymentAgo = paid ? getCustomerPaymentAgoLabel(c, referenceDate) : null;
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
                      <CustomerTelemetryInline
                        customer={c}
                        mikrotikSessions={mikrotikSessions}
                        oltOnus={oltOnus}
                      />
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatTaka(c.netBill)}
                      </p>
                      <p
                        className={`font-mono-num text-[11px] font-bold whitespace-nowrap ${
                          c.balance < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : paid
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {c.balance < 0
                          ? `Due ${formatTaka(Math.abs(c.balance))}`
                          : paid
                            ? 'Paid'
                            : 'Expired'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] sm:text-xs gap-2">
                    <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                      Exp: {formatLongDate(c.expDate)}
                    </span>
                    <div className="text-right min-w-0">
                      <span
                        className={`font-bold whitespace-nowrap ${
                          isExpired
                            ? 'text-rose-600 dark:text-rose-400'
                            : isExpiringSoon
                              ? 'text-amber-700 dark:text-amber-400'
                              : effective === 'Disabled'
                                ? 'text-slate-500'
                                : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {effective}
                      </span>
                      {paymentAgo && (
                        <p className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 truncate">
                          {paymentAgo.bengali}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-0.5">
                    <a
                      href={`tel:${sanitizePhoneForTel(c.mobile)}`}
                      aria-label={`Call ${c.name}`}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/85 dark:bg-slate-800/85 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      Call
                    </a>
                    <button
                      type="button"
                      onClick={() => handleWhatsApp(c)}
                      aria-label={`WhatsApp ${c.name}`}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600/15 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(c)}
                      aria-label={`Edit ${c.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-300/80 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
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
                <th className="py-3.5 px-3">Cust ID</th>
                <th className="py-3.5 px-3">Customer · PPPoE ID</th>
                <th className="py-3.5 px-3">Mobile</th>
                <th className="py-3.5 px-3">Package</th>
                <th className="py-3.5 px-3 text-right">Net Bill</th>
                <th className="py-3.5 px-3 text-right">Balance</th>
                <th className="py-3.5 px-3">Exp Date</th>
                <th className="py-3.5 px-3">Status</th>
                <th className="py-3.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-sm">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No customers match your current filter.
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((c) => {
                  const effective = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
                  const isExpired = effective === 'Expired';
                  const isExpiringSoon = effective === 'Expiring Soon';
                  const paid = isCustomerPaid(c, referenceDate);
                  const paymentAgo = paid
                    ? getCustomerPaymentAgoLabel(c, referenceDate)
                    : null;
                  const newConnDays = getNewConnectionRemainingDays(c, referenceDate);
                  const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="py-3.5 px-3 font-mono-num text-xs font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {c.custId}
                      </td>
                      <td className="py-3.5 px-3 max-w-[260px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-bold text-slate-900 dark:text-white">{c.name}</p>
                          {newConnDays !== null && (
                            <span
                              title={`${NEW_CONNECTION_TAG_LABEL} · আরও ${toBengaliDigits(newConnDays)} দিন (${formatLongDate(c.newConnectionUntil || '')} পর্যন্ত)`}
                              className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap"
                            >
                              {NEW_CONNECTION_TAG_LABEL}
                            </span>
                          )}
                        </div>
                        {c.pppoeUsername && (
                          <p className="font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                            {c.pppoeUsername}
                          </p>
                        )}
                        {(ponName || areaName || tjLabel) && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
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
                        <CustomerTelemetryInline
                          customer={c}
                          mikrotikSessions={mikrotikSessions}
                          oltOnus={oltOnus}
                        />
                      </td>
                      <td className="py-3.5 px-3 font-mono-num text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {c.mobile}
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {c.packageName}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatTaka(c.netBill)}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-right font-mono-num text-xs font-bold whitespace-nowrap ${
                          c.balance < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : paid
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {c.balance < 0 ? (
                          <span>Due -{formatTaka(Math.abs(c.balance))}</span>
                        ) : paid ? (
                          <span>{formatTaka(c.balance)} · Paid</span>
                        ) : (
                          <span>{formatTaka(c.balance)}</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatLongDate(c.expDate)}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-bold ${
                            isExpired
                              ? 'text-rose-600 dark:text-rose-400'
                              : isExpiringSoon
                                ? 'text-amber-700 dark:text-amber-400'
                                : effective === 'Disabled'
                                  ? 'text-slate-500'
                                  : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {effective}
                        </span>
                        {paymentAgo && (
                          <p
                            title={`Payment Date: ${paymentAgo.dateFormatted}`}
                            className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 mt-0.5"
                          >
                            {paymentAgo.bengali}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <a
                            href={`tel:${sanitizePhoneForTel(c.mobile)}`}
                            aria-label={`Call ${c.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Phone className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleWhatsApp(c)}
                            aria-label={`WhatsApp ${c.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            aria-label={`Edit ${c.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteId === c.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await onDeleteCustomer(c.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded-lg bg-rose-600 hover:bg-rose-700 px-2.5 py-1.5 text-xs font-bold text-white"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              aria-label={`Delete ${c.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-form-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="glass-panel w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
              <h2
                id="customer-form-title"
                className="text-base font-extrabold text-slate-900 dark:text-white"
              >
                {editing ? `Edit Customer — ${editing.name}` : 'Add New Customer'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close customer form"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="cust-id-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Cust ID
                  </label>
                  <input
                    id="cust-id-input"
                    type="text"
                    value={custId}
                    onChange={(e) => setCustId(e.target.value)}
                    required
                    placeholder="15050"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-name-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Customer Name
                  </label>
                  <input
                    id="cust-name-input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    placeholder="Customer Full Name"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-mobile-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Mobile
                  </label>
                  <input
                    id="cust-mobile-input"
                    type="tel"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    required
                    placeholder="017XXXXXXXX"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-pkg-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Package
                  </label>
                  <input
                    id="cust-pkg-input"
                    type="text"
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    required
                    placeholder="50 Mbps"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-bill-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Net Bill (৳)
                  </label>
                  <input
                    id="cust-bill-input"
                    type="number"
                    min={0}
                    value={netBill}
                    onChange={(e) => setNetBill(e.target.value)}
                    required
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-bal-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Balance (negative = due, e.g. -525)
                  </label>
                  <input
                    id="cust-bal-input"
                    type="number"
                    value={balance}
                    onChange={(e) => setBalance(e.target.value)}
                    required
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-exp-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Exp Date
                  </label>
                  <input
                    id="cust-exp-input"
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    required
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cust-status-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Status
                  </label>
                  <select
                    id="cust-status-input"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CustomerStatus)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                  >
                    <option value="Active">Active</option>
                    <option value="Expired">Expired</option>
                    <option value="Disabled">Disabled</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {pons.length > 0 && (
                  <div>
                    <label
                      htmlFor="cust-pon-select"
                      className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      PON Group (Optional)
                    </label>
                    <select
                      id="cust-pon-select"
                      value={ponId}
                      onChange={(e) => {
                        const nextPon = e.target.value;
                        setPonId(nextPon);
                        setCustomAreaMode(false);
                        setCustomTjMode(false);
                        if (nextPon) {
                          const nextAreas = getAreasForPon(areas, nextPon);
                          if (
                            area &&
                            !nextAreas.some(
                              (a) => a.name.trim().toLowerCase() === area.trim().toLowerCase()
                            )
                          ) {
                            setArea('');
                          }
                          const nextTjs = getTjsForPon(tjBoxes, nextPon);
                          const normTj = (formatTjLabel(tjNumber) || tjNumber).trim().toLowerCase();
                          if (
                            normTj &&
                            !nextTjs.some((t) => t.name.trim().toLowerCase() === normTj)
                          ) {
                            setTjNumber('');
                          }
                        }
                      }}
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      <option value="">-- Select PON --</option>
                      {pons.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="cust-area-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Area (Optional)
                  </label>
                  {modalPonAreas.length > 0 && !customAreaMode ? (
                    <select
                      id="cust-area-input"
                      value={area}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setCustomAreaMode(true);
                          setArea('');
                        } else {
                          setArea(e.target.value);
                        }
                      }}
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      <option value="">-- Select Area --</option>
                      {modalPonAreas.map((a) => (
                        <option key={a.id} value={a.name}>
                          {a.name}
                        </option>
                      ))}
                      <option value="__custom__">+ Type Custom Area...</option>
                    </select>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <input
                        id="cust-area-input"
                        type="text"
                        value={area}
                        onChange={(e) => setArea(e.target.value)}
                        placeholder="Rupsha East"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                      {modalPonAreas.length > 0 && customAreaMode && (
                        <button
                          type="button"
                          onClick={() => setCustomAreaMode(false)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                        >
                          List
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="cust-tj-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    TJ Box (inside PON · Optional)
                  </label>
                  {modalPonTjs.length > 0 && !customTjMode ? (
                    <select
                      id="cust-tj-input"
                      value={tjNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__custom__') {
                          setCustomTjMode(true);
                          setTjNumber('');
                        } else {
                          setTjNumber(val);
                          const chosen = modalPonTjs.find((t) => t.name === val);
                          if (chosen) {
                            if (chosen.area) setArea(chosen.area);
                            if (chosen.oltToTjMeters !== undefined) {
                              setOltToTjMeters(String(chosen.oltToTjMeters));
                            }
                          }
                        }
                      }}
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                    >
                      <option value="">-- Select TJ in PON --</option>
                      {modalPonTjs.map((t) => (
                        <option key={t.id} value={t.name}>
                          {t.name}
                          {t.area ? ` · ${t.area}` : ''}
                          {t.oltToTjMeters !== undefined ? ` (${t.oltToTjMeters} m)` : ''}
                        </option>
                      ))}
                      <option value="__custom__">+ Type Custom TJ...</option>
                    </select>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <input
                        id="cust-tj-input"
                        type="text"
                        value={tjNumber}
                        onChange={(e) => setTjNumber(e.target.value)}
                        placeholder="e.g. TJ-12 or 12"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                      />
                      {modalPonTjs.length > 0 && customTjMode && (
                        <button
                          type="button"
                          onClick={() => setCustomTjMode(false)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                        >
                          List
                        </button>
                      )}
                    </div>
                  )}
                  {tjNumber.trim() && (
                    <p className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 mt-1 font-mono-num">
                      Tag: {formatTjLabel(tjNumber)}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="cust-olttjdist-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    OLT → TJ Distance (m · Optional)
                  </label>
                  <input
                    id="cust-olttjdist-input"
                    type="number"
                    min={0}
                    value={oltToTjMeters}
                    onChange={(e) => setOltToTjMeters(e.target.value)}
                    placeholder="e.g. 365"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cust-tjdist-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    TJ → User Drop (m · Optional)
                  </label>
                  <input
                    id="cust-tjdist-input"
                    type="number"
                    min={0}
                    value={tjDistanceMeters}
                    onChange={(e) => setTjDistanceMeters(e.target.value)}
                    placeholder="e.g. 55"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                  {(oltToTjMeters.trim() || tjDistanceMeters.trim()) && (() => {
                    const trunk = oltToTjMeters.trim() ? Number(oltToTjMeters.trim()) : 0;
                    const drop = tjDistanceMeters.trim() ? Number(tjDistanceMeters.trim()) : 0;
                    if (
                      Number.isFinite(trunk) &&
                      Number.isFinite(drop) &&
                      trunk > 0
                    ) {
                      return (
                        <p className="text-[11px] font-bold text-sky-700 dark:text-sky-300 mt-1 font-mono-num">
                          Total from OLT to User: {Math.round(trunk + drop).toLocaleString('en-US')} m
                        </p>
                      );
                    }
                    return null;
                  })()}
                </div>

                <div>
                  <label
                    htmlFor="cust-lastpay-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Last Payment Date (Optional)
                  </label>
                  <input
                    id="cust-lastpay-input"
                    type="date"
                    value={lastPaymentDate}
                    onChange={(e) => setLastPaymentDate(e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                  {lastPaymentDate && (() => {
                    const ago = getPaymentAgoLabel(lastPaymentDate, referenceDate);
                    return ago ? (
                      <p className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 mt-1">
                        {ago.bengali}
                      </p>
                    ) : null;
                  })()}
                </div>

                <div>
                  <label
                    htmlFor="cust-pppoe-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    PPPoE Username (MikroTik · Optional)
                  </label>
                  <input
                    id="cust-pppoe-input"
                    type="text"
                    value={pppoeUsername}
                    onChange={(e) => setPppoeUsername(e.target.value)}
                    placeholder="e.g. bakkar15000@sp"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cust-onumac-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    ONU MAC / SN (VSOL OLT · Optional)
                  </label>
                  <input
                    id="cust-onumac-input"
                    type="text"
                    value={onuMac}
                    onChange={(e) => setOnuMac(e.target.value)}
                    placeholder="A4:2B:B0:15:01:01"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-sky-500/30 bg-sky-500/[0.07] px-3.5 py-2.5">
                <label
                  htmlFor="cust-new-conn-checkbox"
                  className="flex items-start gap-2.5 cursor-pointer"
                >
                  <input
                    id="cust-new-conn-checkbox"
                    type="checkbox"
                    checked={isNewConnection}
                    onChange={(e) => setIsNewConnection(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  <div>
                    <span className="block text-xs font-bold text-slate-900 dark:text-white">
                      {NEW_CONNECTION_TAG_LABEL} ট্যাগ (New Connection Tag — অটো {toBengaliDigits(DEFAULT_NEW_CONNECTION_DAYS)} দিন)
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {isNewConnection
                        ? `ট্যাগ সক্রিয় থাকবে ${formatLongDate(
                            editing?.newConnectionUntil && editing.newConnectionUntil >= referenceDate
                              ? editing.newConnectionUntil
                              : addDaysToISO(referenceDate, DEFAULT_NEW_CONNECTION_DAYS)
                          )} পর্যন্ত।`
                        : 'ট্যাগ বন্ধ রয়েছে।'}
                    </span>
                  </div>
                </label>
              </div>

              {formError && (
                <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-sm font-bold text-white"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
