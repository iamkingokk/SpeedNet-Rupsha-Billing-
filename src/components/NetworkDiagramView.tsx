import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Edit3,
  GitBranch,
  Layers,
  MapPin,
  Maximize2,
  MessageCircle,
  Minus,
  Network,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  Router,
  Ruler,
  Save,
  Search,
  Server,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Customer,
  MikrotikSession,
  NetworkConnectionSummary,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import {
  buildCustomerReminderMessage,
  formatLongDate,
  formatTaka,
  getCustomerDueAmount,
  getDaysUntilExpiry,
  sanitizePhoneForTel,
} from '../utils/billing';
import { formatBytesCompact, formatDbm, formatDistanceMeters } from '../utils/network';
import {
  buildNetworkTopologyGraph,
  type TopologyNode,
  type TopologyStatusFilter,
  type TopologyVisualStatus,
} from '../utils/networkTopology';
import { collectUniqueAreaOptions, formatTjLabel, getTjsForPon } from '../utils/pon';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface NetworkDiagramViewProps {
  customers: Customer[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  mikrotikSessions: MikrotikSession[];
  oltOnus: VsolOnuRecord[];
  networkSummary?: NetworkConnectionSummary;
  referenceDate: string;
  onSyncNow?: () => Promise<void>;
  onCreatePon?: (payload: { name: string; description?: string }) => Promise<void>;
  onCreateTjBox?: (payload: {
    ponId: string;
    name: string;
    area?: string;
    parentTjId?: string;
    splitterRatio?: string;
    oltToTjMeters?: number;
    measuredPowerDbm?: number;
  }) => Promise<void>;
  onUpdateTjBox?: (
    id: string,
    payload: {
      ponId: string;
      name: string;
      area?: string;
      parentTjId?: string | null;
      splitterRatio?: string | null;
      oltToTjMeters?: number | null;
      measuredPowerDbm?: number | null;
    }
  ) => Promise<void>;
  onDeleteTjBox?: (id: string) => Promise<void>;
  onAssignCustomers?: (payload: {
    customerIds: string[];
    ponId: string;
    area?: string;
    tjNumber?: string;
    oltToTjMeters?: number;
    tjDistanceMeters?: number;
  }) => Promise<void>;
  onUpdateOnuLocation?: (
    onuId: string,
    payload: {
      customerId?: string;
      ponId?: string;
      ponPort?: string;
      area?: string;
      tjNumber?: string;
      oltToTjMeters?: number | null;
      tjDistanceMeters?: number | null;
      distanceMeters?: number | null;
    }
  ) => Promise<void>;
  onOpenOltDashboard?: () => void;
  onOpenPonView?: () => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

const SPLITTER_RATIOS = ['', '1:2', '1:4', '1:8', '1:16', '1:32'];

function getStatusDotClass(status: TopologyVisualStatus): string {
  switch (status) {
    case 'online':
      return 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]';
    case 'warning':
      return 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.75)]';
    case 'critical':
      return 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]';
    default:
      return 'bg-slate-400';
  }
}

function getEdgeStrokeColor(status: TopologyVisualStatus, isHighlighted: boolean): string {
  if (isHighlighted) {
    if (status === 'critical') return '#e11d48';
    if (status === 'warning') return '#d97706';
    return '#1d4ed8';
  }
  switch (status) {
    case 'critical':
      return '#f43f5e';
    case 'warning':
      return '#f59e0b';
    case 'neutral':
      return '#94a3b8';
    default:
      return '#2563eb';
  }
}

function getSignalBadgeClass(level: string): string {
  if (level === 'good') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (level === 'weak') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (level === 'critical' || level === 'high') {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
  }
  return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-400/30';
}

export function NetworkDiagramView({
  customers,
  pons = [],
  areas = [],
  tjBoxes = [],
  mikrotikSessions,
  oltOnus,
  networkSummary,
  referenceDate,
  onSyncNow,
  onCreatePon,
  onCreateTjBox,
  onUpdateTjBox,
  onDeleteTjBox,
  onAssignCustomers,
  onUpdateOnuLocation,
  onOpenOltDashboard,
  onOpenPonView,
  onOpenWhatsApp,
}: NetworkDiagramViewProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);

  // Filters & view state
  const [ponFilter, setPonFilter] = useState<string>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<TopologyStatusFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCursor, setSearchCursor] = useState(0);
  const [showPonLayer, setShowPonLayer] = useState(true);
  const [showCableLabels, setShowCableLabels] = useState(true);
  const [showAllOnus, setShowAllOnus] = useState(false);
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<string[]>([]);
  const [expandedOverflowBranchIds, setExpandedOverflowBranchIds] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Camera pan/zoom state
  const [zoom, setZoom] = useState<number>(0.88);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 32, y: 36 });
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 600,
  });
  const [isPanning, setIsPanning] = useState(false);
  const [hasAutoFit, setHasAutoFit] = useState(false);

  // Interaction state
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Add/Edit TJ/Splitter modal state
  const [tjModalOpen, setTjModalOpen] = useState(false);
  const [editingTjBox, setEditingTjBox] = useState<PonTjBox | null>(null);
  const [tjPonId, setTjPonId] = useState('');
  const [tjName, setTjName] = useState('');
  const [tjArea, setTjArea] = useState('');
  const [tjParentId, setTjParentId] = useState('');
  const [tjRatio, setTjRatio] = useState('1:8');
  const [tjOltDist, setTjOltDist] = useState('');
  const [tjMeasuredPower, setTjMeasuredPower] = useState('');
  const [tjSaving, setTjSaving] = useState(false);
  const [tjError, setTjError] = useState<string | null>(null);

  // Quick ONU location/distance edit state inside Inspector
  const [onuEditOpen, setOnuEditOpen] = useState(false);
  const [editPonId, setEditPonId] = useState('');
  const [editArea, setEditArea] = useState('');
  const [editTjNumber, setEditTjNumber] = useState('');
  const [editOltToTj, setEditOltToTj] = useState('');
  const [editTjToUser, setEditTjToUser] = useState('');
  const [editTotalDist, setEditTotalDist] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Add PON modal state
  const [ponModalOpen, setPonModalOpen] = useState(false);
  const [ponNameInput, setPonNameInput] = useState('');
  const [ponDescInput, setPonDescInput] = useState('');
  const [ponSaving, setPonSaving] = useState(false);
  const [ponError, setPonError] = useState<string | null>(null);

  // Assign Customers to TJ modal state
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignPonId, setAssignPonId] = useState('');
  const [assignTjName, setAssignTjName] = useState('');
  const [assignAreaName, setAssignAreaName] = useState('');
  const [assignOltToTj, setAssignOltToTj] = useState('');
  const [assignTjDist, setAssignTjDist] = useState('');
  const [assignSearch, setAssignSearch] = useState('');
  const [assignSelectedIds, setAssignSelectedIds] = useState<Set<string>>(new Set());
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [tjUserSearch, setTjUserSearch] = useState('');

  const areaOptions = useMemo(
    () => collectUniqueAreaOptions({ customers, areas, tjBoxes, pons }),
    [areas, customers, pons, tjBoxes]
  );

  const graph = useMemo(
    () =>
      buildNetworkTopologyGraph({
        customers,
        pons,
        areas,
        tjBoxes,
        mikrotikSessions,
        oltOnus,
        networkSummary,
        referenceDate,
        ponFilter,
        areaFilter,
        statusFilter,
        searchQuery,
        collapsedNodeIds,
        expandedOverflowBranchIds,
        showAllOnus,
        showPonLayer,
        maxOnusPerBranch: 6,
      }),
    [
      areaFilter,
      areas,
      collapsedNodeIds,
      customers,
      expandedOverflowBranchIds,
      mikrotikSessions,
      networkSummary,
      oltOnus,
      ponFilter,
      pons,
      referenceDate,
      searchQuery,
      showAllOnus,
      showPonLayer,
      statusFilter,
      tjBoxes,
    ]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, TopologyNode>();
    for (const n of graph.nodes) map.set(n.id, n);
    return map;
  }, [graph.nodes]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) || null : null;
  const activeFocusId = hoveredNodeId || selectedNodeId;
  const activeFocusNode = activeFocusId ? nodeMap.get(activeFocusId) || null : null;

  const highlightedNodeIdSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusNode) return set;
    set.add(activeFocusNode.id);
    for (const anc of activeFocusNode.ancestorIds) set.add(anc);
    for (const n of graph.nodes) {
      if (n.ancestorIds.includes(activeFocusNode.id)) set.add(n.id);
    }
    return set;
  }, [activeFocusNode, graph.nodes]);

  // Measure viewport size for Fit & Minimap
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = useCallback(
    (targetWidth = viewportSize.width, targetHeight = viewportSize.height) => {
      if (graph.bounds.width <= 0 || graph.bounds.height <= 0) return;
      const pad = 28;
      const scaleX = (targetWidth - pad * 2) / graph.bounds.width;
      const scaleY = (targetHeight - pad * 2) / graph.bounds.height;
      const nextZoom = Math.max(0.32, Math.min(1.08, Math.min(scaleX, scaleY)));
      const contentW = graph.bounds.width * nextZoom;
      const contentH = graph.bounds.height * nextZoom;
      const nextX = (targetWidth - contentW) / 2;
      const nextY = (targetHeight - contentH) / 2;
      setZoom(Number(nextZoom.toFixed(3)));
      setPan({ x: Math.round(nextX), y: Math.round(nextY) });
    },
    [graph.bounds.height, graph.bounds.width, viewportSize.height, viewportSize.width]
  );

  // Auto-fit once on initial mount when bounds/size stabilize
  useEffect(() => {
    if (!hasAutoFit && viewportSize.width > 100 && graph.nodes.length > 0) {
      fitView(viewportSize.width, viewportSize.height);
      setHasAutoFit(true);
    }
  }, [fitView, graph.nodes.length, hasAutoFit, viewportSize.height, viewportSize.width]);

  const centerOnNode = useCallback(
    (node: TopologyNode, minZoomLevel = 0.85) => {
      const nextZoom = Math.max(zoom, minZoomLevel);
      const centerX = node.x + node.width / 2;
      const centerY = node.y + node.height / 2;
      setZoom(nextZoom);
      setPan({
        x: Math.round(viewportSize.width / 2 - centerX * nextZoom),
        y: Math.round(viewportSize.height / 2 - centerY * nextZoom),
      });
    },
    [viewportSize.height, viewportSize.width, zoom]
  );

  function zoomAroundCenter(deltaFactor: number) {
    const nextZoom = Math.max(0.28, Math.min(2.2, Number((zoom * deltaFactor).toFixed(3))));
    const ratio = nextZoom / zoom;
    const cx = viewportSize.width / 2;
    const cy = viewportSize.height / 2;
    setZoom(nextZoom);
    setPan({
      x: Math.round(cx - (cx - pan.x) * ratio),
      y: Math.round(cy - (cy - pan.y) * ratio),
    });
  }

  // Panning pointer state
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, origPanX: 0, origPanY: 0 });

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Ignore drags starting on interactive buttons/inputs inside floating chrome
    if ((e.target as HTMLElement).closest('[data-diagram-control="true"]')) return;
    if ((e.target as HTMLElement).closest('[data-diagram-node="true"]')) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
    setIsPanning(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    setPan({
      x: Math.round(dragRef.current.origPanX + dx),
      y: Math.round(dragRef.current.origPanY + dy),
    });
  }

  function handleCanvasPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current.active) return;
    const moved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsPanning(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!moved) {
      setSelectedNodeId(null);
      setOnuEditOpen(false);
    }
  }

  function handleCanvasWheel(e: React.WheelEvent<HTMLDivElement>) {
    const el = viewportRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const pointerX = e.clientX - rect.left;
    const pointerY = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.28, Math.min(2.2, Number((zoom * factor).toFixed(3))));
    const ratio = nextZoom / zoom;
    setZoom(nextZoom);
    setPan({
      x: Math.round(pointerX - (pointerX - pan.x) * ratio),
      y: Math.round(pointerY - (pointerY - pan.y) * ratio),
    });
  }

  function toggleCollapseBranch(nodeId: string) {
    setCollapsedNodeIds((prev) =>
      prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId]
    );
  }

  function toggleOverflowBranch(branchId: string) {
    setExpandedOverflowBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId]
    );
  }

  function handleJumpToNextSearchMatch() {
    if (graph.matchingNodeIds.length === 0) return;
    const idx = searchCursor % graph.matchingNodeIds.length;
    const node = nodeMap.get(graph.matchingNodeIds[idx]);
    if (node) {
      setSelectedNodeId(node.id);
      centerOnNode(node, 0.92);
    }
    setSearchCursor((idx + 1) % graph.matchingNodeIds.length);
  }

  function handleSelectNode(node: TopologyNode) {
    if (node.kind === 'more' && node.moreData) {
      toggleOverflowBranch(node.moreData.branchId);
      return;
    }
    setSelectedNodeId(node.id);
    setOnuEditOpen(false);
    setEditError(null);
    setTjUserSearch('');
    if (node.kind === 'onu' && node.onuData) {
      const o = node.onuData;
      setEditPonId(o.ponId || pons[0]?.id || '');
      setEditArea(o.area || '');
      setEditTjNumber(o.tjLabel || '');
      setEditOltToTj(o.oltToTjMeters !== null ? String(o.oltToTjMeters) : '');
      setEditTjToUser(o.tjDistanceMeters !== null ? String(o.tjDistanceMeters) : '');
      setEditTotalDist(o.totalOltToUserMeters !== null ? String(o.totalOltToUserMeters) : '');
    }
  }

  function openAddTjModal(presetPonId?: string, presetParentTjId?: string, presetArea?: string) {
    setEditingTjBox(null);
    const chosenPonId =
      presetPonId ||
      (ponFilter !== 'all'
        ? graph.ponOptions.find((p) => p.id === ponFilter || p.portalPonId === ponFilter)?.portalPonId ||
          pons[0]?.id ||
          ''
        : pons[0]?.id || '');
    setTjPonId(chosenPonId);
    setTjName('');
    setTjArea(presetArea || (areaFilter !== 'all' && areaFilter !== '__none__' ? areaFilter : ''));
    setTjParentId(presetParentTjId || '');
    setTjRatio('1:8');
    setTjOltDist('');
    setTjMeasuredPower('');
    setTjError(null);
    setTjModalOpen(true);
  }

  function openEditTjModal(tj: PonTjBox) {
    setEditingTjBox(tj);
    setTjPonId(tj.ponId);
    setTjName(tj.name);
    setTjArea(tj.area || '');
    setTjParentId(tj.parentTjId || '');
    setTjRatio(tj.splitterRatio || '');
    setTjOltDist(tj.oltToTjMeters !== undefined ? String(tj.oltToTjMeters) : '');
    setTjMeasuredPower(
      tj.measuredPowerDbm !== undefined && tj.measuredPowerDbm !== null
        ? String(tj.measuredPowerDbm)
        : ''
    );
    setTjError(null);
    setTjModalOpen(true);
  }

  async function handleSaveTjModal(e: React.FormEvent) {
    e.preventDefault();
    setTjError(null);
    if (!tjPonId) {
      setTjError('Please select a PON first.');
      return;
    }
    const formatted = formatTjLabel(tjName);
    if (!formatted) {
      setTjError('TJ / Splitter name is required (e.g. TJ-01).');
      return;
    }
    const parsedDist = tjOltDist.trim() ? Number(tjOltDist.trim()) : Number.NaN;
    const validDist =
      Number.isFinite(parsedDist) && parsedDist >= 0 ? Math.round(parsedDist) : undefined;
    const parsedPower = tjMeasuredPower.trim() ? Number(tjMeasuredPower.trim()) : Number.NaN;
    const validPower =
      Number.isFinite(parsedPower) && parsedPower >= -60 && parsedPower <= 15
        ? Number(parsedPower.toFixed(2))
        : undefined;

    setTjSaving(true);
    try {
      if (editingTjBox && onUpdateTjBox) {
        await onUpdateTjBox(editingTjBox.id, {
          ponId: tjPonId,
          name: formatted,
          area: tjArea.trim() || '',
          parentTjId: tjParentId.trim() || null,
          splitterRatio: tjRatio.trim() || null,
          oltToTjMeters: validDist !== undefined ? validDist : null,
          measuredPowerDbm: validPower !== undefined ? validPower : null,
        });
      } else if (onCreateTjBox) {
        await onCreateTjBox({
          ponId: tjPonId,
          name: formatted,
          ...(tjArea.trim() ? { area: tjArea.trim() } : {}),
          ...(tjParentId.trim() ? { parentTjId: tjParentId.trim() } : {}),
          ...(tjRatio.trim() ? { splitterRatio: tjRatio.trim() } : {}),
          ...(validDist !== undefined ? { oltToTjMeters: validDist } : {}),
          ...(validPower !== undefined ? { measuredPowerDbm: validPower } : {}),
        });
      }
      setTjModalOpen(false);
    } catch (err) {
      setTjError(err instanceof Error ? err.message : 'Failed to save TJ / Splitter.');
    } finally {
      setTjSaving(false);
    }
  }

  async function handleSaveOnuLocation(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedNode || selectedNode.kind !== 'onu' || !selectedNode.onuData?.ledgerRow) return;
    if (!onUpdateOnuLocation) return;

    const onu = selectedNode.onuData.ledgerRow.onu;
    const parsedOltToTj = editOltToTj.trim() ? Number(editOltToTj.trim()) : null;
    const parsedTjToUser = editTjToUser.trim() ? Number(editTjToUser.trim()) : null;
    const parsedTotal = editTotalDist.trim() ? Number(editTotalDist.trim()) : null;

    setEditSaving(true);
    setEditError(null);
    try {
      await onUpdateOnuLocation(onu.id, {
        ...(selectedNode.onuData.customer
          ? { customerId: selectedNode.onuData.customer.id }
          : {}),
        ponId: editPonId || '',
        ponPort: onu.ponPort,
        area: editArea.trim() || '',
        tjNumber: formatTjLabel(editTjNumber) || '',
        oltToTjMeters: parsedOltToTj !== null && Number.isFinite(parsedOltToTj) ? Math.round(parsedOltToTj) : null,
        tjDistanceMeters: parsedTjToUser !== null && Number.isFinite(parsedTjToUser) ? Math.round(parsedTjToUser) : null,
        distanceMeters: parsedTotal !== null && Number.isFinite(parsedTotal) ? Math.round(parsedTotal) : null,
      });
      setOnuEditOpen(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update ONU location.');
    } finally {
      setEditSaving(false);
    }
  }

  function openAddPonModal() {
    const nextNum = pons.length + 1;
    setPonNameInput(`PON-${nextNum}`);
    setPonDescInput(`OLT Port ${nextNum}`);
    setPonError(null);
    setPonModalOpen(true);
  }

  async function handleSavePonModal(e: React.FormEvent) {
    e.preventDefault();
    if (!onCreatePon) return;
    const trimmed = ponNameInput.trim();
    if (!trimmed) {
      setPonError('PON name is required (e.g. PON-5).');
      return;
    }
    setPonSaving(true);
    setPonError(null);
    try {
      await onCreatePon({
        name: trimmed,
        ...(ponDescInput.trim() ? { description: ponDescInput.trim() } : {}),
      });
      setPonModalOpen(false);
    } catch (err) {
      setPonError(err instanceof Error ? err.message : 'Failed to create PON.');
    } finally {
      setPonSaving(false);
    }
  }

  function openAssignToTjModal(params: {
    ponId: string;
    tjName: string;
    area?: string;
    oltToTjMeters?: number | null;
  }) {
    setAssignPonId(params.ponId);
    setAssignTjName(params.tjName);
    setAssignAreaName(params.area || '');
    setAssignOltToTj(
      params.oltToTjMeters !== null && params.oltToTjMeters !== undefined
        ? String(params.oltToTjMeters)
        : ''
    );
    setAssignTjDist('');
    setAssignSearch('');
    setAssignSelectedIds(new Set());
    setAssignError(null);
    setAssignModalOpen(true);
  }

  async function handleSaveAssignToTjModal(e: React.FormEvent) {
    e.preventDefault();
    if (!onAssignCustomers) return;
    if (assignSelectedIds.size === 0) {
      setAssignError('Select at least 1 customer to connect to this TJ.');
      return;
    }
    const trunk = assignOltToTj.trim() ? Number(assignOltToTj.trim()) : undefined;
    const drop = assignTjDist.trim() ? Number(assignTjDist.trim()) : undefined;
    setAssignSaving(true);
    setAssignError(null);
    try {
      await onAssignCustomers({
        customerIds: Array.from(assignSelectedIds),
        ponId: assignPonId,
        ...(assignAreaName.trim() ? { area: assignAreaName.trim() } : {}),
        ...(assignTjName.trim() ? { tjNumber: assignTjName.trim() } : {}),
        ...(trunk !== undefined && Number.isFinite(trunk) ? { oltToTjMeters: Math.round(trunk) } : {}),
        ...(drop !== undefined && Number.isFinite(drop) ? { tjDistanceMeters: Math.round(drop) } : {}),
      });
      setAssignModalOpen(false);
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Failed to assign customers.');
    } finally {
      setAssignSaving(false);
    }
  }

  function handleMinimapJump(e: React.MouseEvent<HTMLDivElement>) {
    const el = minimapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const worldX = relX * graph.bounds.width;
    const worldY = relY * graph.bounds.height;
    setPan({
      x: Math.round(viewportSize.width / 2 - worldX * zoom),
      y: Math.round(viewportSize.height / 2 - worldY * zoom),
    });
  }

  // Minimap viewport lens coordinates
  const miniLens = useMemo(() => {
    const worldLeft = -pan.x / zoom;
    const worldTop = -pan.y / zoom;
    const worldW = viewportSize.width / zoom;
    const worldH = viewportSize.height / zoom;
    const w = Math.max(1, graph.bounds.width);
    const h = Math.max(1, graph.bounds.height);
    return {
      leftPct: Math.max(-5, Math.min(95, (worldLeft / w) * 100)),
      topPct: Math.max(-5, Math.min(95, (worldTop / h) * 100)),
      widthPct: Math.max(8, Math.min(100, (worldW / w) * 100)),
      heightPct: Math.max(8, Math.min(100, (worldH / h) * 100)),
    };
  }, [graph.bounds.height, graph.bounds.width, pan.x, pan.y, viewportSize.height, viewportSize.width, zoom]);

  const parentTjChoices = useMemo(() => {
    if (!tjPonId) return [];
    return getTjsForPon(tjBoxes, tjPonId).filter((t) => t.id !== editingTjBox?.id);
  }, [editingTjBox?.id, tjBoxes, tjPonId]);

  const onuEditTjs = useMemo(() => (editPonId ? getTjsForPon(tjBoxes, editPonId) : []), [
    editPonId,
    tjBoxes,
  ]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="glass-panel rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Diagram
            </h2>
            <span className="font-mono-num rounded-full bg-blue-500/12 border border-blue-500/25 px-2.5 py-0.5 text-xs font-bold text-blue-700 dark:text-blue-300">
              {graph.stats.totalNodes} nodes
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-white/75 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700/70 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {
                graph.nodes.filter(
                  (n) => n.kind === 'pon' && ((n.ponData?.onlineOnus ?? 0) > 0 || (n.ponData?.totalOnus ?? 0) > 0)
                ).length
              }
              /{graph.stats.ponCount} Active PON · {graph.stats.tjCount} TJ/Splitters ·{' '}
              {graph.stats.onuCount} ONUs
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {onSyncNow && (
              <button
                type="button"
                disabled={syncing}
                onClick={async () => {
                  setSyncing(true);
                  try {
                    await onSyncNow();
                  } finally {
                    setSyncing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/85 dark:bg-slate-800/85 border border-slate-200/80 dark:border-slate-700/80 px-2.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-white transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Live Sync</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => fitView()}
              title="Recenter & Fit Diagram"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/85 dark:bg-slate-800/85 border border-slate-200/80 dark:border-slate-700/80 px-2.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-white transition-colors"
            >
              <Crosshair className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden md:inline">Fit</span>
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="Search Node"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                searchOpen || searchQuery.trim()
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white/85 dark:bg-slate-800/85 border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-white'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Search</span>
            </button>

            {onCreatePon && (
              <button
                type="button"
                onClick={openAddPonModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                Add PON
              </button>
            )}

            {onCreateTjBox && pons.length > 0 && (
              <button
                type="button"
                onClick={() => openAddTjModal()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm shadow-indigo-600/25 hover:brightness-105 transition-all"
              >
                <Plus className="h-3.5 w-3.5" />
                Add TJ / Splitter
              </button>
            )}

            {onOpenOltDashboard && (
              <button
                type="button"
                onClick={onOpenOltDashboard}
                className="hidden sm:inline-flex items-center gap-1 rounded-xl bg-emerald-600/12 border border-emerald-500/30 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/20"
              >
                OLT Ledger
              </button>
            )}
          </div>
        </div>

        {/* Filter Bar: PON, Area, Status Pills, Display Toggles */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/50">
          {/* PON Dropdown */}
          <select
            aria-label="Filter diagram by PON"
            value={ponFilter}
            onChange={(e) => {
              setPonFilter(e.target.value);
              setHasAutoFit(false);
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
          >
            <option value="all">All PONs ({graph.ponOptions.length})</option>
            {graph.ponOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          {/* Area Dropdown */}
          <select
            aria-label="Filter diagram by Area"
            value={areaFilter}
            onChange={(e) => {
              setAreaFilter(e.target.value);
              setHasAutoFit(false);
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
          >
            <option value="all">All Areas ({areaOptions.length})</option>
            <option value="__none__">No Area Tagged</option>
            {areaOptions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          {/* Status Pills */}
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: 'All Links', cls: 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' },
                { id: 'online', label: `Online (${graph.stats.onlineCount})`, cls: 'bg-emerald-600 text-white' },
                { id: 'weak', label: `Weak (${graph.stats.weakCount})`, cls: 'bg-amber-500 text-white' },
                { id: 'critical', label: `Critical/LOS (${graph.stats.criticalCount})`, cls: 'bg-rose-600 text-white' },
              ] as const
            ).map((pill) => {
              const active = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? pill.cls
                      : 'bg-white/75 dark:bg-slate-800/75 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80 hover:bg-white'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowPonLayer((v) => !v)}
              title="Toggle PON port intermediate column"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors ${
                showPonLayer
                  ? 'bg-indigo-500/12 border-indigo-500/35 text-indigo-700 dark:text-indigo-300'
                  : 'bg-white/75 dark:bg-slate-800/75 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Layers className="h-3 w-3" />
              {showPonLayer ? 'OLT → PON → TJ' : 'OLT → TJ'}
            </button>

            <button
              type="button"
              onClick={() => setShowCableLabels((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors ${
                showCableLabels
                  ? 'bg-sky-500/12 border-sky-500/35 text-sky-700 dark:text-sky-300'
                  : 'bg-white/75 dark:bg-slate-800/75 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Ruler className="h-3 w-3" />
              Distances
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAllOnus((v) => !v);
                setCollapsedNodeIds([]);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors ${
                showAllOnus
                  ? 'bg-violet-500/12 border-violet-500/35 text-violet-700 dark:text-violet-300'
                  : 'bg-white/75 dark:bg-slate-800/75 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
              }`}
            >
              {showAllOnus ? 'Expanded All' : 'Auto Collapse'}
            </button>
          </div>
        </div>

        {/* Search Drawer */}
        {searchOpen && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/50">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleJumpToNextSearchMatch();
                }}
                placeholder="Search customer, PPPoE ID, MAC, TJ-01, Area, PON..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            {searchQuery.trim() && (
              <>
                <span className="font-mono-num text-xs font-bold text-blue-700 dark:text-blue-300">
                  {graph.matchingNodeIds.length} match
                  {graph.matchingNodeIds.length === 1 ? '' : 'es'}
                </span>
                {graph.matchingNodeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleJumpToNextSearchMatch}
                    className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    Locate Next
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-xl bg-slate-200 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        )}

        {/* OLT PON Ports Live Signal Overview Strip */}
        {(() => {
          const ponPortNodes = graph.nodes.filter((n) => n.kind === 'pon' && n.ponData);
          if (ponPortNodes.length === 0) return null;
          const activeCount = ponPortNodes.filter(
            (n) => (n.ponData?.onlineOnus ?? 0) > 0 || (n.ponData?.totalOnus ?? 0) > 0
          ).length;
          return (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/60 dark:border-slate-700/50">
              <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 mr-1">
                OLT Ports ({activeCount}/{ponPortNodes.length} Active):
              </span>
              {ponPortNodes.map((pon) => {
                const pd = pon.ponData!;
                const isOnline = pd.onlineOnus > 0;
                const hasAnyOnu = pd.totalOnus > 0;
                const isFocused = ponFilter === pd.branchId || selectedNodeId === pon.id;
                return (
                  <button
                    key={`strip-${pon.id}`}
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(pon.id);
                      const cx = viewportSize.width / 2;
                      const cy = viewportSize.height / 2;
                      setPan({
                        x: Math.round(cx - (pon.x + pon.width / 2) * zoom),
                        y: Math.round(cy - (pon.y + pon.height / 2) * zoom),
                      });
                    }}
                    title={
                      hasAnyOnu
                        ? `${pon.title}: ${pd.totalOnus} ONUs Connected (${pd.onlineOnus} Online)`
                        : `${pon.title}: 0 ONUs Connected (Idle)`
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all ${
                      isFocused
                        ? 'ring-2 ring-blue-500/40 border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-200'
                        : isOnline
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20'
                          : hasAnyOnu
                            ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
                            : 'border-slate-200/90 dark:border-slate-700 bg-white/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 hover:border-slate-400'
                    }`}
                  >
                    {isOnline ? (
                      <span className="relative flex h-2 w-2 shrink-0">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                      </span>
                    ) : (
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          hasAnyOnu ? 'bg-amber-500' : 'bg-slate-400/70'
                        }`}
                      />
                    )}
                    <span className="font-mono-num">{pd.ponPort || pd.ponName}</span>
                    <span className="font-mono-num opacity-85">
                      · {pd.totalOnus > 0 ? `${pd.totalOnus} ONU` : '0 ONU'}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* Main Canvas + Inspector Layout */}
      <div className="relative flex flex-col xl:flex-row gap-4">
        {/* Interactive Pan/Zoom Graph-Paper Diagram Canvas */}
        <div
          ref={viewportRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
          className={`relative flex-1 overflow-hidden rounded-3xl border border-slate-200/90 dark:border-slate-700/80 shadow-xl select-none touch-none h-[68vh] min-h-[540px] ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          } bg-[#f8fbff] dark:bg-[#08101e]`}
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148, 163, 184, 0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.16) 1px, transparent 1px)',
            backgroundSize: `${Math.max(12, Math.round(24 * zoom))}px ${Math.max(12, Math.round(24 * zoom))}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
        >
          {/* Empty State if active filters hide everything below OLT */}
          {graph.nodes.length <= 1 && (
            <div className="absolute inset-x-0 top-6 z-10 flex justify-center px-4 pointer-events-none">
              <div className="pointer-events-auto rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 px-4 py-3 text-center shadow-lg max-w-md">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  No PON / TJ / ONU branches match your current filters.
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Reset PON/Area/Status filters or add a TJ Box / load OLT ONUs to see branches.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPonFilter('all');
                    setAreaFilter('all');
                    setStatusFilter('all');
                  }}
                  className="mt-2 rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-bold text-white"
                >
                  Reset Filters
                </button>
              </div>
            </div>
          )}

          {/* Transformed Diagram World */}
          <div
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: '0 0',
              width: graph.bounds.width,
              height: graph.bounds.height,
            }}
            className="relative"
          >
            {/* SVG Fiber Link Layer */}
            <svg
              width={graph.bounds.width}
              height={graph.bounds.height}
              className="absolute inset-0 overflow-visible pointer-events-none"
            >
              {graph.edges.map((edge) => {
                const hasHighlight = highlightedNodeIdSet.size > 0;
                const isEdgeHighlighted =
                  highlightedNodeIdSet.has(edge.fromId) && highlightedNodeIdSet.has(edge.toId);
                const strokeColor = getEdgeStrokeColor(edge.status, isEdgeHighlighted);
                const midX = (edge.x1 + edge.x2) / 2;
                const midY = (edge.y1 + edge.y2) / 2;

                return (
                  <g
                    key={edge.id}
                    opacity={hasHighlight && !isEdgeHighlighted ? 0.28 : 1}
                    className="transition-opacity duration-150"
                  >
                    <path
                      d={edge.pathD}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={isEdgeHighlighted ? 3 : 2}
                      strokeDasharray={edge.status === 'neutral' ? '5 4' : undefined}
                      strokeLinecap="round"
                    />
                    {showCableLabels && edge.label && (
                      <g transform={`translate(${Math.round(midX)}, ${Math.round(midY)})`}>
                        <rect
                          x={-22}
                          y={-9}
                          width={44}
                          height={18}
                          rx={6}
                          fill="#ffffff"
                          fillOpacity={0.92}
                          stroke={strokeColor}
                          strokeOpacity={0.35}
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={10}
                          fontWeight={700}
                          fill="#334155"
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* HTML Node Cards Layer */}
            {graph.nodes.map((node) => {
              const hasHighlight = highlightedNodeIdSet.size > 0;
              const isHighlighted = highlightedNodeIdSet.has(node.id);
              const isSelected = selectedNodeId === node.id;
              const isDimmed = hasHighlight && !isHighlighted && !node.matchesSearch;

              if (node.kind === 'more' && node.moreData) {
                return (
                  <button
                    key={node.id}
                    type="button"
                    data-diagram-node="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectNode(node);
                    }}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: node.width,
                      height: node.height,
                    }}
                    className="absolute flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white/95 dark:bg-slate-800/95 px-2.5 text-xs font-extrabold text-slate-700 dark:text-slate-200 shadow-sm hover:border-blue-500 hover:text-blue-600 transition-all"
                  >
                    <span>{node.title}</span>
                  </button>
                );
              }

              const cardBorderClass = isSelected
                ? 'border-blue-600 ring-2 ring-blue-500/35 shadow-lg'
                : node.matchesSearch
                  ? 'border-amber-500 ring-2 ring-amber-400/50 shadow-lg'
                  : node.kind === 'olt'
                    ? 'border-sky-400/80 dark:border-sky-500/60 shadow-md'
                    : node.kind === 'pon'
                      ? 'border-indigo-300 dark:border-indigo-500/50 shadow-sm'
                      : node.kind === 'tj'
                        ? 'border-violet-300 dark:border-violet-500/50 shadow-sm'
                        : node.status === 'critical'
                          ? 'border-rose-300 dark:border-rose-600/70 shadow-sm'
                          : node.status === 'warning'
                            ? 'border-amber-300 dark:border-amber-600/70 shadow-sm'
                            : 'border-slate-200 dark:border-slate-700 shadow-xs';

              return (
                <div
                  key={node.id}
                  data-diagram-node="true"
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectNode(node);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectNode(node);
                    }
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: node.width,
                    height: node.height,
                  }}
                  className={`absolute flex items-center gap-2.5 rounded-2xl border bg-white/95 dark:bg-slate-900/95 px-2.5 py-2 text-left transition-all cursor-pointer hover:border-blue-500 ${cardBorderClass} ${
                    isDimmed ? 'opacity-40' : 'opacity-100'
                  }`}
                >
                  {/* Node Left Icon Pill */}
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      node.kind === 'olt'
                        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                        : node.kind === 'pon'
                          ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                          : node.kind === 'tj'
                            ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300'
                            : node.status === 'critical'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                              : node.status === 'warning'
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'bg-blue-500/12 text-blue-600 dark:text-blue-300'
                    }`}
                  >
                    {node.kind === 'olt' && <Server className="h-4.5 w-4.5" />}
                    {node.kind === 'pon' && <Network className="h-4.5 w-4.5" />}
                    {node.kind === 'tj' && <GitBranch className="h-4.5 w-4.5" />}
                    {node.kind === 'onu' && <Router className="h-4 w-4" />}
                  </div>

                  {/* Node Title & Subline */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate leading-tight">
                        {node.title}
                      </p>
                      {node.badge && (
                        <span
                          className={`inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-extrabold ${
                            node.kind === 'pon' && node.badge.startsWith('ACTIVE')
                              ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : node.kind === 'pon' && node.badge === 'IDLE'
                                ? 'bg-slate-500/10 border border-slate-300/60 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                                : node.kind === 'pon' && node.badge.includes('DOWN')
                                  ? 'bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-300'
                                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                          }`}
                        >
                          {node.kind === 'pon' && node.badge.startsWith('ACTIVE') && (
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          )}
                          {node.badge}
                        </span>
                      )}
                    </div>
                    <p
                      className={`font-mono-num text-[10.5px] truncate mt-0.5 leading-tight ${
                        node.kind === 'onu' || (node.kind === 'pon' && (node.ponData?.onlineOnus ?? 0) > 0)
                          ? 'font-bold text-emerald-700 dark:text-emerald-400'
                          : 'font-semibold text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {node.subtitle}
                    </p>
                    {node.meta && (
                      <p className="font-mono-num text-[9.5px] font-semibold text-slate-400 dark:text-slate-500 truncate mt-0.5 leading-tight">
                        {node.meta}
                      </p>
                    )}
                  </div>

                  {/* Right Status Dot + Optional Branch Collapse Toggle */}
                  <div className="flex flex-col items-end justify-center gap-1 shrink-0">
                    {node.kind === 'pon' && (node.ponData?.onlineOnus ?? 0) > 0 ? (
                      <span
                        className="relative flex h-2.5 w-2.5"
                        title={`Active PON: ${node.ponData?.totalOnus ?? 0} ONUs connected (${node.ponData?.onlineOnus ?? 0} Online)`}
                      >
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${getStatusDotClass(node.status)}`} />
                      </span>
                    ) : (
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${getStatusDotClass(node.status)}`}
                        title={`Status: ${node.status}`}
                      />
                    )}
                    {(node.kind === 'pon' || node.kind === 'tj') && node.hasCollapsibleChildren && (
                      <button
                        type="button"
                        data-diagram-control="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCollapseBranch(node.id);
                        }}
                        title={node.isCollapsed ? 'Expand branch' : 'Collapse branch'}
                        className="flex h-4.5 w-4.5 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-blue-600 hover:text-white transition-colors"
                      >
                        {node.isCollapsed ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Floating Bottom-Left Zoom Controls & Live Minimap (matching reference UI) */}
          <div
            data-diagram-control="true"
            className="absolute bottom-3.5 left-3.5 z-20 flex flex-col items-start gap-2.5"
          >
            {/* Vertical Fit / + / - Control Capsule */}
            <div className="flex flex-col items-center rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 shadow-lg overflow-hidden">
              <button
                type="button"
                onClick={() => fitView()}
                title="Fit Diagram to View"
                className="flex h-9 w-10 items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-b border-slate-200/80 dark:border-slate-700/70"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => zoomAroundCenter(1.18)}
                title="Zoom In"
                className="flex h-9 w-10 items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-b border-slate-200/80 dark:border-slate-700/70"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => zoomAroundCenter(0.84)}
                title="Zoom Out"
                className="flex h-9 w-10 items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Minus className="h-4 w-4" />
              </button>
            </div>

            {/* Interactive Schematic Minimap Thumbnail */}
            <div
              ref={minimapRef}
              onClick={handleMinimapJump}
              title="Click on minimap to pan"
              className="hidden sm:block relative w-40 h-26 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 shadow-lg overflow-hidden cursor-crosshair"
            >
              <svg
                viewBox={`0 0 ${graph.bounds.width} ${graph.bounds.height}`}
                preserveAspectRatio="xMidYMid meet"
                className="w-full h-full p-1.5"
              >
                {graph.edges.map((edge) => (
                  <path
                    key={`mini-${edge.id}`}
                    d={edge.pathD}
                    fill="none"
                    stroke={getEdgeStrokeColor(edge.status, false)}
                    strokeWidth={Math.max(4, graph.bounds.width / 180)}
                    strokeOpacity={0.75}
                  />
                ))}
                {graph.nodes.map((node) => (
                  <rect
                    key={`mini-${node.id}`}
                    x={node.x}
                    y={node.y}
                    width={node.width}
                    height={node.height}
                    rx={12}
                    fill={
                      node.kind === 'olt'
                        ? '#0284c7'
                        : node.kind === 'pon'
                          ? '#4f46e5'
                          : node.kind === 'tj'
                            ? '#7c3aed'
                            : node.status === 'critical'
                              ? '#e11d48'
                              : node.status === 'warning'
                                ? '#d97706'
                                : '#2563eb'
                    }
                  />
                ))}
              </svg>
              {/* Viewport Indicator Lens */}
              <div
                style={{
                  left: `${miniLens.leftPct}%`,
                  top: `${miniLens.topPct}%`,
                  width: `${miniLens.widthPct}%`,
                  height: `${miniLens.heightPct}%`,
                }}
                className="absolute rounded border-2 border-blue-600 bg-blue-500/12 pointer-events-none"
              />
            </div>
          </div>

          {/* Floating Bottom-Right Legend & Zoom Readout */}
          <div
            data-diagram-control="true"
            className="absolute bottom-3.5 right-3.5 z-20 flex items-center gap-2 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 px-3 py-1.5 shadow-lg text-[10.5px] font-bold text-slate-600 dark:text-slate-300"
          >
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Online
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              Weak
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              LOS/Crit
            </span>
            <span className="font-mono-num pl-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-500">
              {Math.round(zoom * 100)}%
            </span>
          </div>
        </div>

        {/* Selected Node Inspector Panel */}
        {selectedNode && (
          <aside className="w-full xl:w-96 shrink-0 rounded-3xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xl space-y-4 max-h-[68vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  {selectedNode.kind === 'olt'
                    ? 'OLT Root'
                    : selectedNode.kind === 'pon'
                      ? 'PON Port'
                      : selectedNode.kind === 'tj'
                        ? 'TJ / Optical Splitter'
                        : 'ONU / Subscriber'}
                </span>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1 truncate">
                  {selectedNode.title}
                </h3>
                <p
                  className={`text-xs font-mono-num truncate ${
                    selectedNode.kind === 'onu'
                      ? 'font-bold text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {selectedNode.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedNodeId(null);
                  setOnuEditOpen(false);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* OLT Inspector */}
            {selectedNode.kind === 'olt' && selectedNode.oltData && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-3 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[11px] font-semibold text-slate-500">Total ONUs</p>
                    <p className="font-mono-num text-lg font-extrabold text-slate-900 dark:text-white">
                      {selectedNode.oltData.totalOnus}
                    </p>
                  </div>
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 p-3 border border-emerald-200/80 dark:border-emerald-800/50">
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Online ONUs
                    </p>
                    <p className="font-mono-num text-lg font-extrabold text-emerald-700 dark:text-emerald-300">
                      {selectedNode.oltData.onlineOnus}
                    </p>
                  </div>
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 p-3 border border-rose-200/80 dark:border-rose-800/50">
                    <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                      Offline / LOS
                    </p>
                    <p className="font-mono-num text-lg font-extrabold text-rose-700 dark:text-rose-300">
                      {selectedNode.oltData.offlineOrLos}
                    </p>
                  </div>
                  <div className="rounded-xl bg-sky-50 dark:bg-sky-950/30 p-3 border border-sky-200/80 dark:border-sky-800/50">
                    <p className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                      PON / TJ Count
                    </p>
                    <p className="font-mono-num text-sm font-extrabold text-sky-700 dark:text-sky-300 mt-0.5">
                      {selectedNode.oltData.ponCount} PON · {selectedNode.oltData.tjCount} TJ
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {onCreatePon && (
                    <button
                      type="button"
                      onClick={openAddPonModal}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add PON
                    </button>
                  )}
                  {onOpenOltDashboard && (
                    <button
                      type="button"
                      onClick={onOpenOltDashboard}
                      className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      OLT Dashboard
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* PON Inspector */}
            {selectedNode.kind === 'pon' && selectedNode.ponData && (
              <div className="space-y-3">
                <div
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                    selectedNode.ponData.onlineOnus > 0
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : selectedNode.ponData.totalOnus > 0
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        selectedNode.ponData.onlineOnus > 0
                          ? 'bg-emerald-500 animate-pulse'
                          : selectedNode.ponData.totalOnus > 0
                            ? 'bg-amber-500'
                            : 'bg-slate-400'
                      }`}
                    />
                    {selectedNode.ponData.onlineOnus > 0
                      ? 'PON Port Active'
                      : selectedNode.ponData.totalOnus > 0
                        ? 'PON Port Down / LOS'
                        : 'PON Port Idle'}
                  </span>
                  <span className="font-mono-num">
                    {selectedNode.ponData.totalOnus} ONU{selectedNode.ponData.totalOnus === 1 ? '' : 's'} Connected
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-3 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[11px] font-semibold text-slate-500">ONUs Active / Total</p>
                    <p className="font-mono-num text-base font-extrabold text-slate-900 dark:text-white">
                      {selectedNode.ponData.onlineOnus}/{selectedNode.ponData.totalOnus} Online
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-3 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[11px] font-semibold text-slate-500">Avg ONU Rx</p>
                    <p className="font-mono-num text-base font-extrabold text-slate-900 dark:text-white">
                      {formatDbm(selectedNode.ponData.avgOnuRxDbm)}
                    </p>
                  </div>
                </div>
                {selectedNode.ponData.areas.length > 0 && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[11px] font-bold text-slate-500 mb-1.5">Covered Areas</p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedNode.ponData.areas.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => setAreaFilter(a)}
                          className="inline-flex items-center gap-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-blue-500"
                        >
                          <MapPin className="h-3 w-3 text-emerald-600" />
                          {a}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {onCreateTjBox && selectedNode.ponData.portalPonId && (
                    <button
                      type="button"
                      onClick={() => openAddTjModal(selectedNode.ponData!.portalPonId!)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white hover:bg-violet-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add TJ in PON
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setPonFilter((prev) =>
                        prev === selectedNode.ponData!.branchId
                          ? 'all'
                          : selectedNode.ponData!.branchId
                      )
                    }
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {ponFilter === selectedNode.ponData.branchId ? 'Show All PONs' : 'Focus This PON'}
                  </button>
                </div>
              </div>
            )}

            {/* TJ / Splitter Inspector */}
            {selectedNode.kind === 'tj' && selectedNode.tjData && (
              <div className="space-y-3">
                <div className="rounded-xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/50 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-violet-800 dark:text-violet-300">
                      Optical Power Readiness
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${getSignalBadgeClass(
                        selectedNode.tjData.signalLevel
                      )}`}
                    >
                      {selectedNode.tjData.signalLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <p className="text-[10.5px] text-slate-500">OLT → TJ Distance</p>
                      <p className="font-mono-num font-extrabold text-slate-900 dark:text-white">
                        {formatDistanceMeters(selectedNode.tjData.oltToTjMeters)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-slate-500">Best / Avg ONU Rx</p>
                      <p className="font-mono-num font-extrabold text-slate-900 dark:text-white">
                        {formatDbm(
                          selectedNode.tjData.bestOnuRxDbm ?? selectedNode.tjData.measuredPowerDbm
                        )}
                        {selectedNode.tjData.avgOnuRxDbm !== null &&
                          ` (Avg ${formatDbm(selectedNode.tjData.avgOnuRxDbm)})`}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-slate-500">PON · Area</p>
                      <p className="font-bold text-slate-800 dark:text-slate-100">
                        {selectedNode.tjData.ponName}
                        {selectedNode.tjData.area ? ` · ${selectedNode.tjData.area}` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] text-slate-500">Splitter / Users</p>
                      <p className="font-mono-num font-bold text-slate-800 dark:text-slate-100">
                        {selectedNode.tjData.splitterRatio || 'Standard'} ·{' '}
                        {selectedNode.tjData.onlineOnus}/{selectedNode.tjData.totalOnus} Online
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {selectedNode.tjData.tjBox && onUpdateTjBox && (
                    <button
                      type="button"
                      onClick={() => openEditTjModal(selectedNode.tjData!.tjBox!)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-2 text-xs font-bold"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit TJ / Power
                    </button>
                  )}
                  {selectedNode.tjData.tjBox && onCreateTjBox && (
                    <button
                      type="button"
                      onClick={() =>
                        openAddTjModal(
                          selectedNode.tjData!.ponId || '',
                          selectedNode.tjData!.tjBox!.id,
                          selectedNode.tjData!.area
                        )
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 text-white px-3 py-2 text-xs font-bold hover:bg-violet-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Sub-Splitter
                    </button>
                  )}
                  {selectedNode.tjData.tjBox && onDeleteTjBox && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          window.confirm(
                            `Delete ${selectedNode.tjData!.name} from ${selectedNode.tjData!.ponName}?`
                          )
                        ) {
                          await onDeleteTjBox(selectedNode.tjData!.tjBox!.id);
                          setSelectedNodeId(null);
                        }
                      }}
                      className="inline-flex items-center justify-center rounded-xl border border-rose-300 dark:border-rose-700 px-2.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Full Clickable User List Inside This TJ */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-900 dark:text-white">
                      <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      Users in {selectedNode.tjData.name} ({selectedNode.tjData.users.length})
                    </span>
                    {onAssignCustomers && selectedNode.tjData.ponId && (
                      <button
                        type="button"
                        onClick={() =>
                          openAssignToTjModal({
                            ponId: selectedNode.tjData!.ponId!,
                            tjName: selectedNode.tjData!.name,
                            area: selectedNode.tjData!.area,
                            oltToTjMeters: selectedNode.tjData!.oltToTjMeters,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-700"
                      >
                        <UserPlus className="h-3 w-3" />
                        Assign Users
                      </button>
                    )}
                  </div>

                  {selectedNode.tjData.users.length > 4 && (
                    <input
                      type="text"
                      value={tjUserSearch}
                      onChange={(e) => setTjUserSearch(e.target.value)}
                      placeholder="Filter users in this TJ..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] outline-none focus:border-blue-500"
                    />
                  )}

                  {selectedNode.tjData.users.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 py-2 text-center">
                      No users connected to {selectedNode.tjData.name} yet.
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                      {selectedNode.tjData.users
                        .filter((u) => {
                          const q = tjUserSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            (u.customer?.name || '').toLowerCase().includes(q) ||
                            (u.customer?.custId || '').toLowerCase().includes(q) ||
                            (u.pppoeUsername || '').toLowerCase().includes(q) ||
                            (u.macOrSn || '').toLowerCase().includes(q)
                          );
                        })
                        .map((u) => {
                          const isOnline = u.onuStatus === 'Online';
                          const isCrit =
                            u.onuStatus === 'LOS' ||
                            u.onuStatus === 'DyingGasp' ||
                            u.onuStatus === 'Offline' ||
                            u.signalLevel === 'critical' ||
                            u.signalLevel === 'high';
                          const isWeak = u.signalLevel === 'weak';
                          const displayName =
                            u.customer?.name ||
                            u.ledgerRow?.onu.onuName ||
                            (u.onuId ? `ONU #${u.onuId}` : u.macOrSn || 'ONU');

                          return (
                            <button
                              key={u.key}
                              type="button"
                              onClick={() => {
                                const targetNode = nodeMap.get(u.key);
                                if (targetNode) {
                                  handleSelectNode(targetNode);
                                  centerOnNode(targetNode, 0.9);
                                }
                              }}
                              className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-2.5 py-2 text-left hover:border-blue-500 transition-colors"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`h-2 w-2 rounded-full shrink-0 ${
                                      isCrit
                                        ? 'bg-rose-500'
                                        : isWeak
                                          ? 'bg-amber-500'
                                          : isOnline
                                            ? 'bg-emerald-500'
                                            : 'bg-slate-400'
                                    }`}
                                  />
                                  <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                    {displayName}
                                  </p>
                                </div>
                                <p className="font-mono-num text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                                  {u.pppoeUsername || u.customer?.custId || u.macOrSn || u.statusLabel}
                                </p>
                                {u.userAccountStatus && (
                                  <p className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                                    {u.customer?.custId ? `ID: ${u.customer.custId} · ` : ''}
                                    {u.userAccountStatus}
                                  </p>
                                )}
                              </div>
                              <div className="text-right shrink-0 font-mono-num">
                                <p className="text-[11px] font-extrabold text-slate-800 dark:text-slate-200">
                                  {u.onuRxDbm !== null ? formatDbm(u.onuRxDbm) : u.statusLabel}
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  {u.totalOltToUserMeters !== null
                                    ? formatDistanceMeters(u.totalOltToUserMeters)
                                    : '—'}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>

                {onOpenPonView && !selectedNode.tjData.tjBox && (
                  <button
                    type="button"
                    onClick={onOpenPonView}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    Create Official TJ Record in PON View
                  </button>
                )}
              </div>
            )}

            {/* ONU / Subscriber Inspector */}
            {selectedNode.kind === 'onu' && selectedNode.onuData && (
              <div className="space-y-3 text-xs">
                {/* Connected Distance Card */}
                <div className="rounded-2xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sky-900 dark:text-sky-200">
                      Distance From OLT
                    </span>
                    <span className="font-mono-num rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                      {formatDistanceMeters(selectedNode.onuData.totalOltToUserMeters)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    <span className="rounded-md bg-white dark:bg-slate-900 px-2 py-0.5 border border-slate-200 dark:border-slate-700">
                      {selectedNode.onuData.ponPort || selectedNode.onuData.ponName}
                    </span>
                    <span>→</span>
                    <span className="rounded-md bg-white dark:bg-slate-900 px-2 py-0.5 border border-slate-200 dark:border-slate-700">
                      {selectedNode.onuData.tjLabel || 'Direct'}
                      {selectedNode.onuData.oltToTjMeters !== null
                        ? ` (${formatDistanceMeters(selectedNode.onuData.oltToTjMeters)})`
                        : ''}
                    </span>
                    {selectedNode.onuData.tjDistanceMeters !== null && (
                      <>
                        <span>→</span>
                        <span className="rounded-md bg-white dark:bg-slate-900 px-2 py-0.5 border border-slate-200 dark:border-slate-700">
                          +{formatDistanceMeters(selectedNode.onuData.tjDistanceMeters)} drop
                        </span>
                      </>
                    )}
                  </div>
                  {selectedNode.onuData.area && (
                    <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      Area: {selectedNode.onuData.area}
                    </p>
                  )}
                </div>

                {/* Optical & Session Telemetry */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-2.5 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[10.5px] font-semibold text-slate-500">ONU Rx Power</p>
                    <p className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {formatDbm(selectedNode.onuData.onuRxDbm)}
                    </p>
                    <span
                      className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getSignalBadgeClass(
                        selectedNode.onuData.signalLevel
                      )}`}
                    >
                      {selectedNode.onuData.statusLabel}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-2.5 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[10.5px] font-semibold text-slate-500">Laser (OLT Rx)</p>
                    <p className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {formatDbm(selectedNode.onuData.oltRxDbm)}
                    </p>
                    <p className="font-mono-num text-[10px] text-slate-500 mt-1 truncate">
                      {selectedNode.onuData.macOrSn || 'No MAC/SN'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-2.5 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[10.5px] font-semibold text-slate-500">PPPoE & Uptime</p>
                    <p className="font-mono-num text-[11px] font-bold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1">
                      <Wifi className="h-3 w-3 text-emerald-500" />
                      {selectedNode.onuData.pppoeOnline === true
                        ? 'PPPoE Online'
                        : selectedNode.onuData.pppoeOnline === false
                          ? 'PPPoE Offline'
                          : 'Unlinked'}
                    </p>
                    <p className="font-mono-num text-[10px] text-slate-500 mt-0.5">
                      Up: {selectedNode.onuData.uptime || '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 p-2.5 border border-slate-200/80 dark:border-slate-700/70">
                    <p className="text-[10.5px] font-semibold text-slate-500">Upload / Download</p>
                    <p className="font-mono-num text-[11px] font-bold text-sky-600 dark:text-sky-300 mt-0.5 flex items-center gap-1">
                      <ArrowUp className="h-3 w-3" />
                      {formatBytesCompact(selectedNode.onuData.uploadBytes)}
                    </p>
                    <p className="font-mono-num text-[11px] font-bold text-indigo-600 dark:text-indigo-300 flex items-center gap-1">
                      <ArrowDown className="h-3 w-3" />
                      {formatBytesCompact(selectedNode.onuData.downloadBytes)}
                    </p>
                  </div>
                </div>

                {/* Linked Billing Customer Details + Call / WhatsApp */}
                {selectedNode.onuData.customer && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 border border-slate-200/80 dark:border-slate-700/70 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-extrabold text-slate-900 dark:text-white">
                          {selectedNode.onuData.customer.name}
                        </p>
                        <p className="font-mono-num text-[11px] text-slate-500">
                          ID: {selectedNode.onuData.customer.custId} ·{' '}
                          {selectedNode.onuData.customer.packageName} · Due:{' '}
                          {formatTaka(getCustomerDueAmount(selectedNode.onuData.customer))}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                          selectedNode.onuData.userAccountStatus === 'Expired'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {selectedNode.onuData.userAccountStatus ||
                          selectedNode.onuData.customer.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Expiry: {formatLongDate(selectedNode.onuData.customer.expDate)} (
                      {getDaysUntilExpiry(
                        selectedNode.onuData.customer.expDate,
                        referenceDate
                      )}{' '}
                      days)
                    </p>
                    <div className="flex gap-2">
                      <a
                        href={`tel:${sanitizePhoneForTel(selectedNode.onuData.customer.mobile)}`}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        Call
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          const cust = selectedNode.onuData!.customer!;
                          const isExpired = getDaysUntilExpiry(cust.expDate, referenceDate) < 0;
                          onOpenWhatsApp({
                            title: isExpired
                              ? `Expired Notice — ${cust.name}`
                              : `Due Reminder — ${cust.name}`,
                            subtitle: `ID: ${cust.custId} · Mobile: ${cust.mobile} · Exp: ${formatLongDate(cust.expDate)}`,
                            recipientMobile: cust.mobile,
                            message: buildCustomerReminderMessage(cust, referenceDate),
                          });
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </button>
                    </div>
                  </div>
                )}

                {/* Edit ONU PON / TJ / Area / Distance */}
                {selectedNode.onuData.ledgerRow && onUpdateOnuLocation && (
                  <div className="pt-1">
                    {!onuEditOpen ? (
                      <button
                        type="button"
                        onClick={() => setOnuEditOpen(true)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-2 text-xs font-bold"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Update PON / TJ / Area / Distance
                      </button>
                    ) : (
                      <form
                        onSubmit={handleSaveOnuLocation}
                        className="rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3 space-y-2.5"
                      >
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              PON Group
                            </label>
                            <select
                              value={editPonId}
                              onChange={(e) => {
                                setEditPonId(e.target.value);
                                setEditTjNumber('');
                              }}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold"
                            >
                              <option value="">-- Select PON --</option>
                              {pons.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              TJ Box
                            </label>
                            {onuEditTjs.length > 0 ? (
                              <select
                                value={editTjNumber}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEditTjNumber(val);
                                  const match = onuEditTjs.find(
                                    (t) => t.name.toLowerCase() === val.toLowerCase()
                                  );
                                  if (match?.area && !editArea.trim()) setEditArea(match.area);
                                  if (match?.oltToTjMeters !== undefined) {
                                    setEditOltToTj(String(match.oltToTjMeters));
                                  }
                                }}
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold"
                              >
                                <option value="">-- Select TJ --</option>
                                {onuEditTjs.map((t) => (
                                  <option key={t.id} value={t.name}>
                                    {t.name}
                                    {t.area ? ` (${t.area})` : ''}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={editTjNumber}
                                onChange={(e) => setEditTjNumber(e.target.value)}
                                placeholder="TJ-01"
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold"
                              />
                            )}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                            Area
                          </label>
                          <input
                            type="text"
                            value={editArea}
                            onChange={(e) => setEditArea(e.target.value)}
                            placeholder="e.g. Rupsha East"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              OLT→TJ (m)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={editOltToTj}
                              onChange={(e) => setEditOltToTj(e.target.value)}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              TJ→User (m)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={editTjToUser}
                              onChange={(e) => setEditTjToUser(e.target.value)}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              Total (m)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={editTotalDist}
                              onChange={(e) => setEditTotalDist(e.target.value)}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                        </div>
                        {editError && (
                          <p className="text-[11px] font-bold text-rose-600">{editError}</p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setOnuEditOpen(false)}
                            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 text-xs font-bold"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={editSaving}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white"
                          >
                            <Save className="h-3 w-3" />
                            {editSaving ? 'Saving...' : 'Save'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Add / Edit TJ or Cascaded Sub-Splitter Modal */}
      {tjModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
          onClick={() => setTjModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
                  <Radio className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {editingTjBox ? `Edit ${editingTjBox.name}` : 'Add TJ / Optical Splitter'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Connect TJ box to PON or chain under a parent Splitter (1:4 → 1:8)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTjModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTjModal} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    PON Port / Group *
                  </label>
                  <select
                    value={tjPonId}
                    onChange={(e) => {
                      setTjPonId(e.target.value);
                      setTjParentId('');
                    }}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold"
                  >
                    <option value="">-- Select PON --</option>
                    {pons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Splitter Ratio
                  </label>
                  <select
                    value={tjRatio}
                    onChange={(e) => setTjRatio(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold"
                  >
                    {SPLITTER_RATIOS.map((r) => (
                      <option key={r || 'none'} value={r}>
                        {r ? `Splitter ${r}` : 'No Ratio Label'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    TJ / Splitter Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={tjName}
                    onChange={(e) => setTjName(e.target.value)}
                    placeholder="e.g. TJ-01"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Area Name
                  </label>
                  <input
                    type="text"
                    value={tjArea}
                    onChange={(e) => setTjArea(e.target.value)}
                    placeholder="e.g. Rupsha East"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Parent TJ / Upstream Splitter (Optional)
                </label>
                <select
                  value={tjParentId}
                  onChange={(e) => setTjParentId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
                >
                  <option value="">Direct under PON port</option>
                  {parentTjChoices.map((pt) => (
                    <option key={pt.id} value={pt.id}>
                      Under {pt.name}
                      {pt.splitterRatio ? ` (${pt.splitterRatio})` : ''}
                      {pt.area ? ` · ${pt.area}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    OLT → TJ Distance (m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tjOltDist}
                    onChange={(e) => setTjOltDist(e.target.value)}
                    placeholder="Auto from OLT API"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    TJ Power Meter (dBm)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={-60}
                    max={15}
                    value={tjMeasuredPower}
                    onChange={(e) => setTjMeasuredPower(e.target.value)}
                    placeholder="-18.50"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              </div>

              {tjError && (
                <p className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs font-bold text-rose-600 dark:text-rose-400">
                  {tjError}
                </p>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setTjModalOpen(false)}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={tjSaving}
                  className="flex-1 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 py-2.5 text-xs font-bold text-white shadow-md shadow-indigo-600/25 disabled:opacity-60"
                >
                  {tjSaving ? 'Saving...' : editingTjBox ? 'Save Changes' : 'Create TJ / Splitter'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create New PON Modal */}
      {ponModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
          onClick={() => setPonModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                  <Network className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Add New PON Port
                  </h3>
                  <p className="text-[11px] text-slate-500">Connects under OLT-01 on diagram</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPonModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePonModal} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  PON Name *
                </label>
                <input
                  type="text"
                  required
                  value={ponNameInput}
                  onChange={(e) => setPonNameInput(e.target.value)}
                  placeholder="e.g. PON-5 or EPON0/5"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Description / Port Note
                </label>
                <input
                  type="text"
                  value={ponDescInput}
                  onChange={(e) => setPonDescInput(e.target.value)}
                  placeholder="e.g. OLT Port 5"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
                />
              </div>
              {ponError && (
                <p className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs font-bold text-rose-600">
                  {ponError}
                </p>
              )}
              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPonModalOpen(false)}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ponSaving}
                  className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  {ponSaving ? 'Creating...' : 'Create PON'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Customers Directly To Selected TJ Modal */}
      {assignModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
          onClick={() => setAssignModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Assign Users to {assignTjName}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Selected customers will appear connected to {assignTjName}
                  {assignAreaName ? ` (${assignAreaName})` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignToTjModal} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    OLT → TJ (m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={assignOltToTj}
                    onChange={(e) => setAssignOltToTj(e.target.value)}
                    placeholder="e.g. 365"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    TJ → User Drop (m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={assignTjDist}
                    onChange={(e) => setAssignTjDist(e.target.value)}
                    placeholder="e.g. 55"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-mono-num"
                  />
                </div>
              </div>

              <div>
                <input
                  type="search"
                  value={assignSearch}
                  onChange={(e) => setAssignSearch(e.target.value)}
                  placeholder="Search customer by Name, ID, PPPoE, Mobile..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
                />
              </div>

              <div className="max-h-52 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                {customers
                  .filter((c) => {
                    const q = assignSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.name.toLowerCase().includes(q) ||
                      c.custId.toLowerCase().includes(q) ||
                      c.mobile.toLowerCase().includes(q) ||
                      (c.pppoeUsername || '').toLowerCase().includes(q)
                    );
                  })
                  .slice(0, 60)
                  .map((c) => {
                    const checked = assignSelectedIds.has(c.id);
                    return (
                      <label
                        key={c.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-emerald-500/[0.06] text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setAssignSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(c.id)) next.delete(c.id);
                                else next.add(c.id);
                                return next;
                              })
                            }
                            className="h-3.5 w-3.5 rounded accent-emerald-600"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white truncate">
                              {c.name}
                            </p>
                            <p className="font-mono-num text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 truncate">
                              {c.pppoeUsername || c.custId}
                            </p>
                            <p className="font-mono-num text-[10px] text-slate-500 truncate">
                              ID: {c.custId} · {c.mobile}
                              {c.tjNumber ? ` · Current: ${c.tjNumber}` : ''}
                            </p>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                {customers.length === 0 && (
                  <p className="p-4 text-center text-xs text-slate-500">No billing customers yet.</p>
                )}
              </div>

              {assignError && (
                <p className="text-xs font-bold text-rose-600">{assignError}</p>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 py-2 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignSaving}
                  className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  {assignSaving ? 'Assigning...' : `Assign (${assignSelectedIds.size})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
