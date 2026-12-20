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

    /** @param {string} sessionId */
    async logout(sessionId) {
      await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    },
  };
}
