'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ClipboardList } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { AskAgent, Remove } from '@/components/growth';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const FROM = { ai: 'Written by an agent', claude: 'Written by Claude', person: 'Written by you' };

export default function OperationsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const home = `/w/${workspaceId}/b/${businessId}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const canWrite = role !== 'viewer';
  const load = useCallback(async () => {
    try { const [w, p] = await Promise.all([api(`${base}/operations/workload`), api(`${base}/operations/procedures?limit=100`)]); setData({ workload: w.data, procedures: p.data }); setError(null); } catch (e) { setError(e.message); }
  }, [base]);
  useBusinessEvents(base, load);

  return (
    <>
      <PageHeader title="Operations" description="What is stuck, and how things are done." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={base} />
        {data ? (
          <>
            <Card>
              <CardHeader><div><CardTitle>What needs you</CardTitle><CardDescription>{data.workload.tickets.medianHoursToFirstAnswer === null ? 'No answered tickets in the last 30 days yet' : `Customers usually get a first answer after ${data.workload.tickets.medianHoursToFirstAnswer} hours`}</CardDescription></div></CardHeader>
              <CardContent>
                {data.workload.bottlenecks.length ? <ul className="space-y-2 text-sm">{data.workload.bottlenecks.map((b) => (
                  <li key={b.text}>{b.area === 'operations' ? b.text : <Link href={`${home}/${b.area}`} className="hover:underline">{b.text}</Link>}</li>
                ))}</ul> : <p className="text-sm text-muted-foreground">Nothing is stuck.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><div><CardTitle>Procedures</CardTitle><CardDescription>Once in use, every agent knows them, and drafts for customers follow them</CardDescription></div>{canWrite && !adding ? <Button size="sm" variant="outline" onClick={() => setAdding(true)}>Write one yourself</Button> : null}</CardHeader>
              <CardContent className="space-y-4">
                {adding ? <ProcedureForm start={{ title: '', purpose: '', steps: [] }} onCancel={() => setAdding(false)} onSave={async (body) => { await api(`${base}/operations/procedures`, { method: 'POST', body }); setAdding(false); await load(); }} /> : null}
                {canWrite ? <AskAgent base={base} agentKey="operations" label="Let the Operations agent write one" prefix="Write one procedure and save it with procedure.create. " runsHref={`${home}/agents`} hint="Needs autonomy level 2 or higher in the settings of this business." placeholder="How we handle a refund request, from the first message to the end" /> : null}
                {data.procedures.length ? <ul className="divide-y divide-border rounded-lg border border-border">{data.procedures.map((p) => <Procedure key={`${p.id}-${p.version}`} procedure={p} url={`${base}/operations/procedures/${p.id}`} canWrite={canWrite} canDelete={role === 'owner' || role === 'admin'} onChange={load} />)}</ul>
                  : <EmptyState icon={ClipboardList} title="No procedures yet">Describe above how something should be done.</EmptyState>}
              </CardContent>
            </Card>
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Procedure({ procedure: p, url, canWrite, canDelete, onChange }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); await onChange(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const active = p.status === 'active';
  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{FROM[p.origin]}</span><Badge tone={active ? 'success' : p.memoryId ? 'warning' : 'default'}>{active ? 'In use' : p.memoryId ? 'Changed, older wording in use' : 'Draft'}</Badge></div>
      {editing ? <ProcedureForm start={p} onCancel={() => setEditing(false)} onSave={async (body) => { await api(url, { method: 'PATCH', body: { ...body, version: p.version } }); setEditing(false); await onChange(); }} /> : (
        <>
          <p className="break-words text-sm font-medium">{p.title}</p>
          {p.purpose ? <p className="break-words text-sm text-muted-foreground">{p.purpose}</p> : null}
          <ol className="list-decimal space-y-1 pl-5 text-sm">{p.steps.map((s, i) => <li key={i} className="break-words">{s}</li>)}</ol>
          {canWrite ? <div className="flex flex-wrap gap-2">
            {active ? null : <Button size="sm" disabled={busy} onClick={() => act(() => api(`${url}/activate`, { method: 'POST', body: { version: p.version } }))}>Put into use</Button>}
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Change</Button>
            {canDelete ? <Remove what="this procedure" busy={busy} onConfirm={() => act(() => api(url, { method: 'DELETE' }))} /> : null}
          </div> : null}
        </>
      )}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </li>
  );
}

function ProcedureForm({ start, onSave, onCancel }) {
  const [form, setForm] = useState({ title: start.title, purpose: start.purpose, steps: start.steps.join('\n') });
  const [state, setState] = useState({});
  const submit = async (e) => {
    e.preventDefault(); setState({ busy: true });
    try { await onSave({ ...form, steps: form.steps.split('\n').map((s) => s.trim()).filter(Boolean) }); } catch (err) { setState({ error: err.message }); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-border p-4">
      <Field label="Title" htmlFor="p-title"><Input id="p-title" required maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <Field label="When and why" htmlFor="p-purpose"><Input id="p-purpose" maxLength={400} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} /></Field>
      <Field label="Steps" htmlFor="p-steps" hint="One step per line, at most 15. Everything together at most 1200 characters."><Textarea id="p-steps" required rows={7} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} /></Field>
      {state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}
      <div className="flex gap-2"><Button size="sm" type="submit" disabled={state.busy}>Save as draft</Button><Button size="sm" type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
