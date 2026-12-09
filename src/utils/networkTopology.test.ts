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
