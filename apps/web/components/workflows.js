'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Crown, Workflow } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useBusinessEvents } from './live';
import { Button } from './ui/button';
import { Input, Textarea } from './ui/input';
import { Badge, EmptyState } from './ui/card';

const WORKFLOW = {
  running: ['Working', 'primary'], needs_input: ['Needs your answer', 'warning'], paused: ['Paused', 'default'],
  completed: ['Done', 'success'], failed: ['Stopped', 'warning'], cancelled: ['Cancelled', 'default'],
};
const TASK = {
  pending: ['Waiting', 'default'], running: ['Working', 'primary'], completed: ['Done', 'success'],
  failed: ['Failed', 'warning'], skipped: ['Skipped', 'default'], cancelled: ['Cancelled', 'default'],
};
export const WorkflowBadge = ({ status }) => <Badge tone={WORKFLOW[status][1]}>{WORKFLOW[status][0]}</Badge>;
export const TaskBadge = ({ status }) => <Badge tone={TASK[status][1]}>{TASK[status][0]}</Badge>;
export const TASK_LABELS = Object.entries(TASK).map(([key, [label]]) => ({ key, label }));

/** Give the CEO a goal. Opens the new workflow. */
export function GoalForm({ basePath, businessHref }) {
  const router = useRouter();
  const [goal, setGoal] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [budget, setBudget] = useState('0.50');
  const [key, setKey] = useState(newIdempotencyKey); // a repeated click can't start the same goal twice
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const start = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const { data } = await api(`${basePath}/workflows`, { method: 'POST', idempotencyKey: key, body: { goal: goal.trim(), isPrivate, budgetUsd: Number(budget) } });
      router.push(`${businessHref}/workflows/${data.id}`);
    } catch (err) { setError(err.message); setKey(newIdempotencyKey()); setBusy(false); }
  };

  return (
    <form onSubmit={start} className="space-y-3">
      <Textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={4} maxLength={8000} aria-label="Your goal" placeholder="What do you want to achieve? For example: plan how we win our first 10 real estate clients." />
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} className="mt-0.5" />
        <span>This contains private or customer information. <span className="text-muted-foreground">Only the AI on this PC is used. It is much slower and less capable.</span></span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !goal.trim()}><Crown />{busy ? 'Starting…' : 'Start'}</Button>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">Stop at an estimated $
          <Input type="number" min="0.05" max="5" step="0.05" value={budget} onChange={(e) => setBudget(e.target.value)} className="h-8 w-20 text-xs" /></label>
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </form>
  );
}

/** Workflows of a business, updated live. */
export function WorkflowList({ basePath, businessHref, limit = 20 }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`${basePath}/workflows?limit=${limit}`).then((r) => { setRows(r.data); setError(null); }, (e) => setError(e.message)), [basePath, limit]);
  useBusinessEvents(basePath, load);

  if (error) return <p role="alert" className="text-xs text-destructive">{error}</p>;
  if (!rows) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (!rows.length) return <EmptyState icon={Workflow} title="No workflows yet">Give the AI CEO a goal to start one.</EmptyState>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((w) => (
        <li key={w.id}>
          <Link href={`${businessHref}/workflows/${w.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
            <span className="min-w-0"><span className="block truncate text-sm">{w.title}</span>
              <span className="block text-xs text-muted-foreground">{new Date(w.createdAt).toLocaleString()}{w.tasks.length ? ` · ${w.tasks.filter((t) => t.status === 'completed').length} of ${w.tasks.length} tasks done` : ''}</span></span>
            <span className="flex shrink-0 gap-2">{w.isPrivate ? <Badge>Private</Badge> : null}<WorkflowBadge status={w.status} /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
