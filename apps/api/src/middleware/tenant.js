import { notFound, forbidden } from '@nexora/shared';
import { withUser, withTenant } from '@nexora/database';
import { allowed, loadAccess } from '@nexora/security';
import { uuid } from '../lib/schemas.js';

/**
 * Resolves :workspaceId from the path against the caller's membership.
 * Non-members get 404 (not 403) so workspace existence is not disclosed.
 * Sets req.tenant = { userId, workspaceId, role }.
 */
export function requireWorkspace(prisma) {
  return async (req, _res, next) => {
    const { workspaceId } = req.params;
    if (!uuid.safeParse(workspaceId).success) return next(notFound('Workspace'));
    const member = await withUser(req.auth.userId, (tx) =>
      tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: req.auth.userId } },
        select: { role: true },
      }), { prisma });
    if (!member) return next(notFound('Workspace'));
    req.tenant = { userId: req.auth.userId, workspaceId, role: member.role };
    next();
  };
}

/**
 * Resolves :businessId within the already-resolved workspace. Deleted or foreign
 * businesses are 404, and so are those this person may not open. Narrows req.tenant with
 * businessId, which also narrows RLS, and with the role and areas that count in this business.
 */
export function requireBusiness(prisma) {
  return async (req, _res, next) => {
    const { businessId } = req.params;
    if (!uuid.safeParse(businessId).success) return next(notFound('Business'));
    const tenant = { ...req.tenant, businessId };
    const access = await withTenant(tenant, async (tx) =>
      await tx.business.findFirst({ where: { id: businessId, deletedAt: null }, select: { id: true } }) && loadAccess(tx, tenant),
      { prisma });
    if (!access) return next(notFound('Business'));
    req.tenant = { ...tenant, role: access.role, areas: access.areas };
    next();
  };
}

/** @param {import('@nexora/security').Action} action */
export function requirePermission(action) {
  return (req, _res, next) => {
    if (!allowed(req.tenant, action)) return next(forbidden());
    next();
  };
}
