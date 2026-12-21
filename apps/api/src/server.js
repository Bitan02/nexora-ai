import '../../../scripts/load-env.js';
import { Redis } from 'ioredis';
import { createLogger } from '@nexora/shared';
import { getPrisma, disconnectPrisma } from '@nexora/database';
import { getConfig } from './config.js';
import { createApp } from './app.js';
import { createAgentQueue } from './lib/agentQueue.js';

const logger = createLogger('api');
const config = getConfig();
const prisma = getPrisma();
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, enableOfflineQueue: false });
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const agentQueue = createAgentQueue({ redisUrl: config.REDIS_URL, redis });
const app = createApp({ prisma, redis, config, logger, agentQueue });
const server = app.listen(config.API_PORT, () => logger.info({ port: config.API_PORT }, 'api listening'));

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'shutting down');
  server.close(async () => {
    await Promise.allSettled([disconnectPrisma(), agentQueue.close(), redis.quit()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
