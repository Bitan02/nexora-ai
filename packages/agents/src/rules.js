import { AppError, conflict, notFound } from '@nexora/shared';
import { isUniqueViolation } from '@nexora/database';
import { allowed, loadAccess } from '@nexora/security';
import { getAgent, listAgents } from './registry.js';
import { TOOLS } from './tools.js';

const DAY = 24 * 3600 * 1000;
/** A rule always ends by itself, so nobody forgets that one is in force. */
export const RULE_LIMITS = { perDay: 20, days: 90 };

/** What rules can be written about. Everything else always asks a person. */
export const ruleChoices = () => listAgents().flatMap((a) => a.allowedTools.filter((t) => TOOLS[t].automatable)
  .map((t) => ({ agentKey: a.key, agent: a.name, tool: t, description: TOOLS[t].description, effect: TOOLS[t].effect })));

export async function createRule(tx, tenant, { agentKey, tool, perDay, days, now = Date.now() }) {
  if (!ruleChoices().some((c) => c.agentKey === agentKey && c.tool === tool)) throw new AppError('validation_error', 'This action always needs a person');
  const ref = { businessId: tenant.businessId, agentKey, tool, endedAt: null };
  // One that ran out makes room for a new one.
  await tx.autonomyRule.updateMany({ where: { ...ref, expiresAt: { lte: new Date(now) } }, data: { endedAt: new Date(now) } });
  if (await tx.autonomyRule.findFirst({ where: ref })) throw conflict('There is already a rule for this agent and action. End it first.');
  try {
    return await tx.autonomyRule.create({ data: { workspaceId: tenant.workspaceId, businessId: tenant.businessId, agentKey, tool, perDay, expiresAt: new Date(now + days * DAY), createdById: tenant.userId } });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('There is already a rule for this agent and action. End it first.');
    throw err;
  }
}

export async function endRule(tx, tenant, id, now = Date.now()) {
  const { count } = await tx.autonomyRule.updateMany({ where: { id, businessId: tenant.businessId, endedAt: null }, data: { endedAt: new Date(now), endedById: tenant.userId } });
  if (!count) throw notFound('Rule');
}

/**
 * The rule that lets this run do this without asking, or null. Null always means that a person is asked instead.
 * Called in the transaction that carries the action out.
 */
export async function ruleFor(tx, run, tool, now = Date.now()) {
  if (!getAgent(run.agentKey)?.allowedTools.includes(tool) || !Object.hasOwn(TOOLS, tool) || !TOOLS[tool].automatable) return null;
  // Locked, so two runs at the same time can't both use the last one of the day.
  const [rule] = await tx.$queryRaw`
    SELECT id, per_day AS "perDay", created_by_id AS "createdById" FROM autonomy_rules
    WHERE business_id = ${run.businessId}::uuid AND agent_key = ${run.agentKey} AND tool = ${tool} AND ended_at IS NULL AND expires_at > ${new Date(now)}
    FOR UPDATE`;
  if (!rule) return null;
  // The rule is a decision made in advance, so the person who made it must still be allowed to decide.
  if (!allowed(await loadAccess(tx, { ...run, userId: rule.createdById }), 'autonomy.manage')) return null;
  if (await tx.approval.count({ where: { ruleId: rule.id, createdAt: { gt: new Date(now - DAY) } } }) >= rule.perDay) return null;
  // What a web page says can reach an agent through a colleague. A lasting change after that needs a person.
  const web = listAgents().filter((a) => a.needsWeb).map((a) => a.key);
  if (run.workflowId && await tx.task.findFirst({ where: { workflowId: run.workflowId, agentKey: { in: web } }, select: { id: true } })) return null;
  return rule;
}
