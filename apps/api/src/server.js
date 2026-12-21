import '../../../scripts/load-env.js';
import { Redis } from 'ioredis';
import { createLogger } from '@nexora/shared';
import { getPrisma, disconnectPrisma } from '@nexora/database';
import { getConfig } from './config.js';
import { createApp } from './app.js';
import { createEvents } from './lib/events.js';

const logger = createLogger('api');
const config = getConfig();
const prisma = getPrisma();
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, enableOfflineQueue: false });
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const events = createEvents({ redis, logger });
const app = createApp({ prisma, redis, config, logger, events });
const server = app.listen(config.API_PORT, config.API_HOST, () => logger.info({ port: config.API_PORT }, 'api listening'));

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'shutting down');
  const eventsClosed = events.close(); // open live-update streams would keep the server alive
  server.close(async () => {
    await eventsClosed;
    await Promise.allSettled([disconnectPrisma(), redis.quit()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
