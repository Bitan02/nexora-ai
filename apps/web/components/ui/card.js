import { cn } from '@/lib/utils';

export const Card = ({ className, ...p }) => <div className={cn('min-w-0 rounded-xl border border-border bg-card', className)} {...p} />;
export const CardHeader = ({ className, ...p }) => <div className={cn('flex items-start justify-between gap-4 p-5 pb-3', className)} {...p} />;
export const CardTitle = ({ className, ...p }) => <h3 className={cn('text-sm font-semibold', className)} {...p} />;
export const CardDescription = ({ className, ...p }) => <p className={cn('text-xs text-muted-foreground', className)} {...p} />;
export const CardContent = ({ className, ...p }) => <div className={cn('p-5 pt-0', className)} {...p} />;

export function Badge({ className, tone = 'default', ...p }) {
  const tones = {
    default: 'bg-muted text-muted-foreground',
    primary: 'bg-primary/15 text-primary',
    success: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  };
  return <span className={cn('inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium', tones[tone], className)} {...p} />;
}

/** Honest empty state for modules that do not exist yet or have no data. */
export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-6 py-8 text-center">
      {Icon ? <Icon className="mb-2 size-5 text-muted-foreground" /> : null}
      <p className="text-sm font-medium">{title}</p>
      {children ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">{children}</p> : null}
    </div>
  );
}
