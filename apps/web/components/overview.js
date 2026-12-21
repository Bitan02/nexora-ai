'use client';
import Link from 'next/link';
import { Activity, Clapperboard, FileText, FolderKanban, PackageOpen, PenLine } from 'lucide-react';
import { ago, number } from '@/lib/format';
import { NotificationList, useNotifications } from './notifications';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from './ui/card';

/** What is going on right now. Every number leads to the page behind it. */
export function NowTiles({ data, href }) {
  const tiles = [
    ['Workflows running', data.running, '/workflows'], ['Questions for you', data.questions, '/workflows'],
    ['Waiting for approval', data.approvals, '/approvals'], ['Tasks done in 30 days', data.tasksDone, '/analytics'],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {tiles.map(([label, value, path]) => (
        <Link key={label} href={`${href}${path}`} className="rounded-xl border border-border bg-card px-4 py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="block text-xs text-muted-foreground">{label}</span><span className="mt-1 block text-2xl font-semibold tracking-tight">{number(value)}</span>
        </Link>
      ))}
    </div>
  );
}

const RUN = { queued: ['Waiting', 'default'], running: ['Working', 'primary'], completed: ['Done', 'success'], failed: ['Failed', 'warning'], cancelled: ['Cancelled', 'default'] };
const Rows = ({ children }) => <ul className="divide-y divide-border rounded-lg border border-border">{children}</ul>;
const row = 'flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50';

export function AgentActivity({ items, href }) {
  return (
    <Card>
      <CardHeader><div><CardTitle>Agent activity</CardTitle><CardDescription>Newest first</CardDescription></div><Activity className="size-4 text-muted-foreground" /></CardHeader>
      <CardContent>
        {items.length ? (
          <Rows>{items.slice(0, 6).map((a) => (
            <li key={a.id}><Link href={a.workflowId ? `${href}/workflows/${a.workflowId}` : `${href}/agents`} className={row}>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm">{a.title}</span><span className="block truncate text-xs text-muted-foreground">{a.agentName} · {ago(a.finishedAt ?? a.startedAt ?? a.createdAt)}</span></span>
              <Badge tone={RUN[a.status][1]}>{RUN[a.status][0]}</Badge>
            </Link></li>
          ))}</Rows>
        ) : <EmptyState title="No agent has worked yet">Give the AI CEO a goal, or one agent a job.</EmptyState>}
      </CardContent>
    </Card>
  );
}

const RESULT = {
  report: [FileText, 'Report', (x) => `/workflows/${x.id}`], video: [Clapperboard, 'Video', (x) => `/creator/${x.id}`],
  project: [FolderKanban, 'Project', (x) => `/projects/${x.id}`], text: [PenLine, 'Text', () => '/marketing'],
};

export function Deliverables({ items, href }) {
  return (
    <Card>
      <CardHeader><div><CardTitle>Recent results</CardTitle><CardDescription>Reports, texts, videos and projects</CardDescription></div><PackageOpen className="size-4 text-muted-foreground" /></CardHeader>
      <CardContent>
        {items.length ? (
          <Rows>{items.map((x) => {
            const [Icon, label, path] = RESULT[x.type];
            return (
              <li key={`${x.type}${x.id}`}><Link href={`${href}${path(x)}`} className={row}>
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm">{x.title}</span><span className="block text-xs text-muted-foreground">{label} · {ago(x.at)}</span></span>
                {x.isPrivate ? <Badge>Private</Badge> : null}
              </Link></li>
            );
          })}</Rows>
        ) : <EmptyState title="No results yet" />}
      </CardContent>
    </Card>
  );
}

/** The newest notifications of this business. What needs the person comes first. */
export function NotificationsCard({ workspaceId, businessId }) {
  const { data, error } = useNotifications();
  const of = (list) => list.filter((i) => i.businessId === businessId);
  const items = data ? [...of(data.needsYou), ...of(data.news)].slice(0, 4) : [];
  return (
    <Card>
      <CardHeader><div><CardTitle>Notifications</CardTitle><CardDescription>What needs you comes first</CardDescription></div><Link href={`/w/${workspaceId}/notifications`} className="shrink-0 text-xs text-primary hover:underline">Show all</Link></CardHeader>
      <CardContent>
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        {items.length ? <NotificationList items={items} workspaceId={workspaceId} showBusiness={false} /> : data ? <EmptyState title="Nothing new" /> : null}
      </CardContent>
    </Card>
  );
}
