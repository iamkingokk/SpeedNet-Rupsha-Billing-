import test from 'node:test';
import assert from 'node:assert/strict';
import type { Customer } from '../types/portal';
import {
  classifyOpticalSignal,
  formatDbm,
  formatDistanceMeters,
  getCustomerNetworkTelemetry,
  normalizeMacAddress,
  parseMikrotikSessionsPayload,
  parseVsolOltOnuPayload,
} from './network';

const sampleCustomer: Customer = {
  id: 'cust-1',
  custId: '15011',
  name: 'Jakir Munsi',
  mobile: '01711000011',
  packageName: '50 Mbps',
  netBill: 525,
  balance: 0,
  expDate: '2026-12-20',
  status: 'Active',
  pppoeUsername: 'jakir_15011',
  onuMac: 'e0:67:b3:11:22:33',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

test('classifyOpticalSignal classifies good, weak, critical, high, and unknown dBm', () => {
  assert.equal(classifyOpticalSignal(-19.45).level, 'good');
  assert.equal(classifyOpticalSignal(-25.6).level, 'weak');
  assert.equal(classifyOpticalSignal(-29.2).level, 'critical');
  assert.equal(classifyOpticalSignal(-5.5).level, 'high');
  assert.equal(classifyOpticalSignal(null).level, 'unknown');
});

test('formatDbm and formatDistanceMeters format optical values cleanly', () => {
  assert.equal(formatDbm(-19.4), '-19.40 dBm');
  assert.equal(formatDbm(null), '—');
  assert.equal(formatDistanceMeters(420), '420 m');
  assert.equal(formatDistanceMeters(1280), '1,280 m (1.28 km)');
  assert.equal(formatDistanceMeters(null), '—');
  assert.equal(normalizeMacAddress('e067.b311.2233'), 'E0:67:B3:11:22:33');
});

test('parseMikrotikSessionsPayload parses RouterOS REST API fields', () => {
  const sessions = parseMikrotikSessionsPayload([
    {
      '.id': '*A1',
      name: 'jakir_15011',
      address: '10.10.20.15',
      'caller-id': 'e0:67:b3:11:22:33',
      uptime: '2d14h10m',
      service: 'pppoe',
      'rx-byte': '104857600',
      'tx-byte': '52428800',
    },
  ]);

  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].username, 'jakir_15011');
  assert.equal(sessions[0].online, true);
  assert.equal(sessions[0].ipAddress, '10.10.20.15');
  assert.equal(sessions[0].callerId, 'E0:67:B3:11:22:33');
  assert.equal(sessions[0].rxBytes, 104857600);
});

test('parseVsolOltOnuPayload parses VSOL JSON and HTML optical tables', () => {
  const jsonOnus = parseVsolOltOnuPayload({
    data: [
      {
        ponPort: 'EPON0/1',
        onuId: '3',
        mac: 'e0-67-b3-11-22-33',
        status: 'Online',
        rxPower: '-19.45 dBm',
        oltRxPower: '-21.80 dBm',
        distance: '485 m',
        description: '15011-Jakir',
      },
    ],
  });
  assert.equal(jsonOnus.length, 1);
  assert.equal(jsonOnus[0].onuRxDbm, -19.45);
  assert.equal(jsonOnus[0].oltRxDbm, -21.8);
  assert.equal(jsonOnus[0].distanceMeters, 485);
  assert.equal(jsonOnus[0].macOrSn, 'E0:67:B3:11:22:33');

  const htmlOnus = parseVsolOltOnuPayload(
    '<table><tr><td>EPON0/2</td><td>5</td><td>E0:67:B3:44:55:66</td><td>Online</td><td>-22.10 dBm</td><td>-24.00 dBm</td><td>760 m</td><td>Cust 15022</td></tr></table>'
  );
  assert.equal(htmlOnus.length, 1);
  assert.equal(htmlOnus[0].ponPort, 'EPON0/2');
  assert.equal(htmlOnus[0].onuRxDbm, -22.1);
  assert.equal(htmlOnus[0].oltRxDbm, -24);
  assert.equal(htmlOnus[0].distanceMeters, 760);
});

test('getCustomerNetworkTelemetry links MikroTik session and VSOL OLT ONU to customer', () => {
  const sessions = parseMikrotikSessionsPayload([
    { name: 'jakir_15011', address: '10.10.20.15', uptime: '3h15m', 'caller-id': 'E0:67:B3:11:22:33' },
  ]);
  const onus = parseVsolOltOnuPayload([
    {
      ponPort: 'EPON0/1',
      onuId: '2',
      macOrSn: 'E0:67:B3:11:22:33',
      status: 'Online',
      onuRxDbm: -20.15,
      oltRxDbm: -22.5,
      distanceMeters: 640,
    },
  ]);

  const telemetry = getCustomerNetworkTelemetry(sampleCustomer, sessions, onus);
  assert.equal(telemetry.online, true);
  assert.equal(telemetry.uptime, '3h15m');
  assert.equal(telemetry.onuRxDbm, -20.15);
  assert.equal(telemetry.oltRxDbm, -22.5);
  assert.equal(telemetry.distanceMeters, 640);
  assert.equal(telemetry.signalHealth.level, 'good');
  assert.equal(telemetry.hasMikrotikMatch, true);
  assert.equal(telemetry.hasOltMatch, true);
});
