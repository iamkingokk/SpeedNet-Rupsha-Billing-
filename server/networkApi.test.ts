import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDemoVsolOnus,
  buildNetworkConnectionSummary,
  isPrivateOrReservedIp,
  maskSecretPreview,
  mergeIncomingVsolOnus,
  syncCustomerStatusesFromMikrotik,
  validateHardwareApiUrlSyntax,
  verifyConstantTimeSecret,
} from './networkApi';
import type { Customer, MikrotikSession } from '../src/types/portal';

test('isPrivateOrReservedIp identifies loopback, RFC1918, CGNAT, and metadata IPs', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.88.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('172.16.5.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.5'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('103.145.10.22'), false);
});

test('validateHardwareApiUrlSyntax blocks private/loopback URLs and allows public HTTPS/HTTP endpoints', () => {
  assert.equal(validateHardwareApiUrlSyntax('http://192.168.88.1/rest').ok, false);
  assert.equal(validateHardwareApiUrlSyntax('http://127.0.0.1:8080').ok, false);
  assert.equal(validateHardwareApiUrlSyntax('https://user:pass@router.example.com').ok, false);
  assert.equal(validateHardwareApiUrlSyntax('ftp://router.example.com').ok, false);
  assert.equal(validateHardwareApiUrlSyntax('https://router.speednet.example.com:8443/rest').ok, true);
});

test('maskSecretPreview and verifyConstantTimeSecret protect secrets properly', () => {
  assert.equal(maskSecretPreview('mk_1234567890abcdef'), 'mk_1••••cdef');
  assert.equal(verifyConstantTimeSecret('mk_secret_token', 'mk_secret_token'), true);
  assert.equal(verifyConstantTimeSecret('wrong', 'mk_secret_token'), false);
  assert.equal(verifyConstantTimeSecret('', ''), false);
});

test('syncCustomerStatusesFromMikrotik auto-updates customer Active/Expired status and PPPoE ID', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      custId: '15011',
      name: 'Jakir',
      mobile: '01711000011',
      packageName: '50 Mbps',
      netBill: 525,
      balance: 0,
      expDate: '2026-12-20',
      status: 'Expired',
      pppoeUsername: 'jakir_15011',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'c2',
      custId: '15012',
      name: 'Karim',
      mobile: '01811000012',
      packageName: '30 Mbps',
      netBill: 400,
      balance: -400,
      expDate: '2026-12-10',
      status: 'Active',
      pppoeUsername: 'karim_15012',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const sessions: MikrotikSession[] = [
    {
      id: 'mk-1',
      username: 'jakir_15011',
      online: true,
      accountStatus: 'Active',
    },
    {
      id: 'mk-2',
      username: 'karim_15012',
      online: false,
      disabled: true,
      accountStatus: 'Expired',
      lastLog: '2026-12-09 18:00',
    },
  ];

  const changed = syncCustomerStatusesFromMikrotik(customers, sessions, '2026-12-09');
  assert.equal(changed, true);
  assert.equal(customers[0].status, 'Active');
  assert.equal(customers[1].status, 'Expired');
  assert.equal(customers[1].lastLogout, '2026-12-09 18:00');

  const summary = buildNetworkConnectionSummary(
    {
      apiUrl: 'https://mk.example.com',
      username: 'api',
      routerName: 'Core CCR',
      mode: 'rest',
      autoSyncEnabled: true,
    },
    undefined
  );
  assert.equal(summary.mikrotikConfigured, true);
  assert.equal(summary.mikrotikAutoSync, true);
  assert.equal(summary.oltConfigured, false);
});

test('buildDemoVsolOnus includes consistent OLT->TJ and TJ->User fiber distances', () => {
  const demoOnus = buildDemoVsolOnus([]);
  assert.equal(demoOnus.length, 6);
  const tj3Onus = demoOnus.filter((o) => o.tjNumber === 'TJ-03');
  assert.equal(tj3Onus.length, 2);
  assert.equal(tj3Onus[0].oltToTjMeters, 795);
  assert.equal(tj3Onus[0].tjDistanceMeters, 95);
  assert.equal(tj3Onus[0].distanceMeters, 890);
  assert.equal(tj3Onus[1].oltToTjMeters, 795);
  assert.equal(tj3Onus[1].tjDistanceMeters, 70);
  assert.equal(tj3Onus[1].distanceMeters, 865);
});

test('mergeIncomingVsolOnus preserves saved TJ box, distances, and PPPoE links during live OLT refresh', () => {
  const existing = [
    {
      id: 'onu-saved-1',
      ponPort: 'EPON0/1',
      onuId: '1',
      onuName: 'Jakir-15011',
      macOrSn: 'E0:67:B3:11:22:33',
      status: 'Online' as const,
      onuRxDbm: -19.5,
      oltRxDbm: -21.2,
      distanceMeters: 420,
      tjNumber: 'TJ-01',
      oltToTjMeters: 365,
      tjDistanceMeters: 55,
      custId: '15011',
      pppoeUsername: 'jakir_15011',
    },
  ];

  // Fresh live OLT poll only sends optical signal & updated distance (no TJ or PPPoE fields)
  const incoming = [
    {
      id: 'vsol-live-99',
      ponPort: 'EPON0/1',
      onuId: '1',
      macOrSn: 'e0:67:b3:11:22:33',
      status: 'LOS' as const,
      onuRxDbm: -32.1,
      oltRxDbm: null,
      distanceMeters: 422,
    },
  ];

  const merged = mergeIncomingVsolOnus(existing, incoming);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'onu-saved-1');
  assert.equal(merged[0].status, 'LOS');
  assert.equal(merged[0].onuRxDbm, -32.1);
  assert.equal(merged[0].distanceMeters, 422);
  assert.equal(merged[0].tjNumber, 'TJ-01');
  assert.equal(merged[0].oltToTjMeters, 365);
  assert.equal(merged[0].tjDistanceMeters, 55);
  assert.equal(merged[0].custId, '15011');
  assert.equal(merged[0].pppoeUsername, 'jakir_15011');
});
