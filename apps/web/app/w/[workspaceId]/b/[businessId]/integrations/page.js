'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { useBusinessEvents } from '@/components/live';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

const RESULT = {
  google: {
    connected: ['ok', 'Gmail is connected. Now add your signature below.'], cancelled: ['bad', 'Gmail was not connected: the sign-in was cancelled.'],
    missing_permission: ['bad', 'Gmail was not connected: the box for sending emails was not ticked at Google. Try again and tick it.'],
    failed: ['bad', 'Gmail could not be connected. Try again.'],
  },
  instagram: {
    connected: ['ok', 'Instagram is connected. You can now post a finished video from Creator Studio.'], cancelled: ['bad', 'Instagram was not connected: the sign-in was cancelled.'],
    missing_permission: ['bad', 'Instagram was not connected: not everything was allowed at Facebook. Try again and allow all of it.'],
    no_account: ['bad', 'No Instagram account was found. It needs to be a professional account that is linked to a Facebook Page, and both have to be ticked at Facebook.'],
    choose: ['ok', 'Almost done: choose the Instagram account for this business below.'],
    failed: ['bad', 'Instagram could not be connected. Try again.'],
  },
};
const KIND = { read: 'Reads', create: 'Adds', update: 'Changes', execute: 'Sends' };
const HELP = {
  hubspot: 'In HubSpot, create a service key with the scopes crm.objects.contacts.read and crm.objects.contacts.write, then paste it here.',
  github: 'On GitHub, create a fine-grained token for only the repositories you want, with "Contents" and "Pull requests" set to read and write.',
};

export default function IntegrationsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const load = useCallback(async () => {
    try { setData((await api(`${base}/integrations`)).data); setError(null); } catch (e) { setError(e.message); }
  }, [base]);
  useBusinessEvents(base, load);
  useEffect(() => { // shown once, then removed from the address
    const [service, r] = [...new URLSearchParams(window.location.search)].find(([k]) => Object.hasOwn(RESULT, k)) ?? [];
    if (!service) return;
    setResult(RESULT[service][r] ?? null);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const canManage = role === 'owner' || role === 'admin';

  return (
    <>
      <PageHeader title="Integrations" description="Outside services this business is connected to. Whatever leaves NEXORA waits for your approval first." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {result ? <p role="status" className={`rounded-lg border px-4 py-3 text-sm ${result[0] === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-amber-500/40 bg-amber-500/10'}`}>{result[1]}</p> : null}
        {data && !data.encryptionReady ? <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">Keys are stored encrypted, and that needs to be set up once: run <code>npm run setup:key</code>, then restart the API and the worker.</p> : null}
        {data ? data.services.map((s) => <Service key={s.key} service={s} base={`${base}/integrations/${s.key}`} canManage={canManage} ready={data.encryptionReady} onChange={load} />) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function Service({ service: s, base, canManage, ready, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState(null);
  const c = s.connection;
  const act = async (fn) => { setBusy(true); setError(null); setNote(null); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const signIn = () => act(async () => { window.location.assign((await api(`${base}/start`, { method: 'POST' })).data.url); });
  const disconnect = () => act(async () => {
    const { data } = await api(base, { method: 'DELETE' });
    setAsking(false);
    setNote(data.revoked ? 'Disconnected, and the access was also withdrawn.' : `Disconnected. The key was deleted here. Also remove the access at ${s.signIn ?? s.name}.`);
    await onChange();
  });

  return (
    <Card>
      <CardHeader>
        <div><CardTitle>{s.name}</CardTitle><CardDescription>{c ? c.account : 'Not connected'}</CardDescription></div>
        {c ? <Badge tone={c.status === 'connected' ? 'success' : 'warning'}>{c.status === 'connected' ? 'Connected' : 'Connect again'}</Badge> : <Badge>{s.configured ? 'Not connected' : 'Needs setup'}</Badge>}
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <ul className="space-y-1">
          {s.does.map((d) => <li key={d.text}><span className="text-muted-foreground">{KIND[d.kind]}: </span>{d.text}</li>)}
          <li className="text-muted-foreground">{s.never}</li>
        </ul>
        {c?.error ? <p className="text-destructive">{c.error}</p> : null}
        {!s.configured ? <p>To use it, register NEXORA at {s.signIn} once and put {s.keys} in <code>.env</code>. The steps are in the README. The redirect address is <code className="break-all">{s.redirectUri}</code></p> : null}
        {canManage && ready && s.configured && (!c || c.status !== 'connected') ? (s.auth === 'oauth'
          ? <Button size="sm" disabled={busy} onClick={signIn}>Sign in with {s.signIn}</Button>
          : <KeyForm service={s} base={base} onChange={onChange} />) : null}
        {canManage && s.key === 'instagram' && s.configured ? <ChooseAccount base={base} onChange={onChange} /> : null}
        {!canManage && !c ? <p className="text-muted-foreground">An owner or admin can connect it.</p> : null}
        {c && s.key === 'google' ? <Signature key={c.settings.signature ?? ''} base={base} value={c.settings.signature ?? ''} canManage={canManage} onChange={onChange} /> : null}
        {c?.settings.page ? <p><span className="text-muted-foreground">Facebook Page: </span>{c.settings.page}</p> : null}
        {c?.settings.repos ? <p><span className="text-muted-foreground">Repositories: </span>{c.settings.repos.join(', ')}</p> : null}
        {c && canManage ? (asking ? (
          <div className="flex flex-wrap items-center gap-2"><span>Disconnect {s.name}? Requests that still wait can then not be carried out.</span>
            <Button size="sm" variant="destructive" disabled={busy} onClick={disconnect}>Disconnect</Button><Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div>
        ) : <Button size="sm" variant="outline" onClick={() => setAsking(true)}>Disconnect</Button>) : null}
        {note ? <p role="status">{note}</p> : null}
        {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Shown only after a sign-in that allowed several Instagram accounts. */
function ChooseAccount({ base, onChange }) {
  const [accounts, setAccounts] = useState([]);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`${base}/choices`).then((r) => setAccounts(r.data), (e) => setError(e.message)), [base]);
  useEffect(() => { load(); }, [load]);
  const choose = async (id) => { setError(null); try { await api(`${base}/choose`, { method: 'POST', body: { id } }); setAccounts([]); await onChange(); } catch (e) { setError(e.message); } };
  if (!accounts.length && !error) return null;
  return (
    <div className="space-y-2">
      {accounts.length ? <p className="font-medium">Which account belongs to this business?</p> : null}
      <ul className="space-y-2">{accounts.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => choose(a.id)}>@{a.username}</Button><span className="text-muted-foreground">Facebook Page: {a.page}</span></li>)}</ul>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    </div>
  );
}

function KeyForm({ service: s, base, onChange }) {
  const [token, setToken] = useState('');
  const [repos, setRepos] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api(base, { method: 'POST', body: { token: token.trim(), ...(s.key === 'github' ? { repos: repos.split(/[\s,]+/).filter(Boolean) } : {}) } });
      setToken(''); await onChange();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form method="post" onSubmit={submit} className="max-w-lg space-y-3" autoComplete="off">
      <p className="text-muted-foreground">{HELP[s.key]}</p>
      <Field label="Key" htmlFor={`${s.key}-token`} hint="Tried out first, then stored encrypted. It is never shown again."><Input id={`${s.key}-token`} type="password" autoComplete="new-password" value={token} maxLength={500} required onChange={(e) => setToken(e.target.value)} /></Field>
      {s.key === 'github' ? <Field label="Repositories" htmlFor="gh-repos" hint="owner/name, separated by commas"><Input id="gh-repos" value={repos} required onChange={(e) => setRepos(e.target.value)} placeholder="yourname/website" /></Field> : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <Button size="sm" type="submit" disabled={busy || token.trim().length < 10}>{busy ? 'Checking the key…' : 'Connect'}</Button>
    </form>
  );
}

function Signature({ base, value, canManage, onChange }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`${base}/settings`, { method: 'PUT', body: { signature: text } }); await onChange(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form method="post" onSubmit={save} className="max-w-lg space-y-3">
      <Field label="Signature under every email" htmlFor="signature" hint="Needed before you can send. Many countries require your name, a business address and a way to say no to further emails.">
        <Textarea id="signature" rows={4} maxLength={1000} value={text} disabled={!canManage} onChange={(e) => setText(e.target.value)} placeholder={'Your name, your business\nStreet, city\nNot interested? Reply "no" and I will not write again.'} />
      </Field>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      {canManage ? <Button size="sm" type="submit" disabled={busy || text.trim().length < 20 || text === value}>Save signature</Button> : null}
    </form>
  );
}
