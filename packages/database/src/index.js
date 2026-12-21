import { PrismaClient, Prisma } from '@prisma/client';

export { Prisma };

/** @type {PrismaClient | undefined} */
let client;

/** Shared client using DATABASE_URL (the RLS-restricted `nexora_app` role at runtime). */
export function getPrisma() {
  client ??= new PrismaClient();
  return client;
}

export async function disconnectPrisma() {
  if (client) await client.$disconnect();
  client = undefined;
}

/**
 * @typedef {Object} TenantContext
 * @property {string} workspaceId
 * @property {string} [businessId]  when set, RLS also restricts business-scoped rows to this business
 * @property {string} [userId]
 * @property {string} [role]
 */

/**
 * Run `fn` in a transaction whose RLS context is the given tenant.
 * Settings are transaction-local (`set_config(..., true)`), so pooled connections
 * never carry tenant context into another request.
 * app.user_id is deliberately cleared: the "own memberships" policies are for
 * withUser() only and must not widen tenant-scoped queries.
 * @template T
 * @param {TenantContext} ctx
 * @param {(tx: Prisma.TransactionClient) => Promise<T>} fn
 * @param {{ prisma?: PrismaClient, timeout?: number, isolationLevel?: Prisma.TransactionIsolationLevel }} [opts]
 * @returns {Promise<T>}
 */
export function withTenant(ctx, fn, opts = {}) {
  if (!ctx?.workspaceId) throw new Error('withTenant requires ctx.workspaceId');
  const { prisma = getPrisma(), ...txOpts } = opts;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT
      set_config('app.workspace_id', ${ctx.workspaceId}, true),
      set_config('app.business_id', ${ctx.businessId ?? ''}, true),
      set_config('app.user_id', '', true)`;
    return fn(tx);
  }, { timeout: 10_000, ...txOpts });
}

/**
 * Run `fn` with only a user context: lets the user read their own memberships and
 * the workspaces they belong to, nothing else tenant-scoped.
 * @template T
 * @param {string} userId
 * @param {(tx: Prisma.TransactionClient) => Promise<T>} fn
 * @param {{ prisma?: PrismaClient }} [opts]
 * @returns {Promise<T>}
 */
export function withUser(userId, fn, opts = {}) {
  if (!userId) throw new Error('withUser requires userId');
  const { prisma = getPrisma() } = opts;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  });
}

/** Removes sign-ins and repeat-protection keys that ended more than a week ago. */
export async function deleteExpired(prisma = getPrisma(), now = Date.now()) {
  const before = { lt: new Date(now - 7 * 86_400_000) };
  const sessions = await prisma.session.deleteMany({ where: { OR: [{ expiresAt: before }, { revokedAt: before }] } });
  const keys = await prisma.idempotencyKey.deleteMany({ where: { expiresAt: before } });
  return { sessions: sessions.count, keys: keys.count };
}

/** True when the error is a Prisma unique-constraint violation. */
export function isUniqueViolation(err) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}
