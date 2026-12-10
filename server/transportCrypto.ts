import crypto from 'crypto';

export const TRANSPORT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TRANSPORT_SESSIONS = 3000;
const HKDF_INFO = Buffer.from('speednet-transport-v1', 'utf-8');

interface TransportSessionEntry {
  key: Buffer;
  exp: number;
}

const transportSessions = new Map<string, TransportSessionEntry>();

function pruneExpiredSessions(nowMs: number): void {
  if (transportSessions.size === 0) return;
  for (const [sid, entry] of transportSessions.entries()) {
    if (entry.exp <= nowMs) {
      transportSessions.delete(sid);
    }
  }
  // Evict oldest entries if cap exceeded
  while (transportSessions.size > MAX_TRANSPORT_SESSIONS) {
    const oldestKey = transportSessions.keys().next().value;
    if (!oldestKey) break;
    transportSessions.delete(oldestKey);
  }
}

export function createTransportHandshake(
  clientPublicKeyB64: string,
  nowMs: number = Date.now()
): { sid: string; serverPublicKey: string; salt: string } | null {
  try {
    const clientPubBuf = Buffer.from(String(clientPublicKeyB64 || '').trim(), 'base64');
    // Uncompressed P-256 point is 65 bytes starting with 0x04
    if (clientPubBuf.length !== 65 || clientPubBuf[0] !== 0x04) {
      return null;
    }

    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const sharedSecret = ecdh.computeSecret(clientPubBuf);
    const salt = crypto.randomBytes(16);
    const derivedKey = Buffer.from(
      crypto.hkdfSync('sha256', sharedSecret, salt, HKDF_INFO, 32)
    );

    pruneExpiredSessions(nowMs);
    const sid = crypto.randomBytes(16).toString('hex');
    transportSessions.set(sid, {
      key: derivedKey,
      exp: nowMs + TRANSPORT_SESSION_TTL_MS,
    });

    return {
      sid,
      serverPublicKey: ecdh.getPublicKey().toString('base64'),
      salt: salt.toString('base64'),
    };
  } catch {
    return null;
  }
}

export function getTransportSessionKey(
  sid: string,
  nowMs: number = Date.now()
): Buffer | null {
  const cleaned = String(sid || '').trim();
  if (!cleaned) return null;
  const entry = transportSessions.get(cleaned);
  if (!entry) return null;
  if (entry.exp <= nowMs) {
    transportSessions.delete(cleaned);
    return null;
  }
  return entry.key;
}

export function encryptTransportPayload(key: Buffer, payload: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return `${iv.toString('base64')}.${combined.toString('base64')}`;
}

export function decryptTransportPayload(key: Buffer, token: string): unknown {
  const trimmed = String(token || '').trim();
  const parts = trimmed.split('.');
  if (parts.length !== 2) {
    throw new Error('Malformed encrypted payload envelope');
  }
  const iv = Buffer.from(parts[0], 'base64');
  const combined = Buffer.from(parts[1], 'base64');
  if (iv.length !== 12 || combined.length < 16) {
    throw new Error('Invalid AES-GCM envelope parameters');
  }
  const ciphertext = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf-8')) as unknown;
}
