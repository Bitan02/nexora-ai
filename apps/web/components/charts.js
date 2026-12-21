'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, EmptyState } from './ui/card';

const HEIGHT = 190, TOP = 10, BOTTOM = 22, LEFT = 46;
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** A round top value with two even steps, so the axis never shows odd numbers. */
function scale(max, whole) {
  if (!(max > 0)) return whole ? 2 : 1;
  const step = max / 2, unit = 10 ** Math.floor(Math.log10(step));
  const nice = [1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= step * 0.999 && (!whole || Number.isInteger(n))) ?? 10 * unit;
  return Math.max(nice, whole ? 1 : 0) * 2;
}

/** A column that is round at its end and square where it stands. */
function bar(x, y, w, h, rounded) {
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * One column per day; several series are stacked. Reads with mouse, touch and arrow keys.
 * @param {{ days: any[], series: Array<{ key: string, label: string, color: string }>, format: (n: number) => string, whole?: boolean, label: string }} p
 */
function Columns({ days, series, format, whole = true, label }) {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);

  const top = scale(Math.max(...days.map((d) => series.reduce((n, s) => n + d[s.key], 0))), whole);
  const plot = HEIGHT - TOP - BOTTOM;
  const slot = Math.max(0, width - LEFT) / days.length;
  const w = Math.min(24, Math.max(1, slot - (slot > 6 ? Math.max(2, slot * 0.3) : 1)));
  const y = (v) => TOP + plot * (1 - v / top);
  const every = Math.ceil(56 / Math.max(slot, 0.1));
  const move = (e) => { const i = Math.floor((e.clientX - box.current.getBoundingClientRect().left - LEFT) / slot); setAt(i >= 0 && i < days.length ? i : null); };
  const keys = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); setAt((i) => Math.min(days.length - 1, Math.max(0, (i ?? days.length - (step > 0 ? 1 : 0)) + step))); }
    if (e.key === 'Escape') setAt(null);
  };
  const d = at === null ? null : days[at];
  const middle = at === null ? 0 : LEFT + slot * (at + 0.5);

  return (
    <div>
      {series.length > 1 ? (
        <ul className="mb-2 flex gap-4 text-xs text-muted-foreground">{series.map((s) => <li key={s.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</li>)}</ul>
      ) : null}
      <div ref={box} className="relative" style={{ height: HEIGHT }}>
        {width ? (
          <svg width={width} height={HEIGHT} role="img" tabIndex={0} aria-label={`${label}. Use the arrow keys to read each day, or switch to the table.`}
            className="block touch-pan-y rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={keys} onBlur={() => setAt(null)}>
            {[0, top / 2, top].map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} stroke="var(--border)" shapeRendering="crispEdges" />
                <text x={LEFT - 8} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">{format(v)}</text>
              </g>
            ))}
            {at === null ? null : <rect x={LEFT + slot * at} y={TOP} width={slot} height={plot} fill="var(--muted)" />}
            {days.map((day, i) => {
              let base = 0;
              const last = series.findLast((s) => day[s.key] > 0)?.key;
              return series.map((s) => {
                if (!day[s.key]) return null;
                const from = y(base), to = y(base + day[s.key]);
                const gap = base && from - to > 4 ? 2 : 0; // keeps stacked parts apart
                base += day[s.key];
                return <path key={`${day.day}${s.key}`} fill={s.color} d={bar(LEFT + slot * i + (slot - w) / 2, to, w, Math.max(1, from - to - gap), s.key === last)} />;
              });
            })}
            {days.map((day, i) => ((days.length - 1 - i) % every === 0 && LEFT + slot * (i + 0.5) > LEFT + 14 ? <text key={day.day} x={Math.min(width - 18, LEFT + slot * (i + 0.5))} y={HEIGHT - 5} textAnchor="middle" className="fill-muted-foreground text-[11px]">{dayLabel(day.day)}</text> : null))}
          </svg>
        ) : null}
        {d ? (
          <div className="pointer-events-none absolute top-0 z-10 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs shadow-lg"
            style={middle > width / 2 ? { right: width - middle + slot / 2 + 6 } : { left: middle + slot / 2 + 6 }}>
            {series.map((s) => <p key={s.key} className="flex items-center gap-1.5 whitespace-nowrap">{series.length > 1 ? <span className="size-2 rounded-sm" style={{ background: s.color }} /> : null}<span className="font-semibold">{format(d[s.key])}</span><span className="text-muted-foreground">{s.label}</span></p>)}
            <p className="text-muted-foreground">{dayLabel(d.day)}</p>
          </div>
        ) : null}
        <p className="sr-only" aria-live="polite">{d ? `${dayLabel(d.day)}: ${series.map((s) => `${format(d[s.key])} ${s.label}`).join(', ')}` : ''}</p>
      </div>
    </div>
  );
}

/** A chart over days with a title and the same numbers as a table. */
export function DayChart({ title, description, days, series, format, whole, empty, className }) {
  const [table, setTable] = useState(false);
  const id = useId();
  const any = days.some((d) => series.some((s) => d[s.key]));
  return (
    <Card className={className}>
      <CardHeader>
        <div><CardTitle>{title}</CardTitle><CardDescription>{description}</CardDescription></div>
        {any ? <button type="button" aria-pressed={table} aria-controls={id} onClick={() => setTable(!table)} className="shrink-0 rounded text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{table ? 'Show chart' : 'Show table'}</button> : null}
      </CardHeader>
      <CardContent id={id}>
        {!any ? <EmptyState title={empty} /> : table ? (
          <DataTable className="max-h-56" head={['Day', ...series.map((s) => s.label)]} rows={days.toReversed().map((d) => [dayLabel(d.day), ...series.map((s) => format(d[s.key]))])} />
        ) : <Columns days={days} series={series} format={format} whole={whole} label={title} />}
      </CardContent>
    </Card>
  );
}

/** First column is text, the others are numbers. Scrolls sideways inside itself on small screens. */
export function DataTable({ head, rows, className }) {
  return (
    <div className={cn('overflow-auto rounded-lg border border-border', className)} tabIndex={0} role="group" aria-label="Table">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-card"><tr className="border-b border-border text-muted-foreground">{head.map((h, i) => <th key={h} scope="col" className={cn('whitespace-nowrap px-3 py-2 font-medium', i ? 'text-right' : 'text-left')}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, n) => <tr key={n}>{r.map((c, i) => (i ? <td key={i} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{c}</td> : <th key={i} scope="row" className="whitespace-nowrap px-3 py-2 text-left font-medium">{c}</th>))}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** One number. `note` puts it into context, in words. */
export function StatTile({ label, value, note }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      {note ? <p className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
