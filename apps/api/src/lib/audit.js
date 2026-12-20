/**
 * Append an audit record inside the caller's transaction (so it commits or rolls back
 * with the change it describes).
 * @param {import('@nexora/database').Prisma.TransactionClient} tx
 * @param {{
 *   workspaceId?: string|null, businessId?: string|null,
 *   actorType?: 'user'|'agent'|'system', actorId?: string|null,
 *   action: string, targetType?: string, targetId?: string,
 *   metadata?: Record<string, unknown>, ip?: string, requestId?: string
 * }} entry
 */
export function audit(tx, entry) {
  // createMany: no RETURNING, so inserts don't also need to satisfy the SELECT policy
  // (pre-tenant events such as failed logins have no workspace).
  return tx.auditLog.createMany({
    data: {
      workspaceId: entry.workspaceId ?? null,
      businessId: entry.businessId ?? null,
      actorType: entry.actorType ?? 'user',
      actorId: entry.actorId ?? null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      metadata: entry.metadata ?? {},
      ip: entry.ip ?? null,
      requestId: entry.requestId ?? null,
    },
  });
}

/** Request metadata for audit entries. @param {import('express').Request} req */
export const reqMeta = (req) => ({ ip: req.ip, requestId: req.id, actorId: req.auth?.userId });
