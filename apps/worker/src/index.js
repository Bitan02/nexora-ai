// NEXORA worker: runs agents from the "agent-runs" queue, plus a "system" queue with a ping
// used for health checks, a liveness heartbeat, and graceful shutdown.
import '../../../scripts/load-env.js';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { createLogger, loadConfig } from '@nexora/shared';
import { getPrisma, disconnectPrisma } from '@nexora/database';
import { createGateway, createHealthTracker, createPrismaUsageStore, providersFromEnv, redisHealthStore } from '@nexora/llm-gateway';
import { createRunner } from '@nexora/agents';

const logger = createLogger('worker');
const config = loadConfig({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REDIS_URL: z.string().url(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /** Agents working at once. Low on purpose: free AI tiers have tight per-minute limits. */
  AGENT_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  LLM_DEFAULT_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(5),
});

// BullMQ requires maxRetriesPerRequest: null on worker connections.
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const HEARTBEAT_KEY = 'worker:heartbeat'; // read by the API to show whether agents can run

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

const prisma = getPrisma();
const gateway = createGateway({
  providers: providersFromEnv(), logger,
  health: createHealthTracker({ store: redisHealthStore(connection) }),
  usageStore: createPrismaUsageStore({ prisma, defaultMonthlyLimitUsd: config.LLM_DEFAULT_MONTHLY_BUDGET_USD }),
});
const runner = createRunner({ prisma, gateway, logger, audit: (tx, e) => tx.auditLog.createMany({ data: [e] }) });
const agentWorker = new Worker('agent-runs', (job) => runner.run(job.data), { connection, concurrency: config.AGENT_CONCURRENCY });
agentWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'agent job failed'));

const beat = () => connection.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', 30).catch(() => {});
beat();
const heartbeat = setInterval(beat, 10_000);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'draining worker');
  clearInterval(heartbeat);
  // close() waits for in-flight jobs to finish before resolving.
  await Promise.all([systemWorker.close(), agentWorker.close()]);
  await disconnectPrisma();
  await connection.del(HEARTBEAT_KEY).catch(() => {});
  await connection.quit();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
