import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { paginationQuery, uuid } from '../../lib/schemas.js';
import { namesOf } from '../../lib/names.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const listQuery = paginationQuery.extend({
  businessId: uuid.optional(),
  actorType: z.enum(['user', 'agent', 'system']).optional(), actorId: uuid.optional(),
  /** The part of an action before the dot, e.g. "approval" for "approval.executed" */
  group: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
});

/** Read only: nothing in the app can change or delete an entry. Works for a workspace and, below a business, for that one only. */
export function auditRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  r.get('/', requirePermission('audit.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const t = req.tenant;
    const businessId = t.businessId ?? q.businessId;
    const page = await withTenant(t, async (tx) => {
      const p = toPage(await tx.auditLog.findMany({ where: {
        workspaceId: t.workspaceId, ...(businessId ? { businessId } : {}), ...(q.actorType ? { actorType: q.actorType } : {}), ...(q.actorId ? { actorId: q.actorId } : {}),
        ...(q.group ? { action: { startsWith: `${q.group}.` } } : {}),
        ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
      }, ...pageArgs(q) }), q.limit);
      const names = await namesOf(tx, p.data.flatMap((a) => [a.actorType === 'user' ? a.actorId : null, a.targetType === 'user' ? a.targetId : null]));
      const businesses = new Map((await tx.business.findMany({ where: { id: { in: [...new Set(p.data.map((a) => a.businessId).filter(Boolean))] } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      return { ...p, data: p.data.map((a) => ({ ...a, actorName: names.get(a.actorId) ?? null, targetName: names.get(a.targetId) ?? null, businessName: businesses.get(a.businessId) ?? null })) };
    }, { prisma });
    res.json(page);
  });
  return r;
}
