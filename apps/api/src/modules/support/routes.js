import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { requestByPerson } from '@nexora/agents';
import { TICKET_STATUS, addMessage, composeReply, confirmTicket, createTicket, findTicket, messageText, startAnswer, stopAnswer, ticketFields, ticketPatch, updateTicket } from '@nexora/operations';
import { parse } from '../../lib/validate.js';
import { paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const listQuery = paginationQuery.extend({ status: z.enum(TICKET_STATUS).optional() });
const versionSchema = z.strictObject({ version: z.number().int().min(1) });
const summary = { id: true, subject: true, customerName: true, email: true, status: true, category: true, priority: true, stage: true, createdAt: true, updatedAt: true };

/** Customer tickets. An answer leaves NEXORA only after an approval. */
export function supportRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const db = (req, fn) => withTenant(req.tenant, fn, { prisma });
  const id = (req) => parse(uuid, req.params.id);
  // Who wrote and what stays out of the audit log, which outlives a deleted ticket.
  const log = (tx, req, action, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'ticket', targetId, metadata });
  const full = async (tx, req, ticketId) => ({
    ...await findTicket(tx, req.tenant, ticketId),
    messages: await tx.ticketMessage.findMany({ where: { ticketId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, kind: true, text: true, createdAt: true } }),
    outbound: await tx.outboundAction.findMany({ where: { ticketId }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, status: true, error: true, updatedAt: true } }),
  });

  r.get('/', requirePermission('ticket.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    res.json(toPage(await db(req, (tx) => tx.ticket.findMany({ where: { businessId: req.tenant.businessId, status: q.status }, select: summary, ...pageArgs(q) })), q.limit));
  });
  r.post('/', requirePermission('ticket.write'), async (req, res) => {
    const body = parse(ticketFields, req.body);
    const data = await db(req, async (tx) => { const t = await createTicket(tx, req.tenant, body); await log(tx, req, 'ticket.created', t.id); return full(tx, req, t.id); });
    res.status(201).json({ data });
  });
  r.get('/:id', requirePermission('ticket.read'), async (req, res) => { res.json({ data: await db(req, (tx) => full(tx, req, id(req))) }); });
  r.patch('/:id', requirePermission('ticket.write'), async (req, res) => {
    const body = parse(ticketPatch, req.body);
    const data = await db(req, async (tx) => { await updateTicket(tx, req.tenant, id(req), body); await log(tx, req, 'ticket.changed', req.params.id, { fields: Object.keys(body).filter((k) => k !== 'version') }); return full(tx, req, req.params.id); });
    res.json({ data });
  });
  r.post('/:id/messages', requirePermission('ticket.write'), async (req, res) => {
    const body = parse(z.strictObject({ kind: z.enum(['in', 'out', 'note']), text: messageText }), req.body);
    const data = await db(req, async (tx) => { await addMessage(tx, req.tenant, id(req), body); await log(tx, req, 'ticket.message_added', req.params.id, { kind: body.kind }); return full(tx, req, req.params.id); });
    res.status(201).json({ data });
  });
  /** The AI on this PC writes a draft in the background. */
  r.post('/:id/answer', requirePermission('ticket.write'), async (req, res) => {
    const data = await db(req, async (tx) => { await startAnswer(tx, req.tenant, id(req)); return full(tx, req, req.params.id); });
    res.status(202).json({ data });
  });
  r.delete('/:id/answer', requirePermission('ticket.write'), async (req, res) => {
    await db(req, async (tx) => { await findTicket(tx, req.tenant, id(req)); await stopAnswer(tx, req.tenant, req.params.id); });
    res.status(204).end();
  });
  r.post('/:id/confirm-claims', requirePermission('ticket.write'), async (req, res) => {
    const { version } = parse(versionSchema, req.body);
    const data = await db(req, async (tx) => { const claims = await confirmTicket(tx, req.tenant, id(req), version); await log(tx, req, 'ticket.claims_confirmed', req.params.id, { claims: claims.length }); return full(tx, req, req.params.id); });
    res.json({ data });
  });
  /** Asks an owner or admin to approve exactly this answer. */
  r.post('/:id/reply', requirePermission('ticket.write'), async (req, res) => {
    const { version } = parse(versionSchema, req.body);
    const approval = await db(req, async (tx) => {
      const a = await requestByPerson(tx, req.tenant, { agentKey: 'support', tool: 'support.reply', args: await composeReply(tx, req.tenant, id(req), version) });
      await log(tx, req, 'support.reply_requested', req.params.id, { approvalId: a.id });
      return a;
    });
    res.status(201).json({ data: { approvalId: approval.id } });
  });
  r.delete('/:id', requirePermission('ticket.delete'), async (req, res) => {
    await db(req, async (tx) => { await findTicket(tx, req.tenant, id(req)); await tx.ticket.deleteMany({ where: { id: req.params.id } }); await log(tx, req, 'ticket.deleted', req.params.id); });
    res.status(204).end();
  });
  return r;
}
