import { Router } from 'express';
import { z } from 'zod';
import { AppError, conflict, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { TOOLS, agentEnabled, decideApproval, getAgent, listAgents, sendMessage } from '@nexora/agents';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const MAX_ACTIVE_RUNS = 5;
const runSchema = z.strictObject({ instruction: text(8000), isPrivate: z.boolean().default(false) });
const configSchema = z.strictObject({ enabled: z.boolean() });
const planSchema = z.strictObject({ title: text(200) });
const decisionSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(1000).default(''),
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
const approvalQuery = paginationQuery.extend({ status: z.enum(['pending', 'executed', 'rejected', 'expired']).optional() });
const runSummary = {
  id: true, agentKey: true, status: true, instruction: true, isPrivate: true, errorKind: true, error: true, model: true,
  costUsd: true, createdAt: true, startedAt: true, finishedAt: true,
};
const num = (run) => ({ ...run, costUsd: Number(run.costUsd) });
const agentOr404 = (key) => { const a = getAgent(key); if (!a) throw notFound('Agent'); return a; };

/**
 * Agents, their runs and their approval requests, all within one business.
 * @param {{ prisma: any, agentQueue: { add(job: { runId: string, workspaceId: string, businessId: string }): Promise<void>, workerOnline(): Promise<boolean> } }} deps
 */
export function agentRoutes({ prisma, agentQueue }) {
  const opts = { prisma };
  const agents = Router({ mergeParams: true });
  const runs = Router({ mergeParams: true });
  const approvals = Router({ mergeParams: true });
  const meta = (req) => ({ ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId });

  agents.get('/', requirePermission('agent.read'), async (req, res) => {
    const configs = await withTenant(req.tenant, (tx) => tx.agentConfiguration.findMany({ where: { businessId: req.tenant.businessId } }), opts);
    const enabled = new Map(configs.map((c) => [c.agentKey, c.enabled]));
    res.json({ data: {
      workerOnline: await agentQueue.workerOnline(),
      agents: listAgents().map((a) => ({
        key: a.key, version: a.version, name: a.name, role: a.role, capabilities: a.capabilities, enabled: enabled.get(a.key) ?? true,
        tools: a.allowedTools.map((t) => ({ key: t, kind: TOOLS[t].kind, description: TOOLS[t].description })),
      })),
    } });
  });

  agents.patch('/:agentKey', requirePermission('agent.configure'), async (req, res) => {
    const agent = agentOr404(req.params.agentKey);
    const body = parse(configSchema, req.body);
    const { workspaceId, businessId } = req.tenant;
    await withTenant(req.tenant, async (tx) => {
      await tx.agentConfiguration.upsert({ where: { businessId_agentKey: { businessId, agentKey: agent.key } },
        create: { ...body, workspaceId, businessId, agentKey: agent.key }, update: body });
      await audit(tx, { ...meta(req), action: 'agent.configured', targetType: 'agent', targetId: agent.key, metadata: body });
    }, opts);
    res.json({ data: { key: agent.key, ...body } });
  });

  agents.post('/:agentKey/runs', requirePermission('agent.run'), async (req, res) => {
    const agent = agentOr404(req.params.agentKey);
    const body = parse(runSchema, req.body);
    const { workspaceId, businessId, userId } = req.tenant;
    const run = await withTenant(req.tenant, async (tx) => {
      if (!await agentEnabled(tx, businessId, agent.key)) throw conflict('This agent is turned off');
      const active = await tx.agentRun.count({ where: { businessId, status: { in: ['queued', 'running'] } } });
      if (active >= MAX_ACTIVE_RUNS) throw conflict(`This business already has ${active} agent runs in progress. Wait for one to finish or cancel it.`);
      const r = await tx.agentRun.create({ data: { ...body, workspaceId, businessId, agentKey: agent.key, agentVersion: agent.version, createdById: userId } });
      await sendMessage(tx, r, { sender: 'user', recipient: agent.key, messageType: 'task.delegate', payload: { instruction: body.instruction } });
      await audit(tx, { ...meta(req), action: 'agent.run_started', targetType: 'agent_run', targetId: r.id, metadata: { agentKey: agent.key, isPrivate: body.isPrivate } });
      return r;
    }, opts);
    try {
      await agentQueue.add({ runId: run.id, workspaceId, businessId });
    } catch {
      await withTenant(req.tenant, (tx) => tx.agentRun.updateMany({ where: { id: run.id, status: 'queued' },
        data: { status: 'failed', errorKind: 'queue', error: 'The job queue is not available', finishedAt: new Date() } }), opts);
      throw new AppError('unavailable', 'The job queue is not available. Check that Redis is running.');
    }
    res.status(202).json({ data: num(run) });
  });

  const runId = (req) => parse(idParam('runId'), { runId: req.params.runId }).runId;

  runs.get('/', requirePermission('agent.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.agentRun.findMany({ where: { businessId: req.tenant.businessId }, select: runSummary, ...pageArgs(q) }), opts);
    res.json(toPage(rows.map(num), q.limit));
  });

  runs.get('/:runId', requirePermission('agent.read'), async (req, res) => {
    const id = runId(req);
    const row = await withTenant(req.tenant, (tx) => tx.agentRun.findFirst({ where: { id, businessId: req.tenant.businessId },
      include: { messages: { orderBy: { seq: 'asc' }, select: { sender: true, recipient: true, messageType: true, payload: true, createdAt: true } } } }), opts);
    if (!row) throw notFound('Agent run');
    res.json({ data: num(row) });
  });

  runs.post('/:runId/cancel', requirePermission('agent.run'), async (req, res) => {
    const id = runId(req);
    const { businessId } = req.tenant;
    await withTenant(req.tenant, async (tx) => {
      const { count } = await tx.agentRun.updateMany({ where: { id, businessId, status: { in: ['queued', 'running'] } },
        data: { status: 'cancelled', finishedAt: new Date() } });
      if (!count) {
        if (!await tx.agentRun.findFirst({ where: { id, businessId }, select: { id: true } })) throw notFound('Agent run');
        throw conflict('This run has already finished');
      }
      await audit(tx, { ...meta(req), action: 'agent.run_cancelled', targetType: 'agent_run', targetId: id });
    }, opts);
    res.json({ data: { id, status: 'cancelled' } });
  });

  /** A finished run's result becomes a plan, and stays private if the run was. */
  runs.post('/:runId/save-plan', requirePermission('plan.write'), async (req, res) => {
    const id = runId(req);
    const { title } = parse(planSchema, req.body);
    const { workspaceId, businessId, userId } = req.tenant;
    const plan = await withTenant(req.tenant, async (tx) => {
      const run = await tx.agentRun.findFirst({ where: { id, businessId } });
      if (!run) throw notFound('Agent run');
      if (run.status !== 'completed') throw conflict('This run has no finished result');
      const p = await tx.businessPlan.create({ data: { title, content: run.output.deliverable || run.output.summary, source: 'agent',
        isPrivate: run.isPrivate, workspaceId, businessId, createdById: userId } });
      await audit(tx, { ...meta(req), action: 'plan.created', targetType: 'plan', targetId: p.id, metadata: { source: 'agent', runId: id } });
      return p;
    }, opts);
    res.status(201).json({ data: plan });
  });

  approvals.get('/', requirePermission('approval.read'), async (req, res) => {
    const q = parse(approvalQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.approval.findMany({
      where: { businessId: req.tenant.businessId, ...(q.status ? { status: q.status } : {}) }, ...pageArgs(q) }), opts);
    res.json(toPage(rows, q.limit));
  });

  approvals.post('/:approvalId/decision', requirePermission('approval.decide'), async (req, res) => {
    const { approvalId } = parse(idParam('approvalId'), { approvalId: req.params.approvalId });
    const body = parse(decisionSchema, req.body);
    const row = await decideApproval({ prisma, tenant: req.tenant, approvalId, decision: body.decision, reason: body.reason, seenHash: body.payloadHash,
      audit: (tx, e) => audit(tx, { ...meta(req), ...e }) });
    res.json({ data: row });
  });

  return { agents, runs, approvals };
}
