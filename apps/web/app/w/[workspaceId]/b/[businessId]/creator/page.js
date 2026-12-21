'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Clapperboard } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { FORMAT_LABEL, LookFields, VideoStatus, seconds } from '@/components/videos';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

export default function CreatorPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const business = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try { setList(await api(`${business}/videos?limit=50`)); setError(null); } catch (e) { setError(e.message); }
  }, [business]);
  useBusinessEvents(business, load);

  return (
    <>
      <PageHeader title="Creator Studio" description="Short videos made on this PC from your text, photos and numbers. Nothing is published." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={business} />
        {list ? (
          <>
            {role === 'viewer' ? null : <NewVideo base={`${business}/videos`} voices={list.voices} />}
            <Card>
              <CardHeader><div><CardTitle>Videos</CardTitle><CardDescription>Newest first</CardDescription></div></CardHeader>
              <CardContent>
                {list.data.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {list.data.map((v) => (
                      <li key={v.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <Link href={`/w/${workspaceId}/b/${businessId}/creator/${v.id}`} className="min-w-0 flex-1">
                          <span className="block truncate text-sm hover:underline">{v.title}</span>
                          <span className="block text-xs text-muted-foreground">{FORMAT_LABEL[v.format]}{v.renderedVersion ? ` · ${seconds(v.durationMs)}` : ''} · {new Date(v.createdAt).toLocaleString()}</span>
                        </Link>
                        {v.isPrivate ? <Badge>Private</Badge> : null}
                        <VideoStatus video={v} />
                      </li>
                    ))}
                  </ul>
                ) : <EmptyState icon={Clapperboard} title="No videos yet">Describe one above. You can change the script before the video is made.</EmptyState>}
              </CardContent>
            </Card>
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

function NewVideo({ base, voices }) {
  const router = useRouter();
  const { workspaceId, businessId } = useParams();
  const [form, setForm] = useState({ brief: '', isPrivate: false, targetSeconds: 30, format: '9:16', voice: 'af_heart', accent: '#4f46e5' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const start = async (write) => {
    setBusy(true); setError(null);
    try {
      const { data } = await api(base, { method: 'POST', body: { ...form, brief: form.brief.trim() } });
      if (write) await api(`${base}/${data.id}/write`, { method: 'POST' });
      router.push(`/w/${workspaceId}/b/${businessId}/creator/${data.id}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><div><CardTitle>New video</CardTitle><CardDescription>The AI writes a script from your business profile and documents. You check it before the video is made.</CardDescription></div></CardHeader>
      <CardContent>
        <form onSubmit={(e) => { e.preventDefault(); start(true); }} className="space-y-4">
          <Field label="What is it about?" htmlFor="v-brief"><Textarea id="v-brief" value={form.brief} maxLength={4000} rows={3} required onChange={(e) => set({ brief: e.target.value })} placeholder="Show brokers why a listing video is worth it, and what it costs with us" /></Field>
          <LookFields value={form} set={set} voices={voices} />
          <Field label="Length" htmlFor="v-length"><Select id="v-length" value={form.targetSeconds} onChange={(e) => set({ targetSeconds: Number(e.target.value) })} className="w-40">{[15, 30, 45, 60].map((n) => <option key={n} value={n}>About {n} seconds</option>)}</Select></Field>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={form.isPrivate} onChange={(e) => set({ isPrivate: e.target.checked })} className="mt-0.5" />
            <span>This contains private or customer information. <span className="text-muted-foreground">Only the AI on this PC writes the script. It is slower and writes less well. Voice and video are always made on this PC.</span></span>
          </label>
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !form.brief.trim()}>Write a script</Button>
            <Button type="button" variant="outline" disabled={busy || !form.brief.trim()} onClick={() => start(false)}>Write it myself</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
