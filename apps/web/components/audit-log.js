'use client';
import { useCallback, useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Input, Select } from './ui/input';
import { EmptyState } from './ui/card';

const GROUPS = {
  approval: 'Approvals', autonomy: 'Autonomy', member: 'People and access', agent: 'Agents', workflow: 'Workflows', business: 'Business', integration: 'Connections',
  email: 'Emails sent', reply: 'Answers sent', support: 'Answers asked for', hubspot: 'HubSpot', project: 'Projects', finance: 'Finance', ticket: 'Tickets', lead: 'Leads', campaign: 'Campaigns', content: 'Texts', knowledge: 'Knowledge Base', video: 'Videos',
  procedure: 'Procedures', plan: 'Plans', objective: 'Objectives', ai: 'AI budget', workspace: 'Workspace',
};
const ACTORS = { user: 'People', agent: 'Agents', system: 'The system' };
const EMPTY = { group: '', actorType: '', businessId: '', from: '', to: '' };
/** Local midnight, so a chosen day means the day of the person looking. */
const midnight = (date, plusDays = 0) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + plusDays); return d.toISOString(); };
const actor = (a) => a.actorName ?? (a.actorType === 'agent' ? `the ${a.actorId} agent` : a.actorType === 'system' ? 'the system' : 'a former user');

/** Entries of a workspace, or of one business. `businesses` adds a filter for them. */
export function AuditLog({ basePath, businesses }) {
  const [filter, setFilter] = useState(EMPTY);
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);

  const fetchPage = useCallback((cursor) => {
    const q = new URLSearchParams({ limit: '50' });
    for (const k of ['group', 'actorType', 'businessId']) if (filter[k]) q.set(k, filter[k]);
    if (filter.from) q.set('from', midnight(filter.from));
    if (filter.to) q.set('to', midnight(filter.to, 1));
    if (cursor) q.set('cursor', cursor);
    return api(`${basePath}/audit-logs?${q}`);
  }, [basePath, filter]);
  useEffect(() => {
    let current = true; // an answer to an older filter must not replace a newer one
    fetchPage().then((r) => { if (current) { setPage(r); setError(null); } }, (e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [fetchPage]);
  const more = () => fetchPage(page.nextCursor).then((r) => setPage((p) => ({ ...r, data: [...p.data, ...r.data] })), (e) => setError(e.message));

  const set = (k) => (e) => setFilter((f) => ({ ...f, [k]: e.target.value }));
  const choice = (key, label, options) => (
    <Select aria-label={label} value={filter[key]} onChange={set(key)} className="h-8 w-auto max-w-56 py-0 text-xs">
      <option value="">{label}: all</option>{options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </Select>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {choice('group', 'Subject', Object.entries(GROUPS))}
        {choice('actorType', 'Done by', Object.entries(ACTORS))}
        {businesses ? choice('businessId', 'Business', businesses.map((b) => [b.id, b.name])) : null}
        <label className="flex items-center gap-1.5">From <Input type="date" value={filter.from} onChange={set('from')} className="h-8 w-auto text-xs" /></label>
        <label className="flex items-center gap-1.5">To <Input type="date" value={filter.to} onChange={set('to')} className="h-8 w-auto text-xs" /></label>
        {Object.values(filter).some(Boolean) ? <Button size="sm" variant="ghost" onClick={() => setFilter(EMPTY)}>Clear</Button> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {page?.data.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.data.map((a) => (
            <li key={a.id} className="px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 break-words"><span className="font-medium">{a.action}</span>
                  <span className="text-muted-foreground"> by {actor(a)}{a.targetName ? `, about ${a.targetName}` : ''}{businesses && a.businessName ? ` · ${a.businessName}` : ''}</span></p>
                <time className="text-muted-foreground" dateTime={a.createdAt}>{new Date(a.createdAt).toLocaleString()}</time>
              </div>
              <details className="mt-1">
                <summary className="cursor-pointer text-muted-foreground">Details</summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3">{JSON.stringify({ target: a.targetType ? `${a.targetType} ${a.targetId ?? ''}`.trim() : null, details: a.metadata, ip: a.ip, request: a.requestId }, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ul>
      ) : page ? <EmptyState icon={ScrollText} title="No entries" /> : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {page?.nextCursor ? <Button size="sm" variant="outline" onClick={more}>Show older entries</Button> : null}
    </div>
  );
}
