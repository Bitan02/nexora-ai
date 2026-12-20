// Enqueues a `system.ping` job and waits for a worker to answer. Usage: node scripts/ping-worker.js
import './load-env.js';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';

const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue('system', { connection });
const events = new QueueEvents('system', { connection: connection.duplicate() });
await events.waitUntilReady();
const job = await queue.add('ping', {}, { removeOnComplete: true, removeOnFail: 100 });
try {
  const result = await job.waitUntilFinished(events, 10_000);
  console.log('worker replied:', result);
} catch (err) {
  console.error('no worker reply:', err.message);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([queue.close(), events.close()]);
  connection.disconnect();
}
// BullMQ QueueEvents can keep a blocking connection open; this is a one-shot CLI, so exit explicitly.
process.exit(process.exitCode ?? 0);
