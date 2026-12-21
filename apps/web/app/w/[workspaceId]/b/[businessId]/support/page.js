'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { LifeBuoy } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useBusinessEvents } from '@/components/live';
import { PRIORITY, TICKET_STATUS, titled } from '@/components/tickets';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

export default function SupportPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const home = `/w/${workspaceId}/b/${businessId}/support`;
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try { setPage(await api(`${base}/tickets?limit=100${status ? `&status=${status}` : ''}`)); setError(null); } catch (e) { setError(e.message); }
  }, [base, status]);
  useBusinessEvents(base, load);

  return (
    <>
      <PageHeader title="Customer Support" description="Questions of your customers. Only the AI on this PC reads them, and nothing is sent without your approval." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {role !== 'viewer' ? <NewTicket base={base} home={home} /> : null}
        <Card>
          <CardHeader>
            <CardTitle>Tickets</CardTitle>
            <div className="flex gap-1" role="group" aria-label="Filter by status">{[...Object.entries(TICKET_STATUS).map(([k, [, v]]) => [k, v]), ['', 'All']].map(([k, v]) => <Button key={k} size="sm" variant={status === k ? 'secondary' : 'ghost'} aria-pressed={status === k} onClick={() => setStatus(k)}>{v}</Button>)}</div>
          </CardHeader>
          <CardContent className="space-y-3">
            {page ? page.data.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border">{page.data.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Link href={`${home}/${t.id}`} className="min-w-0 flex-1">
                    <span className="block truncate text-sm hover:underline">{t.subject}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[t.customerName || t.email, t.category && titled(t.category), new Date(t.createdAt).toLocaleString()].filter(Boolean).join(' · ')}</span>
                  </Link>
                  {t.stage === 'answering' ? <Badge tone="primary">Being answered</Badge> : null}
                  {['high', 'urgent'].includes(t.priority) ? <Badge tone="warning">{PRIORITY[t.priority]}</Badge> : null}
                  <Badge tone={TICKET_STATUS[t.status][0]}>{TICKET_STATUS[t.status][1]}</Badge>
                </li>
              ))}</ul>
            ) : <EmptyState icon={LifeBuoy} title="No tickets here">{status === 'open' ? 'Nobody is waiting for an answer.' : 'Choose another status.'}</EmptyState> : <p className="text-sm text-muted-foreground">Loading…</p>}
            {page?.nextCursor ? <p className="text-xs text-muted-foreground">Only the newest 100 are shown.</p> : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function NewTicket({ base, home }) {
  const router = useRouter();
  const [form, setForm] = useState({ subject: '', customerName: '', email: '', message: '' });
  const [state, setState] = useState({});
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setState({ busy: true });
    try { const { data } = await api(`${base}/tickets`, { method: 'POST', body: form }); router.push(`${home}/${data.id}`); } catch (err) { setState({ error: err.message }); }
  };
  return (
    <Card>
      <CardHeader><div><CardTitle>New ticket</CardTitle><CardDescription>NEXORA can&apos;t read your mailbox, so paste what the customer wrote</CardDescription></div></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Subject" htmlFor="t-subject"><Input id="t-subject" required maxLength={200} value={form.subject} onChange={set('subject')} /></Field>
            <Field label="Customer" htmlFor="t-name"><Input id="t-name" maxLength={200} value={form.customerName} onChange={set('customerName')} /></Field>
            <Field label="Email" htmlFor="t-email" hint="Needed to answer from here"><Input id="t-email" type="email" maxLength={200} value={form.email} onChange={set('email')} /></Field>
          </div>
          <Field label="Message" htmlFor="t-message"><Textarea id="t-message" required rows={5} maxLength={8000} value={form.message} onChange={set('message')} /></Field>
          {state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : null}
          <Button type="submit" disabled={state.busy}>Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}
