'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PageHeader } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

export default function AccountPage() {
  return (
    <>
      <PageHeader title="Your account" description="Your name, your password and where you are signed in." />
      <div className="max-w-3xl space-y-4 p-4 sm:p-6 lg:p-8"><Profile /><Password /><Sessions /></div>
    </>
  );
}

/** Runs one request and remembers what to tell the person about it. */
function useAction() {
  const [state, setState] = useState({ busy: false });
  const run = async (fn, done) => {
    setState({ busy: true });
    try { await fn(); setState({ busy: false, note: done }); return true; } catch (e) { setState({ busy: false, error: e.message }); return false; }
  };
  const message = state.error ? <p role="alert" className="text-xs text-destructive">{state.error}</p> : state.note ? <p role="status" className="text-xs text-muted-foreground">{state.note}</p> : null;
  return { busy: state.busy, run, message };
}

function Profile() {
  const { user, refresh } = useSession();
  const [name, setName] = useState(user.name);
  const { busy, run, message } = useAction();
  return (
    <Card>
      <CardHeader><div><CardTitle>Profile</CardTitle><CardDescription>{user.email}</CardDescription></div></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/me', { method: 'PATCH', body: { name: name.trim() } }); await refresh(); }, 'Saved.'); }}>
          <Field label="Name" htmlFor="name"><Input id="name" autoComplete="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>
          <Button size="sm" type="submit" disabled={busy || !name.trim() || name.trim() === user.name}>Save name</Button>
          {message}
        </form>
      </CardContent>
    </Card>
  );
}

function Password() {
  const { user } = useSession();
  const [form, setForm] = useState({ current: '', password: '' });
  const { busy, run, message } = useAction();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (await run(() => api('/auth/password', { method: 'POST', body: form }), 'Password changed. You were signed out everywhere else.')) setForm({ current: '', password: '' });
  };
  return (
    <Card>
      <CardHeader><div><CardTitle>Password</CardTitle><CardDescription>Changing it signs you out on every other device.</CardDescription></div></CardHeader>
      <CardContent>
        <form method="post" className="space-y-3" onSubmit={submit}>
          <input type="email" autoComplete="username" value={user.email} readOnly hidden />
          <Field label="Current password" htmlFor="current"><Input id="current" type="password" autoComplete="current-password" value={form.current} maxLength={256} onChange={set('current')} /></Field>
          <Field label="New password" htmlFor="password" hint="At least 10 characters"><Input id="password" type="password" autoComplete="new-password" minLength={10} maxLength={256} value={form.password} onChange={set('password')} /></Field>
          <Button size="sm" type="submit" disabled={busy || !form.current || form.password.length < 10}>Change password</Button>
          {message}
        </form>
      </CardContent>
    </Card>
  );
}

/** A rough name for the browser. The full text is in the title. */
const device = (ua) => {
  if (!ua) return 'Unknown device';
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([k]) => ua.includes(k))?.[1];
  const system = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => ua.includes(k))?.[1];
  return browser ? `${browser}${system ? ` on ${system}` : ''}` : ua.slice(0, 60);
};

function Sessions() {
  const [rows, setRows] = useState(null);
  const { busy, run, message } = useAction();
  const load = useCallback(() => api('/auth/sessions').then((r) => setRows(r.data), () => setRows([])), []);
  useEffect(() => { load(); }, [load]);
  return (
    <Card>
      <CardHeader><div><CardTitle>Where you are signed in</CardTitle><CardDescription>If you don&apos;t know one of these, sign out everywhere else and change your password.</CardDescription></div></CardHeader>
      <CardContent className="space-y-3">
        {rows ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {rows.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
                <span className="min-w-0"><span className="block truncate text-sm" title={s.userAgent ?? ''}>{device(s.userAgent)}</span><span className="block text-xs text-muted-foreground">Since {new Date(s.createdAt).toLocaleString()}</span></span>
                {s.current ? <Badge tone="success">This device</Badge> : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted-foreground">Loading…</p>}
        {rows?.some((s) => !s.current) ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await api('/auth/sessions/end-others', { method: 'POST' }); await load(); }, 'Signed out everywhere else.')}>Sign out everywhere else</Button> : null}
        {message}
      </CardContent>
    </Card>
  );
}
