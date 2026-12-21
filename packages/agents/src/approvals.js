import { AppError, conflict, forbidden, notFound } from '@nexora/shared';
import { allowed, loadAccess, payloadHash } from '@nexora/security';
import { withTenant } from '@nexora/database';
import { getAgent } from './registry.js';
import { TOOLS } from './tools.js';
import { decide } from './policy.js';
import { sendMessage } from './messages.js';

const TTL_MS = 7 * 24 * 3600 * 1000;

/** Hash of exactly what will run: which business, which agent, which tool, which arguments. */
export const actionHash = (a) => payloadHash({ workspaceId: a.workspaceId, businessId: a.businessId, agentKey: a.agentKey, tool: a.tool, args: a.args });

export async function agentEnabled(tx, businessId, agentKey) {
  const c = await tx.agentConfiguration.findUnique({ where: { businessId_agentKey: { businessId, agentKey } } });
  return c?.enabled ?? true;
}

/** @param {{ run: any, tool: string, args: any, reason: string, now?: number }} r */
export async function requestApproval(tx, { run, tool, args, reason, now = Date.now() }) {
  const def = TOOLS[tool];
  const seen = await def.inspect?.(tx, run, args);
  const base = { workspaceId: run.workspaceId, businessId: run.businessId, agentKey: run.agentKey, tool, args };
  const approval = await tx.approval.create({ data: {
    ...base, runId: run.id, risk: def.risk, summary: def.describe(args, seen), reason: reason.slice(0, 1000),
    payloadHash: actionHash(base), expiresAt: new Date(now + TTL_MS) } });
  await sendMessage(tx, run, { sender: run.agentKey, recipient: 'user', messageType: 'approval.request',
    payload: { approvalId: approval.id, tool, summary: approval.summary } });
  return approval;
}

/** At autonomy level 4 a rule can stand in for the decision. The record is the same as for an approval, with the rule in place of a person. */
export async function runByRule(tx, { run, rule, tool, args, reason, now = Date.now() }) {
  const def = TOOLS[tool];
  const seen = await def.inspect?.(tx, run, args);
  const executionResult = await def.execute(tx, run, args);
  const base = { workspaceId: run.workspaceId, businessId: run.businessId, agentKey: run.agentKey, tool, args };
  const at = new Date(now);
  const approval = await tx.approval.create({ data: {
    ...base, runId: run.id, risk: def.risk, summary: def.describe(args, seen), reason: reason.slice(0, 1000), payloadHash: actionHash(base),
    status: 'executed', ruleId: rule.id, decidedAt: at, createdAt: at, expiresAt: at, executionResult } });
  return { approval, result: executionResult };
}

/** A person asks for something that needs approval. The same rules apply as for an agent. */
export async function requestByPerson(tx, tenant, { agentKey, tool, args: input, now = Date.now() }) {
  const def = TOOLS[tool];
  const checked = def.args.safeParse(input);
  if (!checked.success) throw new AppError('validation_error', `This is not valid: ${checked.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  const base = { workspaceId: tenant.workspaceId, businessId: tenant.businessId, agentKey, tool, args: checked.data };
  const profile = await tx.businessProfile.findUnique({ where: { businessId: tenant.businessId } });
  const verdict = decide({ agent: getAgent(agentKey), enabled: await agentEnabled(tx, tenant.businessId, agentKey), tool, autonomyLevel: profile?.autonomyLevel ?? 1, byPerson: true });
  if (verdict.decision !== 'approval') throw conflict(verdict.reason ?? 'This does not need an approval');
  const seen = await def.inspect?.(tx, tenant, base.args);
  const payloadHash = actionHash(base);
  if (await tx.approval.findFirst({ where: { businessId: tenant.businessId, payloadHash, status: 'pending', expiresAt: { gt: new Date(now) } } })) throw conflict('This is already waiting for approval');
  return tx.approval.create({ data: { ...base, requestedById: tenant.userId, risk: def.risk, summary: def.describe(base.args, seen), payloadHash, expiresAt: new Date(now + TTL_MS) } });
}

/**
 * Record a person's decision. Approving executes the action in the same transaction, so it runs
 * exactly once or not at all. Everything is checked again here because things may have changed since.
 * @param {{ prisma: any, tenant: { workspaceId: string, businessId: string, userId: string }, approvalId: string,
 *           decision: 'approve'|'reject', reason?: string, seenHash: string,
 *           audit?: (tx: any, e: any) => Promise<any>, now?: number }} o
 */
export async function decideApproval({ prisma, tenant, approvalId, decision, reason = '', seenHash, audit = async () => {}, now = Date.now() }) {
  const result = await withTenant(tenant, async (tx) => {
    const a = await tx.approval.findFirst({ where: { id: approvalId, businessId: tenant.businessId } });
    if (!a) throw notFound('Approval');
    // Checked with the decision, not only when the request came in.
    if (!allowed(await loadAccess(tx, tenant), 'approval.decide')) throw forbidden();
    if (a.status !== 'pending') throw conflict(`This request is already ${a.status}`);
    const settle = async (status, extra = {}) => {
      // Conditional on "pending": of two simultaneous decisions, only one can win.
      const { count } = await tx.approval.updateMany({ where: { id: a.id, status: 'pending' }, data: { status, ...extra } });
      if (!count) throw conflict('Someone else just decided this request');
    };
    if (a.expiresAt.getTime() <= now) {
      await settle('expired');
      return { expired: true }; // returned, not thrown, so the status change is kept
    }
    const by = { decidedById: tenant.userId, decidedAt: new Date(now), decisionReason: reason || null };
    if (decision === 'reject') {
      await settle('rejected', by);
      await audit(tx, { action: 'approval.rejected', targetType: 'approval', targetId: a.id, metadata: { tool: a.tool } });
      return { id: a.id };
    }

    if (seenHash !== a.payloadHash || actionHash(a) !== a.payloadHash) throw conflict('The action does not match what was shown. Reload and review it again.');
    const profile = await tx.businessProfile.findUnique({ where: { businessId: tenant.businessId } });
    const verdict = decide({ agent: getAgent(a.agentKey), enabled: await agentEnabled(tx, tenant.businessId, a.agentKey),
      tool: a.tool, autonomyLevel: profile?.autonomyLevel ?? 1, byPerson: !a.runId });
    if (verdict.decision === 'deny') throw new AppError('conflict', `No longer allowed: ${verdict.reason}`);

    await settle('executed', by);
    const tool = TOOLS[a.tool];
    const executionResult = await tool.execute(tx, tenant, tool.args.parse(a.args));
    await tx.approval.updateMany({ where: { id: a.id }, data: { executionResult } });
    await audit(tx, { action: 'approval.executed', targetType: 'approval', targetId: a.id, metadata: { tool: a.tool, agentKey: a.agentKey, payloadHash: a.payloadHash } });
    return { id: a.id };
  }, { prisma });
  if (result.expired) throw conflict('This request has expired');
  return withTenant(tenant, (tx) => tx.approval.findFirst({ where: { id: result.id } }), { prisma });
}
