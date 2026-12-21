import { Router } from 'express';
import { z } from 'zod';
import { PASSWORD_MIN, PASSWORD_MAX } from '@nexora/security';
import { withUser } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { text } from '../../lib/schemas.js';
import { requireAuth, SESSION_COOKIE } from '../../middleware/auth.js';

const email = z.string().trim().toLowerCase().email().max(254);
const registerSchema = z.object({
  email,
  name: text(100),
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
  workspaceName: text(100).optional(),
});
const nameSchema = z.strictObject({ name: text(100) });
const passwordSchema = z.strictObject({ current: z.string().min(1).max(PASSWORD_MAX), password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX) });
const loginSchema = z.object({ email, password: z.string().min(1).max(PASSWORD_MAX) });

/**
 * @param {{ authService: ReturnType<import('./service.js').createAuthService>,
 *           config: import('../../config.js').ApiConfig, prisma: any, authLimiter: any }} deps
 */
export function authRoutes({ authService, config, prisma, authLimiter }) {
  const r = Router();

  const setCookie = (res, session) =>
    res.cookie(SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production',
      path: '/',
      expires: session.expiresAt,
    });

  const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent'), requestId: req.id });

  r.post('/register', authLimiter, async (req, res) => {
    const body = parse(registerSchema, req.body);
    const { user, workspaceId, session } = await authService.register(body, meta(req));
    setCookie(res, session);
    // The token is returned for non-browser clients; browsers use the httpOnly cookie.
    res.status(201).json({ data: { user, workspaceId, token: session.token, expiresAt: session.expiresAt } });
  });

  r.post('/login', authLimiter, async (req, res) => {
    const body = parse(loginSchema, req.body);
    const { user, session } = await authService.login(body, meta(req));
    setCookie(res, session);
    res.json({ data: { user, token: session.token, expiresAt: session.expiresAt } });
  });

  r.post('/logout', requireAuth, async (req, res) => {
    await authService.logout(req.auth.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  r.get('/me', requireAuth, async (req, res) => {
    const memberships = await withUser(req.auth.userId, (tx) =>
      tx.workspaceMember.findMany({
        where: { userId: req.auth.userId },
        select: { role: true, workspace: { select: { id: true, name: true, slug: true, plan: true } } },
        orderBy: { createdAt: 'asc' },
      }), { prisma });
    res.json({ data: { user: req.auth.user, memberships } });
  });

  r.patch('/me', requireAuth, async (req, res) => {
    res.json({ data: await authService.rename(req.auth.userId, parse(nameSchema, req.body).name) });
  });

  /** Limited like a sign-in: a stolen session must not allow guessing the password. */
  r.post('/password', authLimiter, requireAuth, async (req, res) => {
    await authService.changePassword(req.auth, parse(passwordSchema, req.body), meta(req));
    res.status(204).end();
  });

  r.get('/sessions', requireAuth, async (req, res) => {
    res.json({ data: await authService.listSessions(req.auth) });
  });
  r.post('/sessions/end-others', requireAuth, async (req, res) => {
    res.json({ data: { ended: await authService.endOtherSessions(req.auth, meta(req)) } });
  });

  return r;
}
