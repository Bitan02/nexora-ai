// NEXORA worker — Phase 1 skeleton.
// Real workflow/agent processors arrive in Phase 4 (see docs/DEVELOPMENT_ROADMAP.md).
// What works now: Redis/BullMQ connection, a `system` queue with a `ping` job used
// for health checks, a liveness heartbeat, and graceful shutdown.
import '../../../scripts/load-env.js';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { createLogger, loadConfig } from '@nexora/shared';

const logger = createLogger('worker');
const config = loadConfig({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REDIS_URL: z.string().url(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
});

// BullMQ requires maxRetriesPerRequest: null on worker connections.
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const HEARTBEAT_KEY = `worker:heartbeat:${process.pid}`;

const systemWorker = new Worker(
  'system',
  async (job) => {
    if (job.name === 'ping') return { pong: true, at: new Date().toISOString() };
    throw new Error(`Unknown system job: ${job.name}`);
  },
  { connection, concurrency: config.WORKER_CONCURRENCY },
);
systemWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'job failed'));
systemWorker.on('ready', () => logger.info('worker ready'));

const heartbeat = setInterval(() => {
  connection.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', 30).catch(() => {});
}, 10_000);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'draining worker');
  clearInterval(heartbeat);
  // close() waits for in-flight jobs to finish before resolving.
  await systemWorker.close();
  await connection.del(HEARTBEAT_KEY).catch(() => {});
  await connection.quit();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
