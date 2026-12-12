import type {
  Customer,
  MikrotikSession,
  NetworkConnectionSummary,
  NetworkDiagramConfig,
  OnuLinkStatus,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import {
  buildOltDashboardSummary,
  classifyOpticalSignal,
  formatDbm,
  formatDistanceMeters,
  getCustomerLiveAccountStatus,
  type OltLedgerRow,
  type PonPortBreakdown,
  type SignalHealthLevel,
  type TjBoxBreakdown,
} from './network.js';
import { formatTjLabel, resolveCustomerPonId } from './pon.js';

export interface FiberCoreColorInfo {
  id: string;
  index: number;
  name: string;
  shortLabel: string;
  hex: string;
}

export const FIBER_CORE_COLORS: FiberCoreColorInfo[] = [
  { id: 'blue', index: 1, name: 'Blue', shortLabel: 'C1', hex: '#2563eb' },
  { id: 'orange', index: 2, name: 'Orange', shortLabel: 'C2', hex: '#f97316' },
  { id: 'green', index: 3, name: 'Green', shortLabel: 'C3', hex: '#16a34a' },
  { id: 'brown', index: 4, name: 'Brown', shortLabel: 'C4', hex: '#92400e' },
  { id: 'slate', index: 5, name: 'Slate', shortLabel: 'C5', hex: '#64748b' },
  { id: 'white', index: 6, name: 'White', shortLabel: 'C6', hex: '#cbd5e1' },
  { id: 'red', index: 7, name: 'Red', shortLabel: 'C7', hex: '#dc2626' },
  { id: 'black', index: 8, name: 'Black', shortLabel: 'C8', hex: '#1e293b' },
  { id: 'yellow', index: 9, name: 'Yellow', shortLabel: 'C9', hex: '#eab308' },
  { id: 'violet', index: 10, name: 'Violet', shortLabel: 'C10', hex: '#9333ea' },
  { id: 'pink', index: 11, name: 'Pink', shortLabel: 'C11', hex: '#ec4899' },
  { id: 'aqua', index: 12, name: 'Aqua', shortLabel: 'C12', hex: '#06b6d4' },
];

export function resolveCoreColorInfo(value?: string | null): FiberCoreColorInfo | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const byKey = FIBER_CORE_COLORS.find(
    (c) =>
      c.id === lower ||
      c.name.toLowerCase() === lower ||
      c.shortLabel.toLowerCase() === lower ||
      c.hex.toLowerCase() === lower
  );
  if (byKey) return byKey;
  if (/^#[0-9a-f]{3,8}$/i.test(raw)) {
    return {
      id: lower,
      index: 0,
      name: raw.toUpperCase(),
      shortLabel: 'Core',
      hex: raw,
    };
  }
  return null;
}

export type TopologyNodeKind = 'olt' | 'pon' | 'tj' | 'onu' | 'more';
export type TopologyVisualStatus = 'online' | 'warning' | 'critical' | 'neutral';
export type TopologyStatusFilter = 'all' | 'online' | 'weak' | 'critical' | 'alerts';

export interface TopologyOltPayload {
  label: string;
  model: string;
  oltPowerDbm?: number | null;
  totalOnus: number;
  onlineOnus: number;
  offlineOrLos: number;
  alerts: number;
  ponCount: number;
  tjCount: number;
  avgDistanceMeters: number | null;
}

export interface TopologyPonPayload {
  branchId: string;
  portalPonId: string | null;
  ponPort: string | null;
  ponName: string;
  description?: string;
  measuredPowerDbm?: number | null;
  coreColor?: string;
  areas: string[];
  totalOnus: number;
  onlineOnus: number;
  offlineOrLos: number;
  alerts: number;
  avgOnuRxDbm: number | null;
  minDistanceMeters: number | null;
  maxDistanceMeters: number | null;
  tjCount: number;
  ponBreakdown?: PonPortBreakdown;
}

export interface TopologyTjPayload {
  tjKey: string;
  tjBoxId?: string;
  ponId: string | null;
  ponPort: string | null;
  ponName: string;
  name: string;
  area?: string;
  parentTjId?: string;
  splitterRatio?: string;
  coreColor?: string;
  oltToTjMeters: number | null;
  measuredPowerDbm: number | null;
  bestOnuRxDbm: number | null;
  avgOnuRxDbm: number | null;
  worstOnuRxDbm: number | null;
  totalOnus: number;
  onlineOnus: number;
  offlineOrLos: number;
  alerts: number;
  signalLevel: SignalHealthLevel;
  signalLabel: string;
  users: TopologyOnuPayload[];
  tjBreakdown?: TjBoxBreakdown;
  tjBox?: PonTjBox;
}

export interface TopologyOnuPayload {
  key: string;
  ledgerRow?: OltLedgerRow;
  customer?: Customer;
  ponId: string | null;
  ponName: string;
  ponPort: string | null;
  area?: string;
  tjLabel?: string;
  onuId?: string;
  macOrSn?: string;
  pppoeUsername?: string;
  statusLabel: string;
  onuStatus?: OnuLinkStatus | 'Pending';
  onuRxDbm: number | null;
  oltRxDbm: number | null;
  manualPowerDbm?: number | null;
  fiberCoreColor?: string;
  oltToTjMeters: number | null;
  tjDistanceMeters: number | null;
  totalOltToUserMeters: number | null;
  signalLevel: SignalHealthLevel;
  userAccountStatus: string | null;
  pppoeOnline: boolean | null;
  uptime: string | null;
  lastLog: string | null;
  uploadBytes: number | null;
  downloadBytes: number | null;
}

export interface TopologyMorePayload {
  branchId: string;
  hiddenCount: number;
  totalCount: number;
  isExpanded: boolean;
}

export interface TopologyNode {
  id: string;
  kind: TopologyNodeKind;
  parentId: string | null;
  ancestorIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  subtitle: string;
  meta?: string;
  badge?: string;
  status: TopologyVisualStatus;
  childCount: number;
  hasCollapsibleChildren: boolean;
  isCollapsed?: boolean;
  matchesSearch: boolean;
  oltData?: TopologyOltPayload;
  ponData?: TopologyPonPayload;
  tjData?: TopologyTjPayload;
  onuData?: TopologyOnuPayload;
  moreData?: TopologyMorePayload;
}

export interface TopologyEdge {
  id: string;
  fromId: string;
  toId: string;
  parentId: string;
  ancestorIds: string[];
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  pathD: string;
  status: TopologyVisualStatus;
  label?: string;
  coreColor?: string;
  coreLabel?: string;
}

export interface NetworkTopologyGraph {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
  stats: {
    totalNodes: number;
    oltCount: number;
    ponCount: number;
    tjCount: number;
    onuCount: number;
    onlineCount: number;
    weakCount: number;
    criticalCount: number;
    alertCount: number;
  };
  matchingNodeIds: string[];
  ponOptions: Array<{ id: string; label: string; ponPort: string | null; portalPonId: string | null }>;
}

export interface BuildNetworkTopologyParams {
  customers: Customer[];
  pons?: PonGroup[];
  areas?: PonArea[];
  tjBoxes?: PonTjBox[];
  mikrotikSessions?: MikrotikSession[];
  oltOnus?: VsolOnuRecord[];
  networkDiagram?: NetworkDiagramConfig;
  networkSummary?: NetworkConnectionSummary;
  referenceDate: string;
  ponFilter?: string;
  areaFilter?: string;
  statusFilter?: TopologyStatusFilter;
  searchQuery?: string;
  collapsedNodeIds?: Iterable<string>;
  expandedOverflowBranchIds?: Iterable<string>;
  showAllOnus?: boolean;
  showPonLayer?: boolean;
  maxOnusPerBranch?: number;
}

interface InternalTreeNode {
  id: string;
  kind: TopologyNodeKind;
  parentId: string | null;
  ancestorIds: string[];
  width: number;
  height: number;
  title: string;
  subtitle: string;
  meta?: string;
  badge?: string;
  status: TopologyVisualStatus;
  hasCollapsibleChildren: boolean;
  isCollapsed?: boolean;
  matchesSearch: boolean;
  edgeLabel?: string;
  edgeStatus?: TopologyVisualStatus;
  edgeCoreColor?: string;
  edgeCoreLabel?: string;
  oltData?: TopologyOltPayload;
  ponData?: TopologyPonPayload;
  tjData?: TopologyTjPayload;
  onuData?: TopologyOnuPayload;
  moreData?: TopologyMorePayload;
  children: InternalTreeNode[];
  subtreeHeight: number;
  x: number;
  y: number;
}

const NODE_DIMENSIONS: Record<TopologyNodeKind, { width: number; height: number }> = {
  olt: { width: 204, height: 72 },
  pon: { width: 248, height: 74 },
  tj: { width: 196, height: 66 },
  onu: { width: 222, height: 66 },
  more: { width: 138, height: 34 },
};

const HORIZONTAL_GAP = 86;
const MARGIN_X = 48;
const MARGIN_Y = 42;

function extractTrailingNumber(label: string): number | null {
  const m = label.trim().match(/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

function formatCompactMetersShort(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters) || meters < 0) {
    return '';
  }
  const rounded = Math.round(meters);
  if (rounded >= 1000) {
    return `${(rounded / 1000).toFixed(2)}km`;
  }
  return `${rounded}m`;
}

function getGapAfterSibling(prev: InternalTreeNode, next: InternalTreeNode): number {
  if (prev.kind === 'pon' || next.kind === 'pon') return 30;
  if (prev.kind === 'tj' || next.kind === 'tj') return 22;
  if (next.kind === 'more') return 10;
  return 12;
}

function measureSubtree(node: InternalTreeNode): number {
  if (node.children.length === 0) {
    node.subtreeHeight = node.height;
    return node.subtreeHeight;
  }
  let childrenSpan = 0;
  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i];
    childrenSpan += measureSubtree(child);
    if (i > 0) {
      childrenSpan += getGapAfterSibling(node.children[i - 1], child);
    }
  }
  node.subtreeHeight = Math.max(node.height, childrenSpan);
  return node.subtreeHeight;
}

function placeSubtree(node: InternalTreeNode, x: number, topY: number): void {
  node.x = x;

  if (node.children.length === 0) {
    node.y = topY + (node.subtreeHeight - node.height) / 2;
    return;
  }

  let childrenSpan = 0;
  for (let i = 0; i < node.children.length; i += 1) {
    childrenSpan += node.children[i].subtreeHeight;
    if (i > 0) {
      childrenSpan += getGapAfterSibling(node.children[i - 1], node.children[i]);
    }
  }

  let cursorY = topY + Math.max(0, (node.subtreeHeight - childrenSpan) / 2);
  const childX = x + node.width + HORIZONTAL_GAP;

  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i];
    placeSubtree(child, childX, cursorY);
    cursorY += child.subtreeHeight;
    if (i < node.children.length - 1) {
      cursorY += getGapAfterSibling(child, node.children[i + 1]);
    }
  }

  const firstChild = node.children[0];
  const lastChild = node.children[node.children.length - 1];
  const firstCenter = firstChild.y + firstChild.height / 2;
  const lastCenter = lastChild.y + lastChild.height / 2;
  node.y = (firstCenter + lastCenter) / 2 - node.height / 2;
}

function collectNodesAndEdges(
  node: InternalTreeNode,
  nodesOut: TopologyNode[],
  edgesOut: TopologyEdge[]
): void {
  nodesOut.push({
    id: node.id,
    kind: node.kind,
    parentId: node.parentId,
    ancestorIds: node.ancestorIds,
    x: Math.round(node.x),
    y: Math.round(node.y),
    width: node.width,
    height: node.height,
    title: node.title,
    subtitle: node.subtitle,
    meta: node.meta,
    badge: node.badge,
    status: node.status,
    childCount: node.children.length,
    hasCollapsibleChildren: node.hasCollapsibleChildren,
    isCollapsed: node.isCollapsed,
    matchesSearch: node.matchesSearch,
    oltData: node.oltData,
    ponData: node.ponData,
    tjData: node.tjData,
    onuData: node.onuData,
    moreData: node.moreData,
  });

  for (const child of node.children) {
    const x1 = Math.round(node.x + node.width);
    const y1 = Math.round(node.y + node.height / 2);
    const x2 = Math.round(child.x);
    const y2 = Math.round(child.y + child.height / 2);
    const deltaX = Math.max(28, (x2 - x1) * 0.52);
    const pathD = `M ${x1} ${y1} C ${Math.round(x1 + deltaX)} ${y1}, ${Math.round(x2 - deltaX)} ${y2}, ${x2} ${y2}`;

    edgesOut.push({
      id: `edge::${node.id}::${child.id}`,
      fromId: node.id,
      toId: child.id,
      parentId: node.id,
      ancestorIds: [...child.ancestorIds, child.id],
      x1,
      y1,
      x2,
      y2,
      pathD,
      status: child.edgeStatus || child.status,
      label: child.edgeLabel,
      coreColor: child.edgeCoreColor,
      coreLabel: child.edgeCoreLabel,
    });

    collectNodesAndEdges(child, nodesOut, edgesOut);
  }
}

function combineWorstStatus(statuses: TopologyVisualStatus[]): TopologyVisualStatus {
  if (statuses.some((s) => s === 'critical')) return 'critical';
  if (statuses.some((s) => s === 'warning')) return 'warning';
  if (statuses.some((s) => s === 'online')) return 'online';
  return 'neutral';
}

function summarizeBranchStatus(
  statuses: TopologyVisualStatus[],
  fallback?: TopologyVisualStatus
): TopologyVisualStatus {
  if (statuses.length === 0) return fallback || 'neutral';
  if (statuses.every((s) => s === 'critical')) return 'critical';
  if (statuses.some((s) => s === 'critical' || s === 'warning')) {
    return statuses.some((s) => s === 'online') ? 'warning' : combineWorstStatus(statuses);
  }
  if (statuses.some((s) => s === 'online')) return 'online';
  return fallback || 'neutral';
}

function buildTextMatchesQuery(parts: Array<string | null | undefined>, qLower: string): boolean {
  if (!qLower) return false;
  return parts.some((p) => (p ? p.toLowerCase().includes(qLower) : false));
}

export function buildNetworkTopologyGraph(
  params: BuildNetworkTopologyParams
): NetworkTopologyGraph {
  const {
    customers,
    pons = [],
    areas = [],
    tjBoxes = [],
    mikrotikSessions = [],
    oltOnus = [],
    networkDiagram,
    networkSummary,
    referenceDate,
    ponFilter = 'all',
    areaFilter = 'all',
    statusFilter = 'all',
    searchQuery = '',
    collapsedNodeIds,
    expandedOverflowBranchIds,
    showAllOnus = false,
    showPonLayer = true,
    maxOnusPerBranch = 8,
  } = params;

  const collapsedSet = new Set(collapsedNodeIds || []);
  const expandedOverflowSet = new Set(expandedOverflowBranchIds || []);
  const qLower = searchQuery.trim().toLowerCase();

  const summary = buildOltDashboardSummary({
    onus: oltOnus,
    mikrotikSessions,
    customers,
    pons,
    areas,
    tjBoxes,
    referenceDate,
  });

  // Correlate OLT ponPorts (e.g. EPON0/1) with portal PONs (e.g. pon-1 / PON-1)
  interface PonBranchBucket {
    branchId: string;
    portalPonId: string | null;
    ponPort: string | null;
    ponName: string;
    description?: string;
    measuredPowerDbm: number | null;
    coreColor?: string;
    ponBreakdown?: PonPortBreakdown;
    tjBoxes: PonTjBox[];
    leafItems: TopologyOnuPayload[];
  }

  const branchBuckets: PonBranchBucket[] = [];
  const branchByPortalPonId = new Map<string, PonBranchBucket>();
  const branchByPonPort = new Map<string, PonBranchBucket>();

  // 1. Seed buckets from portal PONs first so PON order stays intuitive (PON-1..PON-4)
  for (const p of pons) {
    const bucket: PonBranchBucket = {
      branchId: `pon::${p.id}`,
      portalPonId: p.id,
      ponPort: null,
      ponName: p.name,
      description: p.description,
      measuredPowerDbm: p.measuredPowerDbm ?? null,
      coreColor: p.coreColor,
      tjBoxes: [],
      leafItems: [],
    };
    branchBuckets.push(bucket);
    branchByPortalPonId.set(p.id, bucket);
  }

  // 2. Match hardware OLT ponBreakdown ports to portal PONs (via ledger portalPonId or trailing port index)
  for (const pb of summary.ponBreakdown) {
    const ledgerPortalPon = summary.ledgerRows.find(
      (r) => r.onu.ponPort === pb.ponPort && r.portalPonId
    )?.portalPonId;

    let matchedBucket = ledgerPortalPon ? branchByPortalPonId.get(ledgerPortalPon) : undefined;
    if (!matchedBucket) {
      const portNum = extractTrailingNumber(pb.ponPort);
      if (portNum !== null) {
        matchedBucket = branchBuckets.find(
          (b) => !b.ponPort && extractTrailingNumber(b.ponName) === portNum
        );
      }
    }
    if (!matchedBucket) {
      matchedBucket = {
        branchId: `pon-port::${pb.ponPort}`,
        portalPonId: null,
        ponPort: pb.ponPort,
        ponName: pb.ponPort,
        measuredPowerDbm: null,
        tjBoxes: [],
        leafItems: [],
      };
      branchBuckets.push(matchedBucket);
    } else if (!matchedBucket.ponPort) {
      matchedBucket.ponPort = pb.ponPort;
    }
    matchedBucket.ponBreakdown = pb;
    branchByPonPort.set(pb.ponPort, matchedBucket);
  }

  // Sort buckets naturally by PON port / name
  branchBuckets.sort((a, b) =>
    (a.ponPort || a.ponName).localeCompare(b.ponPort || b.ponName, undefined, { numeric: true })
  );

  // Assign saved TJ boxes into their PON bucket
  for (const tb of tjBoxes) {
    const bucket = branchByPortalPonId.get(tb.ponId);
    if (bucket) {
      bucket.tjBoxes.push(tb);
    }
  }

  // Collect PON dropdown options before filtering
  const ponOptions = branchBuckets.map((b) => ({
    id: b.branchId,
    label: b.ponPort && b.portalPonId && b.ponPort !== b.ponName
      ? `${b.ponPort} (${b.ponName})`
      : b.ponName,
    ponPort: b.ponPort,
    portalPonId: b.portalPonId,
  }));

  // 3. Convert OLT ledgerRows into TopologyOnuPayload and track matched customers
  const matchedCustomerIds = new Set<string>();

  for (const row of summary.ledgerRows) {
    if (row.matchedCustomer) matchedCustomerIds.add(row.matchedCustomer.id);

    const bucket =
      (row.portalPonId ? branchByPortalPonId.get(row.portalPonId) : undefined) ||
      branchByPonPort.get(row.onu.ponPort);
    if (!bucket) continue;

    let visualStatus: TopologyVisualStatus = 'online';
    if (
      row.onu.status === 'LOS' ||
      row.onu.status === 'Offline' ||
      row.onu.status === 'DyingGasp' ||
      row.signalHealth.level === 'critical' ||
      row.signalHealth.level === 'high'
    ) {
      visualStatus = 'critical';
    } else if (row.signalHealth.level === 'weak') {
      visualStatus = 'warning';
    }

    const leaf: TopologyOnuPayload = {
      key: `onu::${row.onu.id}`,
      ledgerRow: row,
      customer: row.matchedCustomer || undefined,
      ponId: bucket.portalPonId,
      ponName: bucket.ponName,
      ponPort: row.onu.ponPort,
      area: row.portalAreaName || undefined,
      tjLabel: row.tjLabel || undefined,
      onuId: row.onu.onuId,
      macOrSn: row.onu.macOrSn,
      pppoeUsername: row.pppoeUsername,
      statusLabel:
        row.onu.status === 'Online'
          ? row.signalHealth.level === 'weak'
            ? 'Weak Signal'
            : row.signalHealth.level === 'critical' || row.signalHealth.level === 'high'
              ? row.signalHealth.label
              : 'Online'
          : row.onu.status,
      onuStatus: row.onu.status,
      onuRxDbm: row.onu.onuRxDbm ?? row.matchedCustomer?.manualPowerDbm ?? null,
      oltRxDbm: row.onu.oltRxDbm,
      manualPowerDbm: row.matchedCustomer?.manualPowerDbm ?? null,
      fiberCoreColor: row.matchedCustomer?.fiberCoreColor,
      oltToTjMeters: row.oltToTjMeters,
      tjDistanceMeters: row.tjDistanceMeters,
      totalOltToUserMeters: row.totalOltToUserMeters,
      signalLevel: row.signalHealth.level,
      userAccountStatus: row.userAccountStatus,
      pppoeOnline: row.pppoeOnline,
      uptime: row.uptime,
      lastLog: row.lastLog,
      uploadBytes: row.uploadBytes,
      downloadBytes: row.downloadBytes,
    };

    (leaf as TopologyOnuPayload & { _visualStatus?: TopologyVisualStatus })._visualStatus =
      visualStatus;
    bucket.leafItems.push(leaf);
  }

  // 4. Add customers explicitly assigned to a PON, TJ, Area, manual power, or core color
  let unassignedCustomerBucket: PonBranchBucket | null = null;
  for (const c of customers) {
    if (matchedCustomerIds.has(c.id)) continue;
    const ponId = resolveCustomerPonId(c, pons, areas, tjBoxes);
    const tjLabel = formatTjLabel(c.tjNumber);
    const areaName = String(c.area || '').trim() || undefined;
    const hasManualFiber =
      (c.manualPowerDbm !== undefined && c.manualPowerDbm !== null) || Boolean(c.fiberCoreColor);
    if (!ponId && !tjLabel && !areaName && !hasManualFiber) continue;

    const targetBucket =
      (ponId ? branchByPortalPonId.get(ponId) : undefined) ||
      (unassignedCustomerBucket ||
        (unassignedCustomerBucket = {
          branchId: 'pon::unassigned',
          portalPonId: null,
          ponPort: null,
          ponName: 'Unassigned PON',
          description: 'Customers with TJ/Area awaiting PON link',
          measuredPowerDbm: null,
          tjBoxes: [],
          leafItems: [],
        }));

    const liveAcc = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
    const matchedSession = mikrotikSessions.find(
      (s) =>
        c.pppoeUsername && s.username.toLowerCase() === c.pppoeUsername.trim().toLowerCase()
    );
    const manualDbm =
      c.manualPowerDbm !== undefined && c.manualPowerDbm !== null && Number.isFinite(c.manualPowerDbm)
        ? c.manualPowerDbm
        : null;
    const signalHealth = classifyOpticalSignal(manualDbm);

    const visualStatus: TopologyVisualStatus =
      liveAcc === 'Expired' ||
      c.status === 'Disabled' ||
      matchedSession?.online === false ||
      signalHealth.level === 'critical' ||
      signalHealth.level === 'high'
        ? 'critical'
        : liveAcc === 'Expiring Soon' || signalHealth.level === 'weak'
          ? 'warning'
          : matchedSession?.online || signalHealth.level === 'good'
            ? 'online'
            : 'neutral';

    const totalDist =
      c.oltToTjMeters !== undefined && c.tjDistanceMeters !== undefined
        ? c.oltToTjMeters + c.tjDistanceMeters
        : c.oltToTjMeters ?? c.tjDistanceMeters ?? null;

    const leafStatusLabel = matchedSession
      ? matchedSession.online
        ? 'Online'
        : 'Offline'
      : manualDbm !== null
        ? signalHealth.label
        : liveAcc;

    const leaf: TopologyOnuPayload = {
      key: `cust::${c.id}`,
      customer: c,
      ponId: targetBucket.portalPonId,
      ponName: targetBucket.ponName,
      ponPort: targetBucket.ponPort,
      area: areaName,
      tjLabel: tjLabel || undefined,
      macOrSn: c.onuMac,
      pppoeUsername: c.pppoeUsername || c.custId,
      statusLabel: leafStatusLabel,
      onuStatus: matchedSession ? (matchedSession.online ? 'Online' : 'Offline') : 'Pending',
      onuRxDbm: manualDbm,
      oltRxDbm: null,
      manualPowerDbm: manualDbm,
      fiberCoreColor: c.fiberCoreColor,
      oltToTjMeters: c.oltToTjMeters ?? null,
      tjDistanceMeters: c.tjDistanceMeters ?? null,
      totalOltToUserMeters: totalDist,
      signalLevel: signalHealth.level,
      userAccountStatus: liveAcc,
      pppoeOnline: matchedSession ? Boolean(matchedSession.online) : null,
      uptime: matchedSession?.uptime || null,
      lastLog: c.lastLogout || matchedSession?.lastLog || null,
      uploadBytes: matchedSession?.uploadBytes ?? matchedSession?.txBytes ?? null,
      downloadBytes: matchedSession?.downloadBytes ?? matchedSession?.rxBytes ?? null,
    };
    (leaf as TopologyOnuPayload & { _visualStatus?: TopologyVisualStatus })._visualStatus =
      visualStatus;
    targetBucket.leafItems.push(leaf);
  }

  if (unassignedCustomerBucket) {
    branchBuckets.push(unassignedCustomerBucket);
  }

  // Helper to evaluate filters on leaves & TJs
  const areaFilterLower = areaFilter.trim().toLowerCase();
  const ponFilterLower = ponFilter.trim().toLowerCase();

  function matchesPonFilter(bucket: PonBranchBucket): boolean {
    if (!ponFilter || ponFilter === 'all') return true;
    return (
      bucket.branchId.toLowerCase() === ponFilterLower ||
      (bucket.portalPonId || '').toLowerCase() === ponFilterLower ||
      (bucket.ponPort || '').toLowerCase() === ponFilterLower ||
      bucket.ponName.toLowerCase() === ponFilterLower
    );
  }

  function matchesAreaValue(area: string | undefined): boolean {
    if (!areaFilter || areaFilter === 'all') return true;
    const trimmed = (area || '').trim();
    if (areaFilter === '__none__') return trimmed.length === 0;
    return trimmed.toLowerCase() === areaFilterLower;
  }

  function matchesLeafStatus(leaf: TopologyOnuPayload): boolean {
    if (!statusFilter || statusFilter === 'all') return true;
    const lr = leaf.ledgerRow;
    const vis =
      (leaf as TopologyOnuPayload & { _visualStatus?: TopologyVisualStatus })._visualStatus ||
      'neutral';
    if (statusFilter === 'online') {
      return leaf.onuStatus === 'Online' || (!lr && vis === 'online');
    }
    if (statusFilter === 'weak') {
      return leaf.signalLevel === 'weak';
    }
    if (statusFilter === 'critical') {
      return (
        vis === 'critical' ||
        leaf.onuStatus === 'LOS' ||
        leaf.onuStatus === 'Offline' ||
        leaf.onuStatus === 'DyingGasp' ||
        leaf.signalLevel === 'critical' ||
        leaf.signalLevel === 'high'
      );
    }
    if (statusFilter === 'alerts') {
      return Boolean(lr?.hasAlert) || vis === 'critical' || vis === 'warning';
    }
    return true;
  }

  // Reconcile full OLT PON port list (SNMP-discovered + configured oltPonPortCount) so all physical OLT ports render
  const hardwarePorts: string[] = [];
  const seenHwPorts = new Set<string>();
  const addHwPort = (rawPort: string) => {
    const clean = String(rawPort || '').trim().toUpperCase();
    if (!clean || seenHwPorts.has(clean)) return;
    seenHwPorts.add(clean);
    hardwarePorts.push(clean);
  };

  for (const p of networkSummary?.oltPonPorts || []) {
    addHwPort(p);
  }
  const targetOltPortCount = Number(networkSummary?.oltPonPortCount || 0);
  if (targetOltPortCount > hardwarePorts.length) {
    const samplePort =
      hardwarePorts[0] ||
      summary.ponBreakdown[0]?.ponPort ||
      branchBuckets.find((b) => b.ponPort)?.ponPort ||
      '';
    const slotPrefixMatch = /^([a-z]+\d+(?:\/\d+)*\/)\d+$/i.exec(samplePort.trim());
    const prefix = slotPrefixMatch
      ? slotPrefixMatch[1].toUpperCase()
      : /gpon/i.test(String(networkSummary?.oltModel || ''))
        ? 'GPON0/'
        : 'EPON0/';
    const coveredIndices = new Set<number>();
    for (const p of hardwarePorts) {
      const m = /(\d+)$/.exec(p);
      if (m) coveredIndices.add(Number(m[1]));
    }
    for (let idx = 1; idx <= targetOltPortCount; idx += 1) {
      if (!coveredIndices.has(idx)) {
        addHwPort(`${prefix}${idx}`);
      }
    }
  }

  if (hardwarePorts.length > 0) {
    const extractIdx = (val: string | null | undefined): number | null => {
      if (!val) return null;
      const m = /(\d+)$/.exec(val.trim());
      return m ? Number(m[1]) : null;
    };

    for (const hwPort of hardwarePorts) {
      const existingByPort = branchBuckets.find(
        (b) => b.ponPort && b.ponPort.toUpperCase() === hwPort
      );
      if (existingByPort) continue;

      const hwSlotIdx = extractIdx(hwPort);
      const matchPortalBucket =
        hwSlotIdx !== null
          ? branchBuckets.find(
              (b) =>
                b.branchId !== 'pon::unassigned' &&
                !b.ponPort &&
                b.portalPonId &&
                (extractIdx(b.ponName) === hwSlotIdx || extractIdx(b.portalPonId) === hwSlotIdx)
            )
          : undefined;

      if (matchPortalBucket) {
        matchPortalBucket.ponPort = hwPort;
        branchByPonPort.set(hwPort, matchPortalBucket);
      } else {
        const created: PonBranchBucket = {
          branchId: `pon::port::${hwPort}`,
          portalPonId: null,
          ponPort: hwPort,
          ponName: hwPort,
          description: networkSummary?.oltName ? `${networkSummary.oltName} Port` : 'OLT Port',
          measuredPowerDbm: null,
          tjBoxes: [],
          leafItems: [],
        };
        branchBuckets.push(created);
        branchByPonPort.set(hwPort, created);
      }
    }

    branchBuckets.sort((a, b) => {
      if (a.branchId === 'pon::unassigned') return 1;
      if (b.branchId === 'pon::unassigned') return -1;
      const keyA = a.ponPort || a.ponName;
      const keyB = b.ponPort || b.ponName;
      return keyA.localeCompare(keyB, undefined, { numeric: true });
    });

    ponOptions.splice(
      0,
      ponOptions.length,
      ...branchBuckets
        .filter((b) => b.branchId !== 'pon::unassigned')
        .map((b) => ({
          id: b.branchId,
          label:
            b.ponPort && b.portalPonId && b.ponPort !== b.ponName
              ? `${b.ponPort} · ${b.ponName}`
              : b.ponName,
          ponPort: b.ponPort,
          portalPonId: b.portalPonId,
        }))
    );
  }

  // Build OLT Root InternalTreeNode
  const realPonBuckets = branchBuckets.filter((b) => b.branchId !== 'pon::unassigned');
  const totalBranchLeafCount = realPonBuckets.reduce(
    (sum, b) => sum + (b.ponBreakdown?.total ?? b.leafItems.length),
    0
  );
  const totalBranchOnlineCount = realPonBuckets.reduce(
    (sum, b) =>
      sum +
      (b.ponBreakdown?.online ??
        b.leafItems.filter((l) => l.onuStatus === 'Online' || l.pppoeOnline === true).length),
    0
  );
  const activePonPortCount = realPonBuckets.filter((b) => {
    const total = b.ponBreakdown?.total ?? b.leafItems.length;
    const online =
      b.ponBreakdown?.online ??
      b.leafItems.filter((l) => l.onuStatus === 'Online' || l.pppoeOnline === true).length;
    return online > 0 || total > 0 || b.tjBoxes.length > 0;
  }).length;
  const oltLabel = networkDiagram?.oltLabel?.trim() || networkSummary?.oltName || 'OLT-01';
  const oltPowerDbm =
    networkDiagram?.oltPowerDbm !== undefined && networkDiagram?.oltPowerDbm !== null
      ? networkDiagram.oltPowerDbm
      : null;
  const oltModel = networkSummary?.oltModel || 'Optical Distribution';
  const oltRootId = 'olt::root';
  const oltNode: InternalTreeNode = {
    id: oltRootId,
    kind: 'olt',
    parentId: null,
    ancestorIds: [],
    ...NODE_DIMENSIONS.olt,
    title: oltLabel,
    subtitle:
      oltPowerDbm !== null
        ? `${formatDbm(oltPowerDbm)} · ${realPonBuckets.length} PON`
        : `${oltModel} · ${realPonBuckets.length} PON`,
    meta: `${activePonPortCount}/${realPonBuckets.length} Active · ${totalBranchOnlineCount}/${totalBranchLeafCount} Online`,
    status:
      totalBranchLeafCount === 0
        ? oltPowerDbm !== null
          ? classifyOpticalSignal(oltPowerDbm).level === 'critical'
            ? 'critical'
            : 'online'
          : networkSummary?.oltConfigured
            ? 'online'
            : 'neutral'
        : totalBranchOnlineCount === 0 && summary.totals.offlineOrLosTotal > 0
          ? 'critical'
          : summary.totals.losOnus + summary.totals.dyingGaspOnus > 0
            ? 'warning'
            : 'online',
    hasCollapsibleChildren: false,
    matchesSearch: buildTextMatchesQuery(['OLT-01', oltLabel, networkSummary?.oltName, oltModel], qLower),
    oltData: {
      label: oltLabel,
      model: oltModel,
      oltPowerDbm,
      totalOnus: totalBranchLeafCount,
      onlineOnus: totalBranchOnlineCount,
      offlineOrLos: summary.totals.offlineOrLosTotal,
      alerts: summary.totals.activeAlerts,
      ponCount: realPonBuckets.length,
      tjCount: Math.max(summary.totals.tjCount, tjBoxes.length),
      avgDistanceMeters: summary.totals.avgDistanceMeters,
    },
    children: [],
    subtreeHeight: 0,
    x: 0,
    y: 0,
  };

  let visibleOnuCount = 0;
  let visibleTjCount = 0;
  let visiblePonCount = 0;
  let visibleOnlineCount = 0;
  let visibleWeakCount = 0;
  let visibleCriticalCount = 0;

  for (const bucket of branchBuckets) {
    if (!matchesPonFilter(bucket)) continue;

    // Build unified TJ dictionary inside this PON bucket (saved PonTjBox + discovered TJ labels)
    interface TjGroupBucket {
      tjKey: string;
      name: string;
      tjBox?: PonTjBox;
      parentTjKey: string | null;
      area?: string;
      splitterRatio?: string;
      oltToTjMeters: number | null;
      measuredPowerDbm: number | null;
      tjBreakdown?: TjBoxBreakdown;
      directLeaves: TopologyOnuPayload[];
      childTjs: TjGroupBucket[];
    }

    const tjGroupsByKey = new Map<string, TjGroupBucket>();
    const tjGroupByBoxId = new Map<string, TjGroupBucket>();

    for (const tb of bucket.tjBoxes) {
      const canonicalName = formatTjLabel(tb.name) || tb.name;
      const tjKey = `${bucket.branchId}::tj::${canonicalName.toLowerCase()}`;
      const matchedBreakdown = summary.tjBreakdown.find(
        (t) =>
          t.tjLabel.toLowerCase() === canonicalName.toLowerCase() &&
          (t.portalPonId === tb.ponId || (bucket.ponPort && t.ponPort === bucket.ponPort))
      );
      const grp: TjGroupBucket = {
        tjKey,
        name: canonicalName,
        tjBox: tb,
        parentTjKey: null,
        area: tb.area || matchedBreakdown?.areaName || undefined,
        splitterRatio: tb.splitterRatio,
        oltToTjMeters: tb.oltToTjMeters ?? matchedBreakdown?.oltToTjMeters ?? null,
        measuredPowerDbm: tb.measuredPowerDbm ?? matchedBreakdown?.measuredPowerDbm ?? null,
        tjBreakdown: matchedBreakdown,
        directLeaves: [],
        childTjs: [],
      };
      tjGroupsByKey.set(tjKey, grp);
      tjGroupByBoxId.set(tb.id, grp);
    }

    // Wire nested parentTjId links safely (prevent cycles)
    for (const tb of bucket.tjBoxes) {
      if (!tb.parentTjId) continue;
      const childGrp = tjGroupByBoxId.get(tb.id);
      const parentGrp = tjGroupByBoxId.get(tb.parentTjId);
      if (childGrp && parentGrp && childGrp.tjKey !== parentGrp.tjKey) {
        // Verify parent isn't already a descendant of childGrp
        let cycle = false;
        let cursorKey: string | null = parentGrp.parentTjKey;
        const visited = new Set<string>([childGrp.tjKey, parentGrp.tjKey]);
        while (cursorKey) {
          if (visited.has(cursorKey)) {
            cycle = true;
            break;
          }
          visited.add(cursorKey);
          const cursorGrp = tjGroupsByKey.get(cursorKey);
          cursorKey = cursorGrp?.parentTjKey || null;
        }
        if (!cycle) {
          childGrp.parentTjKey = parentGrp.tjKey;
        }
      }
    }

    const directPonLeaves: TopologyOnuPayload[] = [];

    for (const leaf of bucket.leafItems) {
      const tjLbl = formatTjLabel(leaf.tjLabel);
      if (!tjLbl) {
        directPonLeaves.push(leaf);
        continue;
      }
      const tjKey = `${bucket.branchId}::tj::${tjLbl.toLowerCase()}`;
      let grp = tjGroupsByKey.get(tjKey);
      if (!grp) {
        const matchedBreakdown = summary.tjBreakdown.find(
          (t) =>
            t.tjLabel.toLowerCase() === tjLbl.toLowerCase() &&
            (!t.ponPort || !bucket.ponPort || t.ponPort === bucket.ponPort)
        );
        grp = {
          tjKey,
          name: tjLbl,
          parentTjKey: null,
          area: leaf.area || matchedBreakdown?.areaName || undefined,
          oltToTjMeters: leaf.oltToTjMeters ?? matchedBreakdown?.oltToTjMeters ?? null,
          measuredPowerDbm: matchedBreakdown?.measuredPowerDbm ?? null,
          tjBreakdown: matchedBreakdown,
          directLeaves: [],
          childTjs: [],
        };
        tjGroupsByKey.set(tjKey, grp);
      } else {
        if (!grp.area && leaf.area) grp.area = leaf.area;
        if (grp.oltToTjMeters === null && leaf.oltToTjMeters !== null) {
          grp.oltToTjMeters = leaf.oltToTjMeters;
        }
      }
      grp.directLeaves.push(leaf);
    }

    // Populate childTjs arrays & identify top-level TJs
    const topLevelTjs: TjGroupBucket[] = [];
    for (const grp of tjGroupsByKey.values()) {
      if (grp.parentTjKey && tjGroupsByKey.has(grp.parentTjKey)) {
        tjGroupsByKey.get(grp.parentTjKey)!.childTjs.push(grp);
      } else {
        topLevelTjs.push(grp);
      }
    }

    const sortTjList = (list: TjGroupBucket[]) => {
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const item of list) sortTjList(item.childTjs);
    };
    sortTjList(topLevelTjs);

    const ponAncestors = showPonLayer ? [oltRootId, bucket.branchId] : [oltRootId];
    const ponAreaSet = new Set<string>();
    if (bucket.portalPonId) {
      for (const a of areas) {
        if (a.ponId === bucket.portalPonId && a.name.trim()) ponAreaSet.add(a.name.trim());
      }
    }
    for (const grp of tjGroupsByKey.values()) {
      if (grp.area?.trim()) ponAreaSet.add(grp.area.trim());
    }
    for (const leaf of bucket.leafItems) {
      if (leaf.area?.trim()) ponAreaSet.add(leaf.area.trim());
    }

    function createOnuTreeNode(
      leaf: TopologyOnuPayload,
      parentId: string,
      ancestors: string[],
      edgeDistMeters: number | null
    ): InternalTreeNode {
      const lr = leaf.ledgerRow;
      const vis: TopologyVisualStatus =
        (leaf as TopologyOnuPayload & { _visualStatus?: TopologyVisualStatus })._visualStatus ||
        'neutral';

      const displayName =
        leaf.customer?.name ||
        lr?.onu.onuName ||
        (leaf.onuId ? `ONU #${leaf.onuId}` : 'ONU');
      const shortTitle = displayName;

      const dBmText = leaf.onuRxDbm !== null ? formatDbm(leaf.onuRxDbm) : '';
      const distText = formatCompactMetersShort(leaf.totalOltToUserMeters);
      const coreInfo = resolveCoreColorInfo(leaf.fiberCoreColor);
      const telemetrySummary = [
        dBmText,
        distText,
        coreInfo ? `${coreInfo.shortLabel} ${coreInfo.name}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const pppoeDisplay =
        leaf.pppoeUsername || leaf.customer?.custId || leaf.macOrSn || leaf.statusLabel;
      const subtitle = pppoeDisplay;
      const metaSummary = telemetrySummary || leaf.statusLabel;

      const matched = buildTextMatchesQuery(
        [
          leaf.customer?.name,
          leaf.customer?.custId,
          leaf.pppoeUsername,
          leaf.macOrSn,
          leaf.tjLabel,
          leaf.area,
          leaf.ponName,
          leaf.ponPort,
          coreInfo?.name,
          leaf.onuId ? `ONU #${leaf.onuId}` : '',
        ],
        qLower
      );

      visibleOnuCount += 1;
      if (leaf.onuStatus === 'Online' || leaf.pppoeOnline === true || (!lr && vis === 'online')) {
        visibleOnlineCount += 1;
      }
      if (leaf.signalLevel === 'weak') {
        visibleWeakCount += 1;
      } else if (vis === 'critical') {
        visibleCriticalCount += 1;
      }

      const edgeDist = formatCompactMetersShort(edgeDistMeters);
      const edgeLabelParts = [
        coreInfo?.shortLabel,
        edgeDist ? `+${edgeDist}` : '',
      ].filter(Boolean);

      return {
        id: leaf.key,
        kind: 'onu',
        parentId,
        ancestorIds: ancestors,
        ...NODE_DIMENSIONS.onu,
        title: shortTitle,
        subtitle,
        meta: metaSummary,
        badge: leaf.onuStatus === 'LOS' ? 'LOS' : leaf.onuStatus === 'DyingGasp' ? 'PWR' : undefined,
        status: vis,
        hasCollapsibleChildren: false,
        matchesSearch: matched,
        edgeLabel: edgeLabelParts.length > 0 ? edgeLabelParts.join(' · ') : undefined,
        edgeStatus: vis,
        edgeCoreColor: coreInfo?.hex,
        edgeCoreLabel: coreInfo?.shortLabel,
        onuData: leaf,
        children: [],
        subtreeHeight: 0,
        x: 0,
        y: 0,
      };
    }

    function buildTjSubtree(
      grp: TjGroupBucket,
      parentId: string,
      ancestors: string[]
    ): InternalTreeNode | null {
      const tjNodeId = grp.tjKey;
      const nextAncestors = [...ancestors, tjNodeId];

      // Build child TJs recursively
      const childTjNodes: InternalTreeNode[] = [];
      for (const childGrp of grp.childTjs) {
        const built = buildTjSubtree(childGrp, tjNodeId, nextAncestors);
        if (built) childTjNodes.push(built);
      }

      // Filter direct ONUs in this TJ by area & status
      const filteredDirectLeaves = grp.directLeaves.filter((leaf) => {
        const effectiveLeafArea = leaf.area || grp.area;
        return matchesAreaValue(effectiveLeafArea) && matchesLeafStatus(leaf);
      });

      const tjAreaMatches = matchesAreaValue(grp.area);
      const keepEmptyTj =
        Boolean(grp.tjBox) &&
        tjAreaMatches &&
        statusFilter === 'all' &&
        grp.directLeaves.length === 0 &&
        grp.childTjs.length === 0;

      if (
        filteredDirectLeaves.length === 0 &&
        childTjNodes.length === 0 &&
        !keepEmptyTj
      ) {
        return null;
      }

      // Collapse / overflow guard
      const isBranchCollapsed = collapsedSet.has(tjNodeId);
      const isOverflowExpanded = showAllOnus || expandedOverflowSet.has(tjNodeId) || Boolean(qLower);

      const childLeafNodes: InternalTreeNode[] = [];
      if (!isBranchCollapsed) {
        const limit = isOverflowExpanded ? filteredDirectLeaves.length : maxOnusPerBranch;
        const visibleLeaves = filteredDirectLeaves.slice(0, limit);
        for (const leaf of visibleLeaves) {
          childLeafNodes.push(
            createOnuTreeNode(
              leaf,
              tjNodeId,
              nextAncestors,
              leaf.tjDistanceMeters ?? leaf.totalOltToUserMeters
            )
          );
        }
        const hiddenCount = filteredDirectLeaves.length - visibleLeaves.length;
        if (hiddenCount > 0) {
          childLeafNodes.push({
            id: `${tjNodeId}::more`,
            kind: 'more',
            parentId: tjNodeId,
            ancestorIds: nextAncestors,
            ...NODE_DIMENSIONS.more,
            title: `... +${hiddenCount} more`,
            subtitle: 'Click to expand all',
            status: 'neutral',
            hasCollapsibleChildren: false,
            matchesSearch: false,
            edgeStatus: 'neutral',
            moreData: {
              branchId: tjNodeId,
              hiddenCount,
              totalCount: filteredDirectLeaves.length,
              isExpanded: false,
            },
            children: [],
            subtreeHeight: 0,
            x: 0,
            y: 0,
          });
        } else if (
          expandedOverflowSet.has(tjNodeId) &&
          filteredDirectLeaves.length > maxOnusPerBranch
        ) {
          childLeafNodes.push({
            id: `${tjNodeId}::less`,
            kind: 'more',
            parentId: tjNodeId,
            ancestorIds: nextAncestors,
            ...NODE_DIMENSIONS.more,
            title: 'Show fewer',
            subtitle: `Collapse ${filteredDirectLeaves.length} ONUs`,
            status: 'neutral',
            hasCollapsibleChildren: false,
            matchesSearch: false,
            edgeStatus: 'neutral',
            moreData: {
              branchId: tjNodeId,
              hiddenCount: filteredDirectLeaves.length - maxOnusPerBranch,
              totalCount: filteredDirectLeaves.length,
              isExpanded: true,
            },
            children: [],
            subtreeHeight: 0,
            x: 0,
            y: 0,
          });
        }
      }

      const allChildStatuses = [
        ...childTjNodes.map((n) => n.status),
        ...childLeafNodes.filter((n) => n.kind === 'onu').map((n) => n.status),
      ];

      const bestDbm =
        grp.tjBreakdown?.bestOnuRxDbm ??
        grp.tjBreakdown?.avgOnuRxDbm ??
        grp.measuredPowerDbm ??
        null;
      const manualSignal =
        grp.measuredPowerDbm !== null ? classifyOpticalSignal(grp.measuredPowerDbm) : null;
      const effectiveSignalLevel: SignalHealthLevel =
        grp.tjBreakdown?.signalHealth.level || manualSignal?.level || 'unknown';
      const effectiveSignalLabel =
        grp.tjBreakdown?.signalHealth.label ||
        (grp.measuredPowerDbm !== null && manualSignal
          ? `${formatDbm(grp.measuredPowerDbm)} (${manualSignal.label})`
          : 'No Power Data');

      const tjSignalFallback: TopologyVisualStatus =
        bestDbm === null
          ? 'neutral'
          : effectiveSignalLevel === 'good'
            ? 'online'
            : effectiveSignalLevel === 'weak'
              ? 'warning'
              : 'critical';
      const tjStatus = summarizeBranchStatus(allChildStatuses, tjSignalFallback);

      const coreInfo = resolveCoreColorInfo(grp.tjBox?.coreColor);
      const titleLabel = grp.splitterRatio
        ? `${grp.name} (${grp.splitterRatio})`
        : grp.name;
      const distShort = formatCompactMetersShort(grp.oltToTjMeters);
      const dbmShort = bestDbm !== null ? formatDbm(bestDbm) : '';
      const areaShort = grp.area || '';
      const subParts = [areaShort, dbmShort || distShort].filter(Boolean);
      const subtitle =
        subParts.length > 0 ? subParts.join(' · ') : 'Optical TJ / Splitter';
      const metaParts = [
        distShort ? `${distShort} from OLT` : '',
        coreInfo ? `${coreInfo.shortLabel} ${coreInfo.name}` : '',
      ].filter(Boolean);

      visibleTjCount += 1;

      const tjOnlineCount = grp.directLeaves.filter(
        (l) => l.onuStatus === 'Online' || l.pppoeOnline === true
      ).length;
      const tjOfflineCount = grp.directLeaves.filter(
        (l) =>
          l.pppoeOnline === false ||
          (l.onuStatus && l.onuStatus !== 'Online' && l.onuStatus !== 'Pending')
      ).length;

      const tjPayload: TopologyTjPayload = {
        tjKey: tjNodeId,
        tjBoxId: grp.tjBox?.id,
        ponId: bucket.portalPonId,
        ponPort: bucket.ponPort,
        ponName: bucket.ponName,
        name: grp.name,
        area: grp.area,
        parentTjId: grp.tjBox?.parentTjId,
        splitterRatio: grp.splitterRatio,
        coreColor: grp.tjBox?.coreColor,
        oltToTjMeters: grp.oltToTjMeters,
        measuredPowerDbm: grp.measuredPowerDbm,
        bestOnuRxDbm: grp.tjBreakdown?.bestOnuRxDbm ?? null,
        avgOnuRxDbm: grp.tjBreakdown?.avgOnuRxDbm ?? null,
        worstOnuRxDbm: grp.tjBreakdown?.worstOnuRxDbm ?? null,
        totalOnus: grp.directLeaves.length,
        onlineOnus: tjOnlineCount,
        offlineOrLos: tjOfflineCount,
        alerts: grp.tjBreakdown?.alerts ?? 0,
        signalLevel: effectiveSignalLevel,
        signalLabel: effectiveSignalLabel,
        users: grp.directLeaves,
        tjBreakdown: grp.tjBreakdown,
        tjBox: grp.tjBox,
      };

      const totalBranchDescendants = filteredDirectLeaves.length + grp.childTjs.length;
      const matchedSearch = buildTextMatchesQuery(
        [grp.name, grp.area, grp.splitterRatio, coreInfo?.name, bucket.ponName, bucket.ponPort],
        qLower
      );
      const tjEdgeLabel = [coreInfo?.shortLabel, distShort].filter(Boolean).join(' · ') || undefined;

      return {
        id: tjNodeId,
        kind: 'tj',
        parentId,
        ancestorIds: ancestors,
        ...NODE_DIMENSIONS.tj,
        title: titleLabel,
        subtitle,
        meta: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
        badge: isBranchCollapsed && totalBranchDescendants > 0 ? `+${totalBranchDescendants}` : undefined,
        status: tjStatus,
        hasCollapsibleChildren: totalBranchDescendants > 0,
        isCollapsed: isBranchCollapsed,
        matchesSearch: matchedSearch,
        edgeLabel: tjEdgeLabel,
        edgeStatus: tjStatus,
        edgeCoreColor: coreInfo?.hex,
        edgeCoreLabel: coreInfo?.shortLabel,
        tjData: tjPayload,
        children: [...childTjNodes, ...childLeafNodes],
        subtreeHeight: 0,
        x: 0,
        y: 0,
      };
    }

    const ponChildNodes: InternalTreeNode[] = [];
    const directParentId = showPonLayer ? bucket.branchId : oltRootId;
    const isPonCollapsed = showPonLayer && collapsedSet.has(bucket.branchId);

    if (!isPonCollapsed) {
      for (const topTj of topLevelTjs) {
        const built = buildTjSubtree(topTj, directParentId, ponAncestors);
        if (built) ponChildNodes.push(built);
      }

      const filteredPonDirectLeaves = directPonLeaves.filter(
        (leaf) => matchesAreaValue(leaf.area) && matchesLeafStatus(leaf)
      );
      for (const leaf of filteredPonDirectLeaves) {
        ponChildNodes.push(
          createOnuTreeNode(
            leaf,
            directParentId,
            ponAncestors,
            leaf.totalOltToUserMeters
          )
        );
      }
    }

    const keepEmptyPon =
      (ponFilter === 'all' || ponFilter === bucket.branchId || (bucket.ponPort && ponFilter === bucket.ponPort)) &&
      areaFilter === 'all' &&
      statusFilter === 'all' &&
      ponChildNodes.length === 0 &&
      (Boolean(bucket.ponPort) || Boolean(bucket.portalPonId && !isPonCollapsed)) &&
      bucket.branchId !== 'pon::unassigned';

    // When PON itself is manually collapsed, we MUST still keep the PON node visible!
    if (ponChildNodes.length === 0 && !keepEmptyPon && !isPonCollapsed) {
      continue;
    }

    visiblePonCount += 1;

    if (!showPonLayer) {
      oltNode.children.push(...ponChildNodes);
      continue;
    }

    const pb = bucket.ponBreakdown;
    const totalInBucket = pb?.total ?? bucket.leafItems.length;
    const onlineInBucket =
      pb?.online ??
      bucket.leafItems.filter((l) => l.onuStatus === 'Online' || l.pppoeOnline === true).length;
    const offlineInBucket =
      pb?.offlineOrLos ??
      bucket.leafItems.filter(
        (l) => l.pppoeOnline === false || (l.onuStatus && l.onuStatus !== 'Online' && l.onuStatus !== 'Pending')
      ).length;

    const ponManualSignal =
      bucket.measuredPowerDbm !== null ? classifyOpticalSignal(bucket.measuredPowerDbm) : null;
    const ponManualStatusFallback: TopologyVisualStatus =
      ponManualSignal?.level === 'good'
        ? 'online'
        : ponManualSignal?.level === 'weak'
          ? 'warning'
          : ponManualSignal?.level === 'critical' || ponManualSignal?.level === 'high'
            ? 'critical'
            : pb && pb.online > 0
              ? 'online'
              : 'neutral';

    const ponStatus: TopologyVisualStatus = isPonCollapsed
      ? pb
        ? pb.online === 0 && pb.total > 0
          ? 'critical'
          : pb.alerts > 0 || pb.offlineOrLos > 0
            ? 'warning'
            : pb.online > 0
              ? 'online'
              : 'neutral'
        : ponManualStatusFallback
      : summarizeBranchStatus(
          ponChildNodes.map((n) => n.status),
          ponManualStatusFallback
        );

    const ponDisplayTitle =
      bucket.ponPort && bucket.portalPonId && bucket.ponPort !== bucket.ponName
        ? `${bucket.ponPort} · ${bucket.ponName}`
        : bucket.ponName;
    const areaList = Array.from(ponAreaSet).sort((a, b) => a.localeCompare(b));
    const useOnuLabel = oltOnus.length > 0 || Boolean(networkSummary?.oltConfigured);
    const connectedLabel =
      totalInBucket > 0
        ? useOnuLabel
          ? `${totalInBucket} ONU${totalInBucket === 1 ? '' : 's'} Connected (${onlineInBucket} Online)`
          : `${totalInBucket} User${totalInBucket === 1 ? '' : 's'} (${onlineInBucket} Online)`
        : useOnuLabel
          ? '0 ONUs Connected'
          : `${tjGroupsByKey.size} TJs · 0 Users`;

    const ponCoreInfo = resolveCoreColorInfo(bucket.coreColor);
    const leafDbmValues = bucket.leafItems
      .map((l) => l.onuRxDbm)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const avgLeafDbm =
      leafDbmValues.length > 0
        ? Number((leafDbmValues.reduce((s, v) => s + v, 0) / leafDbmValues.length).toFixed(2))
        : null;
    const effectivePonDbm = pb?.avgOnuRxDbm ?? bucket.measuredPowerDbm ?? avgLeafDbm ?? null;

    const ponMetaParts = [
      effectivePonDbm !== null ? formatDbm(effectivePonDbm) : '',
      ponCoreInfo ? `${ponCoreInfo.shortLabel} ${ponCoreInfo.name}` : '',
      pb && pb.offlineOrLos > 0
        ? `LOS/Off: ${pb.offlineOrLos}`
        : areaList.length > 0
          ? areaList.slice(0, 2).join(', ')
          : totalInBucket > 0
            ? `${tjGroupsByKey.size} TJs`
            : bucket.description || 'Port Idle · Ready',
    ].filter(Boolean);

    const ponBadge = isPonCollapsed
      ? 'Collapsed'
      : onlineInBucket > 0
        ? `ACTIVE · ${onlineInBucket}`
        : totalInBucket > 0
          ? offlineInBucket > 0
            ? `${offlineInBucket} DOWN`
            : `${totalInBucket} USERS`
          : 'IDLE';

    const ponPayload: TopologyPonPayload = {
      branchId: bucket.branchId,
      portalPonId: bucket.portalPonId,
      ponPort: bucket.ponPort,
      ponName: bucket.ponName,
      description: bucket.description,
      measuredPowerDbm: bucket.measuredPowerDbm,
      coreColor: bucket.coreColor,
      areas: areaList,
      totalOnus: totalInBucket,
      onlineOnus: onlineInBucket,
      offlineOrLos: offlineInBucket,
      alerts: pb?.alerts ?? 0,
      avgOnuRxDbm: effectivePonDbm,
      minDistanceMeters: pb?.minDistanceMeters ?? null,
      maxDistanceMeters: pb?.maxDistanceMeters ?? null,
      tjCount: tjGroupsByKey.size,
      ponBreakdown: pb,
    };

    oltNode.children.push({
      id: bucket.branchId,
      kind: 'pon',
      parentId: oltRootId,
      ancestorIds: [oltRootId],
      ...NODE_DIMENSIONS.pon,
      title: ponDisplayTitle,
      subtitle: connectedLabel,
      meta: ponMetaParts.join(' · '),
      badge: ponBadge,
      status: ponStatus,
      hasCollapsibleChildren: ponChildNodes.length > 0 || isPonCollapsed || bucket.leafItems.length > 0 || topLevelTjs.length > 0,
      isCollapsed: isPonCollapsed,
      matchesSearch: buildTextMatchesQuery(
        [bucket.ponName, bucket.ponPort, bucket.description, ponCoreInfo?.name, ...areaList],
        qLower
      ),
      edgeLabel: ponCoreInfo?.shortLabel,
      edgeStatus: ponStatus,
      edgeCoreColor: ponCoreInfo?.hex,
      edgeCoreLabel: ponCoreInfo?.shortLabel,
      ponData: ponPayload,
      children: ponChildNodes,
      subtreeHeight: 0,
      x: 0,
      y: 0,
    });
  }

  // Update OLT visual status to reflect filtered view if filters active
  if (oltNode.children.length > 0) {
    oltNode.status = summarizeBranchStatus(
      oltNode.children.map((c) => c.status),
      oltNode.status
    );
  }
  if (oltNode.oltData) {
    oltNode.meta = `${visibleOnlineCount}/${visibleOnuCount || totalBranchLeafCount} Online`;
  }

  // Run horizontal tidy tree layout
  measureSubtree(oltNode);
  placeSubtree(oltNode, MARGIN_X, MARGIN_Y);

  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  collectNodesAndEdges(oltNode, nodes, edges);

  // Apply persisted manual node coordinates if configured, and keep everything inside clean margins
  const positionOverrides = networkDiagram?.positions || {};
  let hasPositionOverrides = false;
  for (const n of nodes) {
    const custom = positionOverrides[n.id];
    if (custom && Number.isFinite(custom.x) && Number.isFinite(custom.y)) {
      n.x = Math.round(custom.x);
      n.y = Math.round(custom.y);
      hasPositionOverrides = true;
    }
  }

  if (hasPositionOverrides && nodes.length > 0) {
    let minNodeX = Infinity;
    let minNodeY = Infinity;
    for (const n of nodes) {
      if (n.x < minNodeX) minNodeX = n.x;
      if (n.y < minNodeY) minNodeY = n.y;
    }
    const shiftX = minNodeX < MARGIN_X ? MARGIN_X - minNodeX : 0;
    const shiftY = minNodeY < MARGIN_Y ? MARGIN_Y - minNodeY : 0;
    if (shiftX !== 0 || shiftY !== 0) {
      for (const n of nodes) {
        n.x = Math.round(n.x + shiftX);
        n.y = Math.round(n.y + shiftY);
      }
    }

    const nodeLookup = new Map<string, TopologyNode>();
    for (const n of nodes) nodeLookup.set(n.id, n);
    for (const edge of edges) {
      const fromNode = nodeLookup.get(edge.fromId);
      const toNode = nodeLookup.get(edge.toId);
      if (!fromNode || !toNode) continue;
      edge.x1 = Math.round(fromNode.x + fromNode.width);
      edge.y1 = Math.round(fromNode.y + fromNode.height / 2);
      edge.x2 = Math.round(toNode.x);
      edge.y2 = Math.round(toNode.y + toNode.height / 2);
      const span = Math.abs(edge.x2 - edge.x1);
      const deltaX = Math.max(28, span * 0.52);
      edge.pathD = `M ${edge.x1} ${edge.y1} C ${Math.round(edge.x1 + deltaX)} ${edge.y1}, ${Math.round(edge.x2 - deltaX)} ${edge.y2}, ${edge.x2} ${edge.y2}`;
    }
  }

  let maxX = MARGIN_X + oltNode.width;
  let maxY = MARGIN_Y + oltNode.height;
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }

  const width = Math.max(640, maxX + MARGIN_X);
  const height = Math.max(400, maxY + MARGIN_Y);

  const matchingNodeIds = nodes.filter((n) => n.matchesSearch).map((n) => n.id);

  return {
    nodes,
    edges,
    bounds: {
      minX: 0,
      minY: 0,
      maxX: width,
      maxY: height,
      width,
      height,
    },
    stats: {
      totalNodes: nodes.filter((n) => n.kind !== 'more').length,
      oltCount: 1,
      ponCount: visiblePonCount,
      tjCount: visibleTjCount,
      onuCount: visibleOnuCount,
      onlineCount: visibleOnlineCount,
      weakCount: visibleWeakCount,
      criticalCount: visibleCriticalCount,
      alertCount: summary.totals.activeAlerts,
    },
    matchingNodeIds,
    ponOptions,
  };
}

export function formatTopologyMeters(meters: number | null | undefined): string {
  return formatDistanceMeters(meters);
}
