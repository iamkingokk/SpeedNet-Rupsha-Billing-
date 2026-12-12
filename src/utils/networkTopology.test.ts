import assert from 'node:assert/strict';
import test from 'node:test';
import type { Customer, PonGroup, PonTjBox, VsolOnuRecord } from '../types/portal';
import { buildNetworkTopologyGraph } from './networkTopology';

function hasVerticalOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  const overlapX = a.x < b.x + b.width && a.x + a.width > b.x;
  const overlapY = a.y < b.y + b.height && a.y + a.height > b.y;
  return overlapX && overlapY;
}

test('buildNetworkTopologyGraph builds OLT -> PON -> TJ/Splitter -> ONU tree with zero node overlap', () => {
  const pons: PonGroup[] = [
    { id: 'pon-1', name: 'PON-1', description: 'OLT Port 1', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'pon-2', name: 'PON-2', description: 'OLT Port 2', createdAt: '2026-12-01T00:00:00Z' },
  ];

  const tjBoxes: PonTjBox[] = [
    {
      id: 'tj-1',
      ponId: 'pon-1',
      name: 'TJ-01',
      area: 'Rupsha East',
      splitterRatio: '1:4',
      oltToTjMeters: 365,
      measuredPowerDbm: -17.5,
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'tj-2',
      ponId: 'pon-1',
      name: 'TJ-02',
      area: 'Bazar Road',
      parentTjId: 'tj-1',
      splitterRatio: '1:8',
      oltToTjMeters: 540,
      measuredPowerDbm: -20.8,
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'tj-3',
      ponId: 'pon-2',
      name: 'TJ-03',
      area: 'Station Para',
      splitterRatio: '1:8',
      oltToTjMeters: 795,
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];

  const customers: Customer[] = [
    {
      id: 'c1',
      custId: '15011',
      name: 'Jakir',
      mobile: '01711000001',
      packageName: '10M',
      netBill: 600,
      balance: 0,
      expDate: '2026-12-20',
      status: 'Active',
      ponId: 'pon-1',
      area: 'Rupsha East',
      tjNumber: 'TJ-01',
      pppoeUsername: 'jakir_15011',
      oltToTjMeters: 365,
      tjDistanceMeters: 55,
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'c2',
      custId: '15012',
      name: 'Karim',
      mobile: '01711000002',
      packageName: '10M',
      netBill: 600,
      balance: 0,
      expDate: '2026-12-20',
      status: 'Active',
      ponId: 'pon-1',
      area: 'Bazar Road',
      tjNumber: 'TJ-02',
      pppoeUsername: 'karim_15012',
      oltToTjMeters: 540,
      tjDistanceMeters: 140,
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const oltOnus: VsolOnuRecord[] = [
    {
      id: 'onu-1',
      ponPort: 'EPON0/1',
      onuId: '1',
      macOrSn: 'E0:67:B3:11:22:33',
      status: 'Online',
      onuRxDbm: -19.45,
      oltRxDbm: -21.8,
      distanceMeters: 420,
      tjNumber: 'TJ-01',
      pppoeUsername: 'jakir_15011',
    },
    {
      id: 'onu-2',
      ponPort: 'EPON0/1',
      onuId: '2',
      macOrSn: 'E0:67:B3:11:22:34',
      status: 'Online',
      onuRxDbm: -25.85,
      oltRxDbm: -27.4,
      distanceMeters: 680,
      tjNumber: 'TJ-02',
      pppoeUsername: 'karim_15012',
    },
    {
      id: 'onu-3',
      ponPort: 'EPON0/2',
      onuId: '1',
      macOrSn: 'E0:67:B3:11:22:35',
      status: 'LOS',
      onuRxDbm: -31.4,
      oltRxDbm: null,
      distanceMeters: 890,
      tjNumber: 'TJ-03',
      pppoeUsername: 'salam_15013',
    },
  ];

  const graph = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    oltOnus,
    referenceDate: '2026-12-09',
  });

  // Verify hierarchy: 1 OLT + 2 PONs + 3 TJs + 3 ONUs = 9 nodes
  assert.equal(graph.stats.oltCount, 1);
  assert.equal(graph.stats.ponCount, 2);
  assert.equal(graph.stats.tjCount, 3);
  assert.equal(graph.stats.onuCount, 3);
  assert.equal(graph.stats.totalNodes, 9);

  // Verify cascaded splitter chaining: TJ-02 parent is TJ-01 (not PON-1 directly!)
  const tj01 = graph.nodes.find((n) => n.kind === 'tj' && n.tjData?.name === 'TJ-01');
  const tj02 = graph.nodes.find((n) => n.kind === 'tj' && n.tjData?.name === 'TJ-02');
  assert.ok(tj01);
  assert.ok(tj02);
  assert.equal(tj02.parentId, tj01.id);
  assert.equal(tj01.title, 'TJ-01 (1:4)');
  assert.equal(tj02.title, 'TJ-02 (1:8)');
  assert.equal(tj01.tjData?.users.length, 1);
  assert.equal(tj01.tjData?.users[0]?.customer?.name, 'Jakir');

  // Verify ONU card displays Customer Name on top and PPPoE ID directly underneath
  const onuJakir = graph.nodes.find((n) => n.kind === 'onu' && n.title === 'Jakir');
  assert.ok(onuJakir);
  assert.equal(onuJakir.subtitle, 'jakir_15011');
  assert.ok(onuJakir.meta?.includes('-19.45 dBm'));

  // Zero geometric overlaps among all nodes
  for (let i = 0; i < graph.nodes.length; i += 1) {
    for (let j = i + 1; j < graph.nodes.length; j += 1) {
      assert.equal(
        hasVerticalOverlap(graph.nodes[i], graph.nodes[j]),
        false,
        `Overlap detected between ${graph.nodes[i].id} and ${graph.nodes[j].id}`
      );
    }
  }
});

test('buildNetworkTopologyGraph filters cleanly by PON, Area, Status, and collapses large ONU branches behind ... pill', () => {
  const pons: PonGroup[] = [
    { id: 'pon-1', name: 'PON-1', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'pon-2', name: 'PON-2', createdAt: '2026-12-01T00:00:00Z' },
  ];
  const tjBoxes: PonTjBox[] = [
    {
      id: 'tj-1',
      ponId: 'pon-1',
      name: 'TJ-01',
      area: 'Rupsha East',
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'tj-2',
      ponId: 'pon-2',
      name: 'TJ-02',
      area: 'Bazar Road',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];
  const onus: VsolOnuRecord[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `onu-${idx + 1}`,
    ponPort: 'EPON0/1',
    onuId: String(idx + 1),
    macOrSn: `AA:BB:CC:00:00:${String(idx + 1).padStart(2, '0')}`,
    status: idx === 0 ? 'LOS' : 'Online',
    onuRxDbm: idx === 0 ? -32 : -19.5,
    oltRxDbm: -22,
    distanceMeters: 400 + idx * 10,
    tjNumber: 'TJ-01',
  }));
  onus.push({
    id: 'onu-bazar',
    ponPort: 'EPON0/2',
    onuId: '1',
    macOrSn: 'AA:BB:CC:00:00:99',
    status: 'Online',
    onuRxDbm: -20.1,
    oltRxDbm: -22.5,
    distanceMeters: 900,
    tjNumber: 'TJ-02',
  });

  // Area filter should isolate Bazar Road branch only
  const areaFiltered = buildNetworkTopologyGraph({
    customers: [],
    pons,
    tjBoxes,
    oltOnus: onus,
    referenceDate: '2026-12-09',
    areaFilter: 'Bazar Road',
  });
  assert.equal(areaFiltered.stats.ponCount, 1);
  assert.equal(areaFiltered.stats.tjCount, 1);
  assert.equal(areaFiltered.stats.onuCount, 1);

  // Critical filter should isolate only ONU #1 (LOS) on EPON0/1
  const criticalFiltered = buildNetworkTopologyGraph({
    customers: [],
    pons,
    tjBoxes,
    oltOnus: onus,
    referenceDate: '2026-12-09',
    statusFilter: 'critical',
  });
  assert.equal(criticalFiltered.stats.onuCount, 1);

  // Default maxOnusPerBranch (6) collapses 10 ONUs to 6 visible ONUs + 1 "..." more pill
  const collapsedGraph = buildNetworkTopologyGraph({
    customers: [],
    pons,
    tjBoxes,
    oltOnus: onus,
    referenceDate: '2026-12-09',
    ponFilter: 'EPON0/1',
    maxOnusPerBranch: 6,
  });
  assert.equal(collapsedGraph.stats.onuCount, 6);
  const moreNode = collapsedGraph.nodes.find((n) => n.kind === 'more');
  assert.ok(moreNode);
  assert.equal(moreNode.moreData?.hiddenCount, 4);
  assert.equal(moreNode.title, '... +4 more');
  const tj01Collapsed = collapsedGraph.nodes.find((n) => n.kind === 'tj' && n.tjData?.name === 'TJ-01');
  assert.equal(tj01Collapsed?.tjData?.users.length, 10);
});

test('buildNetworkTopologyGraph renders every OLT PON port with active signals and connected ONU counts', () => {
  const pons: PonGroup[] = [
    { id: 'pon-1', name: 'PON-1', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'pon-2', name: 'PON-2', createdAt: '2026-12-01T00:00:00Z' },
  ];

  const oltOnus: VsolOnuRecord[] = [
    {
      id: 'onu-p1-1',
      ponPort: 'EPON0/1',
      onuId: '1',
      macOrSn: 'AA:BB:CC:11:22:01',
      status: 'Online',
      onuRxDbm: -19.2,
      oltRxDbm: -21.5,
      distanceMeters: 420,
    },
    {
      id: 'onu-p1-2',
      ponPort: 'EPON0/1',
      onuId: '2',
      macOrSn: 'AA:BB:CC:11:22:02',
      status: 'Online',
      onuRxDbm: -20.1,
      oltRxDbm: -22.1,
      distanceMeters: 460,
    },
    {
      id: 'onu-p1-3',
      ponPort: 'EPON0/1',
      onuId: '3',
      macOrSn: 'AA:BB:CC:11:22:03',
      status: 'LOS',
      onuRxDbm: -33.4,
      oltRxDbm: null,
      distanceMeters: 510,
    },
    {
      id: 'onu-p3-1',
      ponPort: 'EPON0/3',
      onuId: '1',
      macOrSn: 'AA:BB:CC:11:22:04',
      status: 'Online',
      onuRxDbm: -18.5,
      oltRxDbm: -20.9,
      distanceMeters: 300,
    },
  ];

  const graph8 = buildNetworkTopologyGraph({
    customers: [],
    pons,
    tjBoxes: [],
    oltOnus,
    referenceDate: '2026-12-10',
    networkSummary: {
      mikrotikConfigured: false,
      mikrotikRouterName: 'Core',
      mikrotikMode: 'rest',
      mikrotikAutoSync: false,
      mikrotikLastSyncAt: null,
      mikrotikLastError: null,
      mikrotikDemo: false,
      oltConfigured: true,
      oltModel: 'VSOL · Rupsha Core OLT',
      oltName: 'Rupsha Core OLT',
      oltVendor: 'VSOL',
      oltPonPortCount: 8,
      oltPonPorts: [
        'EPON0/1',
        'EPON0/2',
        'EPON0/3',
        'EPON0/4',
        'EPON0/5',
        'EPON0/6',
        'EPON0/7',
        'EPON0/8',
      ],
      oltMode: 'snmp',
      oltAutoSync: true,
      oltLastSyncAt: '2026-12-10T10:00:00Z',
      oltLastError: null,
      oltDemo: false,
    },
  });

  // All 8 OLT ports must appear even though ports 2, 4, 5, 6, 7, 8 have 0 ONUs
  assert.equal(graph8.stats.ponCount, 8);
  const ponNodes = graph8.nodes.filter((n) => n.kind === 'pon');
  assert.equal(ponNodes.length, 8);

  const port1 = ponNodes.find((n) => n.ponData?.ponPort === 'EPON0/1');
  assert.ok(port1);
  assert.equal(port1.ponData?.totalOnus, 3);
  assert.equal(port1.ponData?.onlineOnus, 2);
  assert.equal(port1.badge, 'ACTIVE · 2');
  assert.equal(port1.subtitle, '3 ONUs Connected (2 Online)');

  const port3 = ponNodes.find((n) => n.ponData?.ponPort === 'EPON0/3');
  assert.ok(port3);
  assert.equal(port3.ponData?.totalOnus, 1);
  assert.equal(port3.ponData?.onlineOnus, 1);
  assert.equal(port3.badge, 'ACTIVE · 1');

  const port8 = ponNodes.find((n) => n.ponData?.ponPort === 'EPON0/8');
  assert.ok(port8);
  assert.equal(port8.ponData?.totalOnus, 0);
  assert.equal(port8.ponData?.onlineOnus, 0);
  assert.equal(port8.badge, 'IDLE');
  assert.equal(port8.subtitle, '0 ONUs Connected');

  // Also test configuring 16 ports via oltPonPortCount without explicit ponPorts array
  const graph16 = buildNetworkTopologyGraph({
    customers: [],
    pons: [],
    tjBoxes: [],
    oltOnus: [],
    referenceDate: '2026-12-10',
    networkSummary: {
      mikrotikConfigured: false,
      mikrotikRouterName: 'Core',
      mikrotikMode: 'rest',
      mikrotikAutoSync: false,
      mikrotikLastSyncAt: null,
      mikrotikLastError: null,
      mikrotikDemo: false,
      oltConfigured: true,
      oltModel: 'C-Data GPON',
      oltPonPortCount: 16,
      oltMode: 'snmp',
      oltAutoSync: true,
      oltLastSyncAt: null,
      oltLastError: null,
      oltDemo: false,
    },
  });
  assert.equal(graph16.stats.ponCount, 16);
  const gpon16 = graph16.nodes.find((n) => n.ponData?.ponPort === 'GPON0/16');
  assert.ok(gpon16);
  assert.equal(gpon16.badge, 'IDLE');
});

test('buildNetworkTopologyGraph builds standalone manual diagram with custom positions, manual dBm power, and fiber core colors', () => {
  const pons: PonGroup[] = [
    {
      id: 'pon-1',
      name: 'PON-1',
      measuredPowerDbm: 2.5,
      coreColor: 'blue',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];
  const tjBoxes: PonTjBox[] = [
    {
      id: 'tj-1',
      ponId: 'pon-1',
      name: 'TJ-01',
      area: 'Bazar Road',
      splitterRatio: '1:8',
      oltToTjMeters: 300,
      measuredPowerDbm: -17.2,
      coreColor: 'orange',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];
  const customers: Customer[] = [
    {
      id: 'c1',
      custId: '15099',
      name: 'Hasan Mia',
      mobile: '01711999999',
      packageName: '30M',
      netBill: 600,
      balance: 0,
      expDate: '2026-12-25',
      status: 'Active',
      ponId: 'pon-1',
      area: 'Bazar Road',
      tjNumber: 'TJ-01',
      tjDistanceMeters: 80,
      manualPowerDbm: -20.5,
      fiberCoreColor: 'green',
      pppoeUsername: 'hasan15099',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const graph = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    oltOnus: [],
    mikrotikSessions: [{ id: 'mk-1', username: 'hasan15099', online: true, uptime: '2h15m' }],
    networkDiagram: {
      oltLabel: 'SpeedNet OLT-01',
      oltPowerDbm: 4.2,
      positions: {
        'pon::pon-1': { x: 460, y: 150 },
      },
    },
    referenceDate: '2026-12-10',
  });

  const oltNode = graph.nodes.find((n) => n.kind === 'olt');
  assert.ok(oltNode);
  assert.equal(oltNode.title, 'SpeedNet OLT-01');
  assert.ok(oltNode.subtitle.includes('4.20 dBm'));

  const ponNode = graph.nodes.find((n) => n.kind === 'pon' && n.ponData?.portalPonId === 'pon-1');
  assert.ok(ponNode);
  assert.equal(ponNode.x, 460);
  assert.equal(ponNode.y, 150);
  assert.equal(ponNode.ponData?.coreColor, 'blue');
  assert.ok(ponNode.meta?.includes('2.50 dBm'));
  assert.ok(ponNode.meta?.includes('C1 Blue'));

  const oltToPonEdge = graph.edges.find((e) => e.fromId === oltNode.id && e.toId === ponNode.id);
  assert.ok(oltToPonEdge);
  assert.equal(oltToPonEdge.coreColor, '#2563eb');
  assert.equal(oltToPonEdge.coreLabel, 'C1');

  const tjNode = graph.nodes.find((n) => n.kind === 'tj' && n.tjData?.tjBoxId === 'tj-1');
  assert.ok(tjNode);
  assert.equal(tjNode.tjData?.coreColor, 'orange');
  assert.ok(tjNode.meta?.includes('C2 Orange'));

  const ponToTjEdge = graph.edges.find((e) => e.fromId === ponNode.id && e.toId === tjNode.id);
  assert.ok(ponToTjEdge);
  assert.equal(ponToTjEdge.coreColor, '#f97316');
  assert.equal(ponToTjEdge.coreLabel, 'C2');

  const custNode = graph.nodes.find((n) => n.kind === 'onu' && n.onuData?.customer?.id === 'c1');
  assert.ok(custNode);
  assert.equal(custNode.onuData?.fiberCoreColor, 'green');
  assert.ok(custNode.meta?.includes('-20.50 dBm'));

  const tjToCustEdge = graph.edges.find((e) => e.fromId === tjNode.id && e.toId === custNode.id);
  assert.ok(tjToCustEdge);
  assert.equal(tjToCustEdge.coreColor, '#16a34a');
  assert.equal(tjToCustEdge.coreLabel, 'C3');
});

test('buildNetworkTopologyGraph preserves arbitrary user coordinates without shifting siblings, omits distances, and tracks Online/Offline cleanly', () => {
  const pons: PonGroup[] = [
    { id: 'pon-1', name: 'PON-1', createdAt: '2026-12-01T00:00:00Z' },
  ];
  const tjBoxes: PonTjBox[] = [
    {
      id: 'tj-1',
      ponId: 'pon-1',
      name: 'TJ-01',
      area: 'Bazar Road',
      oltToTjMeters: 300,
      coreColor: 'blue',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];
  const customers: Customer[] = [
    {
      id: 'c-on',
      custId: '15001',
      name: 'Online User',
      mobile: '01711000001',
      packageName: '20M',
      netBill: 600,
      balance: 0,
      expDate: '2026-12-25',
      status: 'Active',
      ponId: 'pon-1',
      tjNumber: 'TJ-01',
      oltToTjMeters: 300,
      tjDistanceMeters: 80,
      fiberCoreColor: 'green',
      pppoeUsername: 'online_user',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'c-off',
      custId: '15002',
      name: 'Offline User',
      mobile: '01711000002',
      packageName: '20M',
      netBill: 600,
      balance: 0,
      expDate: '2026-12-25',
      status: 'Active',
      ponId: 'pon-1',
      tjNumber: 'TJ-01',
      oltToTjMeters: 300,
      tjDistanceMeters: 120,
      pppoeUsername: 'offline_user',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const baseGraph = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    mikrotikSessions: [
      { id: 'mk-1', username: 'online_user', online: true, uptime: '1h' },
      { id: 'mk-2', username: 'offline_user', online: false },
    ],
    referenceDate: '2026-12-10',
    showAllOnus: true,
  });

  const oltBase = baseGraph.nodes.find((n) => n.kind === 'olt')!;
  const custOnlineBase = baseGraph.nodes.find((n) => n.id === 'cust::c-on')!;
  assert.ok(custOnlineBase);

  // Move c-on to negative/leftward coordinates and c-off to far custom coordinates
  const movedGraph = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    mikrotikSessions: [
      { id: 'mk-1', username: 'online_user', online: true, uptime: '1h' },
      { id: 'mk-2', username: 'offline_user', online: false },
    ],
    networkDiagram: {
      positions: {
        'cust::c-on': { x: -120, y: -40 },
        'cust::c-off': { x: 1180, y: 640 },
      },
    },
    referenceDate: '2026-12-10',
    showAllOnus: true,
  });

  const oltMoved = movedGraph.nodes.find((n) => n.kind === 'olt')!;
  const onNode = movedGraph.nodes.find((n) => n.id === 'cust::c-on')!;
  const offNode = movedGraph.nodes.find((n) => n.id === 'cust::c-off')!;
  assert.equal(onNode.x, -120);
  assert.equal(onNode.y, -40);
  assert.equal(offNode.x, 1180);
  assert.equal(offNode.y, 640);
  // OLT node must NOT get shifted rightward/downward when a user is moved to negative coordinates
  assert.equal(oltMoved.x, oltBase.x);
  assert.equal(oltMoved.y, oltBase.y);

  // Online / Offline stats, badges, and filters
  assert.equal(movedGraph.stats.onlineCount, 1);
  assert.equal(movedGraph.stats.offlineCount, 1);
  assert.equal(onNode.badge, 'Online');
  assert.equal(onNode.status, 'online');
  assert.equal(offNode.badge, 'Offline');
  assert.equal(offNode.status, 'critical');

  // Verify NO distance strings appear anywhere on nodes or edges
  for (const node of movedGraph.nodes) {
    assert.equal(/\b\d+\s*(m|km)\b|from OLT/i.test(node.subtitle || ''), false);
    assert.equal(/\b\d+\s*(m|km)\b|from OLT/i.test(node.meta || ''), false);
  }
  for (const edge of movedGraph.edges) {
    assert.equal(/\b\d+\s*(m|km)\b/i.test(edge.label || ''), false);
  }

  // Filter by 'offline' and 'online'
  const onlineOnly = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    mikrotikSessions: [
      { id: 'mk-1', username: 'online_user', online: true },
      { id: 'mk-2', username: 'offline_user', online: false },
    ],
    referenceDate: '2026-12-10',
    statusFilter: 'online',
    showAllOnus: true,
  });
  assert.equal(onlineOnly.stats.onuCount, 1);
  assert.equal(onlineOnly.nodes.find((n) => n.kind === 'onu')?.id, 'cust::c-on');

  const offlineOnly = buildNetworkTopologyGraph({
    customers,
    pons,
    tjBoxes,
    mikrotikSessions: [
      { id: 'mk-1', username: 'online_user', online: true },
      { id: 'mk-2', username: 'offline_user', online: false },
    ],
    referenceDate: '2026-12-10',
    statusFilter: 'offline',
    showAllOnus: true,
  });
  assert.equal(offlineOnly.stats.onuCount, 1);
  assert.equal(offlineOnly.nodes.find((n) => n.kind === 'onu')?.id, 'cust::c-off');
});

