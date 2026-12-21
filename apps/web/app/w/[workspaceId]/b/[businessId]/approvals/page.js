'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { ApprovalItem, approvalStatus } from '@/components/approvals';
import { Card, CardHeader, CardTitle, CardContent, EmptyState } from '@/components/ui/card';

export default function ApprovalsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      // Pending is fetched on its own so old requests are never pushed out by recent decisions.
      const [pending, recent] = await Promise.all([api(`${base}/approvals?status=pending&limit=100`), api(`${base}/approvals?limit=50`)]);
      setItems([...new Map([...pending.data, ...recent.data].map((a) => [a.id, a])).values()]);
      setError(null);
    } catch (e) { setError(e.message); }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const waiting = items?.filter((a) => approvalStatus(a) === 'pending') ?? [];
  const past = items?.filter((a) => approvalStatus(a) !== 'pending') ?? [];
  const list = (rows) => (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((a) => <ApprovalItem key={a.id} approval={a} basePath={base} canDecide={role === 'owner' || role === 'admin'} onDecided={load} />)}
    </ul>
  );

  return (
    <>
      <PageHeader title="Approvals" description="Agents ask here before changing anything your business relies on. Requests expire after 7 days." />
      <div className="space-y-4 p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {items ? (
          <>
            <Card>
              <CardHeader><CardTitle>Waiting for a decision</CardTitle></CardHeader>
              <CardContent>{waiting.length ? list(waiting) : <EmptyState icon={ShieldCheck} title="Nothing waiting for you" />}</CardContent>
            </Card>
            {past.length ? <Card><CardHeader><CardTitle>Earlier requests</CardTitle></CardHeader><CardContent>{list(past)}</CardContent></Card> : null}
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}
