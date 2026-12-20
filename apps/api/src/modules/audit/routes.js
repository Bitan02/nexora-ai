import { Router } from 'express';
import { withTenant } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { paginationQuery } from '../../lib/schemas.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

export function auditRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  r.get('/', requirePermission('audit.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.auditLog.findMany({ where: { workspaceId: req.tenant.workspaceId }, ...pageArgs(q) }), { prisma });
    res.json(toPage(rows, q.limit));
  });
  return r;
}
