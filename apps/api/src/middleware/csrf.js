import { AppError } from '@nexora/shared';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cookie-authenticated state-changing requests must carry `X-Requested-With: nexora`.
 * Browsers cannot send this custom header cross-origin without a CORS preflight, which
 * our CORS policy only allows for WEB_ORIGIN. Bearer-token clients are exempt.
 */
export function csrfGuard(req, _res, next) {
  if (SAFE.has(req.method)) return next();
  if (req.get('authorization')?.startsWith('Bearer ')) return next();
  if (req.get('x-requested-with') === 'nexora') return next();
  next(new AppError('forbidden', 'Missing CSRF header X-Requested-With'));
}
