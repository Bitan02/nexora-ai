'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ListChecks } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useBusinessEvents } from '@/components/live';
import { TASK_LABELS, TaskBadge } from '@/components/workflows';
import { Select } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/card';

export default function TasksPage() {
  const { businessId } = useParams();
  const { workspaceId } = useWorkspace();
  const [status, setStatus] = useState('');
  return (
    <>
      <PageHeader title="Tasks" description="Everything the AI CEO has handed to an agent, newest first."
        actions={<Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="w-40">
          <option value="">All tasks</option>{TASK_LABELS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>} />
      <div className="p-4 sm:p-6 lg:p-8"><TaskList key={status} base={`/workspaces/${workspaceId}/businesses/${businessId}`} href={`/w/${workspaceId}/b/${businessId}`} status={status} /></div>
    </>
  );
}

function TaskList({ base, href, status }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`${base}/tasks?limit=100${status ? `&status=${status}` : ''}`).then((r) => { setRows(r.data); setError(null); }, (e) => setError(e.message)), [base, status]);
  useBusinessEvents(base, load);
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!rows) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!rows.length) return <EmptyState icon={ListChecks} title={status ? 'No tasks with this status' : 'No tasks yet'} />;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((t) => (
        <li key={t.id}>
          <Link href={`${href}/workflows/${t.workflowId}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
            <span className="min-w-0"><span className="block truncate text-sm">{t.title}</span><span className="block truncate text-xs text-muted-foreground">{t.agentKey} · {t.workflow.title}</span></span>
            <TaskBadge status={t.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
