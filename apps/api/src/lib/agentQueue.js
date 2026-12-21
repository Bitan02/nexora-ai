import { Queue } from 'bullmq';

/**
 * Hands agent runs to the worker (apps/worker), which consumes "agent-runs" and refreshes "worker:heartbeat".
 * @param {{ redisUrl: string, redis: import('ioredis').Redis }} o
 */
export function createAgentQueue({ redisUrl, redis }) {
  const queue = new Queue('agent-runs', { connection: { url: redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
  queue.on('error', () => {}); // surfaced by add() below and by the readiness check
  return {
    async add(job) {
      // jobId = run id: the same run can't be queued twice. No automatic retry; see claim() in the runner.
      await queue.add('run', job, { jobId: job.runId, attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 });
    },
    async workerOnline() {
      try { return (await redis.exists('worker:heartbeat')) === 1; } catch { return false; }
    },
    close: () => queue.close(),
  };
}
