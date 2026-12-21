'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { AUTONOMY } from './business-form';
import { Button } from './ui/button';
import { Field, Input, Select } from './ui/input';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

const EMPTY = { choice: '', perDay: 3, days: 30 };
const idOf = (c) => `${c.agentKey}|${c.tool}`;
const date = (d) => new Date(d).toLocaleDateString();

/** The rules that let an agent act without asking at level 4. */
export function AutonomyRules({ basePath, settingsHref, canManage }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`${basePath}/autonomy`).then((r) => setData(r.data), (e) => setError(e.message)), [basePath]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <p className={`text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}>{error ?? 'Loading…'}</p>;

  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const chosen = data.choices.find((c) => idOf(c) === form.choice);
  const label = (r) => { const c = data.choices.find((x) => idOf(x) === idOf(r)); return c ? `${c.agent}: ${c.description}` : `${r.agentKey}: ${r.tool}`; };
  const add = (e) => {
    e.preventDefault();
    act(async () => {
      await api(`${basePath}/autonomy/rules`, { method: 'POST', body: { agentKey: chosen.agentKey, tool: chosen.tool, perDay: Number(form.perDay), days: Number(form.days) } });
      setForm(EMPTY);
    });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div><CardTitle>Autonomy level {data.level}</CardTitle><CardDescription>{AUTONOMY[data.level]}</CardDescription></div>
          {canManage ? <Link href={settingsHref} className="shrink-0 text-xs text-primary hover:underline">Change the level</Link> : null}
        </CardHeader>
        <CardContent className="space-y-1 text-xs text-muted-foreground">
          <p>Emails, answers to customers, HubSpot and GitHub always wait for a person, at every level.</p>
          <p>Set level 1 to stop everything agents change or prepare. Waiting requests are checked against the level again when you decide.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><div><CardTitle>Rules for acting without asking</CardTitle><CardDescription>They count only at level 4. A rule covers one action of one agent inside NEXORA, ends by itself, and never applies in a workflow that used web pages.</CardDescription></div></CardHeader>
        <CardContent className="space-y-4">
          {data.level < 4 && data.rules.some((r) => r.active) ? <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">The business is at level {data.level}, so these rules have no effect now. They would at level 4.</p> : null}
          {data.rules.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {data.rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm">{label(r)}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">At most {r.perDay} in 24 hours{r.active ? ` (${r.usedToday} used)` : ''} · made by {r.createdBy ?? 'a former user'} · {r.endedAt ? `ended ${date(r.endedAt)}` : `until ${date(r.expiresAt)}`}</p>
                  </div>
                  <Badge tone={r.active && data.level === 4 ? 'success' : 'default'}>{r.active ? (data.level === 4 ? 'In force' : 'Waiting for level 4') : 'Ended'}</Badge>
                  {r.active && canManage ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api(`${basePath}/autonomy/rules/${r.id}`, { method: 'DELETE' }))}>End rule</Button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No rules: agents ask before every change.</p>}
          {canManage ? (
            <form onSubmit={add} className="space-y-3">
              <Field label="Let this happen without asking" htmlFor="rule" hint={chosen?.effect}>
                <Select id="rule" required value={form.choice} onChange={(e) => setForm({ ...form, choice: e.target.value })}>
                  <option value="">Choose an agent and an action</option>
                  {data.choices.map((c) => <option key={idOf(c)} value={idOf(c)}>{c.agent}: {c.description}</option>)}
                </Select>
              </Field>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Times in 24 hours" htmlFor="per-day"><Input id="per-day" type="number" required min={1} max={data.limits.perDay} className="w-36" value={form.perDay} onChange={(e) => setForm({ ...form, perDay: e.target.value })} /></Field>
                <Field label="For how many days" htmlFor="days"><Input id="days" type="number" required min={1} max={data.limits.days} className="w-36" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></Field>
                <Button type="submit" variant="secondary" disabled={busy || !chosen}>Add rule</Button>
              </div>
            </form>
          ) : <p className="text-xs text-muted-foreground">Only admins can add or end rules.</p>}
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}
