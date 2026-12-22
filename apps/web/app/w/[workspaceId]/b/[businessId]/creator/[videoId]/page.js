'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Clapperboard, Download } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { ConfirmDelete } from '@/components/knowledge';
import { Instagram, Photos, ScriptForm, VideoStatus, seconds } from '@/components/videos';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

export default function VideoPage() {
  const { businessId, videoId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const router = useRouter();
  const business = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const base = `${business}/videos/${videoId}`;
  const list = `/w/${workspaceId}/b/${businessId}/creator`;
  const [video, setVideo] = useState(null);
  const [voices, setVoices] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';

  const load = useCallback(async () => {
    try {
      const [v, all] = await Promise.all([api(base), voices ? null : api(`${business}/videos?limit=1`)]);
      setVideo(v.data);
      if (all) setVoices(all.voices);
    } catch (e) { setError(e.message); }
  }, [base, business, voices]);
  useBusinessEvents(business, load);

  const act = async (action) => {
    setError(null); setReplacing(false);
    try { await api(`${base}/${action}`, { method: 'POST' }); if (action === 'write') setDirty(false); await load(); } catch (e) { setError(e.message); }
  };
  const remove = async () => { try { await api(base, { method: 'DELETE' }); router.push(list); } catch (e) { setError(e.message); } };

  if (!video || !voices) return <><PageHeader title="Video" /><p role={error ? 'alert' : undefined} className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground">{error ?? 'Loading…'}</p></>;
  const working = video.stage !== 'idle';
  const imported = Boolean(video.renderedVersion && !video.scenes);
  const file = `/api/v1${base}/file`;
  const outdated = video.renderedVersion && video.renderedVersion !== video.version;

  return (
    <>
      <PageHeader title={video.title} description={imported ? undefined : video.brief.length > 160 ? `${video.brief.slice(0, 160)}…` : video.brief} actions={<Link href={list} className="text-xs text-primary hover:underline">All videos</Link>} />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {video.error ? <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">{video.error}</p> : null}
        <WorkerNotice basePath={business} />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <div><CardTitle>Script</CardTitle><CardDescription>Check every claim: this is what your customers will hear.</CardDescription></div>
              {canWrite && !working && !imported ? (replacing ? (
                <span role="group" aria-label="Confirm new script" className="flex flex-wrap items-center gap-2 text-xs">This replaces the script below.
                  <Button size="sm" onClick={() => act('write')}>Replace</Button><Button size="sm" variant="ghost" onClick={() => setReplacing(false)}>Keep</Button></span>
              ) : <Button size="sm" variant="outline" onClick={() => (video.scenes ? setReplacing(true) : act('write'))}>{video.scenes ? 'Write again with AI' : 'Write with AI'}</Button>) : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {video.unverified.length ? (
                <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">Not found in your profile, documents or description, so the AI may have made it up: <strong>{video.unverified.join(', ')}</strong></p>
              ) : null}
              {imported ? <p className="text-sm text-muted-foreground">This video was made outside NEXORA, for example by Claude with a video skill, so there is no script to edit here. Watch it fully before you use it: its claims were not checked.</p> : video.stage === 'writing' ? <p className="text-sm text-muted-foreground">Writing the script…</p>
                : <ScriptForm key={`${video.id}:${video.version}`} base={base} video={video} voices={voices} disabled={!canWrite || working} onSaved={load} onDirty={setDirty} />}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Video</CardTitle><span className="flex gap-1">{video.isPrivate ? <Badge>Private</Badge> : null}<VideoStatus video={video} /></span></CardHeader>
              <CardContent className="space-y-3">
                {video.renderedVersion ? (
                  <>
                    {/* The captions are part of the picture. */}
                    <video key={video.renderedVersion} controls preload="metadata" src={`${file}?v=${video.renderedVersion}`} className="max-h-[28rem] w-full rounded-lg bg-black" />
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{seconds(video.durationMs)} · {(video.sizeBytes / 1e6).toFixed(1)} MB{outdated ? ' · older version of the script' : ''}</span>
                      <a href={`${file}?download`} className="inline-flex items-center gap-1 text-primary hover:underline"><Download className="size-3.5" />Download</a>
                    </div>
                  </>
                ) : <EmptyState icon={Clapperboard} title="Not made yet">A 30-second video takes about a minute.</EmptyState>}
                {working ? <progress max={100} value={video.stage === 'rendering' ? video.progress : undefined} aria-label="Progress" className="h-1.5 w-full" /> : null}
                {canWrite ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {working ? <Button size="sm" variant="outline" onClick={() => act('stop')}>Stop</Button>
                      : imported ? null : <Button size="sm" disabled={!video.scenes || dirty} onClick={() => act('render')}>{video.renderedVersion ? 'Make again' : 'Make video'}</Button>}
                    {dirty && !working ? <span className="text-xs text-muted-foreground">Save the script first.</span> : null}
                    {(role === 'owner' || role === 'admin') && !working ? <ConfirmDelete what="this video, its script and photos" onConfirm={remove} /> : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
            {video.renderedVersion ? <Card>
              <CardHeader><div><CardTitle>Instagram</CardTitle><CardDescription>Posts this video as a Reel, after your approval.</CardDescription></div></CardHeader>
              <CardContent><Instagram base={base} video={video} site={`/w/${workspaceId}/b/${businessId}`} disabled={working || dirty} canWrite={canWrite} /></CardContent>
            </Card> : null}
            {imported ? null : <Card>
              <CardHeader><div><CardTitle>Photos</CardTitle><CardDescription>Your own pictures, up to 12. Use only photos you have the rights to.</CardDescription></div></CardHeader>
              <CardContent><Photos base={base} photos={video.photos} disabled={!canWrite || working} reload={load} /></CardContent>
            </Card>}
          </div>
        </div>
      </div>
    </>
  );
}
