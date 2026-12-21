'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { ChevronsUpDown, Inbox, LogOut, Menu, Moon, Plus, ScrollText, Sun, Users, X } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSession } from './session';
import { Logo } from './logo';
import { NAV } from './nav-config';
import { NotificationBell, NotificationProvider } from './notifications';
import { Badge } from './ui/card';

const WorkspaceContext = createContext(null);
export const useWorkspace = () => useContext(WorkspaceContext);

export function AppShell({ children }) {
  const { workspaceId, businessId } = useParams();
  const { user, memberships } = useSession();
  const router = useRouter();
  const membership = memberships.find((m) => m.workspace.id === workspaceId);
  const [businesses, setBusinesses] = useState(null);
  const pathname = usePathname();
  const [menu, setMenu] = useState(false); // only used on small screens, where the navigation is a drawer
  useEffect(() => { setMenu(false); }, [pathname]);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);

  const reloadBusinesses = useCallback(async () => {
    const res = await api(`/workspaces/${workspaceId}/businesses?limit=100`);
    setBusinesses(res.data);
    return res.data;
  }, [workspaceId]);

  useEffect(() => {
    if (membership) reloadBusinesses().catch(() => setBusinesses([]));
  }, [membership, reloadBusinesses]);

  useEffect(() => {
    if (businessId) localStorage.setItem(`nexora-last-business:${workspaceId}`, businessId);
  }, [workspaceId, businessId]);

  if (!membership) {
    return <div className="p-10 text-sm text-muted-foreground">Workspace not found. <Link className="underline" href="/w">Go to your workspaces</Link></div>;
  }

  const current = businesses?.find((b) => b.id === businessId);
  // Inside a business, the role there counts. The server decides anyway; this only avoids offering what it would refuse.
  const role = businessId ? current?.access.role ?? 'viewer' : membership.role;
  const areas = current?.access.areas ?? [];
  const isAdmin = membership.role === 'owner' || membership.role === 'admin';

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/login');
  }

  return (
    <WorkspaceContext.Provider value={{ workspaceId, role, areas, workspace: membership.workspace, businesses, reloadBusinesses }}>
      <NotificationProvider workspaceId={workspaceId}>
      <div className="min-h-screen lg:flex">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background px-3 py-2 lg:hidden">
          <button type="button" onClick={() => setMenu(true)} aria-label="Open menu" aria-expanded={menu} className="rounded-md p-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Menu className="size-5" /></button>
          <Logo /><NotificationBell workspaceId={workspaceId} />
        </header>
        {menu ? <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setMenu(false)} aria-hidden /> : null}
        <aside className={cn('fixed inset-y-0 left-0 z-50 h-dvh w-64 shrink-0 flex-col border-r border-border bg-card lg:sticky lg:top-0 lg:z-auto lg:flex lg:h-screen', menu ? 'flex' : 'hidden')} aria-label="Main menu">
          <div className="flex items-center justify-between p-4 pr-3"><Logo />
            <span className="hidden lg:block"><NotificationBell workspaceId={workspaceId} /></span>
            <button type="button" onClick={() => setMenu(false)} aria-label="Close menu" className="rounded-md p-2 text-muted-foreground hover:bg-muted lg:hidden"><X className="size-4" /></button></div>
          <div className="space-y-2 px-3">
            <Switcher
              label="Workspace"
              value={membership.workspace.name}
              options={memberships.map((m) => ({ id: m.workspace.id, label: m.workspace.name }))}
              onSelect={(id) => router.push(`/w/${id}`)}
            />
            <Switcher
              label="Business"
              value={current?.name ?? (businesses?.length ? 'Select a business' : 'No businesses yet')}
              options={(businesses ?? []).map((b) => ({ id: b.id, label: b.name, hint: b.industry }))}
              onSelect={(id) => router.push(`/w/${workspaceId}/b/${id}`)}
              footer={isAdmin ? <Link href={`/w/${workspaceId}/businesses/new`} className="flex items-center gap-2 px-2 py-1.5 text-xs text-primary hover:underline"><Plus className="size-3.5" />New business</Link> : null}
            />
          </div>
          <Nav workspaceId={workspaceId} businessId={businessId} areas={areas} />
          <div className="border-t border-border p-3">
            {[['approvals', Inbox, 'All approvals'], ...(isAdmin ? [['audit', ScrollText, 'Audit log']] : []), ['settings', Users, 'Workspace & members']].map(([path, Icon, label]) => (
              <Link key={path} href={`/w/${workspaceId}/${path}`} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><Icon className="size-3.5" /> {label}</Link>
            ))}
            <div className="mt-1 flex items-center justify-between gap-2 px-2">
              <Link href={`/w/${workspaceId}/account`} title="Your account" className="min-w-0 rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block truncate text-xs font-medium">{user.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{user.email}</span>
              </Link>
              <div className="flex">
                <ThemeToggle />
                <button onClick={logout} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Sign out" aria-label="Sign out"><LogOut className="size-4" /></button>
              </div>
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1">
          {!businessId || current ? children : <p className="p-10 text-sm text-muted-foreground">{businesses ? 'This business does not exist, or you have no access to it.' : 'Loading…'}</p>}
        </main>
      </div>
      </NotificationProvider>
    </WorkspaceContext.Provider>
  );
}

function Nav({ workspaceId, businessId, areas }) {
  const pathname = usePathname();
  const base = businessId ? `/w/${workspaceId}/b/${businessId}` : null;
  return (
    <nav className="mt-4 flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
      {NAV.filter((item) => !item.area || !businessId || areas.includes(item.area)).map((item) => {
        const Icon = item.icon;
        const href = base ? `${base}${item.href}` : null;
        const active = href && (pathname === href || (item.href && pathname.startsWith(`${href}/`)));
        const inner = (
          <>
            <Icon className="size-4 shrink-0" />
            <span className="flex-1 truncate">{item.label}</span>
          </>
        );
        const cls = 'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]';
        if (!href) {
          return <div key={item.key} className={cn(cls, 'cursor-not-allowed text-muted-foreground/60')} title="Select a business first" aria-disabled>{inner}</div>;
        }
        return <Link key={item.key} href={href} className={cn(cls, active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}>{inner}</Link>;
      })}
    </nav>
  );
}

function Switcher({ label, value, options, onSelect, footer }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between rounded-md border border-border bg-background px-2.5 py-1.5 text-left hover:bg-muted/50" aria-expanded={open}>
        <span className="min-w-0">
          <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
          <span className="block truncate text-[13px] font-medium">{value}</span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 mt-1 w-full rounded-md border border-border bg-card p-1 shadow-lg">
            {options.map((o) => (
              <button key={o.id} onClick={() => { setOpen(false); onSelect(o.id); }} className="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-muted">
                {o.label}{o.hint ? <span className="ml-1 text-[11px] text-muted-foreground">· {o.hint}</span> : null}
              </button>
            ))}
            {footer}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ThemeToggle() {
  const [dark, setDark] = useState(true);
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('nexora-theme', next ? 'dark' : 'light');
    setDark(next);
  };
  return (
    <button onClick={toggle} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Toggle theme" aria-label="Toggle theme">
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

export function PageHeader({ title, description, actions, eyebrow }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
      <div className="min-w-0 max-w-full">
        {eyebrow ? <div className="mb-1">{eyebrow}</div> : null}
        <h1 className="break-words text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}
export { Badge };
