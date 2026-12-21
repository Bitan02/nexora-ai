'use client';
import { useCallback, useEffect, useState } from 'react';
import { FileText, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from './ui/card';

/** Saved plans of a business. Content is shown as plain text, so stored markup is never executed. */
export function PlansCard({ basePath, canDelete }) {
  const [plans, setPlans] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api(`${basePath}/plans?limit=50`).then((r) => setPlans(r.data), (e) => setError(e.message)), [basePath]);
  useEffect(() => { setOpen(null); load(); }, [load]);

  const toggle = async (id) => {
    if (open?.id === id) return setOpen(null);
    try { setOpen((await api(`${basePath}/plans/${id}`)).data); } catch (e) { setError(e.message); }
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete the plan "${p.title}"? This cannot be undone.`)) return;
    try { await api(`${basePath}/plans/${p.id}`, { method: 'DELETE' }); setOpen(null); await load(); } catch (e) { setError(e.message); }
  };

  return (
    <Card className="lg:col-span-3">
      <CardHeader><div><CardTitle>Plans</CardTitle><CardDescription>Saved from agents or from Claude Code</CardDescription></div><FileText className="size-4 text-muted-foreground" /></CardHeader>
      <CardContent className="space-y-3">
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {plans?.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {plans.map((p) => (
              <li key={p.id} className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <button type="button" onClick={() => toggle(p.id)} aria-expanded={open?.id === p.id} className="min-w-0 flex-1 truncate text-left text-sm hover:underline">{p.title}</button>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">{new Date(p.createdAt).toLocaleDateString()}</span>
                    {p.isPrivate ? <Badge>Private</Badge> : null}
                    {p.source !== 'user' ? <Badge tone="primary">{p.source === 'claude' ? 'Claude' : 'Agent'}</Badge> : null}
                    {canDelete ? <button type="button" onClick={() => remove(p)} aria-label={`Delete ${p.title}`} className="text-muted-foreground hover:text-destructive"><Trash2 className="size-3.5" /></button> : null}
                  </div>
                </div>
                {open?.id === p.id ? <div className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-4 text-sm leading-relaxed">{open.content}</div> : null}
              </li>
            ))}
          </ul>
        ) : plans ? <EmptyState title="No plans yet">Save an agent's result here, or ask Claude Code for a plan and tell it to save it to NEXORA.</EmptyState> : null}
      </CardContent>
    </Card>
  );
}
