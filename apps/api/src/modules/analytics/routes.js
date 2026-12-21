import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { parse } from '../../lib/validate.js';
import { visibleApprovals, visibleRuns, visibleWorkflows } from '../../lib/visibility.js';
import { requirePermission } from '../../middleware/tenant.js';
import { agentName, analytics, businessFigures } from './figures.js';

const isTimeZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return /^[A-Za-z][\w+/-]*$/.test(tz); } catch { return false; } };
const query = z.object({
  days: z.enum(['7', '30', '90']).default('30').transform(Number),
  tz: z.string().max(64).refine(isTimeZone, 'Unknown time zone').default('UTC'),
});

/** Figures of one business, for the analytics page and the overview. */
export function analyticsRoutes({ prisma }) {
  const r = Router({ mergeParams: true });

  r.get('/', requirePermission('analytics.read'), async (req, res) => {
    const q = parse(query, req.query);
    // One snapshot, so that numbers which belong together agree.
    res.json({ data: await withTenant(req.tenant, (tx) => analytics(tx, req.tenant, q), { prisma, isolationLevel: 'RepeatableRead' }) });
  });

  /** What is going on now, and the newest results. */
  r.get('/overview', requirePermission('analytics.read'), async (req, res) => {
    const t = req.tenant;
    const { businessId } = t;
    const data = await withTenant(t, async (tx) => {
      const since = new Date(Date.now() - 30 * 86_400_000);
      const flows = { businessId, ...visibleWorkflows(t) };
      const latest = { take: 6, orderBy: { updatedAt: 'desc' } };
      const activity = await tx.agentRun.findMany({ where: { AND: [{ businessId }, visibleRuns(t)] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 8,
        select: { id: true, agentKey: true, status: true, purpose: true, instruction: true, isPrivate: true, workflowId: true, createdAt: true, startedAt: true, finishedAt: true, task: { select: { title: true } }, workflow: { select: { title: true } } } });
      const reports = await tx.workflow.findMany({ where: { ...flows, status: 'completed' }, take: 6, orderBy: { finishedAt: 'desc' }, select: { id: true, title: true, isPrivate: true, finishedAt: true } });
      const videos = await tx.video.findMany({ where: { businessId, renderedVersion: { not: null } }, ...latest, select: { id: true, title: true, isPrivate: true, updatedAt: true } });
      const projects = await tx.project.findMany({ where: { businessId, version: { gt: 0 } }, ...latest, select: { id: true, name: true, isPrivate: true, updatedAt: true } });
      const texts = await tx.contentItem.findMany({ where: { businessId }, take: 6, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, channel: true, createdAt: true } });
      return {
        running: await tx.workflow.count({ where: { ...flows, status: 'running' } }),
        questions: await tx.workflow.count({ where: { ...flows, status: 'needs_input' } }),
        approvals: await tx.approval.count({ where: { AND: [{ businessId, status: 'pending', expiresAt: { gt: new Date() } }, visibleApprovals(t)] } }),
        tasksDone: await tx.task.count({ where: { businessId, status: 'completed', finishedAt: { gte: since }, workflow: visibleWorkflows(t) } }),
        activity: activity.map(({ task, workflow, instruction, ...a }) => ({ ...a, agentName: agentName(a.agentKey), workflowTitle: workflow?.title ?? null,
          title: task?.title ?? (a.purpose === 'plan' ? 'Planning the work' : a.purpose === 'review' ? 'Checking the results' : instruction.slice(0, 200)) })),
        deliverables: [
          ...reports.map((x) => ({ type: 'report', id: x.id, title: x.title, isPrivate: x.isPrivate, at: x.finishedAt })),
          ...videos.map((x) => ({ type: 'video', id: x.id, title: x.title, isPrivate: x.isPrivate, at: x.updatedAt })),
          ...projects.map((x) => ({ type: 'project', id: x.id, title: x.name, isPrivate: x.isPrivate, at: x.updatedAt })),
          ...texts.map((x) => ({ type: 'text', id: x.id, title: x.title, channel: x.channel, isPrivate: false, at: x.createdAt })),
        ].sort((a, b) => b.at - a.at).slice(0, 6),
        business: await businessFigures(tx, t, since),
      };
    }, { prisma });
    res.json({ data });
  });
  return r;
}
