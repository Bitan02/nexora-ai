import { AppError } from '@nexora/shared';
import { isUniqueViolation } from '@nexora/database';
import { payloadHash } from '@nexora/security';

const TTL_MS = 24 * 60 * 60 * 1000;
const KEY_RE = /^[A-Za-z0-9._:-]{8,255}$/;

/**
 * Honors an `Idempotency-Key` header on side-effecting requests (requires req.auth).
 *  - first request: reserves the key, runs, stores the response (non-5xx)
 *  - replay with same body: returns the stored response, header Idempotent-Replayed: true
 *  - same key, different body: 409
 *  - same key while the first is still running: 409
 * Without the header the request runs normally.
 * @param {import('@prisma/client').PrismaClient} prisma
 */
export function idempotency(prisma) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key) return next();
    if (!KEY_RE.test(key)) return next(new AppError('validation_error', 'Invalid Idempotency-Key'));

    const userId = req.auth.userId;
    const route = `${req.method} ${req.baseUrl}${req.path}`;
    const requestHash = payloadHash({ route, body: req.body ?? null });

    let record;
    try {
      record = await prisma.idempotencyKey.create({
        data: { userId, key, route, requestHash, expiresAt: new Date(Date.now() + TTL_MS) },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const existing = await prisma.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
      if (existing && existing.expiresAt <= new Date()) {
        await prisma.idempotencyKey.delete({ where: { id: existing.id } }).catch(() => {});
        return idempotency(prisma)(req, res, next); // expired: treat as new (single retry path)
      }
      if (!existing || existing.requestHash !== requestHash) {
        return next(new AppError('conflict', 'Idempotency-Key was already used with a different request'));
      }
      if (existing.statusCode == null) {
        return next(new AppError('conflict', 'A request with this Idempotency-Key is still in progress'));
      }
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(existing.statusCode).json(existing.responseBody);
    }

    const json = res.json.bind(res);
    let captured;
    res.json = (body) => { captured = body; return json(body); };
    res.on('finish', () => {
      const done = res.statusCode < 500
        ? prisma.idempotencyKey.update({ where: { id: record.id }, data: { statusCode: res.statusCode, responseBody: captured ?? null } })
        : prisma.idempotencyKey.delete({ where: { id: record.id } }); // allow a clean retry after server errors
      done.catch(() => {});
    });
    next();
  };
}
