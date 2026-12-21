import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { CATEGORIES, KINDS, addEntry, amountField, entriesFromCsv, entryFields, entryPatch, financeReport, importEntries, setBudget, updateEntry } from '@nexora/finance';
import { parse } from '../../lib/validate.js';
import { paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const listQuery = paginationQuery.extend({ month: month.optional(), kind: z.enum(KINDS).optional(), q: z.string().trim().max(100).optional() });
const importSchema = z.strictObject({ csv: z.string().min(1).max(900_000), dateOrder: z.enum(['dmy', 'mdy']).nullable().default(null) });
const show = ({ importKey, ...e }) => ({ ...e, date: e.date.toISOString().slice(0, 10), amount: Number(e.amount), imported: Boolean(importKey) });

/** Income and expenses as the owner records them. Nothing here can pay or move money. */
export function financeRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const db = (req, fn, extra) => withTenant(req.tenant, fn, { prisma, ...extra });
  const id = (req) => parse(uuid, req.params.id);
  // Amounts and descriptions stay out of the audit log.
  const log = (tx, req, action, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'finance', targetId, metadata });

  r.get('/report', requirePermission('finance.read'), async (req, res) => { res.json({ data: { ...await db(req, (tx) => financeReport(tx, req.tenant)), allCategories: CATEGORIES } }); });

  r.get('/entries', requirePermission('finance.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const from = q.month && new Date(`${q.month}-01T00:00:00Z`);
    const rows = await db(req, (tx) => tx.financeEntry.findMany({ where: {
      businessId: req.tenant.businessId, kind: q.kind, ...(q.q ? { description: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(from ? { date: { gte: from, lt: new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1)) } } : {}),
    }, ...pageArgs(q), orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] }));
    const page = toPage(rows, q.limit);
    res.json({ ...page, data: page.data.map(show) });
  });
  r.post('/entries', requirePermission('finance.write'), async (req, res) => {
    const body = parse(entryFields, req.body);
    const e = await db(req, async (tx) => { const x = await addEntry(tx, req.tenant, body); await log(tx, req, 'finance.entry_added', x.id); return x; });
    res.status(201).json({ data: show(e) });
  });
  r.post('/import', requirePermission('finance.write'), async (req, res) => {
    const { csv, dateOrder } = parse(importSchema, req.body);
    const rows = entriesFromCsv(csv, dateOrder);
    const { added, skipped } = await db(req, async (tx) => { const x = await importEntries(tx, req.tenant, rows); await log(tx, req, 'finance.imported', undefined, { added: x.added, skipped: x.skipped.length }); return x; }, { timeout: 30_000 });
    res.status(201).json({ data: { added, skippedCount: skipped.length, skipped: skipped.slice(0, 50) } });
  });
  r.patch('/entries/:id', requirePermission('finance.write'), async (req, res) => {
    const body = parse(entryPatch, req.body);
    const { entry, same } = await db(req, async (tx) => { const x = await updateEntry(tx, req.tenant, id(req), body); await log(tx, req, 'finance.entry_changed', x.entry.id, { fields: Object.keys(body), alsoChanged: x.same }); return x; });
    res.json({ data: { ...show(entry), alsoChanged: same } });
  });
  r.delete('/entries/:id', requirePermission('finance.write'), async (req, res) => {
    await db(req, async (tx) => {
      const { count } = await tx.financeEntry.deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound('Entry');
      await log(tx, req, 'finance.entry_deleted', req.params.id);
    });
    res.status(204).end();
  });

  r.put('/budgets', requirePermission('finance.write'), async (req, res) => {
    const body = parse(z.strictObject({ category: z.enum(CATEGORIES.expense), monthlyLimit: amountField.nullable() }), req.body);
    await db(req, async (tx) => { await setBudget(tx, req.tenant, body.category, body.monthlyLimit); await log(tx, req, 'finance.budget_changed', undefined, { category: body.category }); });
    res.json({ data: body });
  });
  /** Whether monthly totals may reach AI services outside this PC. */
  r.put('/sharing', requirePermission('finance.share'), async (req, res) => {
    const { shared } = parse(z.strictObject({ shared: z.boolean() }), req.body);
    await db(req, async (tx) => {
      const { count } = await tx.businessProfile.updateMany({ where: { businessId: req.tenant.businessId }, data: { financeShared: shared } });
      if (!count) throw notFound('Business profile');
      await log(tx, req, 'finance.sharing_changed', undefined, { shared });
    });
    res.json({ data: { shared } });
  });
  return r;
}
