import assert from 'node:assert/strict';
import crypto from 'crypto';
import test from 'node:test';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthHeader,
  createVapidPublicKeyObject,
  decryptWebPushPayloadForTest,
  encryptWebPushPayload,
  generateVapidKeys,
  isSubscriptionTargetedByBroadcast,
  isValidVapidKeys,
  validatePushEndpointSyntax,
} from './webPush';

test('generateVapidKeys creates valid P-256 uncompressed publicKey and 32-byte privateKey', () => {
  const keys = generateVapidKeys('mailto:test@speednetrupsha.local');
  assert.equal(isValidVapidKeys(keys), true);
  const pub = base64UrlDecode(keys.publicKey);
  const priv = base64UrlDecode(keys.privateKey);
  assert.equal(pub.length, 65);
  assert.equal(pub[0], 0x04);
  assert.equal(priv.length, 32);
});

test('buildVapidAuthHeader produces a cryptographically verifiable ES256 VAPID JWT', () => {
  const keys = generateVapidKeys('mailto:admin@speednetrupsha.local');
  const header = buildVapidAuthHeader(
    'https://fcm.googleapis.com/fcm/send/sample-token-123',
    keys,
    3600
  );
  assert.match(header, /^vapid t=[^,]+, k=[A-Za-z0-9_-]+$/);

  const match = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(header);
  assert.ok(match);
  const jwt = match[1];
  const pubB64 = match[2];
  assert.equal(pubB64, keys.publicKey);

  const [hdrB64, payB64, sigB64] = jwt.split('.');
  const parsedHdr = JSON.parse(base64UrlDecode(hdrB64).toString('utf8'));
  const parsedPay = JSON.parse(base64UrlDecode(payB64).toString('utf8'));
  assert.equal(parsedHdr.alg, 'ES256');
  assert.equal(parsedHdr.typ, 'JWT');
  assert.equal(parsedPay.aud, 'https://fcm.googleapis.com');
  assert.equal(parsedPay.sub, 'mailto:admin@speednetrupsha.local');

  const pubObj = createVapidPublicKeyObject(pubB64);
  const verified = crypto.verify(
    'sha256',
    Buffer.from(`${hdrB64}.${payB64}`, 'utf8'),
    { key: pubObj, dsaEncoding: 'ieee-p1363' },
    base64UrlDecode(sigB64)
  );
  assert.equal(verified, true);
});

test('encryptWebPushPayload RFC 8291 aes128gcm round-trips Bengali & English notification JSON cleanly', () => {
  const uaEcdh = crypto.createECDH('prime256v1');
  uaEcdh.generateKeys();
  const uaPublicB64 = base64UrlEncode(uaEcdh.getPublicKey());
  const authSecret = crypto.randomBytes(16);
  const authB64 = base64UrlEncode(authSecret);

  const original = JSON.stringify({
    title: 'জরুরি নোটিশ — SpeedNet Rupsha',
    body: 'আজ রাত ১১টায় মেইনটেন্যান্স চলবে। সবাই প্রস্তুতি রাখুন।',
    tag: 'broadcast-test-1',
    priority: 'urgent',
  });

  const encrypted = encryptWebPushPayload(original, uaPublicB64, authB64);
  assert.ok(encrypted.length > 86);
  assert.equal(encrypted[20], 65); // uncompressed P-256 server key length

  const decrypted = decryptWebPushPayloadForTest(encrypted, uaEcdh, authSecret);
  assert.equal(decrypted, original);
});

test('validatePushEndpointSyntax blocks HTTP and private/loopback URLs while accepting HTTPS push services', () => {
  assert.equal(validatePushEndpointSyntax('http://fcm.googleapis.com/fcm/send/abc'), null);
  assert.equal(validatePushEndpointSyntax('https://127.0.0.1/push'), null);
  assert.equal(validatePushEndpointSyntax('https://192.168.1.5/push'), null);
  assert.equal(validatePushEndpointSyntax('https://localhost:3000/push'), null);
  assert.ok(validatePushEndpointSyntax('https://fcm.googleapis.com/fcm/send/token-123'));
  assert.ok(validatePushEndpointSyntax('https://web.push.apple.com/QBS123456'));
  assert.ok(validatePushEndpointSyntax('https://wns2-pn1p.notify.windows.com/w/?token=xyz'));
});

test('isSubscriptionTargetedByBroadcast filters by all, role, and specific employee', () => {
  const sub = { employeeId: 'emp-2', employeeRole: 'Collector' };
  assert.equal(isSubscriptionTargetedByBroadcast(sub, 'all'), true);
  assert.equal(isSubscriptionTargetedByBroadcast(sub, 'role', 'Collector'), true);
  assert.equal(isSubscriptionTargetedByBroadcast(sub, 'role', 'Admin'), false);
  assert.equal(isSubscriptionTargetedByBroadcast(sub, 'employee', 'emp-2'), true);
  assert.equal(isSubscriptionTargetedByBroadcast(sub, 'employee', 'emp-1'), false);
});
