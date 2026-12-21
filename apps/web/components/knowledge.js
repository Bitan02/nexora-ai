'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Select, Textarea } from './ui/input';

const CATEGORIES = ['company', 'customers', 'products', 'prices', 'brand', 'process', 'decision', 'other'];

/** Deleting can't be undone, so it takes a second click that says what goes. */
export function ConfirmDelete({ what, onConfirm }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>Delete</Button>;
  return (
    <span role="group" aria-label="Confirm deletion" className="flex flex-wrap items-center gap-2 text-xs text-foreground">
      This permanently deletes {what}.
      <Button size="sm" variant="destructive" autoFocus onClick={() => { setAsking(false); onConfirm(); }}>Delete</Button>
      <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep</Button>
    </span>
  );
}

function useLoaded(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api(url).then((r) => setData(r.data), (e) => setError(e.message)); }, [url]);
  return { data, note: error ? <p role="alert" className="text-xs text-destructive">{error}</p> : data ? null : <p className="text-xs text-muted-foreground">Loading…</p> };
}

/** The text agents can find, exactly as it was read from the file. Always shown as plain text. */
export function DocumentText({ url }) {
  const { data, note } = useLoaded(url);
  if (note) return note;
  return (
    <div>
      <p className="mb-1 text-xs font-medium">Text that was read</p>
      <ol className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-border bg-background p-4 text-xs" tabIndex={0} aria-label="Text that was read">
        {data.chunks.map((c, i) => <li key={i} className="whitespace-pre-wrap break-words">{c.page ? <span className="text-muted-foreground">Page {c.page}: </span> : null}{c.content}</li>)}
      </ol>
      {data.pieces > data.chunks.length ? <p className="mt-1 text-xs text-muted-foreground">Showing the first {data.chunks.length} of {data.pieces} parts. Agents can find all of them.</p> : null}
    </div>
  );
}

export function NoteVersions({ url }) {
  const { data, note } = useLoaded(url);
  return note ?? (
    <ol className="space-y-2 rounded-lg bg-muted/40 p-4 text-xs">
      {data.slice(1).map((v) => <li key={v.version} className="whitespace-pre-wrap break-words"><span className="text-muted-foreground">{new Date(v.createdAt).toLocaleString()}: </span>{v.content}</li>)}
    </ol>
  );
}

/** Add a note, or edit one when `note` is given. */
export function NoteForm({ base, note, onSaved, onCancel }) {
  const [form, setForm] = useState({ category: note?.category ?? 'company', content: note?.content ?? '', isPrivate: note?.isPrivate ?? false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const body = { ...form, content: form.content.trim() };
      await (note ? api(`${base}/memories/${note.id}`, { method: 'PUT', body: { ...body, version: note.version } }) : api(`${base}/memories`, { method: 'POST', body }));
      await onSaved();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <Textarea autoFocus value={form.content} onChange={(e) => set('content', e.target.value)} maxLength={2000} rows={3} aria-label="Note" placeholder="What should agents remember?" />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={form.category} onChange={(e) => set('category', e.target.value)} aria-label="Category" className="w-40">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} />Private: only the AI on this PC may read it</label>
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button type="submit" size="sm" disabled={busy || !form.content.trim()}>Save</Button>
        </div>
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </form>
  );
}
