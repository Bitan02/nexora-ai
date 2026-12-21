// Exit code 0 while the worker keeps its sign of life in Redis fresh. For the health check of the container.
import { Redis } from 'ioredis';

const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 0, retryStrategy: () => null });
redis.on('error', () => {});
const ok = await redis.exists('worker:heartbeat').catch(() => 0);
redis.disconnect();
process.exit(ok ? 0 : 1);
