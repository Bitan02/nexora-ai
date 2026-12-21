'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { OUTBOUND, Remove } from '@/components/growth';
import { PRIORITY, TICKET_CATEGORIES, TICKET_STATUS, titled } from '@/components/tickets';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

const WHO = { in: 'Customer', out: 'You', note: 'Note, only visible here' };

export default function TicketPage() {
  const { businessId, ticketId } = useParams();
  const router = useRouter();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const url = `${base}/tickets/${ticketId}`;
  const home = `/w/${workspaceId}/b/${businessId}`;
  const [ticket, setTicket] = useState(null);
  const [gmail, setGmail] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [t, s] = await Promise.all([api(url), api(`${base}/integrations`)]);
      setTicket(t.data); setGmail(s.data.services.find((x) => x.key === 'google')?.connection?.status === 'connected'); setError(null);
    } catch (e) { setError(e.message); }
  }, [url, base]);
  useBusinessEvents(base, load);
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); return true; } catch (e) { setError(e.message); return false; } finally { setBusy(false); } };
  const change = (body) => act(async () => { await api(url, { method: 'PATCH', body: { version: ticket.version, ...body } }); await load(); });
  const canWrite = role !== 'viewer';
  const t = ticket;

  return (
    <>
      <PageHeader title={t?.subject ?? 'Ticket'} description={t ? [t.customerName, t.email].filter(Boolean).join(' · ') || 'No contact details' : ''} />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <Link href={`${home}/support`} className="text-xs text-primary hover:underline">All tickets</Link>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {t ? (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <Card>
                <CardHeader><div><CardTitle>Conversation</CardTitle>{t.summary ? <CardDescription>In short, says the AI: {t.summary}</CardDescription> : null}</div><Badge tone={TICKET_STATUS[t.status][0]}>{TICKET_STATUS[t.status][1]}</Badge></CardHeader>
                <CardContent className="space-y-4">
                  <ul className="space-y-3">{t.messages.map((m) => (
                    <li key={m.id} className={`rounded-lg p-3 text-sm ${m.kind === 'in' ? 'bg-muted/50' : 'border border-border'}`}>
                      <span className="block text-xs text-muted-foreground">{WHO[m.kind]} · {new Date(m.createdAt).toLocaleString()}</span>
                      <span className="whitespace-pre-wrap break-words">{m.text}</span>
                    </li>
                  ))}</ul>
                  {canWrite ? <AddMessage busy={busy} onAdd={(body) => act(async () => { await api(`${url}/messages`, { method: 'POST', body }); await load(); })} /> : null}
                </CardContent>
              </Card>
            </div>
            <div className="space-y-4">
              {canWrite ? (
                <Card>
                  <CardHeader><div><CardTitle>Your answer</CardTitle><CardDescription>The AI on this PC can write a draft from your documents and notes. This can take a minute or two.</CardDescription></div></CardHeader>
                  <CardContent className="space-y-3">
                    <WorkerNotice basePath={base} />
                    {t.error ? <p role="alert" className="text-xs text-destructive">{t.error}</p> : null}
                    {t.stage === 'answering' ? <div className="flex items-center gap-3 text-sm"><span role="status">Writing a draft…</span><Button size="sm" variant="outline" onClick={() => act(async () => { await api(`${url}/answer`, { method: 'DELETE' }); await load(); })}>Stop</Button></div>
                      : <Draft key={t.version} ticket={t} busy={busy} gmail={gmail} home={home} url={url} act={act} reload={load} onSave={(draft) => change({ draft })} />}
                    {t.outbound.map((o) => <div key={o.id} className="text-xs"><span className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Answer by email · {new Date(o.updatedAt).toLocaleString()}</span><Badge tone={OUTBOUND[o.status][0]}>{OUTBOUND[o.status][1]}</Badge></span>{o.error ? <span className="block text-destructive">{o.error}</span> : null}</div>)}
                  </CardContent>
                </Card>
              ) : null}
              <Card>
                <CardHeader><CardTitle>Details</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Status" htmlFor="s-status"><Select id="s-status" value={t.status} disabled={!canWrite || busy} onChange={(e) => change({ status: e.target.value })}>{Object.entries(TICKET_STATUS).map(([k, [, v]]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                    <Field label="Category" htmlFor="s-cat"><Select id="s-cat" value={t.category ?? ''} disabled={!canWrite || busy} onChange={(e) => change({ category: e.target.value })}>{t.category ? null : <option value="">Not sorted</option>}{TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{titled(c)}</option>)}</Select></Field>
                    <Field label="Priority" htmlFor="s-prio"><Select id="s-prio" value={t.priority} disabled={!canWrite || busy} onChange={(e) => change({ priority: e.target.value })}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                  </div>
                  {canWrite ? <Email key={t.email} value={t.email ?? ''} busy={busy} onSave={(email) => change({ email })} /> : null}
                  {role === 'owner' || role === 'admin' ? <Remove what="this ticket and its messages" busy={busy} onConfirm={() => act(async () => { await api(url, { method: 'DELETE' }); router.push(`${home}/support`); })} /> : null}
                </CardContent>
              </Card>
            </div>
          </div>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Draft({ ticket: t, busy, gmail, home, url, act, reload, onSave }) {
  const [text, setText] = useState(t.draft);
  const [asked, setAsked] = useState(false);
  const [copied, setCopied] = useState(false);
  const dirty = text.trim() !== t.draft;
  const start = () => act(async () => { await api(`${url}/answer`, { method: 'POST' }); await reload(); });
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the text can still be selected by hand */ } };
  return (
    <>
      <Textarea aria-label="Your answer" rows={10} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write an answer, or let the AI write a draft" />
      {t.unverified.length && !dirty ? (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <p>Not found in your profile, documents or notes: <strong className="break-words">{t.unverified.join(', ')}</strong>. The AI may have made it up, or only the customer said it. Correct it, or confirm that it is true.</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => { await api(`${url}/confirm-claims`, { method: 'POST', body: { version: t.version } }); await reload(); })}>These are all true</Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {dirty ? <Button size="sm" disabled={busy} onClick={() => onSave(text)}>Save</Button> : null}
        <Button size="sm" variant={t.draft || dirty ? 'outline' : 'default'} disabled={busy || dirty} onClick={start}>{t.draft ? 'Write a new draft' : 'Write a draft'}</Button>
        {t.draft && !dirty ? <Button size="sm" variant="outline" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button> : null}
        {t.draft && !dirty && gmail && t.email ? <Button size="sm" disabled={busy || asked || t.unverified.length > 0} onClick={async () => { if (await act(() => api(`${url}/reply`, { method: 'POST', body: { version: t.version } }))) setAsked(true); }}>Ask for approval to send</Button> : null}
      </div>
      {asked ? <p role="status" className="text-xs">Nothing is sent yet: it waits for approval. <Link href={`${home}/approvals`} className="text-primary hover:underline">Open approvals</Link></p> : null}
      {t.draft && !gmail ? <p className="text-xs text-muted-foreground">To send from here, <Link href={`${home}/integrations`} className="text-primary hover:underline">connect Gmail</Link>. Or copy the answer, send it yourself, and add it on the left as your answer.</p> : null}
    </>
  );
}

function AddMessage({ busy, onAdd }) {
  const [form, setForm] = useState({ kind: 'in', text: '' });
  return (
    <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await onAdd(form)) setForm({ ...form, text: '' }); }}>
      <Textarea aria-label="New message" rows={3} maxLength={8000} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder="What the customer wrote next, what you answered elsewhere, or a note" />
      <div className="flex gap-2">
        <Select aria-label="Who wrote it" className="h-8 w-52 text-xs" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="in">From the customer</option><option value="out">I answered this elsewhere</option><option value="note">Note for me</option></Select>
        <Button size="sm" type="submit" variant="outline" disabled={busy || !form.text.trim()}>Add</Button>
      </div>
    </form>
  );
}

function Email({ value, busy, onSave }) {
  const [email, setEmail] = useState(value);
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); onSave(email); }}>
      <div className="flex-1"><Field label="Email of the customer" htmlFor="s-email"><Input id="s-email" type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} /></Field></div>
      <Button type="submit" variant="outline" disabled={busy || email.trim() === value}>Save</Button>
    </form>
  );
}
