import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateOrReservedIp,
  maskSecretPreview,
  validateHardwareApiUrlSyntax,
  verifyConstantTimeSecret,
} from './networkApi';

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
