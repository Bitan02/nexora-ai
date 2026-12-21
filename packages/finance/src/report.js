const BASIS = 3; // complete months an outlook is based on
const money = (cents) => cents / 100;
const cents = (v) => Math.round(Number(v ?? 0) * 100);
export const monthOf = (d) => d.toISOString().slice(0, 7);
export const addMonths = (month, n) => monthOf(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)));

/**
 * Every figure of the finance page and of the Finance agent. Calculated here and never by an AI.
 * @param {{ sums: Array<{ month: string, kind: string, category: string, total: any }>, budgets: Array<{ category: string, monthlyLimit: any }>, currency: string, today: Date, months?: number, first?: string|null }} o
 */
export function buildReport({ sums, budgets, currency, today, months = 12, first = null }) {
  const now = monthOf(today);
  const list = Array.from({ length: months }, (_, i) => addMonths(now, i - months + 1));
  const total = (month, kind) => sums.filter((s) => s.month === month && s.kind === kind).reduce((n, s) => n + cents(s.total), 0);
  const line = (month) => { const [income, expenses] = [total(month, 'income'), total(month, 'expense')]; return { month, income: money(income), expenses: money(expenses), profit: money(income - expenses) }; };
  const byCategory = (month) => sums.filter((s) => s.month === month).map((s) => ({ kind: s.kind, category: s.category, total: money(cents(s.total)) })).sort((a, b) => b.total - a.total);

  // The current month is not over, so it says nothing about a normal month.
  const basis = Array.from({ length: BASIS }, (_, i) => addMonths(now, i - BASIS));
  const known = first && basis.every((m) => m >= first && sums.some((s) => s.month === m));
  const average = (kind) => Math.round(basis.reduce((n, m) => n + total(m, kind), 0) / BASIS);
  const [income, expenses] = known ? [average('income'), average('expense')] : [0, 0];
  return {
    currency, currentMonth: now, currentMonthIsIncomplete: true, firstMonth: first, months: list.map(line),
    categories: byCategory(now), previousMonthCategories: byCategory(addMonths(now, -1)),
    budgets: budgets.map((b) => {
      const spent = sums.filter((s) => s.month === now && s.kind === 'expense' && s.category === b.category).reduce((n, s) => n + cents(s.total), 0);
      return { category: b.category, monthlyLimit: money(cents(b.monthlyLimit)), spent: money(spent), over: spent > cents(b.monthlyLimit) };
    }).sort((a, b) => a.category.localeCompare(b.category)),
    outlook: known ? { basedOn: basis, method: `average of the last ${BASIS} complete months`, monthlyIncome: money(income), monthlyExpenses: money(expenses), monthlyProfit: money(income - expenses) } : null,
  };
}

/** Totals per month and category. Descriptions never leave the database here. */
export async function financeReport(tx, tenant, { today = new Date(), months = 12 } = {}) {
  const { businessId } = tenant;
  const now = monthOf(today);
  const from = new Date(`${addMonths(now, 1 - Math.max(months, BASIS + 1))}-01T00:00:00Z`);
  const until = new Date(`${addMonths(now, 1)}-01T00:00:00Z`);
  const rows = await tx.financeEntry.groupBy({ by: ['date', 'kind', 'category'], where: { businessId, date: { gte: from, lt: until } }, _sum: { amount: true } });
  const sums = new Map();
  for (const r of rows) {
    const key = [monthOf(r.date), r.kind, r.category].join('|');
    sums.set(key, (sums.get(key) ?? 0) + cents(r._sum.amount));
  }
  const [profile, budgets, first, entries] = [
    await tx.businessProfile.findUnique({ where: { businessId }, select: { currency: true, financeShared: true } }),
    await tx.financeBudget.findMany({ where: { businessId } }),
    await tx.financeEntry.findFirst({ where: { businessId }, orderBy: { date: 'asc' }, select: { date: true } }), await tx.financeEntry.count({ where: { businessId } }),
  ];
  return {
    entries, shared: profile?.financeShared ?? false,
    ...buildReport({ sums: [...sums].map(([k, v]) => { const [month, kind, category] = k.split('|'); return { month, kind, category, total: v / 100 }; }), budgets, currency: profile?.currency ?? 'USD', today, months, first: first ? monthOf(first.date) : null }),
  };
}
