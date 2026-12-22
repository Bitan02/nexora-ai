// NEXORA worker. Moves jobs from the database outbox to BullMQ, runs agents ("agent-runs") and advances
// workflows ("workflows"). Also a "system" queue with a ping for health checks, a heartbeat, and graceful shutdown.
import '../../../scripts/load-env.js';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { checkProduction, createLogger, loadConfig } from '@nexora/shared';
import { deleteExpired, getPrisma, disconnectPrisma } from '@nexora/database';
import { createGateway, createHealthTracker, createPrismaUsageStore, providersFromEnv, redisHealthStore, embedderFromEnv } from '@nexora/llm-gateway';
import { createRunner, relayJobs } from '@nexora/agents';
import { createWeb } from '@nexora/research';
import { createIndexer, createSearch } from '@nexora/knowledge';
import { createPoster, createVideoMaker } from '@nexora/video';
import { createVault } from '@nexora/security';
import { createSender } from '@nexora/crm';
import { createAnswerer } from '@nexora/operations';
import { createProjectBuilder, createPublisher } from '@nexora/projects';
import { advanceWorkflow } from '@nexora/orchestration';

const logger = createLogger('worker');
checkProduction(process.env);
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
/** Tells the API which business changed, so open pages refresh. See apps/api/src/lib/events.js. */
const notify = (businessId) => connection.publish('nexora:events', businessId).catch(() => {});
const web = createWeb();
if (!web.search) logger.warn('web search is off: TAVILY_API_KEY is empty');
const embedder = embedderFromEnv();
const searchKnowledge = createSearch({ prisma, embedder, logger });
const runner = createRunner({ prisma, gateway, web, searchKnowledge, logger, notify, audit: (tx, e) => tx.auditLog.createMany({ data: [e] }) });
const agentWorker = new Worker('agent-runs', ({ data }) => runner.run({ ...data, runId: data.refId, recheck: data.kind === 'agent.recheck' }),
  { connection, concurrency: config.AGENT_CONCURRENCY });
agentWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'agent job failed'));

// Separate from agent runs, so quick scheduling steps never wait behind slow AI calls.
const flowWorker = new Worker('workflows', async ({ data }) => {
  await advanceWorkflow({ prisma, workspaceId: data.workspaceId, businessId: data.businessId, workflowId: data.refId });
  notify(data.businessId);
}, { connection, concurrency: config.WORKER_CONCURRENCY });
flowWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, attempt: job?.attemptsMade, err: err.message }, 'workflow step failed'));

// One at a time: reading files and embedding use the same processor and graphics card as the local AI.
const indexer = createIndexer({ prisma, embedder, notify, logger });
const documentWorker = new Worker('documents', ({ data }) => indexer.run(data), { connection, concurrency: 1 });
documentWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'document job failed'));

// One video at a time: it keeps the processor busy.
const videos = createVideoMaker({ prisma, gateway, searchKnowledge, notify, logger });
const videoWorker = new Worker('videos', ({ data }) => videos.run(data), { connection, concurrency: 1 });
videoWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'video job failed'));

// One project at a time, so at most one sandbox runs.
const projects = createProjectBuilder({ prisma, gateway, searchKnowledge, notify, logger });
const vault = createVault();
const writeAudit = (tx, e) => tx.auditLog.createMany({ data: [e] });
const publisher = createPublisher({ prisma, vault, notify, logger, audit: writeAudit });
const projectWorker = new Worker('projects', (job) => (job.data.kind === 'project.publish'
  ? publisher.run(job.data, { lastTry: job.attemptsMade + 1 >= job.opts.attempts }) : projects.run(job.data)), { connection, concurrency: 1 });
projectWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'project job failed'));

// Drafts of answers to customers, always with the AI on this PC.
const answerer = createAnswerer({ prisma, gateway, searchKnowledge, notify, logger });
const supportWorker = new Worker('support', ({ data }) => answerer.run(data), { connection, concurrency: 1 });
supportWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'support job failed'));

// Approved emails and HubSpot contacts, one after the other.
const sender = createSender({ prisma, vault, notify, logger, audit: writeAudit });
const outboundWorker = new Worker('outbound', (job) => sender.run(job.data, { lastTry: job.attemptsMade + 1 >= job.opts.attempts }), { connection, concurrency: 1 });
outboundWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'outbound job failed'));

// Approved videos for Instagram. Apart from the emails, because Instagram takes minutes to prepare a video.
const poster = createPoster({ prisma, vault, notify, logger, audit: writeAudit });
const socialWorker = new Worker('social', (job) => poster.run(job.data, { lastTry: job.attemptsMade + 1 >= job.opts.attempts }), { connection, concurrency: 1 });
socialWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'social job failed'));

const queues = { social: new Queue('social', { connection }), support: new Queue('support', { connection }), outbound: new Queue('outbound', { connection }), agent: new Queue('agent-runs', { connection }), workflow: new Queue('workflows', { connection }), document: new Queue('documents', { connection }), video: new Queue('videos', { connection }), project: new Queue('projects', { connection }) };
const QUEUE_OF = { 'agent.run': 'agent', 'agent.recheck': 'agent', 'workflow.tick': 'workflow', 'document.index': 'document', 'memory.index': 'document', 'video.write': 'video', 'video.render': 'video', 'video.post': 'social', 'project.write': 'project', 'project.check': 'project', 'project.publish': 'project', 'outbound.send': 'outbound', 'ticket.answer': 'support' };
const deliver = (job) => {
  const queue = QUEUE_OF[job.kind];
  // Rechecks, workflow steps, document, video and project jobs are safe to repeat; an agent run is attempted once per run row.
  return queues[queue].add(job.kind, job, {
    jobId: job.kind === 'agent.run' ? job.refId : `${job.kind}-${job.id}`,
    attempts: queue === 'agent' ? 1 : 5, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 1000, removeOnFail: 1000,
  });
};
let relaying = Promise.resolve();
let relayFailed = false;
const relay = setInterval(() => {
  relaying = relaying.then(() => relayJobs({ prisma, deliver })).then(() => { relayFailed = false; }, (err) => {
    if (!relayFailed) logger.error({ err: err.message }, 'could not move jobs to the queue; retrying');
    relayFailed = true;
  });
}, 1000);

const beat = () => connection.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', 30).catch(() => {});
beat();
const heartbeat = setInterval(beat, 10_000);

const tidy = () => deleteExpired(prisma).then((n) => { if (n.sessions || n.keys) logger.info(n, 'removed expired sign-ins and keys'); }, (err) => logger.warn({ err: err.message }, 'could not remove expired rows'));
tidy();
const tidying = setInterval(tidy, 6 * 3_600_000);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'draining worker');
  clearInterval(heartbeat);
  clearInterval(relay);
  clearInterval(tidying);
  await relaying;
  // close() waits for in-flight jobs to finish before resolving.
  await Promise.all([systemWorker.close(), agentWorker.close(), flowWorker.close(), documentWorker.close(), videoWorker.close(), projectWorker.close(), outboundWorker.close(), socialWorker.close(), supportWorker.close(), ...Object.values(queues).map((q) => q.close())]);
  await disconnectPrisma();
  await connection.del(HEARTBEAT_KEY).catch(() => {});
  await connection.quit();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
