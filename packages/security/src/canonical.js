import { createHash } from 'node:crypto';

/**
 * Deterministic JSON: object keys sorted recursively. Used to bind approvals and
 * idempotency keys to the exact payload.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** @param {unknown} value */
export function payloadHash(value) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
