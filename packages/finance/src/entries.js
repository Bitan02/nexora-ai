import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError, conflict, notFound, parseCsv } from '@nexora/shared';

/** Fixed lists, so that a report by category never contains the name of a customer. */
export const CATEGORIES = /** @type {const} */ ({
  income: ['sales', 'services', 'subscriptions', 'other_income'],
  expense: ['advertising', 'software', 'contractors', 'salaries', 'equipment', 'travel', 'office', 'fees', 'taxes', 'other_expense'],
});
export const KINDS = /** @type {const} */ (['income', 'expense']);
export const FINANCE_LIMITS = { entries: 20_000, import: 2000 };
const OTHER = { income: 'other_income', expense: 'other_expense' };
const MAX_AMOUNT = 9_999_999_999;

export const amountField = z.number().positive().max(MAX_AMOUNT).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-4, 'At most two decimals');
const fields = {
  date: z.iso.date(), kind: z.enum(KINDS), category: z.enum([...CATEGORIES.income, ...CATEGORIES.expense]),
  description: z.string().trim().max(300).default(''), amount: amountField,
};
export const entryFields = z.strictObject(fields);
/** `alsoSame` gives every entry with the same description this category. */
export const entryPatch = z.strictObject({ date: fields.date, kind: fields.kind, category: fields.category, description: z.string().trim().max(300), amount: amountField, alsoSame: z.boolean() }).partial();

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
const day = (d) => new Date(`${d}T00:00:00Z`);
const fits = ({ kind, category }) => { if (!CATEGORIES[kind].includes(category)) throw new AppError('validation_error', `"${category}" is not a category for ${kind}`); };

export async function addEntry(tx, tenant, entry) {
  fits(entry);
  if (await tx.financeEntry.count({ where: { businessId: tenant.businessId } }) >= FINANCE_LIMITS.entries) throw conflict(`A business can have ${FINANCE_LIMITS.entries} entries`);
  return tx.financeEntry.create({ data: { ...tenantOf(tenant), ...entry, date: day(entry.date), createdById: tenant.userId ?? null } });
}

export async function updateEntry(tx, tenant, id, { alsoSame, ...patch }) {
  const before = await tx.financeEntry.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!before) throw notFound('Entry');
  fits({ ...before, ...patch });
  const entry = await tx.financeEntry.update({ where: { id }, data: { ...patch, ...(patch.date ? { date: day(patch.date) } : {}) } });
  let same = 0;
  if (alsoSame && entry.description) {
    ({ count: same } = await tx.financeEntry.updateMany({ where: { businessId: tenant.businessId, kind: entry.kind, description: entry.description, category: { not: entry.category } }, data: { category: entry.category } }));
  }
  return { entry, same };
}

const COLUMNS = {
  date: ['date', 'booking date', 'transaction date', 'posting date', 'posted date', 'value date'], description: ['description', 'details', 'text', 'memo', 'narration', 'payee', 'reference', 'name'],
  amount: ['amount', 'value', 'sum'], income: ['income', 'credit', 'deposit', 'deposits', 'paid in', 'money in'], expense: ['expense', 'debit', 'withdrawal', 'withdrawals', 'paid out', 'money out'],
  type: ['type', 'kind'], category: ['category'],
};

/** "1,234.50", "1.234,50", "(20)" and "-20 $" as cents. Null when it is not a number. */
export function toCents(text) {
  let s = text.replace(/[\s\u00a0'’]|[\p{Sc}]|\b[A-Z]{3}\b/gu, '').replace('\u2212', '-');
  const negative = /^\(.*\)$/.test(s) || /^-|-$/.test(s);
  s = s.replace(/^\((.*)\)$/, '$1').replace(/^[+-]|-$/g, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return null;
  const at = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  const decimals = at < 0 ? '' : s.slice(at + 1);
  // One separator followed by three digits groups thousands. Nobody writes three decimals in a bank statement.
  const whole = decimals.length === 1 || decimals.length === 2 ? s.slice(0, at) : s;
  if (whole !== s && whole.includes(s[at])) return null;
  if (/[.,]/.test(whole) && !/^\d{1,3}(?:([.,])\d{2,3})(?:\1\d{2,3})*$/.test(whole)) return null; // also 1,00,000 as in India
  const cents = Number(whole.replace(/[.,]/g, '') || 0) * 100 + (whole === s ? 0 : Number(decimals.padEnd(2, '0')));
  return Number.isSafeInteger(cents) ? (negative ? -cents : cents) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const real = (y, m, d) => { const s = `${String(y).padStart(4, '20')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const t = new Date(`${s}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(s) ? s : null; };
const parts = (v) => /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(v)?.slice(1).map(Number);
function toDate(v, order) {
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(v);
  if (m) return real(m[1], m[2], m[3]);
  m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]+(\d{4}|\d{2})$/i.exec(v);
  if (m) { const i = MONTHS.indexOf(m[2].toLowerCase()); return i < 0 ? null : real(m[3], i + 1, m[1]); }
  const p = parts(v);
  return p ? (order === 'mdy' ? real(p[2], p[0], p[1]) : real(p[2], p[1], p[0])) : null;
}

/**
 * Rows of a bank statement or a spreadsheet. Unreadable rows are listed, never guessed.
 * @param {string} text @param {'dmy'|'mdy'|null} [dateOrder] needed when 03/04/2026 could be either
 */
export function entriesFromCsv(text, dateOrder = null) {
  const [head, ...rows] = parseCsv(text);
  const at = {};
  head?.forEach((h, i) => { const name = h.toLowerCase().replaceAll('_', ' ').replace(/\s*\(.*\)$/, ''); const key = Object.keys(COLUMNS).find((k) => COLUMNS[k].includes(name)); if (key) at[key] ??= i; });
  if (at.date === undefined || (at.amount === undefined && at.income === undefined && at.expense === undefined)) throw new AppError('validation_error', 'The first line must name the columns, for example: date, description, amount. Or: date, description, income, expense');
  const get = (r, k) => (at[k] === undefined ? '' : r[at[k]] ?? '');
  const dates = rows.map((r) => parts(get(r, 'date'))).filter(Boolean);
  const dayFirst = dates.some((p) => p[0] > 12); const monthFirst = dates.some((p) => p[1] > 12);
  if (dates.length && !dateOrder && dayFirst === monthFirst) throw new AppError('validation_error', 'Dates like 03/04/2026 can mean two things. Choose whether the day or the month comes first.', { reason: 'date_order' });
  const order = dateOrder ?? (monthFirst ? 'mdy' : 'dmy');
  const entries = []; const skipped = [];
  rows.forEach((r, i) => {
    const row = i + 2; const skip = (reason) => skipped.push({ row, reason });
    const date = toDate(get(r, 'date'), order);
    if (!date) return skip('The date is not clear');
    let cents;
    if (get(r, 'amount')) cents = toCents(get(r, 'amount'));
    else {
      const [into, out] = [get(r, 'income'), get(r, 'expense')].map((v) => (v ? toCents(v) : 0));
      cents = into === null || out === null || (into && out) ? null : Math.abs(into) - Math.abs(out);
    }
    if (cents === null || Math.abs(cents) > MAX_AMOUNT * 100) return skip('The amount is not clear');
    if (!cents) return skip('The amount is zero');
    const type = get(r, 'type').toLowerCase();
    const kind = ['expense', 'debit'].includes(type) ? 'expense' : ['income', 'credit'].includes(type) ? 'income' : cents < 0 ? 'expense' : 'income';
    const category = get(r, 'category').toLowerCase().replaceAll(' ', '_');
    return entries.push({ row, date, kind, cents: Math.abs(cents), description: get(r, 'description').replace(/\s+/g, ' ').slice(0, 300), category: CATEGORIES[kind].includes(category) ? category : null });
  });
  return { entries, skipped };
}

/** Adds rows of a file. Rows that an earlier file already had are left out, and a known description keeps the category the owner gave it. */
export async function importEntries(tx, tenant, { entries, skipped }) {
  if (entries.length + skipped.length > FINANCE_LIMITS.import) throw new AppError('validation_error', `At most ${FINANCE_LIMITS.import} rows at once`);
  const where = { businessId: tenant.businessId };
  const times = new Map();
  const rows = entries.map((e) => {
    // Two equal payments on one day are two payments, so equal rows are counted.
    const same = JSON.stringify([e.date, e.kind, e.cents, e.description]);
    times.set(same, (times.get(same) ?? 0) + 1);
    return { ...e, importKey: createHash('sha256').update(`${same}#${times.get(same)}`).digest('hex') };
  });
  const there = new Set((await tx.financeEntry.findMany({ where: { ...where, importKey: { in: rows.map((r) => r.importKey) } }, select: { importKey: true } })).map((r) => r.importKey));
  const learned = new Map((await tx.financeEntry.findMany({ where: { ...where, description: { in: [...new Set(rows.map((r) => r.description).filter(Boolean))] }, category: { notIn: Object.values(OTHER) } }, orderBy: { updatedAt: 'asc' }, select: { kind: true, description: true, category: true } }))
    .map((r) => [`${r.kind}:${r.description}`, r.category]));
  const fresh = rows.filter((r) => { if (there.has(r.importKey)) skipped.push({ row: r.row, reason: 'Already there' }); return !there.has(r.importKey); });
  if (await tx.financeEntry.count({ where }) + fresh.length > FINANCE_LIMITS.entries) throw conflict(`A business can have ${FINANCE_LIMITS.entries} entries`);
  await tx.financeEntry.createMany({ data: fresh.map((r) => ({
    ...tenantOf(tenant), date: day(r.date), kind: r.kind, category: r.category ?? learned.get(`${r.kind}:${r.description}`) ?? OTHER[r.kind], description: r.description,
    amount: (r.cents / 100).toFixed(2), importKey: r.importKey, createdById: tenant.userId ?? null })) });
  return { added: fresh.length, skipped: skipped.sort((a, b) => a.row - b.row) };
}

export async function setBudget(tx, tenant, category, monthlyLimit) {
  if (!CATEGORIES.expense.includes(category)) throw new AppError('validation_error', 'A budget needs a category for expenses');
  const key = { businessId: tenant.businessId, category };
  if (monthlyLimit === null) await tx.financeBudget.deleteMany({ where: key });
  else await tx.financeBudget.upsert({ where: { businessId_category: key }, create: { ...tenantOf(tenant), category, monthlyLimit }, update: { monthlyLimit } });
}
