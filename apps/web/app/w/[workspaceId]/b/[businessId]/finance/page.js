'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { AskAgent } from '@/components/growth';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const label = (c) => c.replaceAll('_', ' ').replace(/^./, (x) => x.toUpperCase());
const monthName = (m, style = 'short') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: style, year: 'numeric' });
const today = () => new Date().toISOString().slice(0, 10);

export default function FinancePage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [report, setReport] = useState(null);
  const [entries, setEntries] = useState(null);
  const [filter, setFilter] = useState({ month: '', q: '' });
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';
  const canShare = role === 'owner' || role === 'admin';
  const query = `limit=100${filter.month ? `&month=${filter.month}` : ''}${filter.q.trim() ? `&q=${encodeURIComponent(filter.q.trim())}` : ''}`;
  const load = useCallback(async () => {
    try {
      const [r, e] = await Promise.all([api(`${base}/finance/report`), api(`${base}/finance/entries?${query}`)]);
      setReport(r.data); setEntries(e); setError(null);
    } catch (e) { setError(e.message); }
  }, [base, query]);
  useBusinessEvents(base, load);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  if (!report) return <><PageHeader title="Finance" description="Income, expenses and budgets." /><p className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground" role={error ? 'alert' : undefined}>{error ?? 'Loading…'}</p></>;

  const money = (v) => new Intl.NumberFormat(undefined, { style: 'currency', currency: report.currency }).format(v);
  const now = report.months.at(-1);
  const shown = report.months.filter((m) => m === now || (report.firstMonth && m.month >= report.firstMonth));
  return (
    <>
      <PageHeader title="Finance" description="Income, expenses and budgets. NEXORA only records money: it can't pay or transfer anything." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={base} />
        <div className="grid gap-3 sm:grid-cols-3">
          {[['Income', now.income], ['Expenses', now.expenses], ['Profit', now.profit]].map(([name, v]) => (
            <div key={name} className="rounded-xl border border-border bg-card px-4 py-3">
              <span className="block text-xs text-muted-foreground">{name} in {monthName(now.month, 'long')} so far</span>
              <span className="block text-lg font-semibold tabular-nums">{money(v)}</span>
            </div>
          ))}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><div><CardTitle>By month</CardTitle><CardDescription>{report.outlook ? `Outlook: about ${money(report.outlook.monthlyProfit)} profit a month, the ${report.outlook.method}` : 'An outlook needs entries in each of the last 3 complete months'}</CardDescription></div></CardHeader>
            <CardContent>
              <table className="w-full text-sm tabular-nums">
                <thead><tr className="text-right text-xs text-muted-foreground"><th className="pb-2 text-left font-normal">Month</th><th className="pb-2 font-normal">Income</th><th className="pb-2 font-normal">Expenses</th><th className="pb-2 font-normal">Profit</th></tr></thead>
                <tbody>{shown.toReversed().map((m) => <tr key={m.month} className="border-t border-border text-right"><td className="py-1.5 text-left">{monthName(m.month)}{m === now ? ' (so far)' : ''}</td><td>{money(m.income)}</td><td>{money(m.expenses)}</td><td className={m.profit < 0 ? 'text-destructive' : ''}>{money(m.profit)}</td></tr>)}</tbody>
              </table>
            </CardContent>
          </Card>
          <Budgets report={report} money={money} base={base} canWrite={canWrite} onChange={load} />
        </div>

        <Card>
          <CardHeader>
            <div><CardTitle>Entries</CardTitle><CardDescription>{report.entries} in total, newest first</CardDescription></div>
            <div className="flex flex-wrap gap-2">
              <Input type="month" aria-label="Month" value={filter.month} onChange={(e) => setFilter({ ...filter, month: e.target.value })} className="h-8 w-40 text-xs" />
              <Input value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Search" aria-label="Search entries" className="h-8 w-36 text-xs" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {canWrite ? <AddEntries base={base} categories={report.allCategories} onChange={load} /> : null}
            {entries.data.length ? <ul className="divide-y divide-border rounded-lg border border-border">{entries.data.map((e) => <Entry key={`${e.id}-${e.updatedAt}`} entry={e} money={money} base={base} categories={report.allCategories} canWrite={canWrite} onChange={load} />)}</ul>
              : <EmptyState icon={Wallet} title={report.entries ? 'No entry fits' : 'No entries yet'}>{report.entries ? 'Change the month or the search.' : 'Add one above, or import a file from your bank.'}</EmptyState>}
            {entries.nextCursor ? <p className="text-xs text-muted-foreground">Only the newest 100 are shown. Choose a month to see others.</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><div><CardTitle>Ask the Finance agent</CardTitle><CardDescription>{report.shared ? 'Monthly totals may go to your cloud AI and to Claude' : 'Answered by the AI on this PC, so your figures stay here'}</CardDescription></div></CardHeader>
          <CardContent className="space-y-4">
            {canWrite ? <AskAgent base={base} agentKey="finance" label="Your question" button="Ask" saves={false} isPrivate={!report.shared} runsHref={`/w/${workspaceId}/b/${businessId}/agents`} hint="It explains figures that NEXORA calculated. It is no replacement for an accountant." placeholder="What changed the most in the last months, and what should I look at?" /> : null}
            <Sharing base={base} shared={report.shared} canShare={canShare} onChange={load} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Sharing({ base, shared, canShare, onChange }) {
  const [error, setError] = useState(null);
  const change = async (e) => { setError(null); try { await api(`${base}/finance/sharing`, { method: 'PUT', body: { shared: e.target.checked } }); await onChange(); } catch (err) { setError(err.message); } };
  return (
    <div className="text-xs">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={shared} disabled={!canShare} onChange={change} /><span>Allow monthly totals to leave this PC. <span className="text-muted-foreground">Then Claude, the AI CEO and faster cloud AI can use totals per month and category. Single entries and their descriptions are never shared.</span></span></label>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    </div>
  );
}

function Budgets({ report, money, base, canWrite, onChange }) {
  const [form, setForm] = useState({ category: report.allCategories.expense[0], limit: '' });
  const [error, setError] = useState(null);
  const save = async (category, monthlyLimit) => { setError(null); try { await api(`${base}/finance/budgets`, { method: 'PUT', body: { category, monthlyLimit } }); setForm((f) => ({ ...f, limit: '' })); await onChange(); } catch (e) { setError(e.message); } };
  const limited = new Set(report.budgets.map((b) => b.category));
  const rest = report.categories.filter((c) => c.kind === 'expense' && !limited.has(c.category));
  return (
    <Card>
      <CardHeader><div><CardTitle>Budgets this month</CardTitle><CardDescription>The most you want to spend on a category</CardDescription></div></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {report.budgets.length ? <ul className="space-y-3">{report.budgets.map((b) => (
          <li key={b.category} className="space-y-1">
            <div className="flex items-center justify-between gap-2"><span>{label(b.category)}</span><span className="flex items-center gap-2 text-xs tabular-nums">{b.over ? <Badge tone="warning">Over budget</Badge> : null}{money(b.spent)} of {money(b.monthlyLimit)}{canWrite ? <Button size="sm" variant="ghost" aria-label={`Remove the budget for ${label(b.category)}`} onClick={() => save(b.category, null)}>Remove</Button> : null}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className={`h-full ${b.over ? 'bg-amber-500' : 'bg-primary'}`} style={{ width: `${Math.min(100, (b.spent / b.monthlyLimit) * 100)}%` }} /></div>
          </li>
        ))}</ul> : <p className="text-muted-foreground">No budgets yet.</p>}
        {rest.length ? <p className="text-xs text-muted-foreground">Without a budget: {rest.map((c) => `${label(c.category)} ${money(c.total)}`).join(', ')}</p> : null}
        {canWrite ? (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); save(form.category, Number(form.limit)); }}>
            <Select aria-label="Category" className="h-8 w-40 text-xs" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{report.allCategories.expense.map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select>
            <Input type="number" min="0.01" step="0.01" required aria-label="Limit per month" placeholder="Limit per month" className="h-8 w-36 text-xs" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} />
            <Button size="sm" type="submit" variant="outline">Set</Button>
          </form>
        ) : null}
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function AddEntries({ base, categories, onChange }) {
  const [form, setForm] = useState({ date: today(), kind: 'expense', category: 'software', description: '', amount: '' });
  const [order, setOrder] = useState('');
  const [state, setState] = useState({});
  const run = async (fn) => { setState({ busy: true }); try { setState(await fn()); await onChange(); } catch (e) { setState({ error: e.message }); } };
  const submit = (e) => { e.preventDefault(); run(async () => { await api(`${base}/finance/entries`, { method: 'POST', body: { ...form, amount: Number(form.amount) } }); setForm((f) => ({ ...f, description: '', amount: '' })); return {}; }); };
  const file = (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 900_000) { setState({ error: 'This file is too large. Use at most 2000 rows at once.' }); return; }
    run(async () => ({ result: (await api(`${base}/finance/import`, { method: 'POST', body: { csv: await f.text(), dateOrder: order || null } })).data }));
  };
  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="w-36"><Field label="Date" htmlFor="f-date"><Input id="f-date" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field></div>
        <div className="w-28"><Field label="Kind" htmlFor="f-kind"><Select id="f-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, category: categories[e.target.value][0] })}><option value="expense">Expense</option><option value="income">Income</option></Select></Field></div>
        <div className="w-36"><Field label="Category" htmlFor="f-cat"><Select id="f-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{categories[form.kind].map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select></Field></div>
        <div className="w-44"><Field label="Description" htmlFor="f-desc"><Input id="f-desc" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field></div>
        <div className="w-28"><Field label="Amount" htmlFor="f-amount"><Input id="f-amount" type="number" min="0.01" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field></div>
        <Button type="submit" disabled={state.busy}>Add</Button>
      </form>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 font-medium focus-within:ring-2 focus-within:ring-ring hover:bg-muted">Import a CSV file<input type="file" accept=".csv,text/csv" className="sr-only" disabled={state.busy} onChange={file} /></label>
        <Select aria-label="How dates are written in the file" className="h-8 w-52 text-xs" value={order} onChange={(e) => setOrder(e.target.value)}><option value="">Dates: find out</option><option value="dmy">Dates: day first (31/12)</option><option value="mdy">Dates: month first (12/31)</option></Select>
        <span className="text-muted-foreground">Needs a first line like: date, description, amount. Importing a file twice adds nothing twice.</span>
      </div>
      {state.result ? <div role="status" className="text-xs">{state.result.added} added{state.result.skippedCount ? `, ${state.result.skippedCount} left out:` : '.'}<ul className="text-muted-foreground">{state.result.skipped.slice(0, 5).map((s) => <li key={s.row}>Row {s.row}: {s.reason}</li>)}</ul></div> : null}
      {state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}
    </div>
  );
}

function Entry({ entry: e, money, base, categories, canWrite, onChange }) {
  const [asking, setAsking] = useState(false);
  const [same, setSame] = useState(null);
  const [error, setError] = useState(null);
  const url = `${base}/finance/entries/${e.id}`;
  const act = async (fn) => { setError(null); try { await fn(); await onChange(); } catch (err) { setError(err.message); } };
  const choose = (category, alsoSame) => act(() => api(url, { method: 'PATCH', body: { category, alsoSame } }));
  return (
    <li className="px-4 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-24 text-xs tabular-nums text-muted-foreground">{e.date}</span>
        <span className="min-w-0 flex-1 break-words">{e.description || label(e.category)}</span>
        {canWrite ? <Select aria-label="Category" className="h-8 w-36 text-xs" value={same ?? e.category} onChange={(x) => (e.description ? setSame(x.target.value) : choose(x.target.value, false))}>{categories[e.kind].map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select> : <span className="text-xs">{label(e.category)}</span>}
        <span className="w-28 text-right tabular-nums">{e.kind === 'expense' ? '−' : '+'}{money(e.amount)}</span>
        {canWrite ? (asking ? <span className="flex gap-1"><Button size="sm" variant="destructive" onClick={() => act(() => api(url, { method: 'DELETE' }))}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep</Button></span> : <Button size="sm" variant="ghost" aria-label={`Delete the entry of ${e.date}`} onClick={() => setAsking(true)}>Delete</Button>) : null}
      </div>
      {same ? <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span>Use &quot;{label(same)}&quot; for</span><Button size="sm" onClick={() => choose(same, true)}>all &quot;{e.description.slice(0, 40)}&quot;</Button><Button size="sm" variant="outline" onClick={() => choose(same, false)}>only this one</Button><Button size="sm" variant="ghost" onClick={() => setSame(null)}>Cancel</Button></div> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </li>
  );
}
