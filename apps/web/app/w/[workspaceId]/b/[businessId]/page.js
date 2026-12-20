'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Crown, ShieldCheck, Workflow, Gauge, Target, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { AUTONOMY } from '@/components/business-form';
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
  const [error, setError] = useState(null);
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;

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

  if (error) return <div className="p-8 text-sm text-destructive">{error}</div>;
  if (!business) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;

  const p = business.profile ?? {};
  const filled = PROFILE_FIELDS.filter((f) => p[f]).length + (business.description ? 1 : 0);
  const completeness = Math.round((filled / (PROFILE_FIELDS.length + 1)) * 100);
  const canWrite = role !== 'viewer';

  return (
    <>
      <PageHeader
        eyebrow={<div className="flex gap-1.5"><Badge>{business.industry}</Badge><Badge tone="primary">Autonomy L{p.autonomyLevel}</Badge></div>}
        title={business.name}
        description={`Welcome back, ${user.name.split(' ')[0]}.`}
        actions={<Link href={`/w/${workspaceId}/b/${businessId}/settings`}><Button variant="outline" size="sm">Edit profile</Button></Link>}
      />
      <div className="grid gap-4 p-8 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div><CardTitle>AI CEO</CardTitle><CardDescription>Describe an objective; the CEO plans and delegates to specialist agents.</CardDescription></div>
            <Badge>Phase 4</Badge>
          </CardHeader>
          <CardContent>
            <EmptyState icon={Crown} title="The AI CEO is not built yet">
              Objective intake, planning and agent delegation arrive with the orchestration engine. Nothing here is simulated.
            </EmptyState>
          </CardContent>
        </Card>

        <Card>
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

        <Objectives base={base} objectives={objectives} canWrite={canWrite} onChange={load} />

        <Card>
          <CardHeader><div><CardTitle>Active workflows</CardTitle><CardDescription>Live execution status</CardDescription></div><Badge>Phase 4</Badge></CardHeader>
          <CardContent><EmptyState icon={Workflow} title="No workflow engine yet" /></CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Pending approvals</CardTitle><CardDescription>Sensitive actions awaiting you</CardDescription></div><Badge>Phase 3</Badge></CardHeader>
          <CardContent><EmptyState icon={ShieldCheck} title="No approval system yet" /></CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>AI usage & cost</CardTitle><CardDescription>Tokens and estimated spend</CardDescription></div><Badge>Phase 2</Badge></CardHeader>
          <CardContent><EmptyState title="No AI calls have been made">Usage is recorded per call once the LLM gateway exists.</EmptyState></CardContent>
        </Card>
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
