import { describe, it, expect } from 'vitest';
import { buildReport, entriesFromCsv, entryFields, toCents } from '../src/index.js';

describe('amounts', () => {
  it('reads the usual ways to write money and refuses the rest', () => {
    const good = { '12': 1200, '12.5': 1250, '1,234.50': 123450, '1.234,50': 123450, '1,234': 123400, '1.234.567': 123456700, '-20': -2000, '20-': -2000, '(20.00)': -2000, '$ 1 000,00': 100000, '€5': 500, 'USD 7.10': 710, '1,00,000.00': 10000000, '\u22123.10': -310, '.50': 50 };
    for (const [text, cents] of Object.entries(good)) expect(toCents(text), text).toBe(cents);
    for (const bad of ['', 'abc', '1.2.3', '12a', '1,2,3.00', '1.23.45', '--5', '1,234,50']) expect(toCents(bad), bad).toBe(null);
  });
  it('allows only positive amounts with two decimals', () => {
    const e = { date: '2026-12-01', kind: 'income', category: 'sales' };
    expect(entryFields.safeParse({ ...e, amount: 19.99 }).success).toBe(true);
    for (const amount of [0, -1, 1.005, NaN, 1e12]) expect(entryFields.safeParse({ ...e, amount }).success, String(amount)).toBe(false);
    expect(entryFields.safeParse({ ...e, amount: 1, date: '2026-02-30' }).success).toBe(false);
  });
});

describe('bank statements', () => {
  it('reads one amount column, and separate columns for in and out', () => {
    expect(entriesFromCsv('Date,Description,Amount\n2026-12-01,Client  A,"1,500.00"\n2026-12-02,Hosting,-12.30').entries).toEqual([
      { row: 2, date: '2026-12-01', kind: 'income', cents: 150000, description: 'Client A', category: null }, { row: 3, date: '2026-12-02', kind: 'expense', cents: 1230, description: 'Hosting', category: null }]);
    expect(entriesFromCsv('Date;Details;Debit;Credit\n31.12.2026;x;5,00;\n30.12.2026;y;;7,00').entries.map((e) => [e.date, e.kind, e.cents])).toEqual([['2026-12-31', 'expense', 500], ['2026-12-30', 'income', 700]]);
    expect(entriesFromCsv('date,amount,type,category\n2026-01-01,5,Expense,Software\n2026-01-01,5,expense,sales').entries.map((e) => [e.kind, e.category])).toEqual([['expense', 'software'], ['expense', null]]);
  });
  it('asks when the order of day and month is not clear, and never guesses', () => {
    const csv = 'date,amount\n03/04/2026,5';
    expect(() => entriesFromCsv(csv)).toThrow(/two things/);
    expect(entriesFromCsv(csv, 'dmy').entries[0].date).toBe('2026-04-03');
    expect(entriesFromCsv(csv, 'mdy').entries[0].date).toBe('2026-03-04');
    expect(entriesFromCsv('date,amount\n03/04/2026,5\n03/25/26,5').entries.map((e) => e.date)).toEqual(['2026-03-04', '2026-03-25']);
  });
  it('lists rows it can not read', () => {
    const { entries, skipped } = entriesFromCsv('date,amount\n2026-02-30,5\n2026-02-01,abc\n2026-02-01,0\n1 Feb 2026,5');
    expect(entries).toHaveLength(1);
    expect(skipped.map((s) => s.row)).toEqual([2, 3, 4]);
    expect(() => entriesFromCsv('a,b\n1,2')).toThrow(/first line/);
  });
});

describe('report', () => {
  const s = (month, kind, category, total) => ({ month, kind, category, total });
  const sums = [s('2026-09', 'income', 'sales', 1000), s('2026-10', 'income', 'sales', 2000), s('2026-11', 'income', 'sales', 0.1), s('2026-11', 'income', 'services', 0.2), s('2026-11', 'expense', 'software', 300), s('2026-12', 'expense', 'software', 50.01)];
  const o = { sums, budgets: [{ category: 'software', monthlyLimit: 50 }], currency: 'USD', today: new Date('2026-12-21T10:00:00Z') };
  it('adds up in cents, compares budgets and bases the outlook on complete months', () => {
    const r = buildReport({ ...o, first: '2026-09' });
    expect(r.months).toHaveLength(12);
    expect(r.months.slice(-2)).toEqual([{ month: '2026-11', income: 0.3, expenses: 300, profit: -299.7 }, { month: '2026-12', income: 0, expenses: 50.01, profit: -50.01 }]);
    expect(r.budgets).toEqual([{ category: 'software', monthlyLimit: 50, spent: 50.01, over: true }]);
    expect(r.outlook).toMatchObject({ basedOn: ['2026-09', '2026-10', '2026-11'], monthlyIncome: 1000.1, monthlyExpenses: 100, monthlyProfit: 900.1 });
  });
  it('gives no outlook without three complete months', () => {
    expect(buildReport({ ...o, first: '2026-10' }).outlook).toBe(null);
    expect(buildReport({ ...o, sums: [], first: null }).outlook).toBe(null);
  });
});
