import { cn } from '@/lib/utils';

/** Switches between parts of one page. */
export function Tabs({ value, onChange, options }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-border">
      {Object.entries(options).map(([key, label]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={cn('-mb-px border-b-2 px-3 py-2 text-sm', value === key ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{label}</button>
      ))}
    </div>
  );
}
