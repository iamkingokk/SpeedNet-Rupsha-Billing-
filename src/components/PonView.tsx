import {
  Check,
  Edit3,
  FolderPlus,
  MapPin,
  MessageCircle,
  Network,
  Phone,
  Plus,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  Customer,
  MikrotikSession,
  PonArea,
  PonGroup,
  VsolOnuRecord,
} from '../types/portal';
import {
  buildCustomerReminderMessage,
  formatLongDate,
  formatTaka,
  getCustomerDueAmount,
  getDaysUntilExpiry,
  getEffectiveCustomerStatus,
  isCustomerPaid,
  sanitizePhoneForTel,
} from '../utils/billing';
import {
  filterCustomersByPonAndArea,
  formatTjLabel,
  getAreasForPon,
  getCustomerLocationTagParts,
  resolveCustomerPonId,
  summarizePonGroups,
  type PonSelection,
} from '../utils/pon';
import { CustomerTelemetryInline } from './CustomerTelemetryInline';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface PonViewProps {
  pons: PonGroup[];
  areas: PonArea[];
  customers: Customer[];
  mikrotikSessions?: MikrotikSession[];
  oltOnus?: VsolOnuRecord[];
  referenceDate: string;
  loading?: boolean;
  onCreatePon: (payload: { name: string; description?: string }) => Promise<void>;
  onUpdatePon: (id: string, payload: { name: string; description?: string }) => Promise<void>;
  onDeletePon: (id: string) => Promise<void>;
  onCreateArea: (payload: { ponId: string; name: string }) => Promise<void>;
  onUpdateArea: (id: string, payload: { ponId: string; name: string }) => Promise<void>;
  onDeleteArea: (id: string) => Promise<void>;
  onAssignCustomers: (payload: {
    customerIds: string[];
    ponId: string;
    area?: string;
    tjNumber?: string;
  }) => Promise<void>;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

export function PonView({
  pons,
  areas,
  customers,
  mikrotikSessions = [],
  oltOnus = [],
  referenceDate,
  loading = false,
  onCreatePon,
  onUpdatePon,
  onDeletePon,
  onCreateArea,
  onUpdateArea,
  onDeleteArea,
  onAssignCustomers,
  onOpenWhatsApp,
}: PonViewProps) {
  const [selectedPonId, setSelectedPonId] = useState<PonSelection>('all');
  const [selectedAreaName, setSelectedAreaName] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Confirm deletes
  const [confirmDeletePonId, setConfirmDeletePonId] = useState<string | null>(null);
  const [confirmDeleteAreaId, setConfirmDeleteAreaId] = useState<string | null>(null);

  // Create/Edit PON Modal
  const [ponModalOpen, setPonModalOpen] = useState(false);
  const [editingPon, setEditingPon] = useState<PonGroup | null>(null);
  const [ponName, setPonName] = useState('');
  const [ponDesc, setPonDesc] = useState('');
  const [ponSaving, setPonSaving] = useState(false);
  const [ponError, setPonError] = useState<string | null>(null);

  // Create/Edit Area Modal
  const [areaModalOpen, setAreaModalOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<PonArea | null>(null);
  const [areaPonId, setAreaPonId] = useState('');
  const [areaName, setAreaName] = useState('');
  const [areaSaving, setAreaSaving] = useState(false);
  const [areaError, setAreaError] = useState<string | null>(null);

  // Assign / Tag Customers Modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignPonId, setAssignPonId] = useState('');
  const [assignAreaName, setAssignAreaName] = useState('');
  const [assignTjNumber, setAssignTjNumber] = useState('');
  const [assignClearTj, setAssignClearTj] = useState(false);
  const [assignCustomAreaMode, setAssignCustomAreaMode] = useState(false);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignSelectedIds, setAssignSelectedIds] = useState<Set<string>>(new Set());
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const overview = useMemo(
    () => summarizePonGroups(pons, areas, customers, referenceDate),
    [pons, areas, customers, referenceDate]
  );

  const ponById = useMemo(() => {
    const map = new Map<string, PonGroup>();
    for (const p of pons) map.set(p.id, p);
    return map;
  }, [pons]);

  // Keep selection valid if a PON was deleted
  const effectivePonId: PonSelection = useMemo(() => {
    if (selectedPonId === 'all' || selectedPonId === 'unassigned') return selectedPonId;
    return ponById.has(selectedPonId) ? selectedPonId : 'all';
  }, [ponById, selectedPonId]);

  const activePonSummary = useMemo(
    () => overview.ponSummaries.find((s) => s.pon.id === effectivePonId) || null,
    [overview.ponSummaries, effectivePonId]
  );

  const visibleAreas = useMemo(() => {
    if (effectivePonId === 'unassigned') return [];
    if (effectivePonId === 'all') {
      return overview.ponSummaries.flatMap((ps) =>
        ps.areas.map((a) => ({ ...a, ponName: ps.pon.name }))
      );
    }
    return (activePonSummary?.areas || []).map((a) => ({
      ...a,
      ponName: activePonSummary?.pon.name || '',
    }));
  }, [activePonSummary, effectivePonId, overview.ponSummaries]);

  const filteredCustomers = useMemo(
    () =>
      filterCustomersByPonAndArea({
        customers,
        pons,
        areas,
        selectedPonId: effectivePonId,
        selectedAreaName,
        searchQuery: search,
      }),
    [areas, customers, effectivePonId, pons, search, selectedAreaName]
  );

  const assignModalAreas = useMemo(
    () => (assignPonId ? getAreasForPon(areas, assignPonId) : []),
    [areas, assignPonId]
  );

  const assignCandidateCustomers = useMemo(() => {
    const q = assignSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      const { ponName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
      return (
        c.custId.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        String(c.area || '').toLowerCase().includes(q) ||
        String(ponName || '').toLowerCase().includes(q) ||
        String(c.tjNumber || '').toLowerCase().includes(q) ||
        String(tjLabel || '').toLowerCase().includes(q)
      );
    });
  }, [areas, assignSearch, customers, pons]);

  function selectPon(id: PonSelection) {
    setSelectedPonId(id);
    setSelectedAreaName('all');
  }

  function openCreatePonModal() {
    setEditingPon(null);
    const nextNum = pons.length + 1;
    setPonName(`PON-${nextNum}`);
    setPonDesc('');
    setPonError(null);
    setPonModalOpen(true);
  }

  function openEditPonModal(pon: PonGroup) {
    setEditingPon(pon);
    setPonName(pon.name);
    setPonDesc(pon.description || '');
    setPonError(null);
    setPonModalOpen(true);
  }

  async function handleSavePon(e: React.FormEvent) {
    e.preventDefault();
    setPonError(null);
    const trimmed = ponName.trim();
    if (!trimmed) {
      setPonError('PON name is required.');
      return;
    }
    setPonSaving(true);
    try {
      if (editingPon) {
        await onUpdatePon(editingPon.id, {
          name: trimmed,
          description: ponDesc.trim(),
        });
      } else {
        await onCreatePon({
          name: trimmed,
          description: ponDesc.trim(),
        });
      }
      setPonModalOpen(false);
    } catch (err) {
      setPonError(err instanceof Error ? err.message : 'Failed to save PON.');
    } finally {
      setPonSaving(false);
    }
  }

  function openCreateAreaModal(presetPonId?: string) {
    setEditingArea(null);
    const defaultPon =
      presetPonId ||
      (effectivePonId !== 'all' && effectivePonId !== 'unassigned'
        ? effectivePonId
        : pons[0]?.id || '');
    setAreaPonId(defaultPon);
    setAreaName('');
    setAreaError(null);
    setAreaModalOpen(true);
  }

  function openEditAreaModal(area: PonArea) {
    setEditingArea(area);
    setAreaPonId(area.ponId);
    setAreaName(area.name);
    setAreaError(null);
    setAreaModalOpen(true);
  }

  async function handleSaveArea(e: React.FormEvent) {
    e.preventDefault();
    setAreaError(null);
    if (!areaPonId) {
      setAreaError('Please select a PON first.');
      return;
    }
    const trimmed = areaName.trim();
    if (!trimmed) {
      setAreaError('Area name is required.');
      return;
    }
    setAreaSaving(true);
    try {
      if (editingArea) {
        await onUpdateArea(editingArea.id, {
          ponId: areaPonId,
          name: trimmed,
        });
      } else {
        await onCreateArea({
          ponId: areaPonId,
          name: trimmed,
        });
      }
      setAreaModalOpen(false);
    } catch (err) {
      setAreaError(err instanceof Error ? err.message : 'Failed to save Area.');
    } finally {
      setAreaSaving(false);
    }
  }

  function openAssignModal(presetCustomerIds?: string[]) {
    const singleCustomer =
      presetCustomerIds?.length === 1
        ? customers.find((c) => c.id === presetCustomerIds[0]) || null
        : null;
    const singleResolvedPon = singleCustomer
      ? resolveCustomerPonId(singleCustomer, pons, areas) || ''
      : '';

    const defaultPon = singleCustomer
      ? singleResolvedPon
      : effectivePonId !== 'all' && effectivePonId !== 'unassigned'
        ? effectivePonId
        : pons[0]?.id || '';
    const nextArea = singleCustomer
      ? singleCustomer.area || ''
      : selectedAreaName !== 'all'
        ? selectedAreaName
        : '';
    const ponAreas = defaultPon ? getAreasForPon(areas, defaultPon) : [];
    const matchesKnownArea =
      !nextArea ||
      ponAreas.some((a) => a.name.trim().toLowerCase() === nextArea.trim().toLowerCase());

    setAssignPonId(defaultPon);
    setAssignAreaName(nextArea);
    setAssignTjNumber(singleCustomer ? singleCustomer.tjNumber || '' : '');
    setAssignClearTj(false);
    setAssignCustomAreaMode(Boolean(nextArea) && ponAreas.length > 0 && !matchesKnownArea);
    setAssignSearch('');
    setAssignSelectedIds(new Set(presetCustomerIds || []));
    setAssignError(null);
    setAssignModalOpen(true);
  }

  function toggleAssignCustomer(id: string) {
    setAssignSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleSaveAssign(e: React.FormEvent) {
    e.preventDefault();
    setAssignError(null);
    if (assignSelectedIds.size === 0) {
      setAssignError('Select at least one customer.');
      return;
    }
    const isSingle = assignSelectedIds.size === 1;
    const trimmedTj = assignTjNumber.trim();
    const shouldIncludeTj = isSingle || Boolean(trimmedTj) || assignClearTj;
    setAssignSaving(true);
    try {
      await onAssignCustomers({
        customerIds: Array.from(assignSelectedIds),
        ponId: assignPonId,
        area: assignAreaName.trim(),
        ...(shouldIncludeTj ? { tjNumber: assignClearTj ? '' : trimmedTj } : {}),
      });
      setAssignModalOpen(false);
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Failed to assign customers.');
    } finally {
      setAssignSaving(false);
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

  if (loading && pons.length === 0) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
        Loading PON & Area groups...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Banner & Primary Actions */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Network className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              PON & Area Groups (পন ও এরিয়া গ্রুপ)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                {pons.length}
              </span>{' '}
              PONs ·{' '}
              <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                {overview.totalAreasCount}
              </span>{' '}
              Areas ·{' '}
              <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                {overview.totalAssignedCount}
              </span>{' '}
              Assigned ·{' '}
              <span className="font-mono-num font-bold text-amber-700 dark:text-amber-400">
                {overview.unassignedCount}
              </span>{' '}
              Unassigned
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openCreateAreaModal()}
            disabled={pons.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Create Area
          </button>

          <button
            type="button"
            onClick={openCreatePonModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Create PON
          </button>
        </div>
      </section>

      {/* PON Cards Selector Grid */}
      <section aria-label="PON groups" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5">
        {/* All PONs Card */}
        <button
          type="button"
          onClick={() => selectPon('all')}
          aria-pressed={effectivePonId === 'all'}
          className={`glass-panel rounded-2xl p-3 sm:p-4 text-left transition-all duration-150 flex flex-col justify-between min-w-0 ${
            effectivePonId === 'all'
              ? 'ring-2 ring-emerald-500/90 bg-emerald-500/[0.06]'
              : 'hover:-translate-y-0.5'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                All PONs
              </p>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                সকল PON ও গ্রাহক
              </p>
            </div>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 shrink-0">
              {customers.length}
            </span>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 mt-2.5 sm:mt-3 font-mono-num truncate">
            {pons.length} PONs · {overview.totalAreasCount} Areas
          </p>
        </button>

        {/* Individual PON Cards */}
        {overview.ponSummaries.map((summary) => {
          const { pon } = summary;
          const isSelected = effectivePonId === pon.id;
          return (
            <div
              key={pon.id}
              className={`glass-panel rounded-2xl p-3 sm:p-4 transition-all duration-150 flex flex-col justify-between min-w-0 ${
                isSelected ? 'ring-2 ring-emerald-500/90 bg-emerald-500/[0.06]' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => selectPon(pon.id)}
                  aria-label={`Filter by ${pon.name}`}
                  aria-pressed={isSelected}
                  className="min-w-0 text-left flex-1 focus:outline-none"
                >
                  <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    {pon.name}
                  </p>
                  <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {pon.description || `${summary.areas.length} Areas`}
                  </p>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditPonModal(pon)}
                    aria-label={`Edit ${pon.name}`}
                    className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Edit3 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  </button>
                  {confirmDeletePonId === pon.id ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeletePon(pon.id);
                        setConfirmDeletePonId(null);
                      }}
                      aria-label={`Confirm delete ${pon.name}`}
                      className="rounded-lg bg-rose-600 hover:bg-rose-700 px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-bold text-white whitespace-nowrap"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePonId(pon.id)}
                      aria-label={`Delete ${pon.name}`}
                      className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                    >
                      <Trash2 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => selectPon(pon.id)}
                className="mt-2.5 sm:mt-3 pt-2 sm:pt-2.5 border-t border-slate-200/60 dark:border-slate-800/80 flex items-center justify-between gap-1.5 text-left w-full"
              >
                <span className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-mono-num truncate">
                  {summary.customerCount} Users · {summary.areas.length} Areas
                </span>
                <span
                  className={`font-mono-num text-[11px] sm:text-xs font-bold whitespace-nowrap ${
                    summary.totalDue > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {summary.totalDue > 0
                    ? `Due ${formatTaka(summary.totalDue)}`
                    : formatTaka(summary.totalBill)}
                </span>
              </button>
            </div>
          );
        })}

        {/* Unassigned Customers Card */}
        <button
          type="button"
          onClick={() => selectPon('unassigned')}
          aria-pressed={effectivePonId === 'unassigned'}
          className={`glass-panel rounded-2xl p-3 sm:p-4 text-left transition-all duration-150 flex flex-col justify-between min-w-0 ${
            effectivePonId === 'unassigned'
              ? 'ring-2 ring-amber-500/90 bg-amber-500/[0.06]'
              : 'hover:-translate-y-0.5'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                Unassigned
              </p>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                গ্রুপ ছাড়া গ্রাহক
              </p>
            </div>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-amber-700 dark:text-amber-400 shrink-0">
              {overview.unassignedCount}
            </span>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 mt-2.5 sm:mt-3 font-mono-num truncate">
            Due {formatTaka(overview.unassignedDue)}
          </p>
        </button>
      </section>

      {/* Areas Management Panel */}
      {effectivePonId !== 'unassigned' && (
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                {activePonSummary
                  ? `Areas in ${activePonSummary.pon.name} (${visibleAreas.length})`
                  : `All Areas (${visibleAreas.length})`}
              </h3>
            </div>
            <button
              type="button"
              onClick={() =>
                openCreateAreaModal(
                  effectivePonId !== 'all' ? effectivePonId : undefined
                )
              }
              disabled={pons.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {activePonSummary ? `Add Area to ${activePonSummary.pon.name}` : 'Add Area'}
            </button>
          </div>

          {visibleAreas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300/80 dark:border-slate-700/80 p-5 text-center">
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                {activePonSummary
                  ? `${activePonSummary.pon.name}-এ এখনো কোনো Area যোগ করা হয়নি।`
                  : 'এখনো কোনো Area তৈরি করা হয়নি।'}
              </p>
              <button
                type="button"
                onClick={() =>
                  openCreateAreaModal(
                    effectivePonId !== 'all' ? effectivePonId : undefined
                  )
                }
                disabled={pons.length === 0}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Create First Area
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedAreaName('all')}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                  selectedAreaName === 'all'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white/75 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/40'
                }`}
              >
                All Areas
              </button>

              {visibleAreas.map((item) => {
                const isAreaActive =
                  selectedAreaName.toLowerCase() === item.area.name.trim().toLowerCase();
                return (
                  <div
                    key={item.area.id}
                    className={`inline-flex items-center rounded-xl border transition-colors ${
                      isAreaActive
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200/80 dark:border-slate-700 bg-white/75 dark:bg-slate-800/75 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedAreaName(isAreaActive ? 'all' : item.area.name)
                      }
                      className="px-3 py-2 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>{item.area.name}</span>
                      {effectivePonId === 'all' && (
                        <span
                          className={`text-[11px] font-medium ${
                            isAreaActive ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          · {item.ponName}
                        </span>
                      )}
                      <span
                        className={`font-mono-num text-[11px] ${
                          isAreaActive
                            ? 'text-emerald-100'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        ({item.customerCount})
                      </span>
                    </button>

                    <div className="flex items-center pr-1.5 gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEditAreaModal(item.area)}
                        aria-label={`Edit area ${item.area.name}`}
                        className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors ${
                          isAreaActive
                            ? 'hover:bg-white/20 text-white'
                            : 'hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>

                      {confirmDeleteAreaId === item.area.id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteArea(item.area.id);
                            setConfirmDeleteAreaId(null);
                            if (isAreaActive) setSelectedAreaName('all');
                          }}
                          aria-label={`Confirm delete area ${item.area.name}`}
                          className="rounded-md bg-rose-600 hover:bg-rose-700 px-1.5 py-0.5 text-[10px] font-bold text-white"
                        >
                          Del
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAreaId(item.area.id)}
                          aria-label={`Delete area ${item.area.name}`}
                          className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors ${
                            isAreaActive
                              ? 'hover:bg-white/20 text-white'
                              : 'hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-500 dark:text-rose-400'
                          }`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Customers in Selected PON / Area */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200/70 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
              {effectivePonId === 'all'
                ? 'All Customers'
                : effectivePonId === 'unassigned'
                  ? 'Unassigned Customers'
                  : `${activePonSummary?.pon.name || 'PON'} Customers`}
              {selectedAreaName !== 'all' ? ` — ${selectedAreaName}` : ''} (
              <span className="font-mono-num">{filteredCustomers.length}</span>)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              গ্রাহকদের PON, Area ও TJ নম্বর অনুযায়ী তালিকা এবং দ্রুত ট্যাগ পরিবর্তন
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                aria-label="Search PON customers"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, Name, Mobile, Area, TJ..."
                className="glass-input w-full sm:w-60 rounded-xl pl-9 pr-3 py-2 text-xs sm:text-sm"
              />
            </div>

            <button
              type="button"
              onClick={() => openAssignModal()}
              disabled={customers.length === 0 || pons.length === 0}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3.5 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Tag / Assign Customers
            </button>
          </div>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {filteredCustomers.length === 0 ? (
            <p className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
              No customers found in this PON / Area filter.
            </p>
          ) : (
            filteredCustomers.map((c) => {
              const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(c, pons, areas);
              const effective = getEffectiveCustomerStatus(c, referenceDate);
              const paid = isCustomerPaid(c, referenceDate);
              const due = getCustomerDueAmount(c);
              return (
                <div key={c.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                        {c.name}
                      </p>
                      <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400 truncate">
                        ID: {c.custId} · {c.mobile} · {c.packageName}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                        <span
                          className={`font-semibold ${
                            ponName
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {ponName || 'Unassigned'}
                        </span>
                        {areaName ? ` · ${areaName}` : ''}
                        {tjLabel && (
                          <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                            {' '}
                            · {tjLabel}
                          </span>
                        )}
                      </p>
                      <CustomerTelemetryInline
                        customer={c}
                        mikrotikSessions={mikrotikSessions}
                        oltOnus={oltOnus}
                      />
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-white">
                        {formatTaka(c.netBill)}
                      </p>
                      <p
                        className={`font-mono-num text-[11px] font-bold ${
                          due > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : paid
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {due > 0 ? `Due ${formatTaka(due)}` : effective}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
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
                      onClick={() => openAssignModal([c.id])}
                      aria-label={`Tag PON, Area, and TJ for ${c.name}`}
                      className="inline-flex items-center justify-center rounded-xl border border-slate-300/80 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                    >
                      Tag / Move
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/70 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                <th className="py-3.5 px-3">Cust ID</th>
                <th className="py-3.5 px-3">Customer Name</th>
                <th className="py-3.5 px-3">PON · Area · TJ</th>
                <th className="py-3.5 px-3">Mobile & Package</th>
                <th className="py-3.5 px-3 text-right">Net Bill</th>
                <th className="py-3.5 px-3 text-right">Due / Status</th>
                <th className="py-3.5 px-3">Exp Date</th>
                <th className="py-3.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-sm">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No customers found in this PON / Area filter.
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((c) => {
                  const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(
                    c,
                    pons,
                    areas
                  );
                  const effective = getEffectiveCustomerStatus(c, referenceDate);
                  const paid = isCustomerPaid(c, referenceDate);
                  const due = getCustomerDueAmount(c);
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="py-3.5 px-3 font-mono-num text-xs font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {c.custId}
                      </td>
                      <td className="py-3.5 px-3 max-w-[230px]">
                        <p className="font-bold text-slate-900 dark:text-white">{c.name}</p>
                        <CustomerTelemetryInline
                          customer={c}
                          mikrotikSessions={mikrotikSessions}
                          oltOnus={oltOnus}
                        />
                      </td>
                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            ponName
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {ponName || 'Unassigned'}
                        </span>
                        {areaName && (
                          <span className="text-slate-600 dark:text-slate-300">
                            {' '}
                            · {areaName}
                          </span>
                        )}
                        {tjLabel && (
                          <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                            {' '}
                            · {tjLabel}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <p className="font-mono-num text-xs text-slate-800 dark:text-slate-200">
                          {c.mobile}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {c.packageName}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatTaka(c.netBill)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-xs font-bold whitespace-nowrap">
                        {due > 0 ? (
                          <span className="text-rose-600 dark:text-rose-400">
                            Due -{formatTaka(due)}
                          </span>
                        ) : paid ? (
                          <span className="text-emerald-700 dark:text-emerald-400">Paid</span>
                        ) : (
                          <span className="text-rose-600 dark:text-rose-400">{effective}</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatLongDate(c.expDate)}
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
                            onClick={() => openAssignModal([c.id])}
                            aria-label={`Tag PON, Area, and TJ for ${c.name}`}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            Tag / Move
                          </button>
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

      {/* Create / Edit PON Modal */}
      {ponModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pon-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => setPonModalOpen(false)}
        >
          <div
            className="glass-panel w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
              <h2 id="pon-modal-title" className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingPon ? `Edit ${editingPon.name}` : 'Create New PON'}
              </h2>
              <button
                type="button"
                onClick={() => setPonModalOpen(false)}
                aria-label="Close PON modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePon} className="p-5 space-y-4">
              <div>
                <label
                  htmlFor="pon-name-input"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  PON Name
                </label>
                <input
                  id="pon-name-input"
                  type="text"
                  value={ponName}
                  onChange={(e) => setPonName(e.target.value)}
                  required
                  placeholder="e.g. PON-5"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="pon-desc-input"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Description / Note (Optional)
                </label>
                <input
                  id="pon-desc-input"
                  type="text"
                  value={ponDesc}
                  onChange={(e) => setPonDesc(e.target.value)}
                  placeholder="e.g. OLT Port 5 · Rupsha Bazar Line"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              {ponError && (
                <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {ponError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPonModalOpen(false)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ponSaving}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-sm font-bold text-white"
                >
                  {ponSaving ? 'Saving...' : editingPon ? 'Save PON' : 'Create PON'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Area Modal */}
      {areaModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="area-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => setAreaModalOpen(false)}
        >
          <div
            className="glass-panel w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
              <h2 id="area-modal-title" className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingArea ? `Edit Area — ${editingArea.name}` : 'Create New Area'}
              </h2>
              <button
                type="button"
                onClick={() => setAreaModalOpen(false)}
                aria-label="Close Area modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveArea} className="p-5 space-y-4">
              <div>
                <label
                  htmlFor="area-pon-select"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Select PON
                </label>
                <select
                  id="area-pon-select"
                  value={areaPonId}
                  onChange={(e) => setAreaPonId(e.target.value)}
                  required
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="">-- Choose PON --</option>
                  {pons.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="area-name-input"
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Area Name
                </label>
                <input
                  id="area-name-input"
                  type="text"
                  value={areaName}
                  onChange={(e) => setAreaName(e.target.value)}
                  required
                  placeholder="e.g. Rupsha East, Naihati, Samantasena"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              {areaError && (
                <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {areaError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAreaModalOpen(false)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={areaSaving}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-sm font-bold text-white"
                >
                  {areaSaving ? 'Saving...' : editingArea ? 'Save Area' : 'Create Area'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Customers to PON & Area Modal */}
      {assignModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => setAssignModalOpen(false)}
        >
          <div
            className="glass-panel w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
              <h2 id="assign-modal-title" className="text-base font-extrabold text-slate-900 dark:text-white">
                Tag / Assign Customers (PON · Area · TJ)
              </h2>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                aria-label="Close assign modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssign} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label
                    htmlFor="assign-pon-select"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Target PON
                  </label>
                  <select
                    id="assign-pon-select"
                    value={assignPonId}
                    onChange={(e) => {
                      setAssignPonId(e.target.value);
                      setAssignAreaName('');
                      setAssignCustomAreaMode(false);
                    }}
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned (No PON)</option>
                    {pons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="assign-area-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Target Area
                  </label>
                  {assignModalAreas.length > 0 && !assignCustomAreaMode ? (
                    <select
                      id="assign-area-input"
                      value={assignAreaName}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setAssignCustomAreaMode(true);
                          setAssignAreaName('');
                        } else {
                          setAssignAreaName(e.target.value);
                        }
                      }}
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      <option value="">-- Optional Area --</option>
                      {assignModalAreas.map((a) => (
                        <option key={a.id} value={a.name}>
                          {a.name}
                        </option>
                      ))}
                      <option value="__custom__">+ Type Custom Area...</option>
                    </select>
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        id="assign-area-input"
                        type="text"
                        value={assignAreaName}
                        onChange={(e) => setAssignAreaName(e.target.value)}
                        placeholder="Area name (optional)"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                      {assignModalAreas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setAssignCustomAreaMode(false)}
                          className="rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                        >
                          List
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="assign-tj-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    TJ Number / Box
                  </label>
                  <input
                    id="assign-tj-input"
                    type="text"
                    value={assignTjNumber}
                    disabled={assignClearTj}
                    onChange={(e) => setAssignTjNumber(e.target.value)}
                    placeholder="e.g. TJ-12 or 12"
                    className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-num disabled:opacity-50"
                  />
                  {assignTjNumber.trim() && !assignClearTj && (
                    <p className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 mt-1 font-mono-num">
                      Tag: {formatTjLabel(assignTjNumber)}
                    </p>
                  )}
                  {assignSelectedIds.size > 1 && (
                    <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={assignClearTj}
                        onChange={(e) => setAssignClearTj(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-rose-600"
                      />
                      Clear existing TJ
                    </label>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Select Customers ({assignSelectedIds.size} selected)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (assignSelectedIds.size === assignCandidateCustomers.length) {
                        setAssignSelectedIds(new Set());
                      } else {
                        setAssignSelectedIds(new Set(assignCandidateCustomers.map((c) => c.id)));
                      }
                    }}
                    className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    {assignSelectedIds.size === assignCandidateCustomers.length
                      ? 'Clear All'
                      : 'Select All Shown'}
                  </button>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="search"
                    aria-label="Filter customers to assign"
                    value={assignSearch}
                    onChange={(e) => setAssignSearch(e.target.value)}
                    placeholder="Filter by ID, Name, Mobile, Area, TJ..."
                    className="glass-input w-full rounded-xl pl-9 pr-3 py-2 text-xs sm:text-sm"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200/60 dark:divide-slate-800/80 bg-white/60 dark:bg-slate-900/50">
                  {assignCandidateCustomers.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      No matching customers found.
                    </p>
                  ) : (
                    assignCandidateCustomers.map((c) => {
                      const checked = assignSelectedIds.has(c.id);
                      const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(
                        c,
                        pons,
                        areas
                      );
                      return (
                        <label
                          key={c.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-emerald-500/[0.06]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAssignCustomer(c.id)}
                              className="h-4 w-4 rounded accent-emerald-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                {c.name}{' '}
                                <span className="font-mono-num text-xs font-semibold text-slate-500">
                                  #{c.custId}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {c.mobile} · {ponName || 'Unassigned'}
                                {areaName ? ` · ${areaName}` : ''}
                                {tjLabel ? ` · ${tjLabel}` : ''}
                              </p>
                            </div>
                          </div>
                          {checked && (
                            <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {assignError && (
                <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {assignError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignSaving}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2 text-sm font-bold text-white"
                >
                  {assignSaving
                    ? 'Assigning...'
                    : `Assign (${assignSelectedIds.size})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
