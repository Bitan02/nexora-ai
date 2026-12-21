import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { activateProcedure, createProcedure, findProcedure, procedureFields, removeProcedure, updateProcedure, workload } from '@nexora/operations';
import { parse } from '../../lib/validate.js';
import { paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const source = z.enum(['person', 'claude']).default('person');
const version = z.number().int().min(1);
const createSchema = z.strictObject({ ...procedureFields, source });
const patchSchema = z.strictObject({ title: procedureFields.title.optional(), purpose: z.string().trim().max(400).optional(), steps: procedureFields.steps.optional(), version, source });

/** What is stuck, and how things are done. */
export function operationsRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const db = (req, fn) => withTenant(req.tenant, fn, { prisma });
  const id = (req) => parse(uuid, req.params.id);
  const log = (tx, req, action, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'procedure', targetId, metadata });

  r.get('/workload', requirePermission('procedure.read'), async (req, res) => { res.json({ data: await db(req, (tx) => workload(tx, req.tenant)) }); });
  r.get('/procedures', requirePermission('procedure.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    res.json(toPage(await db(req, (tx) => tx.procedure.findMany({ where: { businessId: req.tenant.businessId }, ...pageArgs(q) })), q.limit));
  });
  r.post('/procedures', requirePermission('procedure.write'), async (req, res) => {
    const { source: origin, ...body } = parse(createSchema, req.body);
    const data = await db(req, async (tx) => { const p = await createProcedure(tx, req.tenant, body, origin); await log(tx, req, 'procedure.created', p.id, { source: origin }); return p; });
    res.status(201).json({ data });
  });
  r.get('/procedures/:id', requirePermission('procedure.read'), async (req, res) => { res.json({ data: await db(req, (tx) => findProcedure(tx, req.tenant, id(req))) }); });
  r.patch('/procedures/:id', requirePermission('procedure.write'), async (req, res) => {
    const { source: origin, ...body } = parse(patchSchema, req.body);
    const data = await db(req, async (tx) => { const p = await updateProcedure(tx, req.tenant, id(req), body, origin); await log(tx, req, 'procedure.changed', p.id, { source: origin }); return p; });
    res.json({ data });
  });
  r.post('/procedures/:id/activate', requirePermission('procedure.write'), async (req, res) => {
    const body = parse(z.strictObject({ version }), req.body);
    const data = await db(req, async (tx) => { const p = await activateProcedure(tx, req.tenant, id(req), body.version); await log(tx, req, 'procedure.activated', p.id); return p; });
    res.json({ data });
  });
  r.delete('/procedures/:id', requirePermission('procedure.delete'), async (req, res) => {
    await db(req, async (tx) => { await removeProcedure(tx, req.tenant, id(req)); await log(tx, req, 'procedure.deleted', req.params.id); });
    res.status(204).end();
  });
  return r;
}
