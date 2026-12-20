import { withTenant } from '@nexora/database';

/** First instant of the current UTC month. */
export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

const toNum = (d) => (d == null ? 0 : Number(d));
const usd = (n) => `$${n.toFixed(2)}`;

/**
 * Postgres-backed usage store: records every call and enforces budgets before calls.
 * All queries run inside the business's RLS context.
 *
 * Budget checks are a pre-call estimate, not a reservation: concurrent calls for the same
 * business can overshoot the limit by at most their combined estimates. Phase 4 adds
 * per-run serialization for workflow budgets.
 * @param {{ prisma: import('@prisma/client').PrismaClient, defaultMonthlyLimitUsd: number }} o
 */
export function createPrismaUsageStore({ prisma, defaultMonthlyLimitUsd }) {
  const ctxOf = (c) => ({ workspaceId: c.workspaceId, businessId: c.businessId });

  return {
    async record(e) {
      await withTenant(ctxOf(e), (tx) => tx.aiUsage.createMany({
        data: [{
          workspaceId: e.workspaceId, businessId: e.businessId, workflowRunId: e.workflowRunId ?? null,
          taskId: e.taskId ?? null, agentKey: e.agentKey ?? null, requestId: e.requestId ?? null,
          capability: e.capability, provider: e.provider, model: e.model, outcome: e.outcome,
          errorKind: e.errorKind ?? null, inputTokens: e.inputTokens ?? 0, outputTokens: e.outputTokens ?? 0,
          costUsd: e.costUsd ?? 0, latencyMs: e.latencyMs ?? null,
        }],
      }), { prisma });
    },

    /** @returns {Promise<{ok: boolean, reason?: string, limitUsd: number, spentUsd: number, hard: boolean}>} */
    async checkBudget(ctx, estimateUsd) {
      return withTenant(ctxOf(ctx), async (tx) => {
        const budget = await tx.aiBudget.findUnique({ where: { businessId: ctx.businessId } });
        const limitUsd = budget ? toNum(budget.monthlyLimitUsd) : defaultMonthlyLimitUsd;
        const hard = budget ? budget.hardLimit : true;
        const agg = await tx.aiUsage.aggregate({
          _sum: { costUsd: true },
          where: { businessId: ctx.businessId, createdAt: { gte: monthStart() } },
        });
        const spentUsd = toNum(agg._sum.costUsd);
        if (hard && spentUsd + estimateUsd > limitUsd) {
          return { ok: false, limitUsd, spentUsd, hard,
            reason: `Monthly AI budget reached for this business (spent ${usd(spentUsd)} of ${usd(limitUsd)}; this call could cost up to ${usd(estimateUsd)}).` };
        }
        if (ctx.workflowRunId && ctx.workflowBudgetUsd) {
          const run = await tx.aiUsage.aggregate({ _sum: { costUsd: true }, where: { workflowRunId: ctx.workflowRunId } });
          const runSpent = toNum(run._sum.costUsd);
          if (runSpent + estimateUsd > ctx.workflowBudgetUsd) {
            return { ok: false, limitUsd, spentUsd, hard,
              reason: `Workflow AI budget reached (spent ${usd(runSpent)} of ${usd(ctx.workflowBudgetUsd)}).` };
          }
        }
        return { ok: true, limitUsd, spentUsd, hard };
      }, { prisma });
    },
  };
}

/** In-memory store for tests and the smoke script. */
export function createMemoryUsageStore({ monthlyLimitUsd = Infinity } = {}) {
  const rows = [];
  const sum = (list) => list.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  return {
    rows,
    async record(e) { rows.push({ ...e, createdAt: new Date() }); },
    async checkBudget(ctx, estimateUsd) {
      const spentUsd = sum(rows.filter((r) => r.businessId === ctx.businessId));
      if (spentUsd + estimateUsd > monthlyLimitUsd) {
        return { ok: false, reason: 'Monthly AI budget reached', limitUsd: monthlyLimitUsd, spentUsd, hard: true };
      }
      if (ctx.workflowRunId && ctx.workflowBudgetUsd) {
        const run = sum(rows.filter((r) => r.workflowRunId === ctx.workflowRunId));
        if (run + estimateUsd > ctx.workflowBudgetUsd) {
          return { ok: false, reason: 'Workflow AI budget reached', limitUsd: monthlyLimitUsd, spentUsd, hard: true };
        }
      }
      return { ok: true, limitUsd: monthlyLimitUsd, spentUsd, hard: true };
    },
  };
}
