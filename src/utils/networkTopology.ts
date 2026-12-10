import type {
  Customer,
  MikrotikSession,
  NetworkConnectionSummary,
  OnuLinkStatus,
  PonArea,
  PonGroup,
  PonTjBox,
  VsolOnuRecord,
} from '../types/portal';
import {
  buildOltDashboardSummary,
  formatDbm,
  formatDistanceMeters,
  getCustomerLiveAccountStatus,
  type OltLedgerRow,
  type PonPortBreakdown,
  type SignalHealthLevel,
  type TjBoxBreakdown,
} from './network';
import { formatTjLabel, resolveCustomerPonId } from './pon';

export type TopologyNodeKind = 'olt' | 'pon' | 'tj' | 'onu' | 'more';
export type TopologyVisualStatus = 'online' | 'warning' | 'critical' | 'neutral';
export type TopologyStatusFilter = 'all' | 'online' | 'weak' | 'critical' | 'alerts';

export interface TopologyOltPayload {
  label: string;
  model: string;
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
      onuRxDbm: row.onu.onuRxDbm,
      oltRxDbm: row.onu.oltRxDbm,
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

  // 4. Also add customers explicitly assigned to a PON or TJ who don't have an OLT ONU row yet
  let unassignedCustomerBucket: PonBranchBucket | null = null;
  for (const c of customers) {
    if (matchedCustomerIds.has(c.id)) continue;
    const ponId = resolveCustomerPonId(c, pons, areas, tjBoxes);
    const tjLabel = formatTjLabel(c.tjNumber);
    const areaName = String(c.area || '').trim() || undefined;
    if (!ponId && !tjLabel && !areaName) continue;

    const targetBucket =
      (ponId ? branchByPortalPonId.get(ponId) : undefined) ||
      (unassignedCustomerBucket ||
        (unassignedCustomerBucket = {
          branchId: 'pon::unassigned',
          portalPonId: null,
          ponPort: null,
          ponName: 'Unassigned PON',
          description: 'Customers with TJ/Area awaiting PON link',
          tjBoxes: [],
          leafItems: [],
        }));

    const liveAcc = getCustomerLiveAccountStatus(c, mikrotikSessions, referenceDate);
    const matchedSession = mikrotikSessions.find(
      (s) =>
        c.pppoeUsername && s.username.toLowerCase() === c.pppoeUsername.trim().toLowerCase()
    );
    const visualStatus: TopologyVisualStatus =
      liveAcc === 'Expired' || c.status === 'Disabled'
        ? 'critical'
        : liveAcc === 'Expiring Soon'
          ? 'warning'
          : matchedSession?.online
            ? 'online'
            : 'neutral';

    const totalDist =
      c.oltToTjMeters !== undefined && c.tjDistanceMeters !== undefined
        ? c.oltToTjMeters + c.tjDistanceMeters
        : c.oltToTjMeters ?? c.tjDistanceMeters ?? null;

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
      statusLabel: liveAcc,
      onuStatus: 'Pending',
      onuRxDbm: null,
      oltRxDbm: null,
      oltToTjMeters: c.oltToTjMeters ?? null,
      tjDistanceMeters: c.tjDistanceMeters ?? null,
      totalOltToUserMeters: totalDist,
      signalLevel: 'unknown',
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
  const activePonPortCount = realPonBuckets.filter((b) => {
    const total = b.ponBreakdown?.total ?? b.leafItems.length;
    const online =
      b.ponBreakdown?.online ?? b.leafItems.filter((l) => l.onuStatus === 'Online').length;
    return online > 0 || total > 0;
  }).length;
  const oltModel = networkSummary?.oltModel || 'VSOL EPON';
  const oltRootId = 'olt::root';
  const oltNode: InternalTreeNode = {
    id: oltRootId,
    kind: 'olt',
    parentId: null,
    ancestorIds: [],
    ...NODE_DIMENSIONS.olt,
    title: networkSummary?.oltName || 'OLT-01',
    subtitle: `${oltModel} · ${realPonBuckets.length} PON`,
    meta: `${activePonPortCount}/${realPonBuckets.length} Active · ${summary.totals.onlineOnus}/${summary.totals.totalOnus} ONUs`,
    status:
      summary.totals.totalOnus === 0
        ? networkSummary?.oltConfigured
          ? 'online'
          : 'neutral'
        : summary.totals.onlineOnus === 0
          ? 'critical'
          : summary.totals.losOnus + summary.totals.dyingGaspOnus > 0
            ? 'warning'
            : 'online',
    hasCollapsibleChildren: false,
    matchesSearch: buildTextMatchesQuery(['OLT-01', networkSummary?.oltName, oltModel], qLower),
    oltData: {
      label: networkSummary?.oltName || 'OLT-01',
      model: oltModel,
      totalOnus: summary.totals.totalOnus,
      onlineOnus: summary.totals.onlineOnus,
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
      const telemetrySummary = [dBmText, distText].filter(Boolean).join(' · ');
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
          leaf.onuId ? `ONU #${leaf.onuId}` : '',
        ],
        qLower
      );

      visibleOnuCount += 1;
      if (vis === 'online') visibleOnlineCount += 1;
      else if (vis === 'warning') visibleWeakCount += 1;
      else if (vis === 'critical') visibleCriticalCount += 1;

      const edgeDist = formatCompactMetersShort(edgeDistMeters);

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
        edgeLabel: edgeDist ? `+${edgeDist}` : undefined,
        edgeStatus: vis,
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
      const tjSignalFallback: TopologyVisualStatus =
        bestDbm === null
          ? 'neutral'
          : grp.tjBreakdown?.signalHealth.level === 'good'
            ? 'online'
            : grp.tjBreakdown?.signalHealth.level === 'weak'
              ? 'warning'
              : 'critical';
      const tjStatus = summarizeBranchStatus(allChildStatuses, tjSignalFallback);

      const titleLabel = grp.splitterRatio
        ? `${grp.name} (${grp.splitterRatio})`
        : grp.name;
      const distShort = formatCompactMetersShort(grp.oltToTjMeters);
      const dbmShort = bestDbm !== null ? formatDbm(bestDbm) : '';
      const areaShort = grp.area || '';
      const subParts = [areaShort, dbmShort || distShort].filter(Boolean);
      const subtitle =
        subParts.length > 0 ? subParts.join(' · ') : 'Optical TJ / Splitter';

      visibleTjCount += 1;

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
        oltToTjMeters: grp.oltToTjMeters,
        measuredPowerDbm: grp.measuredPowerDbm,
        bestOnuRxDbm: grp.tjBreakdown?.bestOnuRxDbm ?? null,
        avgOnuRxDbm: grp.tjBreakdown?.avgOnuRxDbm ?? null,
        worstOnuRxDbm: grp.tjBreakdown?.worstOnuRxDbm ?? null,
        totalOnus: grp.directLeaves.length,
        onlineOnus: grp.directLeaves.filter((l) => l.onuStatus === 'Online').length,
        offlineOrLos: grp.directLeaves.filter(
          (l) => l.onuStatus && l.onuStatus !== 'Online' && l.onuStatus !== 'Pending'
        ).length,
        alerts: grp.tjBreakdown?.alerts ?? 0,
        signalLevel: grp.tjBreakdown?.signalHealth.level || 'unknown',
        signalLabel:
          grp.tjBreakdown?.signalHealth.label ||
          (grp.measuredPowerDbm !== null
            ? `${formatDbm(grp.measuredPowerDbm)} (Meter)`
            : 'No Power Data'),
        users: grp.directLeaves,
        tjBreakdown: grp.tjBreakdown,
        tjBox: grp.tjBox,
      };

      const totalBranchDescendants = filteredDirectLeaves.length + grp.childTjs.length;
      const matchedSearch = buildTextMatchesQuery(
        [grp.name, grp.area, grp.splitterRatio, bucket.ponName, bucket.ponPort],
        qLower
      );

      return {
        id: tjNodeId,
        kind: 'tj',
        parentId,
        ancestorIds: ancestors,
        ...NODE_DIMENSIONS.tj,
        title: titleLabel,
        subtitle,
        meta: distShort && dbmShort ? `${distShort} from OLT` : undefined,
        badge: isBranchCollapsed && totalBranchDescendants > 0 ? `+${totalBranchDescendants}` : undefined,
        status: tjStatus,
        hasCollapsibleChildren: totalBranchDescendants > 0,
        isCollapsed: isBranchCollapsed,
        matchesSearch: matchedSearch,
        edgeLabel: distShort || undefined,
        edgeStatus: tjStatus,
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
      pb?.online ?? bucket.leafItems.filter((l) => l.onuStatus === 'Online').length;
    const offlineInBucket =
      pb?.offlineOrLos ??
      bucket.leafItems.filter((l) => l.onuStatus && l.onuStatus !== 'Online').length;

    const ponStatus: TopologyVisualStatus = isPonCollapsed
      ? pb
        ? pb.online === 0 && pb.total > 0
          ? 'critical'
          : pb.alerts > 0 || pb.offlineOrLos > 0
            ? 'warning'
            : pb.online > 0
              ? 'online'
              : 'neutral'
        : 'neutral'
      : summarizeBranchStatus(
          ponChildNodes.map((n) => n.status),
          pb && pb.online > 0 ? 'online' : 'neutral'
        );

    const ponDisplayTitle =
      bucket.ponPort && bucket.portalPonId && bucket.ponPort !== bucket.ponName
        ? `${bucket.ponPort} · ${bucket.ponName}`
        : bucket.ponName;
    const areaList = Array.from(ponAreaSet).sort((a, b) => a.localeCompare(b));
    const connectedLabel =
      totalInBucket > 0
        ? `${totalInBucket} ONU${totalInBucket === 1 ? '' : 's'} Connected (${onlineInBucket} Online)`
        : '0 ONUs Connected';
    const ponMetaParts = [
      pb?.avgOnuRxDbm !== null && pb?.avgOnuRxDbm !== undefined ? formatDbm(pb.avgOnuRxDbm) : '',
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
          ? `${totalInBucket} DOWN`
          : 'IDLE';

    const ponPayload: TopologyPonPayload = {
      branchId: bucket.branchId,
      portalPonId: bucket.portalPonId,
      ponPort: bucket.ponPort,
      ponName: bucket.ponName,
      description: bucket.description,
      areas: areaList,
      totalOnus: totalInBucket,
      onlineOnus: onlineInBucket,
      offlineOrLos: offlineInBucket,
      alerts: pb?.alerts ?? 0,
      avgOnuRxDbm: pb?.avgOnuRxDbm ?? null,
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
        [bucket.ponName, bucket.ponPort, bucket.description, ...areaList],
        qLower
      ),
      edgeStatus: ponStatus,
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
    oltNode.meta = `${visibleOnlineCount}/${visibleOnuCount || summary.totals.totalOnus} Online`;
  }

  // Run horizontal tidy tree layout
  measureSubtree(oltNode);
  placeSubtree(oltNode, MARGIN_X, MARGIN_Y);

  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  collectNodesAndEdges(oltNode, nodes, edges);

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
