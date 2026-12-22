import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { loadAccessMap } from '@nexora/security';
import { TOOLS, decideApproval, getAgent } from '@nexora/agents';
import { parse } from '../../lib/validate.js';
import { idParam, paginationQuery } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { namesOf } from '../../lib/names.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { visibleApprovals } from '../../lib/visibility.js';
import { requirePermission } from '../../middleware/tenant.js';

const decisionSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(1000).default(''),
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
const listQuery = paginationQuery.extend({
  status: z.enum(['pending', 'executed', 'rejected', 'expired']).optional(),
  /** past: everything that no longer waits */
  view: z.enum(['past']).optional(),
  agentKey: z.string().max(50).optional(), automatic: z.enum(['true', 'false']).optional(),
});

/** Nothing marks a request at the moment it runs out, so the date counts as well as the status. */
function byStatus(q, now) {
  const over = { status: 'pending', expiresAt: { lte: now } };
  if (q.status === 'pending') return { status: 'pending', expiresAt: { gt: now } };
  if (q.status === 'expired') return { OR: [{ status: 'expired' }, over] };
  if (q.status) return { status: q.status };
  return q.view === 'past' ? { OR: [{ status: { not: 'pending' } }, over] } : {};
}

/** What became of approved emails, contacts, pull requests and videos. They are sent by the worker after the decision. */
async function outcomes(tx, rows) {
  const ids = (key) => rows.flatMap((a) => a.executionResult?.[key] ?? []);
  const sent = ids('outboundIds').length ? await tx.outboundAction.findMany({ where: { id: { in: ids('outboundIds') } }, select: { id: true, status: true, error: true } }) : [];
  const pubs = ids('publicationId').length ? await tx.projectPublication.findMany({ where: { id: { in: ids('publicationId') } }, select: { id: true, status: true, error: true, url: true } }) : [];
  const posts = ids('postId').length ? await tx.videoPost.findMany({ where: { id: { in: ids('postId') } }, select: { id: true, status: true, error: true, url: true } }) : [];
  const byId = new Map([...sent, ...pubs, ...posts].map((x) => [x.id, x]));
  return (a) => {
    const mine = [a.executionResult?.outboundIds ?? [], a.executionResult?.publicationId ?? [], a.executionResult?.postId ?? []].flat();
    if (!mine.length) return null;
    const found = mine.map((id) => byId.get(id)).filter(Boolean);
    const count = (...s) => found.filter((x) => s.includes(x.status)).length;
    return { total: mine.length, done: count('done'), waiting: count('waiting', 'sending'), failed: count('failed'), unclear: count('unknown'), deleted: mine.length - found.length,
      errors: [...new Set(found.map((x) => x.error).filter(Boolean))].slice(0, 5), url: found.find((x) => x.url)?.url ?? null };
  };
}

/** Everything a person needs in order to decide, written by code. */
async function explain(tx, rows) {
  const names = await namesOf(tx, rows.flatMap((a) => [a.requestedById, a.decidedById]));
  const outcome = await outcomes(tx, rows);
  const now = new Date();
  return rows.map((a) => {
    const def = Object.hasOwn(TOOLS, a.tool) ? TOOLS[a.tool] : null;
    const args = def?.args.safeParse(a.args);
    return { ...a, status: a.status === 'pending' && a.expiresAt <= now ? 'expired' : a.status, agentName: getAgent(a.agentKey)?.name ?? a.agentKey,
      requestedBy: names.get(a.requestedById) ?? null, decidedBy: names.get(a.decidedById) ?? null,
      destination: args?.success ? def.target?.(args.data) ?? null : null, effect: def?.effect ?? null, outcome: outcome(a) };
  });
}

/** `business` holds the requests of one business; `workspace` lists those of every business the person may see. */
export function approvalRoutes({ prisma }) {
  const opts = { prisma };
  const filters = (q) => ({ ...(q.agentKey ? { agentKey: q.agentKey } : {}), ...(q.automatic ? { ruleId: q.automatic === 'true' ? { not: null } : null } : {}) });

  const business = Router({ mergeParams: true });
  business.get('/', requirePermission('approval.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const page = await withTenant(req.tenant, async (tx) => {
      const p = toPage(await tx.approval.findMany({ where: { AND: [{ businessId: req.tenant.businessId, ...filters(q) }, visibleApprovals(req.tenant), byStatus(q, new Date())] }, ...pageArgs(q) }), q.limit);
      return { ...p, data: await explain(tx, p.data) };
    }, opts);
    res.json(page);
  });
  business.post('/:approvalId/decision', requirePermission('approval.decide'), async (req, res) => {
    const { approvalId } = parse(idParam('approvalId'), { approvalId: req.params.approvalId });
    const body = parse(decisionSchema, req.body);
    const row = await decideApproval({ prisma, tenant: req.tenant, approvalId, decision: body.decision, reason: body.reason, seenHash: body.payloadHash,
      audit: (tx, e) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, ...e }) });
    res.json({ data: row });
  });

  const workspace = Router({ mergeParams: true });
  workspace.get('/', requirePermission('approval.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const page = await withTenant(req.tenant, async (tx) => {
      const access = await loadAccessMap(tx, req.tenant);
      const businesses = await tx.business.findMany({ where: { workspaceId: req.tenant.workspaceId, deletedAt: null, ...access.where }, select: { id: true, name: true } });
      const mine = businesses.map((b) => ({ ...b, access: access.of(b.id) })).filter((b) => b.access);
      if (!mine.length) return { data: [], nextCursor: null }; // Prisma ignores an empty OR inside AND, which would show everything
      const p = toPage(await tx.approval.findMany({ where: { AND: [
        { workspaceId: req.tenant.workspaceId, ...filters(q) }, { OR: mine.map((b) => ({ businessId: b.id, ...visibleApprovals(b.access) })) }, byStatus(q, new Date())] }, ...pageArgs(q) }), q.limit);
      const byId = new Map(mine.map((b) => [b.id, b.name]));
      return { ...p, data: (await explain(tx, p.data)).map((a) => ({ ...a, businessName: byId.get(a.businessId) })) };
    }, opts);
    res.json(page);
  });
  return { business, workspace };
}
