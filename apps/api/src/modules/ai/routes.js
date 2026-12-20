import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { monthStart } from '@nexora/llm-gateway';
import { parse } from '../../lib/validate.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/tenant.js';

const num = (d) => (d == null ? 0 : Number(d));

/**
 * Provider status (workspace level). Shows configuration and health only, never keys.
 * @param {{ gateway: { status(): Promise<any[]> } }} deps
 */
export function aiProviderRoutes({ gateway }) {
  const r = Router({ mergeParams: true });
  r.get('/providers', requirePermission('ai.read'), async (_req, res) => {
    res.json({ data: await gateway.status() });
  });
  return r;
}

const usageQuery = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) });
const budgetBody = z.object({
  monthlyLimitUsd: z.number().min(0).max(100_000).multipleOf(0.01),
  hardLimit: z.boolean().default(true),
});

/**
 * Business-level usage and budget. Figures come only from recorded ai_usage rows.
 * @param {{ prisma: any, config: import('../../config.js').ApiConfig }} deps
 */
export function aiBusinessRoutes({ prisma, config }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };

  r.get('/usage', requirePermission('ai.read'), async (req, res) => {
    const { days } = parse(usageQuery, req.query);
    const t = req.tenant;
    const since = new Date(Date.now() - days * 86_400_000);
    const data = await withTenant(t, async (tx) => {
      const where = { businessId: t.businessId, createdAt: { gte: since } };
      const [totals, errors, byModel, month, budget, recent] = await Promise.all([
        tx.aiUsage.aggregate({ where, _count: true, _sum: { inputTokens: true, outputTokens: true, costUsd: true } }),
        tx.aiUsage.count({ where: { ...where, outcome: 'error' } }),
        tx.aiUsage.groupBy({
          by: ['provider', 'model'], where, _count: true,
          _sum: { inputTokens: true, outputTokens: true, costUsd: true }, _avg: { latencyMs: true },
        }),
        tx.aiUsage.aggregate({ where: { businessId: t.businessId, createdAt: { gte: monthStart() } }, _sum: { costUsd: true } }),
        tx.aiBudget.findUnique({ where: { businessId: t.businessId } }),
        tx.aiUsage.findMany({
          where: { businessId: t.businessId }, orderBy: { createdAt: 'desc' }, take: 20,
          select: { id: true, createdAt: true, provider: true, model: true, capability: true, agentKey: true, outcome: true,
            errorKind: true, inputTokens: true, outputTokens: true, costUsd: true, latencyMs: true },
        }),
      ]);
      return {
        days,
        totals: {
          calls: totals._count, errors,
          inputTokens: totals._sum.inputTokens ?? 0, outputTokens: totals._sum.outputTokens ?? 0,
          costUsd: num(totals._sum.costUsd),
        },
        byModel: byModel.map((g) => ({
          provider: g.provider, model: g.model, calls: g._count,
          inputTokens: g._sum.inputTokens ?? 0, outputTokens: g._sum.outputTokens ?? 0,
          costUsd: num(g._sum.costUsd), avgLatencyMs: g._avg.latencyMs == null ? null : Math.round(g._avg.latencyMs),
        })).sort((a, b) => b.costUsd - a.costUsd),
        budget: {
          period: 'month', periodStart: monthStart(),
          limitUsd: budget ? num(budget.monthlyLimitUsd) : config.LLM_DEFAULT_MONTHLY_BUDGET_USD,
          hardLimit: budget ? budget.hardLimit : true,
          source: budget ? 'business' : 'platform_default',
          spentUsd: num(month._sum.costUsd),
        },
        recent: recent.map((u) => ({ ...u, costUsd: num(u.costUsd) })),
        costsAreEstimates: true,
      };
    }, opts);
    res.json({ data });
  });

  r.put('/budget', requirePermission('ai.budget.update'), async (req, res) => {
    const body = parse(budgetBody, req.body);
    const t = req.tenant;
    const row = await withTenant(t, async (tx) => {
      const before = await tx.aiBudget.findUnique({ where: { businessId: t.businessId } });
      const b = await tx.aiBudget.upsert({
        where: { businessId: t.businessId },
        create: { workspaceId: t.workspaceId, businessId: t.businessId, ...body },
        update: body,
      });
      await audit(tx, { ...reqMeta(req), workspaceId: t.workspaceId, businessId: t.businessId, action: 'ai.budget.updated',
        targetType: 'business', targetId: t.businessId,
        metadata: { from: before ? { monthlyLimitUsd: num(before.monthlyLimitUsd), hardLimit: before.hardLimit } : null, to: body } });
      return b;
    }, opts);
    res.json({ data: { monthlyLimitUsd: num(row.monthlyLimitUsd), hardLimit: row.hardLimit } });
  });

  return r;
}
