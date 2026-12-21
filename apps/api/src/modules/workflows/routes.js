import { Router } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { answerWorkflow, controlWorkflow, startWorkflow } from '@nexora/orchestration';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { visibleTasks, visibleWorkflows } from '../../lib/visibility.js';
import { requirePermission } from '../../middleware/tenant.js';

const startSchema = z.strictObject({
  goal: text(8000), isPrivate: z.boolean().default(false),
  /** Estimated at list prices, like all AI costs. The monthly business budget applies as well. */
  budgetUsd: z.number().min(0.05).max(5).default(0.5),
});
const answerSchema = z.strictObject({ answer: text(4000) });
const commandSchema = z.object({ workflowId: z.uuid(), command: z.enum(['pause', 'resume', 'retry', 'cancel']) });
const STATUS = ['running', 'needs_input', 'paused', 'completed', 'failed', 'cancelled'];
const listQuery = paginationQuery.extend({ status: z.enum(STATUS).optional() });
const taskQuery = paginationQuery.extend({ status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped', 'cancelled']).optional() });
const num = (wf) => ({ ...wf, budgetUsd: Number(wf.budgetUsd) });

/** Workflows led by the AI CEO, their tasks, and live updates, all within one business. */
export function workflowRoutes({ prisma, events, idempotency }) {
  const opts = { prisma };
  const workflows = Router({ mergeParams: true });
  const tasks = Router({ mergeParams: true });
  const stream = Router({ mergeParams: true });
  const meta = (req, id) => ({ ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, targetType: 'workflow', targetId: id });
  const workflowId = (req) => parse(idParam('workflowId'), { workflowId: req.params.workflowId }).workflowId;

  const visible = async (tx, req, id) => { if (!await tx.workflow.findFirst({ where: { id, businessId: req.tenant.businessId, ...visibleWorkflows(req.tenant) }, select: { id: true } })) throw notFound('Workflow'); };

  workflows.get('/', requirePermission('workflow.read'), async (req, res) => {
    const q = parse(listQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.workflow.findMany({
      where: { businessId: req.tenant.businessId, ...(q.status ? { status: q.status } : {}), ...visibleWorkflows(req.tenant) }, omit: { output: true },
      include: { tasks: { select: { position: true, status: true }, orderBy: { position: 'asc' } } }, ...pageArgs(q) }), opts);
    res.json(toPage(rows.map(num), q.limit));
  });

  workflows.post('/', requirePermission('workflow.run'), idempotency, async (req, res) => {
    const body = parse(startSchema, req.body);
    const wf = await withTenant(req.tenant, async (tx) => {
      const w = await startWorkflow(tx, { ...body, workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, userId: req.tenant.userId });
      await audit(tx, { ...meta(req, w.id), action: 'workflow.started', metadata: { isPrivate: w.isPrivate, budgetUsd: body.budgetUsd } });
      return w;
    }, opts);
    res.status(202).json({ data: num(wf) });
  });

  workflows.get('/:workflowId', requirePermission('workflow.read'), async (req, res) => {
    const id = workflowId(req);
    const data = await withTenant(req.tenant, async (tx) => {
      const wf = await tx.workflow.findFirst({ where: { id, businessId: req.tenant.businessId, ...visibleWorkflows(req.tenant) }, include: {
        tasks: { orderBy: { position: 'asc' } },
        runs: { orderBy: { createdAt: 'asc' }, select: { id: true, taskId: true, agentKey: true, purpose: true, status: true, errorKind: true, model: true, createdAt: true, startedAt: true, finishedAt: true } },
      } });
      if (!wf) throw notFound('Workflow');
      const spent = await tx.aiUsage.aggregate({ _sum: { costUsd: true }, where: { businessId: req.tenant.businessId, workflowRunId: id } });
      const pendingApprovals = await tx.approval.count({ where: { businessId: req.tenant.businessId, status: 'pending', run: { workflowId: id } } });
      return { ...num(wf), costUsd: Number(spent._sum.costUsd ?? 0), pendingApprovals };
    }, opts);
    res.json({ data });
  });

  workflows.post('/:workflowId/answer', requirePermission('workflow.run'), async (req, res) => {
    const id = workflowId(req);
    const { answer } = parse(answerSchema, req.body);
    await withTenant(req.tenant, async (tx) => {
      await visible(tx, req, id);
      await answerWorkflow(tx, { id, businessId: req.tenant.businessId, answer });
      await audit(tx, { ...meta(req, id), action: 'workflow.answered' });
    }, opts);
    res.json({ data: { id, status: 'running' } });
  });

  workflows.post('/:workflowId/:command', requirePermission('workflow.run'), async (req, res) => {
    const { workflowId: id, command } = parse(commandSchema, req.params);
    const row = await withTenant(req.tenant, async (tx) => {
      await visible(tx, req, id);
      await controlWorkflow(tx, { id, businessId: req.tenant.businessId, command });
      await audit(tx, { ...meta(req, id), action: `workflow.${command}` });
      return tx.workflow.findFirst({ where: { id }, select: { id: true, status: true } });
    }, opts);
    res.json({ data: row });
  });

  tasks.get('/', requirePermission('workflow.read'), async (req, res) => {
    const q = parse(taskQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.task.findMany({
      where: { businessId: req.tenant.businessId, ...(q.status ? { status: q.status } : {}), ...visibleTasks(req.tenant) },
      include: { workflow: { select: { title: true, status: true } } }, ...pageArgs(q) }), opts);
    res.json(toPage(rows, q.limit));
  });

  stream.get('/', requirePermission('workflow.read'), (req, res) => {
    if (!events.stream(req.tenant.businessId, res)) throw new AppError('rate_limited', 'Too many open pages for this business');
  });

  return { workflows, tasks, stream };
}
