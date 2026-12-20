import { AppError } from '@nexora/shared';

/**
 * Fixed-window rate limiter backed by Redis.
 * Fails open (with a log) if Redis is unavailable, so an outage of the cache does not
 * take authentication down; the readiness probe reports Redis health separately.
 * @param {{ redis: import('ioredis').Redis, name: string, limit: number, windowSec?: number,
 *           key: (req: import('express').Request) => string, logger?: any }} opts
 */
export function rateLimit({ redis, name, limit, windowSec = 60, key, logger }) {
  return async (req, res, next) => {
    const bucket = Math.floor(Date.now() / 1000 / windowSec);
    const k = `rl:${name}:${key(req)}:${bucket}`;
    let count;
    try {
      count = await redis.incr(k);
      if (count === 1) await redis.expire(k, windowSec + 1);
    } catch (err) {
      logger?.warn({ err: err.message, limiter: name }, 'rate limiter unavailable; allowing request');
      return next();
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
