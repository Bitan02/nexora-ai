import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

/** 256-bit random opaque token, base64url. Only its hash is persisted. */
export function generateToken() {
  return randomBytes(32).toString('base64url');
}

/** @param {string} token */
export function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** @param {string} a @param {string} b */
export function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
