import { Router } from 'express';
import { z } from 'zod';
import { conflict } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { requestByPerson } from '@nexora/agents';
import { createHubSpot, openIntegration } from '@nexora/integrations';
import { LEAD_LIMITS, OUTREACH, STAGES, asLead, composeContacts, composeEmails, createLead, findContent, findLead, importLeads, leadFields, leadPatch, leadsFromCsv, note, pipeline, updateLead } from '@nexora/crm';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';
import { viaService } from '../integrations/routes.js';

const listQuery = paginationQuery.extend({ stage: z.enum(STAGES).optional(), q: z.string().trim().max(100).optional() });
const ids = z.array(uuid).min(1).max(OUTREACH.perRequest);
const previewSchema = z.strictObject({ contentId: uuid, leadIds: ids });
const emailsSchema = previewSchema.extend({ version: z.number().int().min(1) });
const show = (l) => ({ ...l, value: l.value === null ? null : Number(l.value) });

/** Leads, and the two things that can leave NEXORA from here: emails and HubSpot contacts. Both only create a request. */
export function salesRoutes({ prisma, vault, fetch }) {
  const r = Router({ mergeParams: true });
  const db = (req, fn, extra) => withTenant(req.tenant, fn, { prisma, ...extra });
  const id = (req) => parse(uuid, req.params.id);
  // Names and addresses stay out of the audit log, which outlives a deleted lead.
  const log = (tx, req, action, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'lead', targetId, metadata });

  r.get('/pipeline', requirePermission('lead.read'), async (req, res) => { res.json({ data: await db(req, (tx) => pipeline(tx, req.tenant)) }); });

  r.get('/leads', requirePermission('lead.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const has = { contains: q.q, mode: 'insensitive' };
    const rows = await db(req, (tx) => tx.lead.findMany({ where: { businessId: req.tenant.businessId, stage: q.stage, ...(q.q ? { OR: [{ name: has }, { company: has }, { email: has }] } : {}) }, ...pageArgs(q) }));
    const page = toPage(rows, q.limit);
    res.json({ ...page, data: page.data.map(show) });
  });
  r.post('/leads', requirePermission('lead.write'), async (req, res) => {
    const body = parse(leadFields, req.body);
    const lead = await db(req, async (tx) => { const l = await createLead(tx, req.tenant, body); await log(tx, req, 'lead.created', l.id); return l; });
    res.status(201).json({ data: show(lead) });
  });

  const add = async (req, res, rows, source, extra = {}) => {
    const { added, skipped } = await db(req, async (tx) => {
      const x = await importLeads(tx, req.tenant, rows, source);
      await log(tx, req, 'lead.imported', undefined, { source, added: x.added, skipped: x.skipped.length });
      return x;
    }, { timeout: 30_000 });
    res.status(201).json({ data: { added, skippedCount: skipped.length, skipped: skipped.slice(0, 50), ...extra } });
  };
  r.post('/leads/import', requirePermission('lead.write'), async (req, res) => {
    const { csv } = parse(z.strictObject({ csv: z.string().min(1).max(900_000) }), req.body);
    await add(req, res, leadsFromCsv(csv), 'CSV file');
  });
  r.post('/leads/import-hubspot', requirePermission('lead.write'), async (req, res) => {
    const { secret } = await db(req, (tx) => openIntegration(tx, req.tenant, vault, 'hubspot'));
    const { contacts, more } = await viaService(createHubSpot(secret, { fetch }).contacts(LEAD_LIMITS.import));
    await add(req, res, contacts.map((c) => ({ hubspotId: c.hubspotId, ...asLead({ first: c.firstname ?? '', last: c.lastname ?? '', email: c.email ?? '', company: c.company ?? '', phone: c.phone ?? '' }) })), 'HubSpot', { more });
  });

  r.get('/leads/:id', requirePermission('lead.read'), async (req, res) => {
    const data = await db(req, async (tx) => ({
      ...show(await findLead(tx, req.tenant, id(req))),
      activities: await tx.leadActivity.findMany({ where: { leadId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, kind: true, text: true, createdAt: true } }),
      outbound: await tx.outboundAction.findMany({ where: { leadId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, kind: true, payload: true, status: true, error: true, createdAt: true, updatedAt: true } }),
    }));
    res.json({ data });
  });
  r.patch('/leads/:id', requirePermission('lead.write'), async (req, res) => {
    const body = parse(leadPatch, req.body);
    const lead = await db(req, async (tx) => { const l = await updateLead(tx, req.tenant, id(req), body); await log(tx, req, 'lead.changed', l.id, { fields: Object.keys(body) }); return l; });
    res.json({ data: show(lead) });
  });
  r.post('/leads/:id/notes', requirePermission('lead.write'), async (req, res) => {
    const body = parse(z.strictObject({ text: text(4000) }), req.body);
    await db(req, async (tx) => { await findLead(tx, req.tenant, id(req)); await note(tx, req.tenant, req.params.id, 'note', body.text); });
    res.status(201).json({ data: { id: req.params.id } });
  });
  r.delete('/leads/:id', requirePermission('lead.delete'), async (req, res) => {
    await db(req, async (tx) => { await findLead(tx, req.tenant, id(req)); await tx.lead.deleteMany({ where: { id: req.params.id } }); await log(tx, req, 'lead.deleted', req.params.id); });
    res.status(204).end();
  });

  const compose = async (tx, req, { contentId, leadIds }) => {
    const item = await findContent(tx, req.tenant, contentId);
    return { version: item.version, args: await composeEmails(tx, req.tenant, item, leadIds) };
  };
  /** Exactly what would be sent, one email per lead. */
  r.post('/emails/preview', requirePermission('lead.write'), async (req, res) => {
    const body = parse(previewSchema, req.body);
    const { version, args } = await db(req, (tx) => compose(tx, req, body));
    res.json({ data: { ...args, version } });
  });

  /** Asks for approval. An owner or admin decides on the Approvals page; only then does anything leave. */
  const ask = async (req, res, tool, build) => {
    const approval = await db(req, async (tx) => {
      const a = await requestByPerson(tx, req.tenant, { agentKey: 'sales', tool, args: await build(tx) });
      await log(tx, req, `${tool}_requested`, undefined, { approvalId: a.id });
      return a;
    });
    res.status(201).json({ data: { approvalId: approval.id } });
  };
  r.post('/emails', requirePermission('lead.write'), async (req, res) => {
    const body = parse(emailsSchema, req.body);
    await ask(req, res, 'email.send', async (tx) => {
      const { version, args } = await compose(tx, req, body);
      if (version !== body.version) throw conflict('This text was changed in the meantime. Look at the emails again.');
      return args;
    });
  });
  r.post('/hubspot', requirePermission('lead.write'), async (req, res) => {
    const { leadIds } = parse(z.strictObject({ leadIds: ids }), req.body);
    await ask(req, res, 'hubspot.save_contacts', (tx) => composeContacts(tx, req.tenant, leadIds));
  });

  r.get('/outbound', requirePermission('lead.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await db(req, (tx) => tx.outboundAction.findMany({ where: { businessId: req.tenant.businessId, leadId: { not: null } }, select: { id: true, kind: true, status: true, error: true, createdAt: true, payload: true, lead: { select: { id: true, name: true } } }, ...pageArgs(q) }));
    const page = toPage(rows, q.limit);
    res.json({ ...page, data: page.data.map(({ payload, ...a }) => ({ ...a, subject: payload.subject ?? null })) });
  });
  return r;
}
