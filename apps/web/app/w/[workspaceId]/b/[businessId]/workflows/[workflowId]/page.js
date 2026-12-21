'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { Report } from '@/components/report';
import { TaskBadge, WorkflowBadge } from '@/components/workflows';
import { WorkflowGraph } from '@/components/workflow-graph';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

/** One plain sentence about what is happening right now. */
function progress(wf, nameOf) {
  if (wf.status !== 'running') return null;
  if (!wf.tasks.length) return 'The CEO is planning the work.';
  const now = wf.tasks.filter((t) => t.status === 'running');
  if (now.length) return `${now.map((t) => `${nameOf(t.agentKey)} is on task ${t.position}`).join(', ')}.`;
  return wf.tasks.some((t) => t.status === 'pending') ? 'Starting the next tasks.' : 'The CEO is checking the results and writing the report.';
}

export default function WorkflowPage() {
  const { businessId, workflowId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const href = `/w/${workspaceId}/b/${businessId}`;
  const path = `${base}/workflows/${workflowId}`;
  const [wf, setWf] = useState(null);
  const [names, setNames] = useState({});
  const nameOf = (key) => names[key] ?? key;
  const [error, setError] = useState(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [saved, setSaved] = useState(false);
  const canRun = role !== 'viewer';

  const load = useCallback(() => api(path).then((r) => setWf(r.data), (e) => setError(e.message)), [path]);
  useBusinessEvents(base, load);
  useEffect(() => { api(`${base}/agents`).then((r) => setNames(Object.fromEntries(r.data.agents.map((a) => [a.key, a.name]))), () => {}); }, [base]);

  const act = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const command = (c) => act(() => api(`${path}/${c}`, { method: 'POST' }));

  if (!wf) return <div className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground">{error ?? 'Loading…'}</div>;
  const reviewRun = wf.runs.findLast((r) => r.purpose === 'review' && r.status === 'completed');
  const save = () => act(async () => {
    await api(`${base}/agent-runs/${reviewRun.id}/save-plan`, { method: 'POST', body: { title: wf.title } });
    setSaved(true);
  });
  const show = (id) => { setOpenId(id); requestAnimationFrame(() => document.getElementById(`task-${id}`)?.scrollIntoView({ block: 'nearest' })); };
  const open = ['running', 'needs_input', 'paused'].includes(wf.status);

  return (
    <>
      <PageHeader
        eyebrow={<div className="flex gap-1.5"><WorkflowBadge status={wf.status} />{wf.isPrivate ? <Badge>Private</Badge> : null}</div>}
        title={wf.title}
        description={progress(wf, nameOf)}
        actions={canRun ? (
          <div className="flex flex-wrap gap-2">
            {wf.status === 'running' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => command('pause')}>Pause</Button> : null}
            {wf.status === 'paused' ? <Button size="sm" disabled={busy} onClick={() => command('resume')}>Resume</Button> : null}
            {wf.status === 'failed' ? <Button size="sm" disabled={busy} onClick={() => command('retry')}>Try again</Button> : null}
            {open ? <Button size="sm" variant="outline" disabled={busy} onClick={() => window.confirm('Cancel this workflow? Work in progress is thrown away.') && command('cancel')}>Cancel</Button> : null}
          </div>
        ) : null}
      />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {open ? <WorkerNotice basePath={base} /> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {wf.error ? <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">{wf.error}{wf.status === 'failed' ? <span className="block text-xs text-muted-foreground">Finished tasks are kept. &quot;Try again&quot; continues from here.</span> : null}</div> : null}
        {wf.pendingApprovals ? <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">{wf.pendingApprovals} change(s) are waiting for your approval. The workflow continues without them. <Link href={`${href}/approvals`} className="text-primary hover:underline">Open approvals</Link></div> : null}

        {wf.status === 'needs_input' ? (
          <Card>
            <CardHeader><div><CardTitle>The CEO has a question</CardTitle><CardDescription>It asks only once, then plans with your answer.</CardDescription></div></CardHeader>
            <CardContent>
              <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">{wf.questions.map((q, n) => <li key={n}>{q}</li>)}</ul>
              {canRun ? (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); act(() => api(`${path}/answer`, { method: 'POST', body: { answer: answer.trim() } })); }}>
                  <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={4000} aria-label="Your answer" />
                  <Button size="sm" type="submit" disabled={busy || !answer.trim()}>Send answer</Button>
                </form>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {wf.output ? (
          <Card>
            <CardHeader><div><CardTitle>Final report</CardTitle><CardDescription>Written by the AI CEO from the task results</CardDescription></div>
              {reviewRun && canRun ? <Button size="sm" variant="outline" disabled={busy || saved} onClick={save}>{saved ? 'Saved to Plans' : 'Save as plan'}</Button> : null}</CardHeader>
            <CardContent><Report output={wf.output} approvalsHref={`${href}/approvals`} /></CardContent>
          </Card>
        ) : null}

        {wf.tasks.length ? (
          <Card>
            <CardHeader><div><CardTitle>Steps</CardTitle><CardDescription>Lines show which task waits for which. Choose a task to read it below.</CardDescription></div></CardHeader>
            <CardContent><WorkflowGraph workflow={wf} nameOf={nameOf} selected={openId} onSelect={show} /></CardContent>
          </Card>
        ) : null}
        {wf.tasks.length ? (
          <Card>
            <CardHeader><CardTitle>Tasks</CardTitle></CardHeader>
            <CardContent>
              <ol className="divide-y divide-border rounded-lg border border-border">
                {wf.tasks.map((t) => {
                  const run = wf.runs.findLast((r) => r.taskId === t.id && r.status === 'completed');
                  return (
                    <li key={t.id} id={`task-${t.id}`} className="scroll-mt-20 px-4 py-3">
                      <button type="button" className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                        <span className="min-w-0"><span className="block truncate text-sm hover:underline">{t.position}. {t.title}</span>
                          <span className="block text-xs text-muted-foreground">{nameOf(t.agentKey)}{t.dependsOn.length ? ` · after ${t.dependsOn.join(' and ')}` : ''}{t.revision ? ' · sent back once by the CEO' : ''}</span></span>
                        <TaskBadge status={t.status} />
                      </button>
                      {openId === t.id ? (
                        <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-4 text-xs">
                          <p className="whitespace-pre-wrap break-words">{t.instruction}</p>
                          <p className="break-words text-muted-foreground">Done when: {t.acceptance}</p>
                          {t.feedback ? <p className="break-words text-muted-foreground">CEO feedback: {t.feedback}</p> : null}
                          {t.error ? <p className="break-words">{t.error}</p> : null}
                          {run ? <TaskResult key={run.id} base={base} run={run} approvalsHref={`${href}/approvals`} /> : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader><div><CardTitle>Goal</CardTitle><CardDescription>AI cost so far: est. ${wf.costUsd.toFixed(3)} at list price, stops at ${wf.budgetUsd.toFixed(2)}</CardDescription></div></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="whitespace-pre-wrap break-words">{wf.goal}</p>
            {wf.answer ? <p className="break-words text-xs text-muted-foreground">Your answer: {wf.answer}</p> : null}
            {wf.assumptions.length ? <div className="text-xs"><p className="mb-1 font-medium">What the CEO assumed</p><ul className="list-disc space-y-1 pl-5 text-muted-foreground">{wf.assumptions.map((a, n) => <li key={n}>{a}</li>)}</ul></div> : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function TaskResult({ base, run, approvalsHref }) {
  const [output, setOutput] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api(`${base}/agent-runs/${run.id}`).then((r) => setOutput(r.data.output), (e) => setError(e.message)); }, [base, run.id]);
  if (error) return <p role="alert" className="text-destructive">{error}</p>;
  return output ? <><Report output={output} approvalsHref={approvalsHref} /><p className="text-muted-foreground">{run.model}</p></> : <p className="text-muted-foreground">Loading…</p>;
}
