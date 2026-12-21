'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Handshake } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { AskAgent, OUTBOUND, STAGES, TextItem } from '@/components/growth';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const MAX = 20; // recipients per request, checked again by the server

export default function SalesPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const home = `/w/${workspaceId}/b/${businessId}`;
  const [filter, setFilter] = useState({ stage: '', q: '' });
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';

  const query = `limit=100${filter.stage ? `&stage=${filter.stage}` : ''}${filter.q.trim() ? `&q=${encodeURIComponent(filter.q.trim())}` : ''}`;
  const load = useCallback(async () => {
    try {
      const [pipeline, leads, emails, outbound, services] = await Promise.all(['sales/pipeline', `sales/leads?${query}`, 'content?channel=email&limit=50', 'sales/outbound?limit=10', 'integrations'].map((p) => api(`${base}/${p}`)));
      setData({ pipeline: pipeline.data, leads: leads.data, more: Boolean(leads.nextCursor), emails: emails.data, outbound: outbound.data, services: Object.fromEntries(services.data.services.map((s) => [s.key, s.connection])) });
      setError(null);
    } catch (e) { setError(e.message); }
  }, [base, query]);
  useBusinessEvents(base, load);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(0, MAX)));

  return (
    <>
      <PageHeader title="Sales" description="Your leads and emails to them. No AI outside this PC sees who your leads are." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={base} />
        {data ? (
          <>
            <Pipeline pipeline={data.pipeline} stage={filter.stage} onPick={(stage) => setFilter({ ...filter, stage: stage === filter.stage ? '' : stage })} />
            <Card>
              <CardHeader>
                <div><CardTitle>Leads</CardTitle><CardDescription>{picked.length ? `${picked.length} chosen (at most ${MAX})` : 'Choose leads to email them or save them in HubSpot'}</CardDescription></div>
                <Input value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Search" aria-label="Search leads" className="h-8 w-44 text-xs" />
              </CardHeader>
              <CardContent className="space-y-4">
                {data.leads.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">{data.leads.map((l) => (
                    <li key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                      {canWrite ? <input type="checkbox" checked={picked.includes(l.id)} disabled={!picked.includes(l.id) && picked.length >= MAX} onChange={() => toggle(l.id)} aria-label={`Choose ${l.name}`} /> : null}
                      <Link href={`${home}/sales/${l.id}`} className="min-w-0 flex-1">
                        <span className="block truncate text-sm hover:underline">{l.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{[l.company, l.email].filter(Boolean).join(' · ') || 'No details yet'}</span>
                      </Link>
                      {l.doNotContact ? <Badge tone="warning">Do not contact</Badge> : null}
                      <Badge tone={l.stage === 'won' ? 'success' : 'default'}>{STAGES[l.stage]}</Badge>
                    </li>
                  ))}</ul>
                ) : <EmptyState icon={Handshake} title={filter.stage || filter.q ? 'No lead fits' : 'No leads yet'}>{filter.stage || filter.q ? 'Change the search or the stage.' : 'Add one below, or import a list.'}</EmptyState>}
                {data.more ? <p className="text-xs text-muted-foreground">Only the newest 100 are shown. Search to find others.</p> : null}
                {canWrite && picked.length && data.services.hubspot?.status === 'connected' ? <SaveInHubSpot key={picked.join()} base={base} home={home} leadIds={picked} /> : null}
                {canWrite ? <AddLeads base={base} hubspot={data.services.hubspot?.status === 'connected'} onChange={load} /> : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><div><CardTitle>Emails</CardTitle><CardDescription>Write one text. {'{{first_name}}'}, {'{{name}}'} and {'{{company}}'} are filled in for each lead on this PC.</CardDescription></div></CardHeader>
              <CardContent className="space-y-4">
                {canWrite ? <AskAgent base={base} agentKey="sales" label="Let the Sales agent write one" prefix="Write one email to leads and save it with email.draft. " runsHref={`${home}/agents`} hint="Describe the kind of person, not a real one. Needs autonomy level 2 or higher." placeholder="A short first email to local brokers who have not heard of us" /> : null}
                {data.services.google?.status !== 'connected' ? <p className="text-xs text-muted-foreground">To send from here, <Link href={`${home}/integrations`} className="text-primary hover:underline">connect Gmail</Link>. Until then you can copy the texts.</p> : null}
                {data.emails.length ? <ul className="divide-y divide-border rounded-lg border border-border">{data.emails.map((i) => (
                  <TextItem key={i.id} item={i} base={base} canWrite={canWrite} onChange={load}>
                    {data.services.google?.status === 'connected' ? <SendEmails key={`${i.version}-${picked.join()}`} base={base} home={home} item={i} leadIds={picked} /> : null}
                  </TextItem>
                ))}</ul> : <p className="text-sm text-muted-foreground">No emails yet.</p>}
                {canWrite ? <OwnEmail base={base} onChange={load} /> : null}
              </CardContent>
            </Card>

            {data.outbound.length ? (
              <Card>
                <CardHeader><div><CardTitle>Sent and saved</CardTitle><CardDescription>What was approved, newest first</CardDescription></div></CardHeader>
                <CardContent><ul className="space-y-2 text-xs">{data.outbound.map((o) => (
                  <li key={o.id}><span className="flex items-center justify-between gap-2"><span className="truncate">{o.kind === 'email' ? `Email "${o.subject}"` : 'HubSpot contact'} · <Link href={`${home}/sales/${o.lead.id}`} className="hover:underline">{o.lead.name}</Link></span><Badge tone={OUTBOUND[o.status][0]}>{OUTBOUND[o.status][1]}</Badge></span>
                    {o.error ? <span className="block text-destructive">{o.error}</span> : null}</li>
                ))}</ul></CardContent>
              </Card>
            ) : null}
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Pipeline({ pipeline: p, stage, onPick }) {
  const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency, maximumFractionDigits: 0 });
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" role="group" aria-label="Filter by stage">
      {p.stages.map((s) => (
        <button key={s.stage} type="button" aria-pressed={stage === s.stage} onClick={() => onPick(s.stage)} className="rounded-xl border border-border bg-card px-4 py-3 text-left hover:bg-muted aria-pressed:border-primary">
          <span className="block text-xs text-muted-foreground">{STAGES[s.stage]}</span>
          <span className="block text-lg font-semibold tabular-nums">{s.leads}</span>
          <span className="block text-xs tabular-nums text-muted-foreground">{s.expectedValue ? money.format(s.expectedValue) : 'No value'}</span>
        </button>
      ))}
    </div>
  );
}

const Asked = ({ home }) => <p role="status" className="text-xs">Nothing is sent yet: it waits for approval. <Link href={`${home}/approvals`} className="text-primary hover:underline">Open approvals</Link></p>;

function SaveInHubSpot({ base, home, leadIds }) {
  const [state, setState] = useState({});
  const ask = async () => { setState({ busy: true }); try { await api(`${base}/sales/hubspot`, { method: 'POST', body: { leadIds } }); setState({ asked: true }); } catch (e) { setState({ error: e.message }); } };
  if (state.asked) return <Asked home={home} />;
  return <div className="space-y-2"><Button size="sm" variant="outline" disabled={state.busy} onClick={ask}>Save {leadIds.length} in HubSpot (asks for approval)</Button>{state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}</div>;
}

/** First shows every finished email, then asks for approval of exactly these. */
function SendEmails({ base, home, item, leadIds }) {
  const [view, setView] = useState(null);
  const [state, setState] = useState({});
  const run = async (fn) => { setState({ busy: true }); try { setState(await fn()); } catch (e) { setState({ error: e.message }); } };
  const look = () => run(async () => { setView((await api(`${base}/sales/emails/preview`, { method: 'POST', body: { contentId: item.id, leadIds } })).data); return {}; });
  const ask = () => run(async () => { await api(`${base}/sales/emails`, { method: 'POST', body: { contentId: item.id, version: view.version, leadIds } }); return { asked: true }; });
  if (!view) return (
    <span className="space-y-1">
      <Button size="sm" disabled={state.busy || !leadIds.length || item.unverified.length > 0} onClick={look}>{leadIds.length ? `Prepare for ${leadIds.length} ${leadIds.length === 1 ? 'lead' : 'leads'}` : 'Choose leads above to send'}</Button>
      {state.error ? <span role="alert" className="block text-xs text-destructive">{state.error}</span> : null}
    </span>
  );
  return (
    <div className="w-full space-y-3 rounded-lg border border-border p-4">
      <p className="text-xs text-muted-foreground">From {view.from}. This is exactly what each person gets:</p>
      <ul className="max-h-96 space-y-3 overflow-y-auto">{view.messages.map((m) => <EmailText key={m.leadId} message={m} />)}</ul>
      {state.asked ? <Asked home={home} /> : <div className="flex gap-2"><Button size="sm" disabled={state.busy} onClick={ask}>Ask for approval</Button><Button size="sm" variant="ghost" onClick={() => setView(null)}>Cancel</Button></div>}
      {state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}
    </div>
  );
}
const EmailText = ({ message: m }) => <li className="rounded-md bg-muted/50 p-3 text-xs"><p className="break-words"><span className="text-muted-foreground">To: </span>{m.to}</p><p className="break-words font-medium">{m.subject}</p><p className="mt-2 whitespace-pre-wrap break-words">{m.body}</p></li>;

function AddLeads({ base, hubspot, onChange }) {
  const empty = { name: '', company: '', email: '', phone: '' };
  const [form, setForm] = useState(empty);
  const [state, setState] = useState({});
  const run = async (fn) => { setState({ busy: true }); try { setState(await fn()); await onChange(); } catch (e) { setState({ error: e.message }); } };
  const submit = (e) => { e.preventDefault(); run(async () => { await api(`${base}/sales/leads`, { method: 'POST', body: form }); setForm(empty); return {}; }); };
  const file = (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 900_000) { setState({ error: 'This file is too large. Use at most 1000 rows at once.' }); return; }
    run(async () => ({ result: (await api(`${base}/sales/leads/import`, { method: 'POST', body: { csv: await f.text() } })).data }));
  };
  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        {Object.entries({ name: 'Name', company: 'Company', email: 'Email', phone: 'Phone' }).map(([k, label]) => (
          <div key={k} className="w-40"><Field label={label} htmlFor={`l-${k}`}><Input id={`l-${k}`} type={k === 'email' ? 'email' : 'text'} value={form[k]} maxLength={k === 'phone' ? 50 : 200} required={k === 'name'} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field></div>
        ))}
        <Button type="submit" disabled={state.busy || !form.name.trim()}>Add lead</Button>
      </form>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 font-medium focus-within:ring-2 focus-within:ring-ring hover:bg-muted">Import a CSV file<input type="file" accept=".csv,text/csv" className="sr-only" disabled={state.busy} onChange={file} /></label>
        {hubspot ? <Button size="sm" variant="outline" disabled={state.busy} onClick={() => run(async () => ({ result: (await api(`${base}/sales/leads/import-hubspot`, { method: 'POST' })).data }))}>Import from HubSpot</Button> : null}
        <span className="text-muted-foreground">The first line names the columns: name, email, company, phone, notes.</span>
      </div>
      {state.result ? <div role="status" className="text-xs">{state.result.added} added{state.result.skippedCount ? `, ${state.result.skippedCount} left out:` : '.'}{state.result.more ? ' HubSpot has more contacts than can be imported at once.' : ''}
        <ul className="text-muted-foreground">{state.result.skipped.slice(0, 5).map((s, i) => <li key={i}>{s.row ? `Row ${s.row}: ` : ''}{s.reason}</li>)}</ul></div> : null}
      {state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}
    </div>
  );
}

function OwnEmail({ base, onChange }) {
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  if (!form) return <Button size="sm" variant="outline" onClick={() => setForm({ title: '', body: '' })}>Write one yourself</Button>;
  const submit = async (e) => { e.preventDefault(); setError(null); try { await api(`${base}/content`, { method: 'POST', body: { channel: 'email', ...form } }); setForm(null); await onChange(); } catch (err) { setError(err.message); } };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-border p-4">
      <Field label="Subject" htmlFor="e-title"><Input id="e-title" value={form.title} maxLength={200} required onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <Field label="Text" htmlFor="e-body" hint="Your signature is added automatically."><Textarea id="e-body" rows={7} value={form.body} maxLength={8000} required onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder={'Hi {{first_name}},\n\n…'} /></Field>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <div className="flex gap-2"><Button size="sm" type="submit">Save</Button><Button size="sm" type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
    </form>
  );
}
