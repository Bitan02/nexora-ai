'use client';
import { useCallback, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { BookOpen, FileText, Search, Upload } from 'lucide-react';
import { api, uploadFile } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice, useBusinessEvents } from '@/components/live';
import { ConfirmDelete, DocumentText, NoteForm, NoteVersions } from '@/components/knowledge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from '@/components/ui/card';

const size = (n) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

/** What the user can expect from this document right now. */
function state(d, embeddings) {
  if (d.status === 'processing') return ['primary', 'Reading…'];
  if (d.status === 'failed') return ['warning', 'Not readable'];
  return embeddings && d.embedded < d.pieces ? ['warning', 'Word search only'] : ['success', 'Ready'];
}

export default function KnowledgePage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const business = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const base = `${business}/knowledge`;
  const [docs, setDocs] = useState(null);
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState(null);
  const canWrite = role !== 'viewer';
  const canDelete = role === 'owner' || role === 'admin';

  const load = useCallback(async () => {
    try {
      const [d, n] = await Promise.all([all(`${base}/documents`), all(`${base}/memories`)]);
      setDocs(d); setNotes(n.data); setError(null);
    } catch (e) { setError(e.message); }
  }, [base]);
  useBusinessEvents(business, load);

  return (
    <>
      <PageHeader title="Knowledge Base" description="Documents and notes your agents use and cite in their work." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <WorkerNotice basePath={business} />
        {docs && notes ? (
          <>
            <SearchCard base={base} existing={new Set([...docs.data.map((d) => `doc:${d.id}`), ...notes.map((n) => `memory:${n.id}`)])} />
            <Documents base={base} docs={docs} canWrite={canWrite} canDelete={canDelete} reload={load} />
            <Notes base={base} notes={notes} canWrite={canWrite} canDelete={canDelete} reload={load} />
          </>
        ) : !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </div>
    </>
  );
}

/** Every page of a list. A business has at most a few hundred entries. */
async function all(path) {
  const data = [];
  let cursor = null, first;
  do {
    const page = await api(`${path}?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
    first ??= page;
    data.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return { ...first, data };
}

function SearchCard({ base, existing }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const results = found?.results.filter((r) => existing.has(r.source)); // deleted entries disappear here too
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { setFound((await api(`${base}/search`, { method: 'POST', body: { query: query.trim(), includePrivate: true } })).data); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><div><CardTitle>Search</CardTitle><CardDescription>Agents search the same way. They see private entries only in private work.</CardDescription></div></CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={submit} className="flex gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={500} aria-label="Search documents and notes" placeholder="What do we charge for a video?" />
          <Button type="submit" variant="outline" disabled={busy || !query.trim()}><Search />{busy ? 'Searching…' : 'Search'}</Button>
        </form>
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        <div aria-live="polite">
          {results && !results.length ? <p className="text-xs text-muted-foreground">Nothing here fits this question.</p> : null}
          {results?.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {results.map((r, i) => (
                <li key={i} className="space-y-1 px-4 py-3">
                  <div className="flex items-center gap-2"><span className="min-w-0 truncate text-xs font-medium">{r.title}{r.page ? `, page ${r.page}` : ''}</span>{r.isPrivate ? <Badge>Private</Badge> : null}</div>
                  <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs text-muted-foreground">{r.text}</p>
                </li>
              ))}
            </ul>
          ) : null}
          {results?.length && !found.byMeaning ? <p className="mt-2 text-xs text-muted-foreground">Found by matching words only, because the local embedding model did not answer.</p> : null}
        </div>
      </CardContent>
    </Card>
  );
}

function Documents({ base, docs, canWrite, canDelete, reload }) {
  const input = useRef(null);
  const [isPrivate, setPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const [openId, setOpenId] = useState(null);

  const add = async (files) => {
    setBusy(true); setProblems([]);
    for (const f of files) {
      try { await uploadFile(`${base}/documents`, f, { isPrivate }); } catch (e) { setProblems((p) => [...p, `${f.name}: ${e.message}`]); }
    }
    input.current.value = '';
    await reload();
    setBusy(false);
  };
  const act = async (fn) => { setProblems([]); try { await fn(); await reload(); } catch (e) { setProblems([e.message]); } };

  return (
    <Card>
      <CardHeader>
        <div><CardTitle>Documents</CardTitle><CardDescription>PDF, Word (.docx), text, Markdown or CSV, up to 10 MB each. Scanned pages can't be read yet.</CardDescription></div>
        {canWrite ? (
          <>
            <input ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md,.markdown,.csv" aria-label="Files to add" className="sr-only" tabIndex={-1} onChange={(e) => add([...e.target.files])} />
            <Button size="sm" disabled={busy} onClick={() => input.current.click()}><Upload />{busy ? 'Adding…' : 'Add files'}</Button>
          </>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {canWrite ? (
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} className="mt-0.5" />
            <span>The files I add next are private. <span className="text-muted-foreground">Only the AI on this PC may read them. Without this, passages can be sent to the cloud AI providers you use.</span></span>
          </label>
        ) : null}
        {problems.length ? <ul role="alert" className="space-y-1 text-xs text-destructive">{problems.map((p) => <li key={p} className="break-words">{p}</li>)}</ul> : null}
        {docs.data.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {docs.data.map((d) => {
              const [tone, label] = state(d, docs.embeddings);
              return (
                <li key={d.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <button type="button" onClick={() => setOpenId(openId === d.id ? null : d.id)} aria-expanded={openId === d.id} className="min-w-0 flex-1 text-left">
                      <span className="block truncate text-sm hover:underline">{d.title}</span>
                      <span className="block text-xs text-muted-foreground">{size(d.sizeBytes)} · added {new Date(d.createdAt).toLocaleString()}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-2">
                      {d.isPrivate ? <Badge>Private</Badge> : null}
                      <Badge tone={tone}>{label}</Badge>
                    </div>
                  </div>
                  {d.error || d.note ? <p className="mt-1 text-xs">{d.error ?? d.note}</p> : null}
                  {openId === d.id ? (
                    <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-4">
                      {d.status === 'ready' ? <DocumentText key={d.pieces} url={`${base}/documents/${d.id}`} /> : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={`/api/v1${base}/documents/${d.id}/file`} className="text-xs text-primary hover:underline">Download original</a>
                        {canWrite && d.status !== 'processing' ? <Button size="sm" variant="outline" onClick={() => act(() => api(`${base}/documents/${d.id}/reindex`, { method: 'POST' }))}>Read again</Button> : null}
                        {canDelete ? <ConfirmDelete what="the file and everything read from it" onConfirm={() => act(() => api(`${base}/documents/${d.id}`, { method: 'DELETE' }))} /> : null}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : <EmptyState icon={FileText} title="No documents yet">Price lists, brand guides, contracts and terms are good first files.</EmptyState>}
      </CardContent>
    </Card>
  );
}

function Notes({ base, notes, canWrite, canDelete, reload }) {
  const [editing, setEditing] = useState(null); // 'new', a note id, or null
  const [versionsOf, setVersionsOf] = useState(null);
  const [error, setError] = useState(null);
  const saved = async () => { setEditing(null); await reload(); };
  const remove = async (id) => { setError(null); try { await api(`${base}/memories/${id}`, { method: 'DELETE' }); await reload(); } catch (e) { setError(e.message); } };
  return (
    <Card>
      <CardHeader>
        <div><CardTitle>Notes</CardTitle><CardDescription>Short facts and decisions that agents should remember.</CardDescription></div>
        {canWrite && editing !== 'new' ? <Button size="sm" variant="outline" onClick={() => setEditing('new')}>Add note</Button> : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        {editing === 'new' ? <NoteForm base={base} onSaved={saved} onCancel={() => setEditing(null)} /> : null}
        {notes.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {notes.map((n) => (
              <li key={n.id} className="space-y-2 px-4 py-3">
                {editing === n.id ? <NoteForm base={base} note={n} onSaved={saved} onCancel={() => setEditing(null)} /> : (
                  <>
                    <p className="whitespace-pre-wrap break-words text-sm">{n.content}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge>{n.category}</Badge>{n.isPrivate ? <Badge>Private</Badge> : null}
                      <span>{n.origin === 'agent' ? 'Proposed by an agent, approved by you or your team' : 'Written by a person'} · {new Date(n.updatedAt).toLocaleDateString()}</span>
                      {n.version > 1 ? <Button size="sm" variant="ghost" aria-expanded={versionsOf === n.id} onClick={() => setVersionsOf(versionsOf === n.id ? null : n.id)}>Earlier versions</Button> : null}
                      {canWrite ? <Button size="sm" variant="ghost" onClick={() => setEditing(n.id)}>Edit</Button> : null}
                      {canDelete ? <ConfirmDelete what="this note and its earlier versions" onConfirm={() => remove(n.id)} /> : null}
                    </div>
                    {versionsOf === n.id ? <NoteVersions key={n.version} url={`${base}/memories/${n.id}/versions`} /> : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : editing !== 'new' ? <EmptyState icon={BookOpen} title="No notes yet">For example: "We never offer discounts above 10%."</EmptyState> : null}
      </CardContent>
    </Card>
  );
}
