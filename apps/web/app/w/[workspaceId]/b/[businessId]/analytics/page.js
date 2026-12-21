'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';
import { duration, number, percent, usd } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { BusinessFigures } from '@/components/business-figures';
import { DataTable, DayChart, StatTile } from '@/components/charts';
import { PROVIDER_NAMES } from '@/components/ai-usage';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, EmptyState } from '@/components/ui/card';

const PERIODS = [7, 30, 90];
/** Words for the kinds of failure that the AI gateway and the runner record. */
const FAILURE = {
  auth: 'An AI key was rejected', quota: 'The free amount of an AI service was used up', rate_limit: 'An AI service was too busy', timeout: 'The AI took too long',
  server: 'An AI service had a problem', model_unavailable: 'The AI model is no longer offered', too_large: 'Too much text for the AI', schema_validation: 'The AI gave an unusable answer',
  content_filter: 'The AI refused the request', budget_exceeded: 'The AI budget was used up', no_provider: 'No AI was available', interrupted: 'The worker was stopped',
};
const readable = (kind) => FAILURE[kind] ?? 'Another problem';

export default function AnalyticsPage() {
  const { businessId } = useParams();
  const { workspaceId } = useWorkspace();
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    api(`/workspaces/${workspaceId}/businesses/${businessId}/analytics?days=${days}&tz=${tz}`)
      .then((r) => { if (live) { setData(r.data); setError(null); } }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId, businessId, days]);

  return (
    <>
      <PageHeader title="Analytics" description="Counted from the work recorded in this business. Only AI costs are estimates." />
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex gap-1" role="group" aria-label="Period">
          {PERIODS.map((d) => <button key={d} type="button" aria-pressed={d === days} onClick={() => setDays(d)}
            className={cn('rounded-md px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', d === days ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>Last {d} days</button>)}
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {data ? <div className={cn('space-y-6 transition-opacity', data.days !== days && 'opacity-50')} aria-busy={data.days !== days}><Figures d={data} /></div> : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Figures({ d }) {
  const { workflows: w, tasks: t, usage: u } = d;
  const before = (n) => `${n} in the ${d.days} days before`;
  const tokens = u.inputTokens + u.outputTokens;
  return (
    <>
      <Section title="Work done">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatTile label="Workflows completed" value={number(w.completed)} note={before(number(w.previous.completed))} />
          <StatTile label="Workflows that succeeded" value={percent(w.successRate)} note={w.successRate == null ? 'none finished yet' : `${number(w.failed)} failed, ${number(w.cancelled)} cancelled`} />
          <StatTile label="Tasks completed" value={number(t.completed)} note={before(number(t.previous.completed))} />
          <StatTile label="Usual time per workflow" value={duration(w.medianSeconds)} note={w.medianSeconds == null ? 'none finished yet' : 'half were faster'} />
        </div>
      </Section>
      <Section title="Agents">
        <div className="grid gap-4 xl:grid-cols-3">
          <DayChart className="xl:col-span-2" title="Agent runs per day" description="By the day they ended" days={d.perDay} format={number} empty="No agent finished a job in this period"
            series={[{ key: 'completed', label: 'completed', color: 'var(--chart-1)' }, { key: 'failed', label: 'failed', color: 'var(--chart-bad)' }]} />
          <Card>
            <CardHeader><div><CardTitle>Why runs failed</CardTitle><CardDescription>Most frequent first</CardDescription></div></CardHeader>
            <CardContent>
              {d.failures.length ? <DataTable head={['Reason', 'Runs']} rows={d.failures.map((f) => [readable(f.kind), number(f.count)])} /> : <EmptyState title="No failed runs" />}
            </CardContent>
          </Card>
        </div>
        {d.agents.length ? <DataTable head={['Agent', 'Runs', 'Completed', 'Failed', 'Succeeded', 'Usual time', 'Tokens', 'Est. cost']}
          rows={d.agents.map((a) => [a.name, number(a.runs), number(a.completed), number(a.failed), percent(a.successRate), duration(a.medianSeconds), number(a.tokens), usd(a.costUsd)])} /> : null}
      </Section>
      <Section title="AI usage" note="Costs are estimated at list prices. Free plans and the AI on this PC cost less or nothing.">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatTile label="Tokens used" value={number(tokens)} note={before(number(u.previous.inputTokens + u.previous.outputTokens))} />
          <StatTile label="Estimated cost" value={usd(u.costUsd)} note={before(usd(u.previous.costUsd))} />
          <StatTile label="Calls to an AI" value={number(u.calls)} note={before(number(u.previous.calls))} />
          <StatTile label="Calls without an answer" value={number(u.errors)} note={u.calls ? `${percent(u.errors / u.calls)} of all calls` : 'no calls yet'} />
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <DayChart title="Tokens per day" description="Read and written" days={d.perDay} format={number} empty="No AI was used in this period" series={[{ key: 'tokens', label: 'tokens', color: 'var(--chart-1)' }]} />
          <DayChart title="Estimated cost per day" description="US dollars, at list prices" days={d.perDay} format={usd} whole={false} empty="No costs in this period" series={[{ key: 'costUsd', label: 'estimated', color: 'var(--chart-1)' }]} />
        </div>
        {u.providers.length ? <DataTable head={['AI service', 'Calls', 'No answer', 'Tokens', 'Average time', 'Est. cost']}
          rows={u.providers.map((p) => [PROVIDER_NAMES[p.provider] ?? p.provider, number(p.calls), number(p.errors), number(p.tokens), p.latencyMs == null ? '–' : `${(p.latencyMs / 1000).toFixed(1)} s`, usd(p.costUsd)])} /> : null}
      </Section>
      <Section title="Your business" note="From your objectives, texts, leads, tickets and finance entries. Areas you have no access to are left out.">
        <BusinessFigures figures={d.business} period={`in the last ${d.days} days`} />
      </Section>
    </>
  );
}

function Section({ title, note, children }) {
  return <section className="space-y-3"><div><h2 className="text-sm font-semibold">{title}</h2>{note ? <p className="text-xs text-muted-foreground">{note}</p> : null}</div>{children}</section>;
}
