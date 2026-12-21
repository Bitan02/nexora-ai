import { randomUUID } from 'node:crypto';
import { AppError } from '@nexora/shared';
import { withTenant, isUniqueViolation } from '@nexora/database';
import { hashPassword, verifyPassword, generateToken, hashToken } from '@nexora/security';
import { audit } from '../../lib/audit.js';
import { slugify, randomSuffix } from '../../lib/slug.js';

/** Fields of a user that may leave the server. Never includes passwordHash. */
export const publicUserSelect = { id: true, email: true, name: true, status: true, createdAt: true };

/**
 * @param {{ prisma: import('@prisma/client').PrismaClient, config: import('../../config.js').ApiConfig }} deps
 */
export function createAuthService({ prisma, config }) {
  const ttlMs = config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

  /** @param {string} userId @param {{ip?: string, userAgent?: string}} meta */
  async function createSession(userId, meta) {
    const token = generateToken();
    const session = await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + ttlMs),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
      },
    });
    return { token, expiresAt: session.expiresAt };
  }

  return {
    createSession,

    /**
     * Creates the user and their first workspace atomically, then a session.
     * @param {{ email: string, name: string, password: string, workspaceName?: string }} input
     * @param {{ ip?: string, userAgent?: string, requestId?: string }} meta
     */
    async register(input, meta) {
      const email = input.email.toLowerCase();
      const passwordHash = await hashPassword(input.password);
      const workspaceId = randomUUID();
      const wsName = input.workspaceName || `${input.name}'s Workspace`;
      let user;
      try {
        user = await withTenant({ workspaceId }, async (tx) => {
          const u = await tx.user.create({
            data: { email, name: input.name, passwordHash },
            select: publicUserSelect,
          });
          await tx.workspace.create({
            data: { id: workspaceId, name: wsName, slug: `${slugify(wsName)}-${randomSuffix()}` },
          });
          await tx.workspaceMember.create({ data: { workspaceId, userId: u.id, role: 'owner' } });
          await audit(tx, { workspaceId, actorId: u.id, action: 'user.registered', targetType: 'user',
            targetId: u.id, ip: meta.ip, requestId: meta.requestId });
          return u;
        }, { prisma });
      } catch (err) {
        if (isUniqueViolation(err)) throw new AppError('conflict', 'An account with this email already exists');
        throw err;
      }
      const session = await createSession(user.id, meta);
      return { user, workspaceId, session };
    },

    /** @param {{ email: string, password: string }} input @param {{ip?: string, userAgent?: string, requestId?: string}} meta */
    async login(input, meta) {
      const email = input.email.toLowerCase();
      const found = await prisma.user.findUnique({ where: { email } });
      const ok = await verifyPassword(found?.passwordHash, input.password);
      if (!found || !ok || found.status !== 'active') {
        await audit(prisma, { actorId: found?.id, action: 'auth.login_failed',
          metadata: { reason: !found ? 'unknown_email' : !ok ? 'bad_password' : 'disabled' },
          ip: meta.ip, requestId: meta.requestId });
        throw new AppError('unauthenticated', 'Invalid email or password');
      }
      const session = await createSession(found.id, meta);
      await audit(prisma, { actorId: found.id, action: 'auth.login', ip: meta.ip, requestId: meta.requestId });
      const { passwordHash: _omit, updatedAt: _u, ...user } = found;
      return { user, session };
    },

    /** Returns the active session + user for a raw token, or null. @param {string} token */
    async resolve(token) {
      const session = await prisma.session.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: { select: publicUserSelect } },
      });
      if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
      if (session.user.status !== 'active') return null;
      return session;
    },

    rename: (userId, name) => prisma.user.update({ where: { id: userId }, data: { name }, select: publicUserSelect }),

    /** Also ends every other session: whoever knew the old password is out. */
    async changePassword({ userId, sessionId }, { current, password }, meta) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
      if (!await verifyPassword(user.passwordHash, current)) throw new AppError('validation_error', 'The current password is not right');
      const passwordHash = await hashPassword(password);
      await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
        prisma.session.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
      ]);
      await audit(prisma, { actorId: userId, action: 'auth.password_changed', ip: meta.ip, requestId: meta.requestId });
    },

    async listSessions({ userId, sessionId }) {
      const rows = await prisma.session.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, userAgent: true, ip: true, createdAt: true, expiresAt: true } });
      return rows.map((s) => ({ ...s, current: s.id === sessionId }));
    },

    async endOtherSessions({ userId, sessionId }, meta) {
      const { count } = await prisma.session.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
      if (count) await audit(prisma, { actorId: userId, action: 'auth.sessions_ended', metadata: { count }, ip: meta.ip, requestId: meta.requestId });
      return count;
    },

    endAllSessions: (userId) => prisma.session.deleteMany({ where: { userId } }),

    /** @param {string} sessionId */
    async logout(sessionId) {
      await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    },
  };
}
