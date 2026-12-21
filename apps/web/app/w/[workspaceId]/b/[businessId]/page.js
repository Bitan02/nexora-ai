'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Gauge, Target, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { AUTONOMY } from '@/components/business-form';
import { AiUsageCard } from '@/components/ai-usage';
import { PlansCard } from '@/components/plans';
import { GoalForm, WorkflowList } from '@/components/workflows';
import { PendingApprovalsCard } from '@/components/approvals';
import { BusinessFigures } from '@/components/business-figures';
import { useBusinessEvents } from '@/components/live';
import { AgentActivity, Deliverables, NotificationsCard, NowTiles } from '@/components/overview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const PROFILE_FIELDS = ['targetMarket', 'productsServices', 'brandVoice', 'region', 'website'];

export default function BusinessOverview() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const { user } = useSession();
  const [business, setBusiness] = useState(null);
  const [objectives, setObjectives] = useState(null);
  const [now, setNow] = useState(null);
  const [nowError, setNowError] = useState(null);
  const [error, setError] = useState(null);
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const href = `/w/${workspaceId}/b/${businessId}`;

  const load = useCallback(async () => {
    try {
      const [b, o] = await Promise.all([api(base), api(`${base}/objectives?limit=50`)]);
      setBusiness(b.data);
      setObjectives(o.data);
    } catch (err) {
      setError(err.message);
    }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  useBusinessEvents(base, () => { api(`${base}/analytics/overview`).then((r) => { setNow({ ...r.data, base }); setNowError(null); }, (e) => setNowError(e.message)); });

  if (error) return <div className="p-4 sm:p-6 lg:p-8 text-sm text-destructive">{error}</div>;
  if (!business) return <div className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground">Loading…</div>;

  const p = business.profile ?? {};
  const filled = PROFILE_FIELDS.filter((f) => p[f]).length + (business.description ? 1 : 0);
  const completeness = Math.round((filled / (PROFILE_FIELDS.length + 1)) * 100);
  const canWrite = role !== 'viewer';
  const live = now?.base === base ? now : null;

  return (
    <>
      <PageHeader
        eyebrow={<div className="flex gap-1.5"><Badge>{business.industry}</Badge><Badge tone="primary">Autonomy L{p.autonomyLevel}</Badge></div>}
        title={business.name}
        description={`Welcome back, ${user.name.split(' ')[0]}.`}
        actions={<Link href={`/w/${workspaceId}/b/${businessId}/settings`}><Button variant="outline" size="sm">Edit profile</Button></Link>}
      />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {nowError ? <p role="alert" className="text-sm text-destructive">{nowError}</p> : null}
        {live ? <NowTiles data={live} href={href} /> : null}
        <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div><CardTitle>AI CEO</CardTitle><CardDescription>Describe a goal; the CEO plans it and hands tasks to the agents.</CardDescription></div>
          </CardHeader>
          <CardContent>
            {canWrite ? <GoalForm basePath={base} businessHref={href} /> : <p className="text-xs text-muted-foreground">Viewers can follow workflows but not start them.</p>}
          </CardContent>
        </Card>

        <NotificationsCard workspaceId={workspaceId} businessId={businessId} />

        <Card className="lg:col-span-2">
          <CardHeader><div><CardTitle>Workflows</CardTitle><CardDescription>What the AI CEO is working on</CardDescription></div><Link href={`${href}/workflows`} className="shrink-0 text-xs text-primary hover:underline">Show all</Link></CardHeader>
          <CardContent><WorkflowList basePath={base} businessHref={href} limit={4} /></CardContent>
        </Card>
        <PendingApprovalsCard basePath={base} href={`${href}/approvals`} />
        </div>

        {live ? (
          <>
            <div className="grid items-start gap-4 lg:grid-cols-2"><AgentActivity items={live.activity} href={href} /><Deliverables items={live.deliverables} href={href} /></div>
            <section className="space-y-3 pt-2">
              <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">Business figures</h2><Link href={`${href}/analytics`} className="text-xs text-primary hover:underline">Open analytics</Link></div>
              <BusinessFigures figures={live.business} period="in the last 30 days" />
            </section>
          </>
        ) : null}

        <div className="grid items-start gap-4 lg:grid-cols-3">
        <Objectives base={base} objectives={objectives} canWrite={canWrite} onChange={load} />
        <PlansCard basePath={base} canDelete={role === 'owner' || role === 'admin'} />
        <AiUsageCard basePath={base} />
        <Card className="lg:col-span-2">
          <CardHeader><div><CardTitle>Business profile</CardTitle><CardDescription>Context available to agents</CardDescription></div><Gauge className="size-4 text-muted-foreground" /></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Completeness</span><span className="font-medium">{completeness}%</span></div>
              <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${completeness}%` }} /></div>
            </div>
            <dl className="space-y-2 text-xs">
              <Row k="Target market" v={p.targetMarket} />
              <Row k="Region" v={p.region} />
              <Row k="Currency" v={p.currency} />
              <Row k="Autonomy" v={AUTONOMY[p.autonomyLevel]?.split(' — ')[0]} />
            </dl>
          </CardContent>
        </Card>
        </div>
      </div>
    </>
  );
}

function Row({ k, v }) {
  return <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="truncate text-right">{v || <span className="text-muted-foreground/60">Not set</span>}</dd></div>;
}

const STATUS_TONE = { proposed: 'default', active: 'primary', achieved: 'success', abandoned: 'warning' };

function Objectives({ base, objectives, canWrite, onChange }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const add = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true); setError(null);
    try {
      await api(`${base}/objectives`, { method: 'POST', body: { title: title.trim() } });
      setTitle('');
      await onChange();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const setStatus = async (id, status) => {
    try { await api(`${base}/objectives/${id}`, { method: 'PATCH', body: { status } }); await onChange(); }
    catch (err) { setError(err.message); }
  };

  return (
    <Card className="lg:col-span-3">
      <CardHeader><div><CardTitle>Objectives</CardTitle><CardDescription>Goals this business is working toward</CardDescription></div><Target className="size-4 text-muted-foreground" /></CardHeader>
      <CardContent className="space-y-3">
        {canWrite ? (
          <form onSubmit={add} className="flex gap-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Sign 10 real estate clients by Q2" maxLength={200} aria-label="New objective" />
            <Button type="submit" variant="secondary" disabled={busy || !title.trim()}><Plus />Add</Button>
          </form>
        ) : null}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {objectives?.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {objectives.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="truncate text-sm">{o.title}</span>
                <div className="flex items-center gap-2">
                  <Badge tone={STATUS_TONE[o.status]}>{o.status}</Badge>
                  {canWrite ? (
                    <select value={o.status} onChange={(e) => setStatus(o.id, e.target.value)} className="rounded border border-border bg-background px-1.5 py-0.5 text-xs" aria-label="Change status">
                      {Object.keys(STATUS_TONE).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No objectives yet">Objectives you add here will be the starting point for the AI CEO.</EmptyState>}
      </CardContent>
    </Card>
  );
}
