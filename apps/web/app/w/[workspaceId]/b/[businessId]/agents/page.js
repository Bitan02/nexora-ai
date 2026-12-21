'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Bot, Play } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const RUN_TONE = { queued: 'default', running: 'primary', completed: 'success', failed: 'warning', cancelled: 'default' };
const ITEM_TONE = { fact: 'success', estimate: 'warning', assumption: 'warning', recommendation: 'primary' };
const ACTION_LABEL = { done: 'Done', waiting_for_approval: 'Waiting for approval', refused: 'Not carried out' };
const TOOL_NOTE = { read: 'reads', draft: 'saves as a proposal', change: 'asks for your approval' };
const isActive = (r) => r.status === 'queued' || r.status === 'running';

export default function AgentsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [info, setInfo] = useState(null);
  const [runs, setRuns] = useState([]);
  const [selected, setSelected] = useState('strategist');
  const [openId, setOpenId] = useState(null);
  const [instruction, setInstruction] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const canRun = role !== 'viewer';
  const canConfigure = role === 'owner' || role === 'admin';

  const load = useCallback(async () => {
    try {
      const [a, r] = await Promise.all([api(`${base}/agents`), api(`${base}/agent-runs?limit=30`)]);
      setInfo(a.data); setRuns(r.data);
    } catch (e) { setError(e.message); }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const working = runs.some(isActive);
  useEffect(() => {
    if (!working) return undefined;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [working, load]);

  const act = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const start = (e) => {
    e.preventDefault();
    act(async () => {
      const { data } = await api(`${base}/agents/${selected}/runs`, { method: 'POST', body: { instruction: instruction.trim(), isPrivate } });
      setInstruction(''); setOpenId(data.id);
    });
  };

  const agent = info?.agents.find((a) => a.key === selected);
  const nameOf = (key) => info?.agents.find((a) => a.key === key)?.name ?? key;

  return (
    <>
      <PageHeader title="Agents" description="Give one agent a job. It works in the background and reports back here." />
      <div className="space-y-4 p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {info && !info.workerOnline ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
            The background worker is not running, so agents will wait in the queue. Start it with <code>npm run dev:worker</code>.
          </div>
        ) : null}

        {info ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader><div><CardTitle>Team</CardTitle><CardDescription>Choose who does the work</CardDescription></div></CardHeader>
              <CardContent className="space-y-1">
                {info.agents.map((a) => (
                  <button key={a.key} type="button" onClick={() => setSelected(a.key)} aria-pressed={a.key === selected}
                    className={cn('flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left', a.key === selected ? 'bg-muted' : 'hover:bg-muted/50')}>
                    <span><span className="block text-sm font-medium">{a.name}</span><span className="block text-xs text-muted-foreground">{a.role}</span></span>
                    {a.enabled ? null : <Badge>Off</Badge>}
                  </button>
                ))}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <div><CardTitle>{agent?.name}</CardTitle><CardDescription>{agent?.capabilities.map((c) => c.replaceAll('_', ' ')).join(', ')}</CardDescription></div>
                {canConfigure && agent ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api(`${base}/agents/${agent.key}`, { method: 'PATCH', body: { enabled: !agent.enabled } }))}>
                    {agent.enabled ? 'Turn off' : 'Turn on'}
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {agent?.tools.map((t) => <li key={t.key}><span className="text-foreground">{t.description}</span> ({TOOL_NOTE[t.kind] ?? t.kind})</li>)}
                </ul>
                {canRun ? (
                  <form onSubmit={start} className="space-y-3">
                    <Textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={8000} rows={4} aria-label="What should this agent do?" placeholder="What should this agent do?" />
                    <label className="flex items-start gap-2 text-xs">
                      <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} className="mt-0.5" />
                      <span>This contains private or customer information. <span className="text-muted-foreground">Only the AI on this PC is used. It is slower, and the agent only returns a result.</span></span>
                    </label>
                    <Button type="submit" disabled={busy || !agent?.enabled || !instruction.trim()}><Play />Start</Button>
                  </form>
                ) : <p className="text-xs text-muted-foreground">Viewers can read results but not start agents.</p>}
              </CardContent>
            </Card>
          </div>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}

        {info ? (
          <Card>
            <CardHeader><div><CardTitle>Runs</CardTitle><CardDescription>Newest first</CardDescription></div><Bot className="size-4 text-muted-foreground" /></CardHeader>
            <CardContent>
              {runs.length ? (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {runs.map((r) => (
                    <li key={r.id} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <button type="button" onClick={() => setOpenId(openId === r.id ? null : r.id)} aria-expanded={openId === r.id} className="min-w-0 flex-1 text-left">
                          <span className="block truncate text-sm hover:underline">{r.instruction}</span>
                          <span className="block text-xs text-muted-foreground">{nameOf(r.agentKey)} · {new Date(r.createdAt).toLocaleString()}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          {r.isPrivate ? <Badge>Private</Badge> : null}
                          <Badge tone={RUN_TONE[r.status]}>{r.status}</Badge>
                          {canRun && isActive(r) ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api(`${base}/agent-runs/${r.id}/cancel`, { method: 'POST' }))}>Cancel</Button> : null}
                        </div>
                      </div>
                      {openId === r.id ? <RunDetail key={`${r.id}:${r.status}`} base={base} run={r} canSave={canRun} approvalsHref={`/w/${workspaceId}/b/${businessId}/approvals`} /> : null}
                    </li>
                  ))}
                </ul>
              ) : <EmptyState title="No runs yet">Pick an agent above and describe a job.</EmptyState>}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </>
  );
}

/** Agent text is always rendered as plain text, so nothing a model writes can run in the page. */
function RunDetail({ base, run, canSave, approvalsHref }) {
  const [full, setFull] = useState(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const finished = !isActive(run);
  useEffect(() => {
    if (finished) api(`${base}/agent-runs/${run.id}`).then((r) => setFull(r.data), (e) => setError(e.message));
  }, [base, run.id, finished]);

  const save = async () => {
    setError(null);
    try {
      await api(`${base}/agent-runs/${run.id}/save-plan`, { method: 'POST', body: { title: run.instruction.slice(0, 120) } });
      setSaved(true);
    } catch (e) { setError(e.message); }
  };

  if (!finished) return <p className="mt-3 text-xs text-muted-foreground">{run.status === 'queued' ? 'Waiting for the worker…' : 'Working…'}</p>;
  const out = full?.output;
  return (
    <div className="mt-3 space-y-4 rounded-lg bg-muted/40 p-4 text-sm">
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {run.error ? <p className="text-xs">{run.error}</p> : null}
      {out ? (
        <>
          <p className="break-words">{out.summary}</p>
          <ul className="space-y-2">
            {out.items.map((i, n) => (
              <li key={n} className="flex items-start gap-2 text-xs"><Badge tone={ITEM_TONE[i.kind]}>{i.kind}</Badge>
                <span className="min-w-0 break-words">{i.text}{i.source ? <span className="text-muted-foreground"> ({i.source.replaceAll('_', ' ')})</span> : null}</span></li>
            ))}
          </ul>
          {out.checks.relabelledFacts ? <p className="text-xs text-muted-foreground">{out.checks.relabelledFacts} claim(s) were presented as facts without a valid source, so they are shown as assumptions.</p> : null}
          {out.deliverable ? <div className="whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-4 leading-relaxed">{out.deliverable}</div> : null}
          {out.actions.length ? (
            <div>
              <p className="mb-1 text-xs font-medium">Actions</p>
              <ul className="space-y-1 text-xs">
                {out.actions.map((a, n) => (
                  <li key={n} className="break-words">{ACTION_LABEL[a.status]}: {a.tool} {a.args?.title ?? a.args?.value ?? ''}{a.detail ? ` (${a.detail})` : ''}{' '}
                    {a.status === 'waiting_for_approval' ? <Link href={approvalsHref} className="text-primary hover:underline">Review</Link> : null}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
      {full ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{full.model ? `${full.model} · ${full.inputTokens + full.outputTokens} tokens · est. $${full.costUsd.toFixed(4)} at list price` : 'No AI was used'}</p>
          {out && canSave ? <Button size="sm" variant="outline" disabled={saved} onClick={save}>{saved ? 'Saved to Plans' : 'Save as plan'}</Button> : null}
        </div>
      ) : !error ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
    </div>
  );
}
