'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useBusinessEvents } from '@/components/live';
import { OUTBOUND, Remove, StageSelect } from '@/components/growth';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

export default function LeadPage() {
  const { businessId, leadId } = useParams();
  const router = useRouter();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const url = `${base}/sales/leads/${leadId}`;
  const back = `/w/${workspaceId}/b/${businessId}/sales`;
  const [lead, setLead] = useState(null);
  const [error, setError] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setLead((await api(url)).data); setError(null); } catch (e) { setError(e.message); } }, [url]);
  useBusinessEvents(base, load);
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const canWrite = role !== 'viewer';

  return (
    <>
      <PageHeader title={lead?.name ?? 'Lead'} description={lead ? [lead.company, lead.source ? `from ${lead.source}` : ''].filter(Boolean).join(' · ') : ''} />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <Link href={back} className="text-xs text-primary hover:underline">All leads</Link>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {lead ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Details key={lead.updatedAt} lead={lead} disabled={!canWrite || busy} canWrite={canWrite} onSave={(body) => act(async () => { await api(url, { method: 'PATCH', body }); await load(); })} />
            <div className="space-y-4">
              <Card>
                <CardHeader><div><CardTitle>History</CardTitle><CardDescription>Notes and what was done</CardDescription></div></CardHeader>
                <CardContent className="space-y-4">
                  {canWrite ? (
                    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => { await api(`${url}/notes`, { method: 'POST', body: { text: note } }); setNote(''); await load(); }); }}>
                      <Input value={note} maxLength={4000} aria-label="New note" placeholder="Called, wants an offer next week" onChange={(e) => setNote(e.target.value)} /><Button type="submit" disabled={busy || !note.trim()}>Add</Button>
                    </form>
                  ) : null}
                  {lead.activities.length ? <ul className="space-y-2 text-sm">{lead.activities.map((a) => <li key={a.id}><span className="block text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString()}</span><span className="whitespace-pre-wrap break-words">{a.text}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">Nothing yet.</p>}
                </CardContent>
              </Card>
              {lead.outbound.length ? (
                <Card>
                  <CardHeader><CardTitle>Sent and saved</CardTitle></CardHeader>
                  <CardContent><ul className="space-y-3 text-xs">{lead.outbound.map((o) => (
                    <li key={o.id} className="space-y-1">
                      <span className="flex items-center justify-between gap-2"><span className="truncate">{o.kind === 'email' ? o.payload.subject : 'HubSpot contact'} · {new Date(o.updatedAt).toLocaleString()}</span><Badge tone={OUTBOUND[o.status][0]}>{OUTBOUND[o.status][1]}</Badge></span>
                      {o.error ? <span className="block text-destructive">{o.error}</span> : null}
                      {o.payload.body ? <details><summary className="cursor-pointer text-muted-foreground">Text</summary><p className="mt-1 whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3">{o.payload.body}</p></details> : null}
                    </li>
                  ))}</ul></CardContent>
                </Card>
              ) : null}
              {role === 'owner' || role === 'admin' ? <Remove what="this lead and its history" busy={busy} onConfirm={() => act(async () => { await api(url, { method: 'DELETE' }); router.push(back); })} /> : null}
            </div>
          </div>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Details({ lead, disabled, canWrite, onSave }) {
  const start = { name: lead.name, company: lead.company, email: lead.email ?? '', phone: lead.phone, stage: lead.stage, value: lead.value ?? '', notes: lead.notes, doNotContact: lead.doNotContact };
  const [form, setForm] = useState(start);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const text = (k, label, type = 'text') => <Field label={label} htmlFor={`d-${k}`}><Input id={`d-${k}`} type={type} value={form[k]} disabled={disabled} maxLength={k === 'phone' ? 50 : 200} required={k === 'name'} {...(type === 'number' ? { min: 0, step: '0.01' } : {})} onChange={(e) => set({ [k]: e.target.value })} /></Field>;
  const submit = (e) => {
    e.preventDefault();
    const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== start[k]));
    if ('value' in changed) changed.value = changed.value === '' ? null : Number(changed.value);
    onSave(changed);
  };
  return (
    <Card className="self-start">
      <CardHeader><CardTitle>Details</CardTitle>{lead.hubspotId ? <Badge>In HubSpot</Badge> : null}</CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {text('name', 'Name')}{text('company', 'Company')}{text('email', 'Email', 'email')}{text('phone', 'Phone')}
            <Field label="Stage" htmlFor="d-stage"><StageSelect id="d-stage" value={form.stage} disabled={disabled} onChange={(stage) => set({ stage })} /></Field>
            {text('value', 'Expected value', 'number')}
          </div>
          <Field label="Notes" htmlFor="d-notes"><Textarea id="d-notes" rows={4} value={form.notes} maxLength={4000} disabled={disabled} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={form.doNotContact} disabled={disabled} onChange={(e) => set({ doNotContact: e.target.checked })} /><span>Do not contact. <span className="text-muted-foreground">Tick this when someone asks for no more emails. NEXORA then refuses to write to them.</span></span></label>
          {canWrite ? <Button type="submit" disabled={disabled || JSON.stringify(form) === JSON.stringify(start)}>Save</Button> : null}
        </form>
      </CardContent>
    </Card>
  );
}
