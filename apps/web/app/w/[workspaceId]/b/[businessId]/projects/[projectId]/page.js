'use client';
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Download, FolderKanban } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { ConfirmDelete } from '@/components/knowledge';
import { CheckResult, Files, GitHub, Preview, ProjectStatus } from '@/components/projects';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const ORIGIN = { ai: 'AI', claude: 'Claude', person: 'by hand' };

export default function ProjectPage() {
  const { businessId, projectId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const router = useRouter();
  const business = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const base = `${business}/projects/${projectId}`;
  const home = `/w/${workspaceId}/b/${businessId}`;
  const [project, setProject] = useState(null);
  const [tab, setTab] = useState(null);
  const [request, setRequest] = useState('');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';

  const load = useCallback(async () => {
    try { setProject((await api(base)).data); } catch (e) { setError(e.message); }
  }, [base]);
  useBusinessEvents(business, load);

  const act = async (path, body) => {
    setError(null);
    try { await api(`${base}/${path}`, { method: 'POST', body }); if (path === 'write') setRequest(''); await load(); } catch (e) { setError(e.message); }
  };
  const remove = async () => { try { await api(base, { method: 'DELETE' }); router.push(`${home}/projects`); } catch (e) { setError(e.message); } };

  if (!project) return <><PageHeader title="Project" /><p role={error ? 'alert' : undefined} className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground">{error ?? 'Loading…'}</p></>;
  const { current } = project;
  const working = project.stage !== 'idle';
  const website = project.kind === 'website';
  const shown = tab ?? (website ? 'preview' : 'files');

  return (
    <>
      <PageHeader title={project.name} description={project.brief.length > 160 ? `${project.brief.slice(0, 160)}…` : project.brief} actions={<Link href={`${home}/projects`} className="text-xs text-primary hover:underline">All projects</Link>} />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {project.error ? <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">{project.error}</p> : null}
        <WorkerNotice basePath={business} />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <Card>
              <CardHeader>
                <div><CardTitle>{current ? `Version ${current.number}` : 'Nothing written yet'}</CardTitle>{current ? <CardDescription className="break-words">{current.summary}</CardDescription> : null}</div>
                {current && website ? (
                  <span className="flex shrink-0 gap-1" role="group" aria-label="View">
                    <Button size="sm" variant={shown === 'preview' ? 'outline' : 'ghost'} aria-pressed={shown === 'preview'} disabled={dirty} onClick={() => setTab('preview')}>Preview</Button>
                    <Button size="sm" variant={shown === 'files' ? 'outline' : 'ghost'} aria-pressed={shown === 'files'} onClick={() => setTab('files')}>Files</Button>
                  </span>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                {current?.unverified.length ? (
                  <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
                    <p>Not found in your profile, documents or request, so the AI may have made it up: <strong className="break-words">{current.unverified.join(', ')}</strong>. Correct it, or confirm that it is true.</p>
                    {canWrite && !working ? <Button size="sm" variant="outline" onClick={() => act(`versions/${current.number}/confirm-claims`)}>These are all true</Button> : null}
                  </div>
                ) : null}
                {!current ? <EmptyState icon={FolderKanban} title={project.stage === 'writing' ? 'Being written…' : 'No files yet'}>{project.stage === 'writing' ? 'This usually takes one to three minutes.' : 'Ask the AI below to write it.'}</EmptyState>
                  : shown === 'preview' ? <Preview key={current.number} base={base} version={current.number} />
                    : <Files key={current.number} base={base} project={project} disabled={!canWrite || working} onSaved={load} onDirty={setDirty} />}
              </CardContent>
            </Card>
            {canWrite ? (
              <Card>
                <CardHeader><div><CardTitle>{current ? 'Ask for a change' : 'Ask the AI to write it'}</CardTitle><CardDescription>Saved as a new version. You can always go back.</CardDescription></div></CardHeader>
                <CardContent>
                  <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act('write', { request: request.trim() }); }}>
                    <Textarea aria-label="What should change" value={request} maxLength={4000} rows={3} onChange={(e) => setRequest(e.target.value)} placeholder={current ? 'Make the headline shorter and add a page with questions and answers' : 'Describe what it should do'} />
                    <div className="flex items-center gap-2">
                      {working ? <Button type="button" size="sm" variant="outline" onClick={() => act('stop')}>Stop</Button> : <Button type="submit" size="sm" disabled={!request.trim() || dirty}>{current ? 'Change it' : 'Write it'}</Button>}
                      {dirty ? <span className="text-xs text-muted-foreground">Save your own changes first.</span> : working ? <span className="text-xs text-muted-foreground">{project.stage === 'writing' ? 'The AI is writing…' : 'Checking…'}</span> : null}
                    </div>
                  </form>
                </CardContent>
              </Card>
            ) : null}
          </div>

          <div className="min-w-0 space-y-4">
            <Card>
              <CardHeader><div><CardTitle>Checks</CardTitle><CardDescription>Code runs in a closed box without internet</CardDescription></div><span className="flex gap-1">{project.isPrivate ? <Badge>Private</Badge> : null}{working || project.error || !current ? <ProjectStatus project={project} /> : null}</span></CardHeader>
              <CardContent className="space-y-3">
                {current ? working ? <p className="text-xs text-muted-foreground">Working…</p> : <CheckResult check={current.check} /> : null}
                <div className="flex flex-wrap items-center gap-2">
                  {current && canWrite && !working ? <Button size="sm" variant="outline" onClick={() => act('check')}>Check again</Button> : null}
                  {current ? <a href={`/api/v1${base}/versions/${current.number}/zip`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><Download className="size-3.5" />Download ZIP</a> : null}
                </div>
              </CardContent>
            </Card>
            {current ? (
              <Card>
                <CardHeader><div><CardTitle>GitHub</CardTitle><CardDescription>Sent as a pull request, only after approval</CardDescription></div></CardHeader>
                <CardContent><GitHub key={current.number} base={base} project={project} approvalsHref={`${home}/approvals`} disabled={working || dirty} canWrite={canWrite} /></CardContent>
              </Card>
            ) : null}
            {project.versions.length ? (
              <Card>
                <CardHeader><div><CardTitle>Versions</CardTitle><CardDescription>The last 20 are kept</CardDescription></div></CardHeader>
                <CardContent>
                  <ul className="space-y-3 text-xs">
                    {project.versions.map((v) => (
                      <li key={v.number} className="flex items-start justify-between gap-2">
                        <span className="min-w-0"><span className="block break-words">{v.number}. {v.summary}</span><span className="text-muted-foreground">{ORIGIN[v.origin]} · {new Date(v.createdAt).toLocaleString()}</span></span>
                        {canWrite && !working && !dirty && v.number !== project.version ? <Button size="sm" variant="ghost" aria-label={`Go back to version ${v.number}`} onClick={() => act(`versions/${v.number}/restore`)}>Go back</Button> : null}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ) : null}
            {(role === 'owner' || role === 'admin') && !working ? <ConfirmDelete what="this project and all its versions" onConfirm={remove} /> : null}
          </div>
        </div>
      </div>
    </>
  );
}
