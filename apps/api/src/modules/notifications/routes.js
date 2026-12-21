import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { allowed, loadAccessMap } from '@nexora/security';
import { monthStart } from '@nexora/llm-gateway';
import { parse } from '../../lib/validate.js';
import { visibleApprovals, visibleRuns, visibleWorkflows } from '../../lib/visibility.js';
import { requirePermission } from '../../middleware/tenant.js';
import { agentName } from '../analytics/figures.js';

const KEEP = 14 * 86_400_000;
const MAX = 50;
/** Share of the monthly AI limit from which an admin is told. */
const NEARLY = 0.8;

/**
 * Notifications of one person. They are not stored but worked out from what this person may see right now, so nothing
 * has to be cleaned up when a request is decided, and nobody keeps a message about a business they lost access to.
 * `needsYou` items stay until they are dealt with; `news` counts as unread until the list was opened.
 */
export function notificationRoutes({ prisma, config }) {
  const r = Router({ mergeParams: true });

  r.get('/', requirePermission('notification.read'), async (req, res) => {
    const t = req.tenant;
    const data = await withTenant(t, async (tx) => {
      const now = new Date();
      const since = new Date(now - KEEP);
      const member = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: t.workspaceId, userId: t.userId } }, select: { notificationsSeenAt: true, createdAt: true } });
      const map = await loadAccessMap(tx, t);
      const mine = (await tx.business.findMany({ where: { workspaceId: t.workspaceId, deletedAt: null, ...map.where }, select: { id: true, name: true } }))
        .map((b) => ({ ...b, access: map.of(b.id) })).filter((b) => b.access);
      const nameOf = new Map(mine.map((b) => [b.id, b.name]));
      /** Rows of every business where this person may do something. Without one the query is skipped: an empty OR would match everything. */
      const find = async (model, may, filter, args) => {
        const where = mine.filter((b) => may(b.access)).map((b) => ({ businessId: b.id, ...filter(b.access) }));
        return where.length ? tx[model].findMany({ ...args, where: { AND: [{ workspaceId: t.workspaceId }, { OR: where }] }, take: MAX }) : [];
      };
      const can = (action) => (access) => allowed(access, action);
      const item = (row, kind, at, rest) => ({ id: `${kind}:${row.id}`, kind, at, businessId: row.businessId, businessName: nameOf.get(row.businessId), targetId: row.id, ...rest });

      const waiting = await find('approval', can('approval.decide'), (a) => ({ status: 'pending', expiresAt: { gt: now }, ...visibleApprovals(a) }), { orderBy: { createdAt: 'desc' }, select: { id: true, businessId: true, summary: true, createdAt: true } });
      const questions = await find('workflow', can('workflow.run'), (a) => ({ status: 'needs_input', ...visibleWorkflows(a) }), { orderBy: { updatedAt: 'desc' }, select: { id: true, businessId: true, title: true, updatedAt: true } });
      const broken = await find('integration', can('integration.manage'), () => ({ status: 'problem' }), { orderBy: { updatedAt: 'desc' }, select: { id: true, businessId: true, provider: true, error: true, updatedAt: true } });

      const flows = await find('workflow', can('workflow.read'), (a) => ({ status: { in: ['completed', 'failed'] }, finishedAt: { gte: since }, ...visibleWorkflows(a) }), { orderBy: { finishedAt: 'desc' }, select: { id: true, businessId: true, title: true, status: true, error: true, finishedAt: true } });
      const runs = await find('agentRun', can('agent.read'), (a) => ({ workflowId: null, createdById: t.userId, status: { in: ['completed', 'failed'] }, finishedAt: { gte: since }, ...visibleRuns(a) }), { orderBy: { finishedAt: 'desc' }, select: { id: true, businessId: true, agentKey: true, instruction: true, status: true, error: true, finishedAt: true } });
      const byRule = await find('approval', can('autonomy.manage'), () => ({ ruleId: { not: null }, createdAt: { gte: since } }), { orderBy: { createdAt: 'desc' }, select: { id: true, businessId: true, agentKey: true, summary: true, createdAt: true } });
      const unsent = await find('outboundAction', can('approval.decide'), (a) => ({ status: { in: ['failed', 'unknown'] }, updatedAt: { gte: since }, kind: { in: [...(a.areas.includes('sales') ? ['email', 'hubspot'] : []), ...(a.areas.includes('support') ? ['reply'] : [])] } }), { orderBy: { updatedAt: 'desc' }, select: { id: true, businessId: true, kind: true, status: true, error: true, updatedAt: true } });
      const videos = await find('video', can('video.read'), () => ({ createdById: t.userId, stage: 'idle', OR: [{ renderedVersion: { not: null } }, { error: { not: null } }], updatedAt: { gte: since } }), { orderBy: { updatedAt: 'desc' }, select: { id: true, businessId: true, title: true, error: true, updatedAt: true } });

      const admins = mine.filter((b) => allowed(b.access, 'ai.budget.update')).map((b) => b.id);
      const spent = admins.length ? await tx.aiUsage.groupBy({ by: ['businessId'], where: { businessId: { in: admins }, createdAt: { gte: monthStart() } }, _sum: { costUsd: true } }) : [];
      const limits = new Map((await tx.aiBudget.findMany({ where: { businessId: { in: admins } } })).map((b) => [b.businessId, Number(b.monthlyLimitUsd)]));
      const nearly = spent.map((s) => ({ id: s.businessId, businessId: s.businessId, spent: Number(s._sum.costUsd ?? 0), limit: limits.get(s.businessId) ?? config.LLM_DEFAULT_MONTHLY_BUDGET_USD })).filter((s) => s.spent >= s.limit * NEARLY);

      const needsYou = [
        ...waiting.map((a) => item(a, 'approval', a.createdAt, { title: a.summary })),
        ...questions.map((w) => item(w, 'question', w.updatedAt, { title: w.title })),
        ...broken.map((i) => item(i, 'connection', i.updatedAt, { title: i.provider, detail: i.error })),
        ...nearly.map((s) => item(s, 'budget', monthStart(), { title: `$${s.spent.toFixed(2)} of $${s.limit.toFixed(2)}`, reached: s.spent >= s.limit })),
      ].sort((a, b) => b.at - a.at);
      // Someone who just joined has not missed what happened before.
      const seen = member?.notificationsSeenAt ?? member?.createdAt ?? now;
      const news = [
        ...flows.map((w) => item(w, w.status === 'completed' ? 'workflow_done' : 'workflow_failed', w.finishedAt, { title: w.title, detail: w.error })),
        ...runs.map((a) => item(a, a.status === 'completed' ? 'run_done' : 'run_failed', a.finishedAt, { title: a.instruction.slice(0, 200), agentName: agentName(a.agentKey), detail: a.error })),
        ...byRule.map((a) => item(a, 'by_rule', a.createdAt, { title: a.summary, agentName: agentName(a.agentKey) })),
        ...unsent.map((o) => item(o, 'not_sent', o.updatedAt, { title: o.kind, unclear: o.status === 'unknown', detail: o.error })),
        ...videos.map((v) => item(v, v.error ? 'video_failed' : 'video_done', v.updatedAt, { title: v.title, detail: v.error })),
      ].sort((a, b) => b.at - a.at).slice(0, MAX).map((i) => ({ ...i, unread: i.at > seen }));
      return { asOf: now, needsYou, news, unread: news.filter((i) => i.unread).length };
    }, { prisma });
    res.json({ data });
  });

  /** `asOf` is the time of the list that was shown, so news that came in meanwhile stays unread. */
  r.post('/seen', requirePermission('notification.read'), async (req, res) => {
    const { asOf } = parse(z.strictObject({ asOf: z.iso.datetime({ offset: true }) }), req.body);
    const at = new Date(Math.min(new Date(asOf).getTime(), Date.now()));
    const { workspaceId, userId } = req.tenant;
    await withTenant(req.tenant, (tx) => tx.workspaceMember.updateMany({ where: { workspaceId, userId, OR: [{ notificationsSeenAt: null }, { notificationsSeenAt: { lt: at } }] }, data: { notificationsSeenAt: at } }), { prisma });
    res.status(204).end();
  });
  return r;
}
