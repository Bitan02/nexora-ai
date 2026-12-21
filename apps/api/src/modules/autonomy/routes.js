import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { RULE_LIMITS, createRule, endRule, ruleChoices } from '@nexora/agents';
import { parse } from '../../lib/validate.js';
import { idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { namesOf } from '../../lib/names.js';
import { requirePermission } from '../../middleware/tenant.js';

const DAY = 24 * 3600 * 1000;
const ruleSchema = z.strictObject({
  agentKey: z.string().max(50), tool: z.string().max(100),
  perDay: z.number().int().min(1).max(RULE_LIMITS.perDay).default(3), days: z.number().int().min(1).max(RULE_LIMITS.days).default(30),
});

/** How far the agents of one business may go. The level itself is part of the business profile. */
export function autonomyRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const db = (req, fn) => withTenant(req.tenant, fn, { prisma });
  const log = (tx, req, action, id, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'autonomy_rule', targetId: id, metadata });

  r.get('/', requirePermission('agent.read'), async (req, res) => {
    const { businessId } = req.tenant;
    res.json({ data: await db(req, async (tx) => {
      const now = new Date();
      const profile = await tx.businessProfile.findUnique({ where: { businessId }, select: { autonomyLevel: true } });
      const rules = await tx.autonomyRule.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 50 });
      const used = new Map((await tx.approval.groupBy({ by: ['ruleId'], where: { businessId, ruleId: { in: rules.map((x) => x.id) }, createdAt: { gt: new Date(now - DAY) } }, _count: true })).map((x) => [x.ruleId, x._count]));
      const names = await namesOf(tx, rules.flatMap((x) => [x.createdById, x.endedById]));
      return { level: profile?.autonomyLevel ?? 1, limits: RULE_LIMITS, choices: ruleChoices(), rules: rules.map((x) => ({ ...x, active: !x.endedAt && x.expiresAt > now,
        usedToday: used.get(x.id) ?? 0, createdBy: names.get(x.createdById) ?? null, endedBy: names.get(x.endedById) ?? null })) };
    }) });
  });
  r.post('/rules', requirePermission('autonomy.manage'), async (req, res) => {
    const body = parse(ruleSchema, req.body);
    const rule = await db(req, async (tx) => {
      const x = await createRule(tx, req.tenant, body);
      await log(tx, req, 'autonomy.rule_created', x.id, body);
      return x;
    });
    res.status(201).json({ data: rule });
  });
  r.delete('/rules/:id', requirePermission('autonomy.manage'), async (req, res) => {
    const { id } = parse(idParam('id'), { id: req.params.id });
    await db(req, async (tx) => { await endRule(tx, req.tenant, id); await log(tx, req, 'autonomy.rule_ended', id); });
    res.status(204).end();
  });
  return r;
}
