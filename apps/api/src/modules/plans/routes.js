import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { visiblePlans } from '../../lib/visibility.js';
import { requirePermission } from '../../middleware/tenant.js';

const createSchema = z.object({
  title: text(200),
  content: text(100_000),
  source: z.enum(['user', 'claude']).default('user'),
});
const summary = { id: true, title: true, source: true, isPrivate: true, createdAt: true, updatedAt: true };

/** Mounted at /workspaces/:wid/businesses/:businessId/plans. Plans are documents only; saving one executes nothing. */
export function planRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };
  const planId = (req) => parse(idParam('planId'), { planId: req.params.planId }).planId;

  r.get('/', requirePermission('plan.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.businessPlan.findMany({
      where: { businessId: req.tenant.businessId, ...visiblePlans(req.tenant) }, select: summary, ...pageArgs(q) }), opts);
    res.json(toPage(rows, q.limit));
  });

  r.get('/:planId', requirePermission('plan.read'), async (req, res) => {
    const id = planId(req);
    const row = await withTenant(req.tenant, (tx) => tx.businessPlan.findFirst({
      where: { id, businessId: req.tenant.businessId, ...visiblePlans(req.tenant) } }), opts);
    if (!row) throw notFound('Plan');
    res.json({ data: row });
  });

  r.post('/', requirePermission('plan.write'), async (req, res) => {
    const body = parse(createSchema, req.body);
    const t = req.tenant;
    const row = await withTenant(t, async (tx) => {
      const p = await tx.businessPlan.create({
        data: { ...body, workspaceId: t.workspaceId, businessId: t.businessId, createdById: t.userId } });
      await audit(tx, { ...reqMeta(req), workspaceId: t.workspaceId, businessId: t.businessId,
        action: 'plan.created', targetType: 'plan', targetId: p.id, metadata: { source: body.source } });
      return p;
    }, opts);
    res.status(201).json({ data: row });
  });

  r.delete('/:planId', requirePermission('plan.delete'), async (req, res) => {
    const id = planId(req);
    const t = req.tenant;
    await withTenant(t, async (tx) => {
      const { count } = await tx.businessPlan.deleteMany({ where: { id, businessId: t.businessId, ...visiblePlans(t) } });
      if (count === 0) throw notFound('Plan');
      await audit(tx, { ...reqMeta(req), workspaceId: t.workspaceId, businessId: t.businessId,
        action: 'plan.deleted', targetType: 'plan', targetId: id });
    }, opts);
    res.status(204).end();
  });

  return r;
}
