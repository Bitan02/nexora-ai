'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, CircleAlert, CircleCheck, CircleHelp, MailX, Plug, ShieldCheck, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';

const EVERY = 60_000;
const Context = createContext(null);
export const useNotifications = () => useContext(Context);

/** Loaded once for the whole workspace: when a page opens, once a minute, and when the tab is shown again. */
export function NotificationProvider({ workspaceId, children }) {
  const pathname = usePathname();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try { setData({ ...(await api(`/workspaces/${workspaceId}/notifications`)).data, workspaceId }); setError(null); } catch (e) { setError(e.message); }
  }, [workspaceId]);
  useEffect(() => { load(); }, [load, pathname]);
  useEffect(() => {
    const look = () => { if (!document.hidden) load(); };
    const timer = setInterval(look, EVERY);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [load]);
  const current = data?.workspaceId === workspaceId ? data : null;
  return <Context.Provider value={{ data: current, error, reload: load, count: current ? current.needsYou.length + current.unread : 0 }}>{children}</Context.Provider>;
}

export function NotificationBell({ workspaceId }) {
  const { count } = useNotifications();
  return (
    <Link href={`/w/${workspaceId}/notifications`} aria-label={count ? `Notifications, ${count} new` : 'Notifications'} title="Notifications"
      className="relative rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Bell className="size-4" />
      {count ? <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">{count > 99 ? '99+' : count}</span> : null}
    </Link>
  );
}

const SERVICE = { google: 'Gmail', hubspot: 'HubSpot', github: 'GitHub' };
const SENT = { email: 'An email', hubspot: 'A contact for HubSpot', reply: 'An answer to a customer' };
/** What a notification says and where it leads. `text` is only used as plain text. */
const KIND = {
  approval: (i) => [ShieldCheck, 'Waiting for your approval', i.title, '/approvals'],
  question: (i) => [CircleHelp, 'The CEO has a question', i.title, `/workflows/${i.targetId}`],
  connection: (i) => [Plug, `${SERVICE[i.title] ?? i.title} must be connected again`, i.detail, '/integrations'],
  budget: (i) => [Wallet, i.reached ? 'The AI budget of this month is used up' : 'The AI budget of this month is nearly used up', `${i.title} (estimated)`, '/settings'],
  workflow_done: (i) => [CircleCheck, 'Workflow finished', i.title, `/workflows/${i.targetId}`],
  workflow_failed: (i) => [CircleAlert, 'Workflow stopped', i.title, `/workflows/${i.targetId}`, i.detail],
  run_done: (i) => [CircleCheck, `${i.agentName} is done`, i.title, '/agents'],
  run_failed: (i) => [CircleAlert, `${i.agentName} could not finish`, i.title, '/agents', i.detail],
  by_rule: (i) => [ShieldCheck, `${i.agentName} did this by your rule`, i.title, '/approvals'],
  not_sent: (i) => [MailX, `${SENT[i.title] ?? 'Something'} ${i.unclear ? 'may not have been sent. Check it yourself' : 'was not sent'}`, i.detail, '/approvals'],
  video_done: (i) => [CircleCheck, 'Video is ready', i.title, `/creator/${i.targetId}`],
  video_failed: (i) => [CircleAlert, 'Video could not be made', i.title, `/creator/${i.targetId}`, i.detail],
};

export function NotificationList({ items, workspaceId, showBusiness = true }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {items.map((i) => {
        const [Icon, what, text, path, detail] = KIND[i.kind](i);
        return (
          <li key={i.id}>
            <Link href={`/w/${workspaceId}/b/${i.businessId}${path}`} className="flex gap-3 px-4 py-3 hover:bg-muted/50">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm', i.unread && 'font-semibold')}>{what}{i.unread ? <span className="sr-only"> (new)</span> : null}</span>
                {text ? <span className="line-clamp-2 break-words text-xs">{text}</span> : null}
                {detail ? <span className="line-clamp-2 break-words text-xs text-muted-foreground">{detail}</span> : null}
                <span className="block text-xs text-muted-foreground">{showBusiness ? `${i.businessName} · ` : ''}{ago(i.at)}</span>
              </span>
              {i.unread ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
