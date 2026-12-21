'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { MemberAccess } from '@/components/member-access';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge } from '@/components/ui/card';

const RANK = { viewer: 0, member: 1, admin: 2, owner: 3 };

export default function WorkspaceSettings() {
  const { workspaceId, workspace, role, businesses } = useWorkspace();
  const [open, setOpen] = useState(null);
  const [all, setAll] = useState(true);
  const { user, refresh } = useSession();
  const [members, setMembers] = useState([]);
  const [email, setEmail] = useState('');
  const [newRole, setNewRole] = useState('member');
  const [name, setName] = useState(workspace.name);
  const [error, setError] = useState(null);
  const base = `/workspaces/${workspaceId}`;

  const load = useCallback(() => api(`${base}/members`).then((r) => setMembers(r.data)), [base]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => { setError(null); try { await fn(); await load(); } catch (e) { setError(e.message); } };
  const isAdmin = RANK[role] >= RANK.admin;

  return (
    <>
      <PageHeader title="Workspace" description="Who belongs to this workspace, and what each person may see and do in its businesses." />
      <div className="max-w-3xl space-y-4 p-8">
        {error ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
        {isAdmin ? (
          <Card>
            <CardHeader><div><CardTitle>Name</CardTitle></div></CardHeader>
            <CardContent className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label="Workspace name" />
              <Button variant="secondary" disabled={!name.trim() || name === workspace.name}
                onClick={() => run(async () => { await api(base, { method: 'PATCH', body: { name } }); await refresh(); })}>Save</Button>
            </CardContent>
          </Card>
        ) : null}
        <Card>
          <CardHeader><div><CardTitle>Members</CardTitle><CardDescription>Owners change roles. Admins add and remove people below their own role and decide what they see. Finance, customer tickets and leads stay closed for members and viewers until you open them under Access.</CardDescription></div></CardHeader>
          <CardContent className="space-y-3">
            {isAdmin ? (
              <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`${base}/members`, { method: 'POST', body: { email, role: newRole, allBusinesses: all } }); setEmail(''); }); }}>
                <Input type="email" placeholder="Email of a registered user" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Member email" className="w-auto min-w-48 flex-1" />
                <Select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="w-32" aria-label="Role">
                  {Object.keys(RANK).filter((r) => role === 'owner' || RANK[r] < RANK[role]).map((r) => <option key={r}>{r}</option>)}
                </Select>
                <Button type="submit" variant="secondary" disabled={!email}>Add</Button>
                {newRole === 'member' || newRole === 'viewer' ? <label className="flex w-full items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />May open every business, also new ones</label> : null}
              </form>
            ) : null}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {members.map((m) => (
                <li key={m.id} className="px-3 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="truncate text-sm">{m.user.name}{m.user.id === user.id ? ' (you)' : ''}</p><p className="truncate text-xs text-muted-foreground">{m.user.email}</p></div>
                  <div className="flex items-center gap-2">
                    {role === 'owner' ? (
                      <Select value={m.role} className="h-7 w-28 py-0 text-xs" aria-label="Change role"
                        onChange={(e) => run(() => api(`${base}/members/${m.user.id}`, { method: 'PATCH', body: { role: e.target.value } }))}>
                        {Object.keys(RANK).map((r) => <option key={r}>{r}</option>)}
                      </Select>
                    ) : <Badge>{m.role}</Badge>}
                    {isAdmin && RANK[m.role] < RANK.admin ? <Button variant="outline" size="sm" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>Access</Button> : null}
                    {(m.user.id === user.id || (isAdmin && (role === 'owner' || RANK[m.role] < RANK[role]))) ? (
                      <Button variant="ghost" size="sm" onClick={() => run(() => api(`${base}/members/${m.user.id}`, { method: 'DELETE' }))}>
                        {m.user.id === user.id ? 'Leave' : 'Remove'}
                      </Button>
                    ) : null}
                  </div>
                  </div>
                  {open === m.id && businesses && m.access ? (
                    <MemberAccess member={m} businesses={businesses} mayMakeAdmin={role === 'owner'}
                      onSave={async (body) => { await api(`${base}/members/${m.user.id}/access`, { method: 'PUT', body }); await load(); setOpen(null); }} />
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
