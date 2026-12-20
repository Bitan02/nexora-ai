/**
 * Provider health / circuit breaker.
 *  - auth failure: provider disabled for that key until the key changes (fingerprint differs)
 *  - quota: circuit open for `quotaOpenMs`
 *  - rate_limit/server/timeout: open for `openMs` after `failureThreshold` consecutive failures
 * State lives in a pluggable store so API and workers can share it (Redis) or keep it local (memory).
 */

export function memoryHealthStore() {
  const m = new Map();
  return { get: async (p) => m.get(p) ?? null, set: async (p, s) => { m.set(p, s); } };
}

/** @param {import('ioredis').Redis} redis */
export function redisHealthStore(redis, prefix = 'llm:health:') {
  return {
    async get(p) {
      try { const v = await redis.get(prefix + p); return v ? JSON.parse(v) : null; } catch { return null; }
    },
    async set(p, s) {
      try { await redis.set(prefix + p, JSON.stringify(s), 'PX', 24 * 3600 * 1000); } catch { /* health is best-effort */ }
    },
  };
}

const empty = () => ({ consecutiveFailures: 0, openUntil: 0, authFailedKey: null, lastError: null, lastErrorAt: null });

export function createHealthTracker({ store = memoryHealthStore(), now = Date.now, failureThreshold = 3, openMs = 30_000, quotaOpenMs = 10 * 60_000 } = {}) {
  return {
    /** @returns {Promise<{ok: boolean, reason?: string}>} */
    async check(provider, keyFingerprint) {
      const s = (await store.get(provider)) ?? empty();
      if (s.authFailedKey && s.authFailedKey === keyFingerprint) return { ok: false, reason: 'auth_failed' };
      if (s.openUntil > now()) return { ok: false, reason: 'circuit_open' };
      return { ok: true };
    },
    async success(provider) {
      const s = (await store.get(provider)) ?? empty();
      if (s.consecutiveFailures || s.openUntil || s.authFailedKey) {
        await store.set(provider, { ...s, consecutiveFailures: 0, openUntil: 0, authFailedKey: null });
      }
    },
    async failure(provider, kind, keyFingerprint) {
      const s = (await store.get(provider)) ?? empty();
      const next = { ...s, lastError: kind, lastErrorAt: new Date(now()).toISOString() };
      if (kind === 'auth') next.authFailedKey = keyFingerprint;
      else if (kind === 'quota') next.openUntil = now() + quotaOpenMs;
      else if (['rate_limit', 'server', 'timeout'].includes(kind)) {
        next.consecutiveFailures = s.consecutiveFailures + 1;
        if (next.consecutiveFailures >= failureThreshold) next.openUntil = now() + openMs;
      } else return; // request-specific errors say nothing about provider health
      await store.set(provider, next);
    },
    async snapshot(provider) {
      return (await store.get(provider)) ?? empty();
    },
  };
}
