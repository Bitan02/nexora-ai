'use client';
import { Ban, CircleAlert, CircleCheck, CircleDashed, CircleSlash, Crown, FileText, LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TASK_LABELS } from './workflows';

const W = 196, H = 68, GAP_X = 52, GAP_Y = 14, PAD = 2;
const ICON = { pending: CircleDashed, running: LoaderCircle, completed: CircleCheck, failed: CircleAlert, skipped: CircleSlash, cancelled: Ban };
const LABEL = Object.fromEntries(TASK_LABELS.map((t) => [t.key, t.label]));

/** Puts every task one column after the last task it waits for. */
function layout(tasks) {
  const level = new Map();
  for (const t of tasks) level.set(t.position, 1 + Math.max(0, ...t.dependsOn.map((d) => level.get(d) ?? 0))); // tasks only wait for earlier ones
  const depth = Math.max(...level.values());
  const columns = [['goal'], ...Array.from({ length: depth }, (_, i) => tasks.filter((t) => level.get(t.position) === i + 1).map((t) => t.position)), ['report']];
  const rows = Math.max(...columns.map((c) => c.length));
  const height = rows * H + (rows - 1) * GAP_Y;
  const at = new Map();
  columns.forEach((c, x) => {
    const top = (height - (c.length * H + (c.length - 1) * GAP_Y)) / 2;
    c.forEach((id, y) => at.set(id, { x: PAD + x * (W + GAP_X), y: PAD + top + y * (H + GAP_Y) }));
  });
  const awaited = new Set(tasks.flatMap((t) => t.dependsOn));
  const edges = [
    ...tasks.flatMap((t) => (t.dependsOn.length ? t.dependsOn : ['goal']).map((from) => [from, t.position])),
    ...tasks.filter((t) => !awaited.has(t.position)).map((t) => [t.position, 'report']),
  ];
  return { at, edges, width: columns.length * W + (columns.length - 1) * GAP_X + PAD * 2, height: height + PAD * 2 };
}

/** How the tasks of a workflow depend on each other, and where the work is right now. */
export function WorkflowGraph({ workflow: wf, nameOf, selected, onSelect }) {
  const { at, edges, width, height } = layout(wf.tasks);
  const status = new Map(wf.tasks.map((t) => [t.position, t.status]));
  const writing = wf.status === 'running' && wf.tasks.every((t) => !['pending', 'running'].includes(t.status));
  const path = ([from, to]) => {
    const a = at.get(from), b = at.get(to), x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mid = x1 + (x2 - x1) / 2;
    return `M${x1},${y1}C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
  };
  const box = 'absolute flex items-start gap-2 rounded-lg border bg-card p-2.5 text-left';
  const place = (id) => ({ left: at.get(id).x, top: at.get(id).y, width: W, height: H });
  return (
    <div className="overflow-x-auto pb-2" tabIndex={0} role="group" aria-label="Steps of this workflow">
      <div className="relative" style={{ width, height }}>
        <svg width={width} height={height} className="absolute inset-0" aria-hidden>
          {edges.map((e) => <path key={e.join('-')} d={path(e)} fill="none" strokeWidth="1.5" stroke={e[0] === 'goal' || status.get(e[0]) === 'completed' ? 'var(--primary)' : 'var(--muted-foreground)'} strokeDasharray={e[0] === 'goal' || status.get(e[0]) === 'completed' ? undefined : '3 4'} opacity="0.7" />)}
        </svg>
        <div className={cn(box, 'border-border')} style={place('goal')}><Crown className="mt-0.5 size-4 shrink-0 text-primary" /><span className="min-w-0"><span className="block text-xs font-medium">Plan of the CEO</span><span className="block text-[11px] text-muted-foreground">{wf.tasks.length} tasks</span></span></div>
        {wf.tasks.map((t) => {
          const Icon = ICON[t.status];
          return (
            <button key={t.id} type="button" aria-pressed={selected === t.id} onClick={() => onSelect(t.id)} style={place(t.position)} title={t.title}
              className={cn(box, 'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', selected === t.id || t.status === 'running' ? 'border-primary' : 'border-border')}>
              <Icon className={cn('mt-0.5 size-4 shrink-0', t.status === 'running' ? 'text-primary motion-safe:animate-spin' : t.status === 'completed' ? 'text-emerald-600 dark:text-emerald-400' : t.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} />
              <span className="min-w-0"><span className="line-clamp-2 text-xs font-medium leading-tight">{t.position}. {t.title}</span><span className="block truncate text-[11px] text-muted-foreground">{nameOf(t.agentKey)} · {LABEL[t.status]}</span></span>
            </button>
          );
        })}
        <div className={cn(box, writing ? 'border-primary' : 'border-border')} style={place('report')}><FileText className={cn('mt-0.5 size-4 shrink-0', wf.output ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')} /><span className="min-w-0"><span className="block text-xs font-medium">Final report</span><span className="block text-[11px] text-muted-foreground">{wf.output ? 'Done' : writing ? 'The CEO is writing it' : 'Not yet'}</span></span></div>
      </div>
    </div>
  );
}
