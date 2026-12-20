import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const fields = {
  title: text(200),
  description: z.string().trim().max(4000),
  status: z.enum(['proposed', 'active', 'achieved', 'abandoned']),
  priority: z.number().int().min(1).max(5),
  targetDate: z.coerce.date().nullable(),
};
const createSchema = z.object(fields).partial().required({ title: true });
const updateSchema = z.object(fields).partial();

/** Mounted at /workspaces/:wid/businesses/:businessId/objectives. Small enough to keep service inline. */
export function objectiveRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };

  r.get('/', requirePermission('objective.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.businessObjective.findMany({ where: { businessId: req.tenant.businessId }, ...pageArgs(q) }), opts);
    res.json(toPage(rows, q.limit));
  });

  r.post('/', requirePermission('objective.write'), async (req, res) => {
    const body = parse(createSchema, req.body);
    const t = req.tenant;
    const row = await withTenant(t, async (tx) => {
      const o = await tx.businessObjective.create({
        data: { ...body, workspaceId: t.workspaceId, businessId: t.businessId, createdById: t.userId } });
      await audit(tx, { ...reqMeta(req), workspaceId: t.workspaceId, businessId: t.businessId,
        action: 'objective.created', targetType: 'objective', targetId: o.id });
      return o;
    }, opts);
    res.status(201).json({ data: row });
  });

  r.patch('/:objectiveId', requirePermission('objective.write'), async (req, res) => {
    const { objectiveId } = parse(idParam('objectiveId'), { objectiveId: req.params.objectiveId });
    const body = parse(updateSchema, req.body);
    const t = req.tenant;
    const row = await withTenant(t, async (tx) => {
      // Filtered by business here and by RLS; updateMany returns 0 for foreign ids instead of throwing.
      const { count } = await tx.businessObjective.updateMany({ where: { id: objectiveId, businessId: t.businessId }, data: body });
      if (count === 0) throw notFound('Objective');
      await audit(tx, { ...reqMeta(req), workspaceId: t.workspaceId, businessId: t.businessId,
        action: 'objective.updated', targetType: 'objective', targetId: objectiveId, metadata: { fields: Object.keys(body) } });
      return tx.businessObjective.findUnique({ where: { id: objectiveId } });
    }, opts);
    res.json({ data: row });
  });

  return r;
}
