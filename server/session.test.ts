import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionToken,
  revokeSessionToken,
  SESSION_TTL_MS,
  verifySessionToken,
} from './session';

test('stateless HMAC session tokens verify cleanly and reject tampering or expiry', () => {
  const now = 1_764_600_000_000;
  const token = createSessionToken('emp-admin', now);
  assert.ok(token.includes('.'));

  const verified = verifySessionToken(token, now + 1000);
  assert.ok(verified);
  assert.equal(verified.employeeId, 'emp-admin');
  assert.equal(verified.exp, now + SESSION_TTL_MS);

  // Tampered payload or signature must fail
  const [payloadPart, sigPart] = token.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ sub: 'emp-other', exp: now + SESSION_TTL_MS, jti: 'fake' })
  ).toString('base64url');
  assert.equal(verifySessionToken(`${tamperedPayload}.${sigPart}`, now + 1000), null);
  assert.equal(verifySessionToken(`${payloadPart}.${sigPart.slice(0, -2)}AA`, now + 1000), null);

  // Expired token must fail
  assert.equal(verifySessionToken(token, now + SESSION_TTL_MS + 1), null);

  // Revoked token must fail immediately
  revokeSessionToken(token, now + 2000);
  assert.equal(verifySessionToken(token, now + 2000), null);
});
