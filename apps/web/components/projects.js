'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Field, Input, Select, Textarea } from './ui/input';
import { Badge } from './ui/card';

export const KIND_LABEL = { website: 'Website', tool: 'Small program' };
const CHECK = { passed: ['success', 'Checks passed'], failed: ['warning', 'Has problems'], unavailable: ['warning', 'Not checked'] };

export function ProjectStatus({ project: p, checked }) {
  if (p.stage !== 'idle') return <Badge tone="warning">{p.stage === 'writing' ? 'Being written' : 'Being checked'}</Badge>;
  if (p.error) return <Badge tone="warning">Problem</Badge>;
  if (!p.version) return <Badge>Empty</Badge>;
  const [tone, label] = CHECK[checked] ?? ['default', 'Not checked'];
  return <Badge tone={tone}>{label}</Badge>;
}

/**
 * Shows a page the AI wrote. The frame may run its own scripts but has no access to NEXORA, its sign-in or the internet:
 * sandbox without allow-same-origin gives it a separate origin, and the server puts a closed policy into the page.
 */
export function Preview({ base, version }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [phone, setPhone] = useState(false);
  const frame = useRef(null);
  const page = view?.page ?? 'index.html';

  useEffect(() => {
    let live = true;
    api(`${base}/versions/${version}/preview`).then((r) => { if (live) { setView(r.data); setError(null); } }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [base, version]);

  useEffect(() => {
    const follow = async (e) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data?.nexoraPreview !== 'string') return;
      const link = e.data.nexoraPreview.slice(0, 500);
      try {
        setView((await api(`${base}/versions/${version}/preview?page=${encodeURIComponent(page)}&link=${encodeURIComponent(link)}`)).data);
        setError(null);
      } catch { setError(`The link "${link.slice(0, 80)}" leads outside this project, so the preview does not open it.`); }
    };
    window.addEventListener('message', follow);
    return () => window.removeEventListener('message', follow);
  }, [base, version, page]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{page}</span>
        <span className="flex gap-1" role="group" aria-label="Preview size">
          <Button size="sm" variant={phone ? 'ghost' : 'outline'} aria-pressed={!phone} onClick={() => setPhone(false)}>Computer</Button>
          <Button size="sm" variant={phone ? 'outline' : 'ghost'} aria-pressed={phone} onClick={() => setPhone(true)}>Phone</Button>
        </span>
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {view ? <iframe key={`${version}:${page}`} ref={frame} title="Preview" sandbox="allow-scripts" referrerPolicy="no-referrer" src="/preview-frame.html" onLoad={(e) => e.currentTarget.contentWindow.postMessage({ nexoraHtml: view.html }, '*')} className={`mx-auto block h-[36rem] rounded-lg border border-border bg-white ${phone ? 'w-[24rem] max-w-full' : 'w-full'}`} /> : null}
    </div>
  );
}

/** Read and change the files of the newest version. Everything is saved together as one new version. */
export function Files({ base, project, disabled, onSaved, onDirty }) {
  const first = project.current.files;
  const [files, setFiles] = useState(first);
  const [open, setOpen] = useState(first.find((f) => f.path === 'index.html')?.path ?? first[0].path);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const current = files.find((f) => f.path === open);
  const dirty = JSON.stringify(files) !== JSON.stringify(first);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);

  const add = () => {
    const path = name.trim();
    if (files.some((f) => f.path === path)) { setError('This file exists already'); return; }
    setFiles([...files, { path, content: '' }]); setOpen(path); setName(''); setError(null);
  };
  const remove = () => { const rest = files.filter((f) => f.path !== open); setFiles(rest); setOpen(rest[0].path); };
  const save = async () => {
    setBusy(true); setError(null);
    try { await api(`${base}/files`, { method: 'PUT', body: { version: project.version, files } }); await onSaved(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <Field label="File" htmlFor="file-open"><Select id="file-open" value={open} onChange={(e) => setOpen(e.target.value)}>{files.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}</Select></Field>
      <Textarea aria-label={`Content of ${open}`} value={current.content} readOnly={disabled} rows={22} spellCheck={false} wrap="off" className="font-mono text-xs"
        onChange={(e) => setFiles(files.map((f) => (f.path === open ? { ...f, content: e.target.value } : f)))} />
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {disabled ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy || !dirty} onClick={save}>Save as new version</Button>
          {dirty ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setFiles(first); setOpen(first[0].path); setError(null); }}>Undo changes</Button> : null}
          {files.length > 1 ? <Button size="sm" variant="ghost" disabled={busy} onClick={remove}>Remove this file</Button> : null}
          <span className="ml-auto flex items-center gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="contact.html" aria-label="Name of a new file" className="h-8 w-36 text-xs" />
            <Button size="sm" variant="outline" disabled={!name.trim()} onClick={add}>Add file</Button>
          </span>
        </div>
      )}
    </div>
  );
}

export function CheckResult({ check }) {
  if (!check) return <p className="text-xs text-muted-foreground">This version was not checked yet.</p>;
  const [tone, label] = CHECK[check.status];
  return (
    <div className="space-y-3 text-xs">
      <Badge tone={tone}>{label}</Badge>
      {check.problems.length ? <ul className="list-disc space-y-1 pl-4">{check.problems.map((p) => <li key={p} className="break-words">{p}</li>)}</ul> : null}
      {check.notes.length ? <ul className="list-disc space-y-1 pl-4 text-muted-foreground">{check.notes.map((p) => <li key={p} className="break-words">{p}</li>)}</ul> : null}
      {check.output ? <details><summary className="cursor-pointer text-muted-foreground">Output of the tests</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3">{check.output}</pre></details> : null}
    </div>
  );
}

const SENT = { waiting: ['warning', 'Being sent'], done: ['success', 'Sent'], failed: ['warning', 'Failed'] };

export function GitHub({ base, project: p, approvalsHref, disabled, canWrite }) {
  const { repos } = p.github;
  const [form, setForm] = useState({ repo: repos[0] ?? '', folder: '', title: `Update ${p.name}`.slice(0, 100) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asked, setAsked] = useState(false);
  const ask = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`${base}/publish`, { method: 'POST', body: { ...form, version: p.version, contentHash: p.current.contentHash } }); setAsked(true); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 text-xs">
      {p.isPrivate ? <p className="text-muted-foreground">Private projects never leave this PC.</p>
        : !repos.length ? <p className="text-muted-foreground">Not connected. <a href={approvalsHref.replace(/approvals$/, 'integrations')} className="text-primary hover:underline">Connect GitHub</a></p>
          : canWrite ? asked ? <p>Waiting for approval. <a href={approvalsHref} className="text-primary hover:underline">Open approvals</a></p> : (
            <form onSubmit={ask} className="space-y-3">
              <Field label="Repository" htmlFor="gh-repo"><Select id="gh-repo" value={form.repo} onChange={(e) => setForm({ ...form, repo: e.target.value })}>{repos.map((r) => <option key={r}>{r}</option>)}</Select></Field>
              <Field label="Folder (optional)" htmlFor="gh-folder"><Input id="gh-folder" value={form.folder} maxLength={170} onChange={(e) => setForm({ ...form, folder: e.target.value })} placeholder="top folder of the repository" /></Field>
              <Field label="Title" htmlFor="gh-title"><Input id="gh-title" value={form.title} maxLength={100} required onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
              <Button size="sm" type="submit" disabled={busy || disabled || !form.title.trim()}>Ask for approval</Button>
            </form>
          ) : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      {p.publications.length ? (
        <ul className="space-y-2">{p.publications.map((x) => (
          <li key={x.id} className="space-y-1">
            <span className="flex items-center justify-between gap-2"><span className="truncate">Version {x.version} → {x.url ? <a href={x.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{x.repo}</a> : x.repo}</span><Badge tone={SENT[x.status][0]}>{SENT[x.status][1]}</Badge></span>
            {x.error ? <span className="block text-destructive">{x.error}</span> : null}
          </li>
        ))}</ul>
      ) : null}
    </div>
  );
}
