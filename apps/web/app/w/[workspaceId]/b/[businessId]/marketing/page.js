'use client';
import { useCallback, useState } from 'react';
import { useParams } from 'next/navigation';
import { Megaphone } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { AskAgent, CHANNELS, Remove, TextItem } from '@/components/growth';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const STATUS = { draft: ['default', 'Draft'], active: ['primary', 'Running'], done: ['success', 'Finished'] };

export default function MarketingPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [list, setList] = useState(null);
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';
  const load = useCallback(async (choice) => {
    try {
      const { data } = await api(`${base}/campaigns?limit=100`);
      const id = data.some((c) => c.id === choice) ? choice : data[0]?.id;
      setOpen(id ? (await api(`${base}/campaigns/${id}`)).data : null);
      setList(data); setError(null);
    } catch (e) { setError(e.message); }
  }, [base]);
  const refresh = useCallback(() => load(picked), [load, picked]);
  useBusinessEvents(base, refresh);
  const pick = (id) => { setPicked(id); load(id); };

  return (
    <>
      <PageHeader title="Marketing" description="Campaigns and their texts. NEXORA does not publish posts: you copy them and post them yourself." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={base} />
        {canWrite ? (
          <Card>
            <CardHeader><div><CardTitle>New campaign</CardTitle><CardDescription>The Marketing agent uses your business profile and documents</CardDescription></div></CardHeader>
            <CardContent className="space-y-4">
              <AskAgent base={base} agentKey="marketing" label="What should it promote?" prefix="Write a marketing campaign with finished texts and save it with campaign.create. " runsHref={`/w/${workspaceId}/b/${businessId}/agents`}
                hint="Needs autonomy level 2 or higher in the settings of this business." placeholder="Our listing videos for brokers, for the start of the spring season. 3 LinkedIn posts and 1 blog article." />
              <OwnCampaign base={base} onCreated={pick} />
            </CardContent>
          </Card>
        ) : null}
        {list ? list.length ? (
          <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
            <Card className="self-start">
              <CardHeader><CardTitle>Campaigns</CardTitle></CardHeader>
              <CardContent>
                <ul className="space-y-1">{list.map((c) => (
                  <li key={c.id}><button type="button" aria-current={c.id === open?.id} onClick={() => pick(c.id)} className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted aria-[current=true]:bg-muted">
                    <span className="block truncate">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">{c.content.length} {c.content.length === 1 ? 'text' : 'texts'}{c.content.some((x) => x.unverified.length) ? ' · claims to check' : ''}</span>
                  </button></li>
                ))}</ul>
              </CardContent>
            </Card>
            {open ? <Campaign key={open.id} campaign={open} base={base} canWrite={canWrite} canDelete={role === 'owner' || role === 'admin'} onChange={refresh} /> : null}
          </div>
        ) : <EmptyState icon={Megaphone} title="No campaigns yet">Describe what you want to promote above.</EmptyState> : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function OwnCampaign({ base, onCreated }) {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    try { const { data } = await api(`${base}/campaigns`, { method: 'POST', body: { name } }); setName(''); onCreated(data.id); } catch (err) { setError(err.message); }
  };
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">Or start an empty one and write it yourself</summary>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2">
        <Input value={name} maxLength={150} required aria-label="Name of the campaign" placeholder="Name of the campaign" onChange={(e) => setName(e.target.value)} className="h-8 max-w-xs text-xs" />
        <Button size="sm" variant="outline" type="submit" disabled={!name.trim()}>Create</Button>
        {error ? <span role="alert" className="text-destructive">{error}</span> : null}
      </form>
    </details>
  );
}

function Campaign({ campaign: c, base, canWrite, canDelete, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const url = `${base}/campaigns/${c.id}`;
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); await onChange(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Card>
      <CardHeader>
        <div className="min-w-0"><CardTitle className="break-words">{c.name}</CardTitle><CardDescription>{[c.goal, c.audience].filter(Boolean).join(' · ') || 'No goal written down'}</CardDescription></div>
        {canWrite ? <Select aria-label="Status of the campaign" className="h-8 w-32 text-xs" value={c.status} disabled={busy} onChange={(e) => act(() => api(url, { method: 'PATCH', body: { status: e.target.value } }))}>{Object.entries(STATUS).map(([k, [, v]]) => <option key={k} value={k}>{v}</option>)}</Select>
          : <Badge tone={STATUS[c.status][0]}>{STATUS[c.status][1]}</Badge>}
      </CardHeader>
      <CardContent className="space-y-4">
        {c.content.length ? <ul className="divide-y divide-border rounded-lg border border-border">{c.content.map((i) => <TextItem key={i.id} item={i} base={base} canWrite={canWrite} onChange={onChange} />)}</ul>
          : <p className="text-sm text-muted-foreground">No texts yet.</p>}
        {canWrite ? <NewText base={base} campaignId={c.id} onChange={onChange} /> : null}
        {canDelete ? <Remove what="the campaign and all its texts" busy={busy} onConfirm={() => act(() => api(url, { method: 'DELETE' }))} /> : null}
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function NewText({ base, campaignId, onChange }) {
  const empty = { channel: 'linkedin', title: '', body: '', plannedFor: '' };
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  if (!form) return <Button size="sm" variant="outline" onClick={() => setForm(empty)}>Add a text</Button>;
  const set = (patch) => setForm({ ...form, ...patch });
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    try { await api(`${base}/content`, { method: 'POST', body: { ...form, plannedFor: form.plannedFor || null, campaignId } }); setForm(null); await onChange(); } catch (err) { setError(err.message); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-border p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Where" htmlFor="n-channel"><Select id="n-channel" value={form.channel} onChange={(e) => set({ channel: e.target.value })}>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Planned for" htmlFor="n-date"><Input id="n-date" type="date" value={form.plannedFor} onChange={(e) => set({ plannedFor: e.target.value })} /></Field>
      </div>
      <Field label={form.channel === 'email' ? 'Subject' : 'Title'} htmlFor="n-title"><Input id="n-title" value={form.title} maxLength={200} required onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label="Text" htmlFor="n-body"><Textarea id="n-body" rows={5} value={form.body} maxLength={8000} required onChange={(e) => set({ body: e.target.value })} /></Field>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <div className="flex gap-2"><Button size="sm" type="submit">Save</Button><Button size="sm" type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
    </form>
  );
}
