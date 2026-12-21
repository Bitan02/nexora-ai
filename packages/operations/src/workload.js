const DAY = 24 * 3600 * 1000;
const WINDOW = 30;
const daysSince = (d, now) => (d ? Math.floor((now - d.getTime()) / DAY) : 0);
const median = (list) => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

/** What waits and what goes wrong. Only numbers, so agents and Claude may see it. The bottlenecks are found here, not by an AI. */
export async function workload(tx, tenant, { now = Date.now() } = {}) {
  const where = { businessId: tenant.businessId };
  const recent = { gte: new Date(now - WINDOW * DAY) };
  const count = (rows) => Object.fromEntries(rows.map((r) => [r.status ?? r.category ?? r.agentKey ?? 'unsorted', r._count]));
  const oldest = { orderBy: { createdAt: 'asc' }, select: { createdAt: true } };
  const waiting = { ...where, status: 'pending', expiresAt: { gt: new Date(now) } };

  const open = count(await tx.ticket.groupBy({ by: ['category'], where: { ...where, status: 'open' }, _count: true }));
  const urgent = await tx.ticket.count({ where: { ...where, status: 'open', priority: { in: ['high', 'urgent'] } } });
  const oldestTicket = await tx.ticket.findFirst({ where: { ...where, status: 'open' }, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } });
  const answered = await tx.ticket.findMany({ where: { ...where, createdAt: recent, firstAnsweredAt: { not: null } }, select: { createdAt: true, firstAnsweredAt: true }, take: 1000 });
  const approvals = await tx.approval.count({ where: waiting });
  const oldestApproval = await tx.approval.findFirst({ where: waiting, ...oldest });
  const flows = count(await tx.workflow.groupBy({ by: ['status'], where: { ...where, createdAt: recent }, _count: true }));
  const failed = count(await tx.agentRun.groupBy({ by: ['agentKey'], where: { ...where, status: 'failed', createdAt: recent }, _count: true }));
  const untouched = await tx.lead.count({ where: { ...where, stage: 'new', doNotContact: false, updatedAt: { lt: new Date(now - 7 * DAY) } } });
  const claims = await tx.contentItem.count({ where: { ...where, status: 'draft', NOT: { unverified: { equals: [] } } } });
  const drafts = await tx.procedure.count({ where: { ...where, status: 'draft' } });

  const tickets = Object.values(open).reduce((a, b) => a + b, 0);
  const failures = Object.values(failed).reduce((a, b) => a + b, 0);
  const longest = { ticket: daysSince(oldestTicket?.updatedAt, now), approval: daysSince(oldestApproval?.createdAt, now) };
  const found = [
    [longest.ticket >= 2, 'support', `The oldest open ticket has waited ${longest.ticket} days`],
    [urgent > 0, 'support', `Open tickets with high priority: ${urgent}`],
    [longest.approval >= 1, 'approvals', `The oldest request has waited ${longest.approval} ${longest.approval === 1 ? 'day' : 'days'} for your approval`],
    [failures >= 3, 'agents', `Agent runs that failed in the last ${WINDOW} days: ${failures}`],
    [(flows.needs_input ?? 0) > 0, 'workflows', `Workflows waiting for your answer: ${flows.needs_input}`],
    [untouched > 0, 'sales', `New leads that nobody touched for a week: ${untouched}`],
    [claims > 0, 'marketing', `Texts with claims to check: ${claims}`],
    [drafts > 0, 'operations', `Procedures that are not in use yet: ${drafts}`],
  ];
  return {
    days: WINDOW,
    tickets: { open: tickets, openByCategory: open, highPriority: urgent, longestWaitDays: longest.ticket, medianHoursToFirstAnswer: answered.length ? Math.round(median(answered.map((t) => t.firstAnsweredAt - t.createdAt)) / 360_000) / 10 : null },
    approvals: { waiting: approvals, longestWaitDays: longest.approval }, workflows: flows, failedRunsByAgent: failed,
    untouchedNewLeads: untouched, textsWithClaimsToCheck: claims, proceduresNotInUse: drafts,
    bottlenecks: found.filter(([is]) => is).map(([, area, text]) => ({ area, text })),
  };
}
