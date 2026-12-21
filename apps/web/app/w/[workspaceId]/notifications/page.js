'use client';
import { useEffect, useState } from 'react';
import { BellOff, CircleCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { NotificationList, useNotifications } from '@/components/notifications';
import { EmptyState } from '@/components/ui/card';

export default function NotificationsPage() {
  const { workspaceId } = useWorkspace();
  const { data, error, reload } = useNotifications();
  const [marked, setMarked] = useState(null);

  // What was new when the page opened stays highlighted until the next visit; the counter goes back at once.
  const [fresh, setFresh] = useState(() => new Set());
  useEffect(() => {
    if (!data?.unread || marked === data.asOf) return;
    setMarked(data.asOf);
    setFresh((f) => new Set([...f, ...data.news.filter((i) => i.unread).map((i) => i.id)]));
    api(`/workspaces/${workspaceId}/notifications/seen`, { method: 'POST', body: { asOf: data.asOf } }).then(reload, () => {});
  }, [data, marked, workspaceId, reload]);

  return (
    <>
      <PageHeader title="Notifications" description="From every business you may open. They are shown only here: NEXORA sends no emails about them." />
      <div className="max-w-3xl space-y-8 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {data ? (
          <>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold">Needs you</h2>
              {data.needsYou.length ? <NotificationList items={data.needsYou} workspaceId={workspaceId} /> : <EmptyState icon={CircleCheck} title="Nothing is waiting for you" />}
            </section>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold">What happened</h2>
              {data.news.length ? <NotificationList items={data.news.map((i) => ({ ...i, unread: i.unread || fresh.has(i.id) }))} workspaceId={workspaceId} /> : <EmptyState icon={BellOff} title="Nothing happened in the last 14 days" />}
            </section>
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}
