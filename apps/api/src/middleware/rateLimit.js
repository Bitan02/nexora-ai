import { AppError } from '@nexora/shared';

/**
 * Fixed-window rate limiter backed by Redis. While Redis is unavailable each process counts for itself,
 * so an outage neither takes authentication down nor removes the limit.
 * @param {{ redis: import('ioredis').Redis, name: string, limit: number, windowSec?: number,
 *           key: (req: import('express').Request) => string, logger?: any }} opts
 */
export function rateLimit({ redis, name, limit, windowSec = 60, key, logger }) {
  const own = { bucket: 0, counts: new Map() };
  const countHere = (k, bucket) => {
    if (own.bucket !== bucket || own.counts.size > 10_000) { own.bucket = bucket; own.counts.clear(); }
    own.counts.set(k, (own.counts.get(k) ?? 0) + 1);
    return own.counts.get(k);
  };
  return async (req, res, next) => {
    const bucket = Math.floor(Date.now() / 1000 / windowSec);
    const k = `rl:${name}:${key(req)}:${bucket}`;
    let count;
    try {
      count = await redis.incr(k);
      if (count === 1) await redis.expire(k, windowSec + 1);
    } catch (err) {
      logger?.warn({ err: err.message, limiter: name }, 'rate limiter: Redis unavailable, counting in this process');
      count = countHere(k, bucket);
    }
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - count)));
    if (count > limit) {
      res.setHeader('Retry-After', String(windowSec));
      return next(new AppError('rate_limited', 'Too many requests, slow down'));
    }
    next();
  };
}
