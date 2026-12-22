'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Input, Select } from './ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from './ui/card';

const TONE = { pending: 'warning', executed: 'success', rejected: 'default', expired: 'default' };
const LABEL = { pending: 'Waiting for you', executed: 'Approved and done', rejected: 'Rejected', expired: 'Expired' };
/** The server only marks a request expired when someone acts on it, so check the date here too. */
const approvalStatus = (a) => (a.status === 'pending' && new Date(a.expiresAt) <= new Date() ? 'expired' : a.status);

/** What became of an approved action that the worker carries out afterwards. */
function Outcome({ outcome: o }) {
  const parts = [[o.done, 'done'], [o.waiting, 'on the way'], [o.failed, 'not done'], [o.unclear, 'unclear'], [o.deleted, 'deleted since']].filter(([n]) => n).map(([n, t]) => (o.total === 1 ? t : `${n} ${t}`));
  return (
    <div className="text-xs"><span className="text-muted-foreground">Result: </span>{parts.join(', ')}
      {o.url?.startsWith('https://') ? <> · <a href={o.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open</a></> : null}
      {o.errors.map((e) => <p key={e} className="break-words text-amber-700 dark:text-amber-400">{e}</p>)}</div>
  );
}

/** Emails and contacts in a form people can check. The exact data stays below it. */
function Readable({ approval: { tool, args }, basePath }) {
  if (tool === 'email.send') return (
    <ul className="max-h-96 space-y-2 overflow-y-auto">{args.messages.map((m) => (
      <li key={m.leadId} className="rounded-lg border border-border p-3 text-xs"><p className="break-words"><span className="text-muted-foreground">To: </span>{m.to}</p><p className="break-words font-medium">{m.subject}</p><p className="mt-2 whitespace-pre-wrap break-words">{m.body}</p></li>
    ))}</ul>
  );
  if (tool === 'support.reply') return <div className="max-h-96 overflow-y-auto rounded-lg border border-border p-3 text-xs"><p className="break-words"><span className="text-muted-foreground">To: </span>{args.to}</p><p className="break-words font-medium">{args.subject}</p><p className="mt-2 whitespace-pre-wrap break-words">{args.body}</p></div>;
  if (tool === 'instagram.post') return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-xs">
      <video controls preload="metadata" src={`/api/v1${basePath}/videos/${args.videoId}/file?v=${args.version}`} className="max-h-80 rounded-lg bg-black" />
      <p className="whitespace-pre-wrap break-words">{args.caption || 'No text'}</p>
      <p className="text-muted-foreground">{args.aiLabel ? 'Marked as made with AI' : 'Not marked as made with AI'}</p>
    </div>
  );
  if (tool === 'hubspot.save_contacts') return <ul className="space-y-1 text-xs">{args.contacts.map((c) => <li key={c.leadId} className="break-words">{[`${c.firstname} ${c.lastname}`.trim(), c.email, c.company, c.phone].filter(Boolean).join(' · ')}</li>)}</ul>;
  return null;
}

function ApprovalItem({ approval: a, basePath, canDecide, onDecided }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const status = approvalStatus(a);

  const decide = async (decision) => {
    setBusy(true); setError(null);
    try {
      // The hash ties this decision to exactly the content shown below.
      await api(`${basePath}/approvals/${a.id}/decision`, { method: 'POST', body: { decision, reason, payloadHash: a.payloadHash } });
      await onDecided();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{a.summary}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{a.businessName ? `${a.businessName} · ` : ''}Requested by {a.runId ? `the ${a.agentName} agent` : a.requestedBy ?? 'a former user'} · {new Date(a.createdAt).toLocaleString()} · {a.risk} risk</p>
        </div>
        <Badge tone={TONE[status]}>{a.ruleId ? 'Done by a rule' : LABEL[status]}</Badge>
      </div>
      <dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[7rem_1fr]">
        {a.destination ? <><dt className="text-muted-foreground">Where it goes</dt><dd className="min-w-0 break-words">{a.destination}</dd></> : null}
        {a.effect ? <><dt className="text-muted-foreground">What happens</dt><dd className="min-w-0">{a.effect}</dd></> : null}
        {status === 'pending' ? <><dt className="text-muted-foreground">Runs out</dt><dd>{new Date(a.expiresAt).toLocaleString()}</dd></> : null}
        {a.decidedById ? <><dt className="text-muted-foreground">Decided by</dt><dd>{a.decidedBy ?? 'A former user'}, {new Date(a.decidedAt).toLocaleString()}</dd></> : null}
      </dl>
      {a.outcome ? <Outcome outcome={a.outcome} /> : null}
      {a.reason ? <p className="break-words text-xs"><span className="text-muted-foreground">The agent&apos;s reason: </span>{a.reason}</p> : null}
      <Readable approval={a} basePath={basePath} />
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Exact action</summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3">{a.tool}{'\n'}{JSON.stringify(a.args, null, 2)}</pre>
      </details>
      {a.decisionReason ? <p className="break-words text-xs text-muted-foreground">Decision note: {a.decisionReason}</p> : null}
      {status === 'pending' && canDecide ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Note (optional)" aria-label="Decision note" className="h-8 max-w-xs text-xs" />
          <Button size="sm" disabled={busy} onClick={() => decide('approve')}>Approve and run</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decide('reject')}>Reject</Button>
        </div>
      ) : null}
      {status === 'pending' && !canDecide ? <p className="text-xs text-muted-foreground">An admin has to decide this.</p> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </li>
  );
}

/** Requests of one business, or of all that the person can open when there is no `businessId`. */
export function ApprovalList({ view, workspaceId, businessId, canDecide }) {
  const [automatic, setAutomatic] = useState('');
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const past = view === 'past';
  const list = `/workspaces/${workspaceId}${businessId ? `/businesses/${businessId}` : ''}/approvals`;
  const fetchPage = useCallback((cursor) => api(`${list}?${new URLSearchParams({ limit: '50', ...(past ? { view: 'past' } : { status: 'pending' }), ...(automatic ? { automatic } : {}), ...(cursor ? { cursor } : {}) })}`), [list, past, automatic]);
  const load = useCallback(() => fetchPage().then((r) => { setPage(r); setError(null); }, (e) => setError(e.message)), [fetchPage]);
  useEffect(() => { load(); }, [load]);
  const more = () => fetchPage(page.nextCursor).then((r) => setPage((p) => ({ ...r, data: [...p.data, ...r.data] })), (e) => setError(e.message));

  return (
    <div className="space-y-4">
      {past ? <Select aria-label="Decided by" value={automatic} onChange={(e) => setAutomatic(e.target.value)} className="h-8 w-auto py-0 text-xs"><option value="">Decided by: all</option><option value="false">People</option><option value="true">Rules (level 4)</option></Select> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {page?.data.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.data.map((a) => <ApprovalItem key={a.id} approval={a} basePath={`/workspaces/${workspaceId}/businesses/${a.businessId}`} canDecide={canDecide(a)} onDecided={load} />)}
        </ul>
      ) : page ? <EmptyState icon={ShieldCheck} title={past ? 'Nothing here yet' : 'Nothing waiting for you'} /> : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {page?.nextCursor ? <Button size="sm" variant="outline" onClick={more}>Show more</Button> : null}
    </div>
  );
}

/** Overview card: how many requests are waiting. */
export function PendingApprovalsCard({ basePath, href }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`${basePath}/approvals?status=pending&limit=20`)
    .then((r) => setItems(r.data.filter((a) => approvalStatus(a) === 'pending')), (e) => setError(e.message)), [basePath]);
  useEffect(() => { load(); }, [load]);

  return (
    <Card>
      <CardHeader>
        <div><CardTitle>Pending approvals</CardTitle><CardDescription>Changes agents want to make</CardDescription></div>
        {items?.length ? <Badge tone="warning">{items.length}</Badge> : null}
      </CardHeader>
      <CardContent>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {items?.length ? (
          <div className="space-y-2">
            <ul className="space-y-1.5">{items.slice(0, 3).map((a) => <li key={a.id} className="truncate text-xs">{a.summary}</li>)}</ul>
            <Link href={href} className="text-xs text-primary hover:underline">Review</Link>
          </div>
        ) : items ? <EmptyState icon={ShieldCheck} title="Nothing waiting for you" /> : null}
      </CardContent>
    </Card>
  );
}
