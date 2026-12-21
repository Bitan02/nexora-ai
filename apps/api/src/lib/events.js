/** Redis channel. A message is only a business id: "something changed there". Clients then re-read through the normal, authorized API. */
export const EVENTS_CHANNEL = 'nexora:events';

const HEARTBEAT_MS = 20_000;
/** Streams end after this and the browser reconnects, so a removed member or expired session loses access. */
const MAX_STREAM_MS = 5 * 60_000;
const MAX_STREAMS_PER_BUSINESS = 50;

/** @param {{ redis: import('ioredis').Redis, logger?: any }} o */
export function createEvents({ redis, logger }) {
  /** @type {Map<string, Set<import('express').Response>>} */
  const streams = new Map();
  let subscriber;

  function listen() {
    if (subscriber) return;
    subscriber = redis.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
    subscriber.on('error', (err) => logger?.warn({ err: err.message }, 'event subscriber error'));
    subscriber.on('message', (_channel, businessId) => {
      for (const res of streams.get(businessId) ?? []) res.write('event: changed\ndata: {}\n\n');
    });
    subscriber.subscribe(EVENTS_CHANNEL).catch(() => {});
  }

  return {
    /** Best effort: open pages also refresh on every heartbeat. */
    publish(businessId) { redis.publish(EVENTS_CHANNEL, businessId).catch(() => {}); },

    /** Turn a response into a stream of "changed" events for one business. Returns false when there are too many. */
    stream(businessId, res) {
      const set = streams.get(businessId) ?? new Set();
      if (set.size >= MAX_STREAMS_PER_BUSINESS) return false;
      listen();
      streams.set(businessId, set.add(res));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\nevent: changed\ndata: {}\n\n');
      const beat = setInterval(() => res.write('event: changed\ndata: {}\n\n'), HEARTBEAT_MS);
      const end = setTimeout(() => res.end(), MAX_STREAM_MS);
      res.on('close', () => {
        clearInterval(beat); clearTimeout(end);
        set.delete(res);
        if (!set.size) streams.delete(businessId);
      });
      return true;
    },

    async close() {
      for (const set of streams.values()) for (const res of set) res.end();
      if (subscriber) await subscriber.quit().catch(() => {});
    },
  };
}
