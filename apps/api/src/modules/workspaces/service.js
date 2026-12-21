import { randomUUID } from 'node:crypto';
import { AppError, conflict, notFound, forbidden } from '@nexora/shared';
import { withTenant, withUser } from '@nexora/database';
import { can, canManageRole } from '@nexora/security';
import { audit } from '../../lib/audit.js';
import { slugify, randomSuffix } from '../../lib/slug.js';

const memberSelect = {
  id: true, role: true, createdAt: true,
  user: { select: { id: true, email: true, name: true } },
};

const accessSelect = { ...memberSelect, allBusinesses: true, access: { select: { businessId: true, role: true, areas: true } } };
/** Only what differs, so the log says what really changed. */
const describeAccess = (m) => ({ allBusinesses: m.allBusinesses, businesses: Object.fromEntries(m.access.map((a) => [a.businessId, [a.role, ...a.areas].join(' ')])) });

/** @param {{ prisma: import('@prisma/client').PrismaClient }} deps */
export function createWorkspaceService({ prisma }) {
  const opts = { prisma };

  /** Count owners in the current tenant. */
  const ownerCount = (tx, workspaceId) => tx.workspaceMember.count({ where: { workspaceId, role: 'owner' } });

  return {
    /** @param {string} userId */
    listForUser(userId) {
      return withUser(userId, async (tx) => {
        const rows = await tx.workspaceMember.findMany({
          where: { userId },
          select: { role: true, workspace: true },
          orderBy: { createdAt: 'asc' },
        });
        return rows.map((r) => ({ ...r.workspace, role: r.role }));
      }, opts);
    },

    /** @param {string} userId @param {{name: string}} input @param {any} meta */
    create(userId, input, meta) {
      const workspaceId = randomUUID();
      return withTenant({ workspaceId, userId }, async (tx) => {
        const ws = await tx.workspace.create({
          data: { id: workspaceId, name: input.name, slug: `${slugify(input.name)}-${randomSuffix()}` },
        });
        await tx.workspaceMember.create({ data: { workspaceId, userId, role: 'owner' } });
        await audit(tx, { ...meta, workspaceId, action: 'workspace.created', targetType: 'workspace', targetId: ws.id });
        return { ...ws, role: 'owner' };
      }, opts);
    },

    /** @param {import('@nexora/database').TenantContext} t */
    async get(t) {
      const ws = await withTenant(t, (tx) => tx.workspace.findUnique({ where: { id: t.workspaceId } }), opts);
      if (!ws) throw notFound('Workspace');
      return { ...ws, role: t.role };
    },

    update(t, input, meta) {
      return withTenant(t, async (tx) => {
        const ws = await tx.workspace.update({ where: { id: t.workspaceId }, data: { name: input.name } });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, action: 'workspace.updated',
          targetType: 'workspace', targetId: ws.id, metadata: { name: input.name } });
        return ws;
      }, opts);
    },

    listMembers(t) {
      return withTenant(t, (tx) => tx.workspaceMember.findMany({ where: { workspaceId: t.workspaceId }, select: can(t.role, 'member.set_access') ? accessSelect : memberSelect, orderBy: { createdAt: 'asc' } }), opts);
    },

    /** Add an existing user by email. Invitations by email delivery come with the notifications phase. */
    addMember(t, input, meta) {
      if (!canManageRole(t.role, input.role)) throw forbidden('You cannot grant a role at or above your own');
      return withTenant(t, async (tx) => {
        const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() }, select: { id: true } });
        if (!user) throw new AppError('not_found', 'No user with that email. They must register first.');
        const exists = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: t.workspaceId, userId: user.id } } });
        if (exists) throw new AppError('conflict', 'User is already a member');
        const m = await tx.workspaceMember.create({
          data: { workspaceId: t.workspaceId, userId: user.id, role: input.role, allBusinesses: input.allBusinesses }, select: memberSelect });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, action: 'member.added', targetType: 'user',
          targetId: user.id, metadata: { role: input.role, allBusinesses: input.allBusinesses } });
        return m;
      }, opts);
    },

    changeRole(t, userId, role, meta) {
      return withTenant(t, async (tx) => {
        const m = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: t.workspaceId, userId } } });
        if (!m) throw notFound('Member');
        if (m.role === 'owner' && role !== 'owner' && (await ownerCount(tx, t.workspaceId)) <= 1) {
          throw new AppError('conflict', 'A workspace must keep at least one owner');
        }
        const updated = await tx.workspaceMember.update({ where: { id: m.id }, data: { role }, select: memberSelect });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, action: 'member.role_changed', targetType: 'user',
          targetId: userId, metadata: { from: m.role, to: role } });
        return updated;
      }, opts);
    },

    setAccess(t, userId, { allBusinesses, businesses }, meta) {
      return withTenant(t, async (tx) => {
        const m = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: t.workspaceId, userId } }, select: accessSelect });
        if (!m) throw notFound('Member');
        if (can(m.role, 'member.set_access')) throw conflict('Owners and admins always have access to every business. Change their role first.');
        // An admin of one business stands above members, so only an owner makes, changes or removes one.
        if (!canManageRole(t.role, 'admin') && [...businesses, ...m.access].some((a) => a.role === 'admin')) throw forbidden('Only an owner can decide about admins of a business');
        const ids = businesses.map((b) => b.businessId);
        if (new Set(ids).size !== ids.length) throw new AppError('validation_error', 'A business is there twice');
        if (await tx.business.count({ where: { id: { in: ids }, workspaceId: t.workspaceId, deletedAt: null } }) !== ids.length) throw notFound('Business');
        const ref = { workspaceId: t.workspaceId, userId };
        await tx.businessAccess.deleteMany({ where: ref });
        await tx.businessAccess.createMany({ data: businesses.map((b) => ({ ...ref, ...b, areas: b.role === 'none' ? [] : [...new Set(b.areas)] })) });
        const updated = await tx.workspaceMember.update({ where: { id: m.id }, data: { allBusinesses }, select: accessSelect });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, action: 'member.access_changed', targetType: 'user', targetId: userId,
          metadata: { from: describeAccess(m), to: describeAccess(updated) } });
        return updated;
      }, opts);
    },

    removeMember(t, userId, meta) {
      return withTenant(t, async (tx) => {
        const m = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: t.workspaceId, userId } } });
        if (!m) throw notFound('Member');
        const self = userId === t.userId;
        if (!self && !canManageRole(t.role, m.role)) throw forbidden('You cannot remove a member at or above your role');
        if (m.role === 'owner' && (await ownerCount(tx, t.workspaceId)) <= 1) {
          throw new AppError('conflict', 'A workspace must keep at least one owner');
        }
        await tx.workspaceMember.delete({ where: { id: m.id } });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, action: 'member.removed', targetType: 'user', targetId: userId });
      }, opts);
    },
  };
}
