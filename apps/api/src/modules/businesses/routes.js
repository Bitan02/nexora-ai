import { Router } from 'express';
import { parse } from '../../lib/validate.js';
import { paginationQuery } from '../../lib/schemas.js';
import { reqMeta } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/tenant.js';
import { createBusinessSchema, updateBusinessSchema } from './schemas.js';

/** `list` mounts at /workspaces/:wid/businesses, `scoped` at .../businesses/:businessId */
export function businessRoutes({ businessService, idempotency }) {
  const list = Router({ mergeParams: true });
  list.get('/', requirePermission('business.read'), async (req, res) => {
    res.json(await businessService.list(req.tenant, parse(paginationQuery, req.query)));
  });
  list.post('/', requirePermission('business.create'), idempotency, async (req, res) => {
    const body = parse(createBusinessSchema, req.body);
    res.status(201).json({ data: await businessService.create(req.tenant, body, reqMeta(req)) });
  });

  const scoped = Router({ mergeParams: true });
  scoped.get('/', requirePermission('business.read'), async (req, res) => {
    res.json({ data: await businessService.get(req.tenant) });
  });
  scoped.patch('/', requirePermission('business.update'), async (req, res) => {
    const body = parse(updateBusinessSchema, req.body);
    res.json({ data: await businessService.update(req.tenant, body, reqMeta(req)) });
  });
  scoped.delete('/', requirePermission('business.delete'), async (req, res) => {
    await businessService.remove(req.tenant, reqMeta(req));
    res.status(204).end();
  });
  return { list, scoped };
}
