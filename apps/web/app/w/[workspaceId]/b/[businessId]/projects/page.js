'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FolderKanban } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { KIND_LABEL, ProjectStatus } from '@/components/projects';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

export default function ProjectsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const business = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try { setList(await api(`${business}/projects?limit=50`)); setError(null); } catch (e) { setError(e.message); }
  }, [business]);
  useBusinessEvents(business, load);

  return (
    <>
      <PageHeader title="Projects" description="Small websites and programs, written by AI and checked on this PC. Nothing goes online." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={business} />
        {list ? (
          <>
            {role === 'viewer' ? null : <NewProject base={`${business}/projects`} />}
            <Card>
              <CardHeader><div><CardTitle>Your projects</CardTitle><CardDescription>Newest first</CardDescription></div></CardHeader>
              <CardContent>
                {list.data.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {list.data.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <Link href={`/w/${workspaceId}/b/${businessId}/projects/${p.id}`} className="min-w-0 flex-1">
                          <span className="block truncate text-sm hover:underline">{p.name}</span>
                          <span className="block text-xs text-muted-foreground">{KIND_LABEL[p.kind]}{p.version ? ` · version ${p.version}` : ''} · {new Date(p.updatedAt).toLocaleString()}</span>
                        </Link>
                        {p.isPrivate ? <Badge>Private</Badge> : null}
                        <ProjectStatus project={p} checked={p.checked} />
                      </li>
                    ))}
                  </ul>
                ) : <EmptyState icon={FolderKanban} title="No projects yet">Describe a website or a small program above.</EmptyState>}
              </CardContent>
            </Card>
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function NewProject({ base }) {
  const router = useRouter();
  const { workspaceId, businessId } = useParams();
  const [form, setForm] = useState({ name: '', kind: 'website', brief: '', isPrivate: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const { data } = await api(base, { method: 'POST', body: { ...form, files: null } });
      router.push(`/w/${workspaceId}/b/${businessId}/projects/${data.id}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><div><CardTitle>New project</CardTitle><CardDescription>The AI uses your business profile and documents, and your free Gemini or Groq quota.</CardDescription></div></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="p-name"><Input id="p-name" value={form.name} maxLength={100} required onChange={(e) => set({ name: e.target.value })} placeholder="Listing video page" /></Field>
            <Field label="Type" htmlFor="p-kind"><Select id="p-kind" value={form.kind} onChange={(e) => set({ kind: e.target.value })}><option value="website">Website (pages you can open)</option><option value="tool">Small program (Node.js, with tests)</option></Select></Field>
          </div>
          <Field label="What should it be?" htmlFor="p-brief"><Textarea id="p-brief" value={form.brief} maxLength={4000} rows={4} required onChange={(e) => set({ brief: e.target.value })} placeholder={form.kind === 'website' ? 'One page that explains our listing videos to brokers, with the price and how to book by email' : 'Reads a CSV with orders and prints the total per month'} /></Field>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={form.isPrivate} onChange={(e) => set({ isPrivate: e.target.checked })} className="mt-0.5" />
            <span>This contains private or customer information. <span className="text-muted-foreground">Only the AI on this PC writes it. That is slow, works only for very small projects, and it can&apos;t be sent to GitHub.</span></span>
          </label>
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <Button type="submit" disabled={busy || !form.name.trim() || !form.brief.trim()}>Make it</Button>
        </form>
      </CardContent>
    </Card>
  );
}
