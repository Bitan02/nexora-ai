import { AppError } from '@nexora/shared';

export const SESSION_COOKIE = 'nexora_session';

/** Extracts the session token from Bearer header or cookie. */
export function readToken(req) {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7).trim() || null;
  return req.cookies?.[SESSION_COOKIE] || null;
}

/**
 * Attaches req.auth = { userId, sessionId, user } when a valid session is presented.
 * @param {ReturnType<import('../modules/auth/service.js').createAuthService>} authService
 */
export function authenticate(authService) {
  return async (req, _res, next) => {
    const token = readToken(req);
    if (token && token.length <= 256) {
      const session = await authService.resolve(token);
      if (session) req.auth = { userId: session.userId, sessionId: session.id, user: session.user };
    }
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.auth) return next(new AppError('unauthenticated', 'Authentication required'));
  next();
}
