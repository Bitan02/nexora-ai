'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useBusinessEvents } from './live';
import { Button } from './ui/button';
import { Field, Input, Select, Textarea } from './ui/input';
import { Badge } from './ui/card';

export const CHANNELS = { email: 'Email', linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook', x: 'X', blog: 'Blog', ad: 'Ad', video: 'Video', other: 'Other' };
export const STAGES = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', proposal: 'Proposal', won: 'Won', lost: 'Lost' };
const STATUS = { draft: ['default', 'Draft'], ready: ['primary', 'Ready'], published: ['success', 'Published by you'] };
export const OUTBOUND = { waiting: ['warning', 'Waiting'], sending: ['warning', 'On its way'], done: ['success', 'Done'], failed: ['warning', 'Not done'], unknown: ['warning', 'Unclear'] };
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date');

/** One text: read, copy, change, and settle what the AI may have made up. */
export function TextItem({ item, base, canWrite, onChange, children }) {
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const url = `${base}/content/${item.id}`;
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); await onChange(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const patch = (body) => act(async () => { await api(url, { method: 'PATCH', body: { version: item.version, ...body } }); setEdit(null); });
  const copy = async () => { try { await navigator.clipboard.writeText(item.channel === 'email' ? item.body : `${item.title}\n\n${item.body}`); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setError('Copying is not allowed in this browser'); } };
  const email = item.channel === 'email';

  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{CHANNELS[item.channel]}{email ? '' : ` · ${day(item.plannedFor)}`}{item.origin === 'person' ? '' : ` · written by ${item.origin === 'claude' ? 'Claude' : 'an agent'}`}</span>
        {email ? null : <Badge tone={STATUS[item.status][0]}>{STATUS[item.status][1]}</Badge>}
      </div>
      {edit ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); patch({ title: edit.title, body: edit.body, ...(email ? {} : { plannedFor: edit.plannedFor || null }) }); }}>
          <Field label={email ? 'Subject' : 'Title'} htmlFor={`t-${item.id}`}><Input id={`t-${item.id}`} value={edit.title} maxLength={200} required onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
          <Field label="Text" htmlFor={`b-${item.id}`}><Textarea id={`b-${item.id}`} rows={10} value={edit.body} maxLength={8000} required onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
          {email ? null : <Field label="Planned for" htmlFor={`d-${item.id}`}><Input id={`d-${item.id}`} type="date" className="max-w-48" value={edit.plannedFor} onChange={(e) => setEdit({ ...edit, plannedFor: e.target.value })} /></Field>}
          <div className="flex gap-2"><Button size="sm" type="submit" disabled={busy}>Save</Button><Button size="sm" type="button" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div>
        </form>
      ) : (
        <>
          <p className="break-words text-sm font-medium">{item.title}</p>
          <p className="whitespace-pre-wrap break-words text-sm">{item.body}</p>
        </>
      )}
      {item.unverified.length ? (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <p>Not found in your profile, documents or request, so the AI may have made it up: <strong className="break-words">{item.unverified.join(', ')}</strong>. Correct it, or confirm that it is true.</p>
          {canWrite ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api(`${url}/confirm-claims`, { method: 'POST', body: { version: item.version } }))}>These are all true</Button> : null}
        </div>
      ) : null}
      {canWrite && !edit ? (
        <div className="flex flex-wrap gap-2">
          {children}
          <Button size="sm" variant="outline" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
          <Button size="sm" variant="outline" onClick={() => setEdit({ title: item.title, body: item.body, plannedFor: item.plannedFor?.slice(0, 10) ?? '' })}>Change</Button>
          {email ? null : item.status === 'draft' ? <Button size="sm" variant="outline" disabled={busy || item.unverified.length > 0} onClick={() => patch({ status: 'ready' })}>Mark as ready</Button>
            : item.status === 'ready' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => patch({ status: 'published' })}>I published it</Button>
              : <Button size="sm" variant="ghost" disabled={busy} onClick={() => patch({ status: 'draft' })}>Back to draft</Button>}
          <Remove what="this text" busy={busy} onConfirm={() => act(() => api(url, { method: 'DELETE' }))} />
        </div>
      ) : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </li>
  );
}

export function Remove({ what, busy, onConfirm }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>Delete</Button>;
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs">Delete {what} for good?
      <Button size="sm" variant="destructive" disabled={busy} onClick={onConfirm}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep it</Button>
    </span>
  );
}

/** Gives a specialist agent some work, and shows whether it is still busy. The result appears by itself on the page. */
export function AskAgent({ base, agentKey, label, hint, placeholder, prefix = '', runsHref, button = 'Write it', isPrivate = false, saves = true }) {
  const [text, setText] = useState('');
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const active = run && ['queued', 'running'].includes(run.status);
  useBusinessEvents(base, () => { if (run) api(`${base}/agent-runs/${run.id}`).then((r) => setRun(r.data), () => {}); });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { setRun((await api(`${base}/agents/${agentKey}/runs`, { method: 'POST', body: { instruction: `${prefix}${text}`, isPrivate } })).data); setText(''); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const refused = run?.output?.actions?.filter((a) => a.status === 'refused') ?? [];
  const saved = run?.output?.actions?.some((a) => a.status === 'done');
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={label} htmlFor={`ask-${agentKey}`} hint={hint}><Textarea id={`ask-${agentKey}`} rows={3} maxLength={7000} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} /></Field>
      <Button type="submit" size="sm" disabled={busy || active || !text.trim()}>{active ? 'Working…' : button}</Button>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {run?.status === 'failed' ? <p role="alert" className="text-xs text-destructive">{run.error}</p> : null}
      {run?.status === 'completed' ? <p role="status" className="text-xs text-muted-foreground">{!saves ? 'Done.' : saved ? 'Done. It is saved below.' : 'Nothing was saved.'} {refused.map((a) => a.detail).join(' ')} <Link className="text-primary hover:underline" href={runsHref}>See the agent&apos;s answer</Link></p> : null}
    </form>
  );
}

export function StageSelect({ value, onChange, ...props }) {
  return <Select value={value} onChange={(e) => onChange(e.target.value)} {...props}>{Object.entries(STAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>;
}
