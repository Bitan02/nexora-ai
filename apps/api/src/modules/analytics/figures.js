import { Prisma } from '@nexora/database';
import { listAgents } from '@nexora/agents';
import { financeReport } from '@nexora/finance';
import { visibleRunsSql, visibleWorkflows, visibleWorkflowsSql } from '../../lib/visibility.js';

const DAY = 86_400_000;
const names = new Map([['ceo', 'AI CEO'], ...listAgents().map((a) => [a.key, a.name])]);
export const agentName = (key) => names.get(key) ?? key;
const n = (v) => (v == null ? 0 : Number(v));
/** Null instead of 0% when nothing finished: no result is not a bad result. */
const rate = (good, bad) => (good + bad ? good / (good + bad) : null);

/** Browsers still use old names such as Asia/Calcutta, which PostgreSQL may not know. Then the offset of today is used. */
async function zoneFor(tx, tz) {
  if ((await tx.$queryRaw`SELECT 1 FROM pg_timezone_names WHERE name = ${tz}`).length) return tz;
  const name = new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value;
  const [, sign, time] = /^GMT([+-])(\d\d:\d\d)/.exec(name) ?? [];
  return sign ? `<local>${sign === '+' ? '-' : '+'}${time}` : 'UTC'; // in this notation east of Greenwich is minus
}

/** Local midnight at the start of the period, so that "7 days" are seven days of the reader's calendar. */
async function periodStart(tx, days, tz) {
  const [{ since }] = await tx.$queryRaw`SELECT (date_trunc('day', now() AT TIME ZONE ${tz}) - make_interval(days => ${days - 1}::int)) AT TIME ZONE ${tz} AS since`;
  return since;
}

/** Every figure of the analytics page. Only recorded work is counted, and nothing is estimated except AI costs. */
export async function analytics(tx, tenant, { days, tz: asked }) {
  const { businessId } = tenant;
  const tz = await zoneFor(tx, asked);
  const since = await periodStart(tx, days, tz);
  const before = new Date(since.getTime() - days * DAY);
  const mine = visibleRunsSql(tenant);
  const ended = (from, until) => ({ businessId, finishedAt: { gte: from, ...(until ? { lt: until } : {}) }, ...visibleWorkflows(tenant) });
  const byStatus = async (model, where) => Object.fromEntries((await tx[model].groupBy({ by: ['status'], where, _count: true })).map((r) => [r.status, r._count]));
  const usageOf = (where) => tx.aiUsage.aggregate({ where: { businessId, ...where }, _count: true, _sum: { inputTokens: true, outputTokens: true, costUsd: true } });
  const sums = (u) => ({ calls: u._count, inputTokens: n(u._sum.inputTokens), outputTokens: n(u._sum.outputTokens), costUsd: n(u._sum.costUsd) });

  // One transaction is one connection, so these run one after the other anyway.
  const flows = await byStatus('workflow', ended(since));
  const flowsBefore = await byStatus('workflow', ended(before, since));
  const [{ seconds }] = await tx.$queryRaw`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM w.finished_at - w.created_at)) AS seconds
    FROM workflows w WHERE w.business_id = ${businessId}::uuid AND w.status = 'completed' AND w.finished_at >= ${since} AND ${visibleWorkflowsSql(tenant)}`;
  const taskWhere = (from, until) => ({ businessId, finishedAt: { gte: from, ...(until ? { lt: until } : {}) }, workflow: visibleWorkflows(tenant) });
  const tasks = await byStatus('task', taskWhere(since));
  const tasksBefore = await byStatus('task', taskWhere(before, since));

  const agents = await tx.$queryRaw`SELECT r.agent_key AS key, count(*)::int AS runs,
      count(*) FILTER (WHERE r.status = 'completed')::int AS completed, count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.finished_at - r.started_at)) FILTER (WHERE r.status = 'completed') AS seconds,
      sum(r.input_tokens + r.output_tokens)::bigint AS tokens, sum(r.cost_usd) AS cost
    FROM agent_runs r WHERE r.business_id = ${businessId}::uuid AND r.created_at >= ${since} AND ${mine}
    GROUP BY r.agent_key ORDER BY runs DESC, key`;
  const failures = await tx.$queryRaw`SELECT coalesce(r.error_kind, 'unknown') AS kind, count(*)::int AS count
    FROM agent_runs r WHERE r.business_id = ${businessId}::uuid AND r.created_at >= ${since} AND r.status = 'failed' AND ${mine} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8`;

  // Days without anything are part of the picture, so they come from a calendar and not from the rows.
  const calendar = Prisma.sql`generate_series(date_trunc('day', ${since}::timestamptz AT TIME ZONE ${tz}), date_trunc('day', now() AT TIME ZONE ${tz}), interval '1 day') AS d(day)`;
  const perDay = await tx.$queryRaw`SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(a.completed, 0)::int AS completed, coalesce(a.failed, 0)::int AS failed,
      coalesce(u.calls, 0)::int AS calls, coalesce(u.tokens, 0)::bigint AS tokens, coalesce(u.cost, 0) AS cost
    FROM ${calendar}
    LEFT JOIN (SELECT date_trunc('day', r.finished_at AT TIME ZONE ${tz}) AS day, count(*) FILTER (WHERE r.status = 'completed') AS completed, count(*) FILTER (WHERE r.status = 'failed') AS failed
      FROM agent_runs r WHERE r.business_id = ${businessId}::uuid AND r.finished_at >= ${since} AND ${mine} GROUP BY 1) a ON a.day = d.day
    LEFT JOIN (SELECT date_trunc('day', created_at AT TIME ZONE ${tz}) AS day, count(*) AS calls, sum(input_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost
      FROM ai_usage WHERE business_id = ${businessId}::uuid AND created_at >= ${since} GROUP BY 1) u ON u.day = d.day
    ORDER BY d.day`;
  const providers = await tx.$queryRaw`SELECT provider, count(*)::int AS calls, count(*) FILTER (WHERE outcome = 'error')::int AS errors,
      sum(input_tokens + output_tokens)::bigint AS tokens, sum(cost_usd) AS cost, avg(latency_ms) FILTER (WHERE outcome = 'success') AS latency
    FROM ai_usage WHERE business_id = ${businessId}::uuid AND created_at >= ${since} GROUP BY provider ORDER BY calls DESC, provider`;
  const errors = await tx.aiUsage.count({ where: { businessId, createdAt: { gte: since }, outcome: 'error' } });

  const counts = (s) => ({ completed: s.completed ?? 0, failed: s.failed ?? 0, cancelled: s.cancelled ?? 0 });
  const w = counts(flows), wb = counts(flowsBefore), t = counts(tasks), tb = counts(tasksBefore);
  return {
    days, since, timezone: asked,
    workflows: { ...w, successRate: rate(w.completed, w.failed), medianSeconds: seconds == null ? null : n(seconds), previous: { ...wb, successRate: rate(wb.completed, wb.failed) } },
    tasks: { ...t, previous: tb },
    agents: agents.map((a) => ({ key: a.key, name: agentName(a.key), runs: a.runs, completed: a.completed, failed: a.failed, successRate: rate(a.completed, a.failed),
      medianSeconds: a.seconds == null ? null : n(a.seconds), tokens: n(a.tokens), costUsd: n(a.cost) })),
    failures,
    usage: { ...sums(await usageOf({ createdAt: { gte: since } })), errors, previous: sums(await usageOf({ createdAt: { gte: before, lt: since } })), costsAreEstimates: true,
      providers: providers.map((p) => ({ provider: p.provider, calls: p.calls, errors: p.errors, tokens: n(p.tokens), costUsd: n(p.cost), latencyMs: p.latency == null ? null : Math.round(n(p.latency)) })) },
    perDay: perDay.map((d) => ({ day: d.day, completed: d.completed, failed: d.failed, calls: d.calls, tokens: n(d.tokens), costUsd: n(d.cost) })),
    business: await businessFigures(tx, tenant, since),
  };
}

/** What people and agents recorded about the business itself. A closed area is left out, not shown as zero. */
export async function businessFigures(tx, tenant, since) {
  const { businessId } = tenant;
  const has = (area) => tenant.areas.includes(area);
  const objectives = Object.fromEntries((await tx.businessObjective.groupBy({ by: ['status'], where: { businessId }, _count: true })).map((r) => [r.status, r._count]));
  const out = { objectives: { active: objectives.active ?? 0, achieved: objectives.achieved ?? 0 },
    published: await tx.contentItem.count({ where: { businessId, status: 'published', updatedAt: { gte: since } } }) };
  if (has('sales')) {
    const stages = await tx.lead.groupBy({ by: ['stage'], where: { businessId }, _count: true, _sum: { value: true } });
    const open = stages.filter((s) => !['won', 'lost'].includes(s.stage));
    out.sales = { open: open.reduce((a, s) => a + s._count, 0), openValue: open.reduce((a, s) => a + n(s._sum.value), 0), won: stages.find((s) => s.stage === 'won')?._count ?? 0,
      added: await tx.lead.count({ where: { businessId, createdAt: { gte: since } } }),
      emailsSent: await tx.outboundAction.count({ where: { businessId, kind: 'email', status: 'done', updatedAt: { gte: since } } }) };
  }
  if (has('support')) {
    const [{ seconds }] = await tx.$queryRaw`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_answered_at - created_at)) AS seconds
      FROM tickets WHERE business_id = ${businessId}::uuid AND first_answered_at >= ${since}`;
    out.support = { open: await tx.ticket.count({ where: { businessId, status: 'open' } }), added: await tx.ticket.count({ where: { businessId, createdAt: { gte: since } } }), medianAnswerSeconds: seconds == null ? null : n(seconds) };
  }
  if (has('finance')) {
    const r = await financeReport(tx, tenant, { months: 1 });
    out.finance = r.entries ? { month: r.currentMonth, income: r.months[0].income, expenses: r.months[0].expenses, profit: r.months[0].profit } : null;
  }
  if (has('finance') || has('sales')) out.currency = (await tx.businessProfile.findUnique({ where: { businessId }, select: { currency: true } }))?.currency ?? 'USD';
  return out;
}
