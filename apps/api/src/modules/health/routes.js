import { Router } from 'express';

export function healthRoutes({ prisma, redis }) {
  const r = Router();
  r.get('/live', (_req, res) => res.json({ status: 'ok' }));
  r.get('/ready', async (_req, res) => {
    const timeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000))]);
    const checks = {};
    await Promise.all([
      timeout(prisma.$queryRaw`SELECT 1`).then(() => (checks.database = 'ok'), () => (checks.database = 'fail')),
      timeout(redis.ping()).then(() => (checks.redis = 'ok'), () => (checks.redis = 'fail')),
    ]);
    const ok = Object.values(checks).every((v) => v === 'ok');
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks });
  });
  return r;
}
