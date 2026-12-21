'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { dropInvite, keepInvite, readInvite } from '@/lib/invite';
import { Button } from './ui/button';
import { Logo } from './logo';

/** Opens an invitation link: shows what it is for, then lets the invited person sign in or register, and join. */
export function Invite() {
  const router = useRouter();
  const [state, setState] = useState({ step: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const token = window.location.hash.slice(1) || readInvite()?.token;
      window.history.replaceState(null, '', window.location.pathname);
      if (!token) { if (live) setState({ step: 'gone', text: 'Open the full link that you were sent.' }); return; }
      keepInvite({ token }); // before anything can fail, so that a reload still works
      try {
        const { data } = await api('/invitations/preview', { method: 'POST', body: { token } });
        keepInvite({ token, email: data.email });
        const user = await api('/auth/me').then((r) => r.data.user, () => null);
        if (live) setState({ step: 'open', token, invite: data, user });
      } catch (e) {
        if (e.status === 404 || e.status === 400) dropInvite();
        if (live) setState({ step: 'gone', text: e.status === 400 ? 'This link is not complete. Copy it again.' : e.message });
      }
    })();
    return () => { live = false; };
  }, []);

  const join = async () => {
    setBusy(true); setError(null);
    try {
      const { data } = await api('/invitations/accept', { method: 'POST', body: { token: state.token } });
      dropInvite();
      router.replace(`/w/${data.workspaceId}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };
  const signOut = async () => {
    setBusy(true);
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setBusy(false); setState((s) => ({ ...s, user: null }));
  };

  const { invite: i, user } = state;
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <Logo className="mb-8 justify-center" />
        <div className="space-y-4 rounded-xl border border-border bg-card p-6 text-sm">
          {state.step === 'loading' ? <p className="text-muted-foreground">Loading…</p> : state.step === 'gone' ? (
            <><h1 className="text-lg font-semibold">This invitation can&apos;t be used</h1><p className="text-muted-foreground">{state.text}</p><Link href="/w" className="text-primary hover:underline">Go to NEXORA</Link></>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Join {i.workspaceName}</h1>
              <p className="break-words text-muted-foreground">{i.invitedBy ?? 'Someone'} invited {i.email} as {i.role}.</p>
              {!user ? (
                <div className="space-y-2">
                  <Link href="/register?next=/invite" className="block"><Button className="w-full">Create an account</Button></Link>
                  <Link href="/login?next=/invite" className="block"><Button variant="outline" className="w-full">I already have an account</Button></Link>
                </div>
              ) : user.email === i.email ? <Button className="w-full" disabled={busy} onClick={join}>Join</Button> : (
                <div className="space-y-3"><p className="break-words">You are signed in as {user.email}. The invitation is for {i.email}.</p><Button variant="outline" className="w-full" disabled={busy} onClick={signOut}>Sign out and use {i.email}</Button></div>
              )}
              {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
