'use client';
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Upload, X } from 'lucide-react';
import { api, uploadFile } from '@/lib/api';
import { Button } from './ui/button';
import { Field, Input, Select, Textarea } from './ui/input';
import { Badge } from './ui/card';

export const FORMAT_LABEL = { '9:16': 'Tall 9:16 (Reels, Shorts, TikTok)', '1:1': 'Square 1:1 (feeds)', '16:9': 'Wide 16:9 (YouTube, website)' };
export const seconds = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`;

/** One word for what a video is doing or needs. */
export function VideoStatus({ video: v }) {
  if (v.stage === 'writing') return <Badge tone="primary">Writing script…</Badge>;
  if (v.stage === 'rendering') return <Badge tone="primary">Making video {v.progress}%</Badge>;
  if (v.error) return <Badge tone="warning">Problem</Badge>;
  if (!v.renderedVersion) return <Badge>Draft</Badge>;
  return v.renderedVersion === v.version ? <Badge tone="success">Ready</Badge> : <Badge tone="warning">Changed since last video</Badge>;
}

export function LookFields({ value, set, voices, disabled }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Shape" htmlFor="v-format"><Select id="v-format" value={value.format} disabled={disabled} onChange={(e) => set({ format: e.target.value })}>{Object.entries(FORMAT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
      <Field label="Voice" htmlFor="v-voice"><Select id="v-voice" value={value.voice} disabled={disabled} onChange={(e) => set({ voice: e.target.value })}>{Object.entries(voices).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
      <Field label="Brand colour" htmlFor="v-accent"><Input id="v-accent" type="color" value={value.accent} disabled={disabled} onChange={(e) => set({ accent: e.target.value })} className="p-1" /></Field>
    </div>
  );
}

const EMPTY = { narration: '', headline: '', points: [], bars: [], unit: '', photoId: null };
const barsText = (bars) => bars.map((b) => `${b.label}: ${b.value}`).join('\n');
/** "Listing video: 385" per line. Throws a message for the user when a line can't be read. */
function parseBars(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.+?)\s*:\s*([\d,]+(?:\.\d+)?)$/.exec(l);
    if (!m) throw new Error(`Chart line "${l}" should look like "Listing video: 385"`);
    return { label: m[1], value: Number(m[2].replaceAll(',', '')) };
  });
}

/** Scenes as the form holds them: lists are plain text while they are being typed. */
const toForm = (scenes) => (scenes ?? [EMPTY]).map((s, key) => ({ ...s, key, points: s.points.join('\n'), bars: barsText(s.bars) }));
const fromForm = (scenes) => scenes.map(({ key: _, ...s }) => {
  const bars = parseBars(s.bars);
  return { ...s, bars, unit: bars.length ? s.unit : '', points: s.points.split('\n').map((p) => p.trim()).filter(Boolean) };
});

/** Edit the script. Mount with a key that contains the version, so a newly written script replaces the form. */
export function ScriptForm({ base, video, voices, disabled, onSaved, onDirty }) {
  const [form, setForm] = useState({ title: video.title, format: video.format, voice: video.voice, accent: video.accent, scenes: toForm(video.scenes) });
  const nextKey = useRef(100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); onDirty(true); };
  const setScene = (i, patch) => set({ scenes: form.scenes.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  const move = (i, by) => { const s = [...form.scenes]; [s[i], s[i + by]] = [s[i + by], s[i]]; set({ scenes: s }); };
  const words = form.scenes.reduce((n, s) => n + s.narration.split(/\s+/).filter(Boolean).length, 0);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api(base, { method: 'PUT', body: { ...form, title: form.title.trim(), scenes: fromForm(form.scenes), version: video.version } });
      onDirty(false);
      await onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={disabled || busy} className="space-y-4">
        <Field label="Title" htmlFor="v-title"><Input id="v-title" value={form.title} maxLength={100} required onChange={(e) => set({ title: e.target.value })} /></Field>
        <LookFields value={form} set={set} voices={voices} />
        <ol className="space-y-3">
          {form.scenes.map((s, i) => (
            <li key={s.key} className="space-y-3 rounded-lg border border-border p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Scene {i + 1}</span>
                <span className="flex">
                  <Button type="button" size="icon" variant="ghost" aria-label={`Move scene ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button type="button" size="icon" variant="ghost" aria-label={`Move scene ${i + 1} down`} disabled={i === form.scenes.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button type="button" size="icon" variant="ghost" aria-label={`Remove scene ${i + 1}`} disabled={form.scenes.length === 1} onClick={() => set({ scenes: form.scenes.filter((_, n) => n !== i) })}><X /></Button>
                </span>
              </div>
              <Field label="Spoken text (also shown as captions)" htmlFor={`s${s.key}-n`}><Textarea id={`s${s.key}-n`} value={s.narration} maxLength={500} required rows={2} onChange={(e) => setScene(i, { narration: e.target.value })} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Headline on screen" htmlFor={`s${s.key}-h`}><Input id={`s${s.key}-h`} value={s.headline} maxLength={90} onChange={(e) => setScene(i, { headline: e.target.value })} /></Field>
                <Field label="Background" htmlFor={`s${s.key}-p`}>
                  <Select id={`s${s.key}-p`} value={s.photoId ?? ''} onChange={(e) => setScene(i, { photoId: e.target.value || null })}>
                    <option value="">Brand colour</option>
                    {video.photos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                </Field>
              </div>
              <details open={Boolean(s.points || s.bars)}>
                <summary className="cursor-pointer text-xs text-muted-foreground">List or chart</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="List" hint="One short line each, up to 4. Not shown when there is a chart." htmlFor={`s${s.key}-l`}><Textarea id={`s${s.key}-l`} value={s.points} rows={3} onChange={(e) => setScene(i, { points: e.target.value })} /></Field>
                  <div className="space-y-3">
                    <Field label="Bar chart" hint='Up to 5 lines like "Listing video: 385"' htmlFor={`s${s.key}-b`}><Textarea id={`s${s.key}-b`} value={s.bars} rows={3} onChange={(e) => setScene(i, { bars: e.target.value })} /></Field>
                    <Field label="Unit" htmlFor={`s${s.key}-u`}><Input id={`s${s.key}-u`} value={s.unit} maxLength={12} placeholder="$, %, days" onChange={(e) => setScene(i, { unit: e.target.value })} /></Field>
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={form.scenes.length >= 12} onClick={() => { nextKey.current += 1; set({ scenes: [...form.scenes, { ...EMPTY, key: nextKey.current, points: '', bars: '' }] }); }}>Add scene</Button>
          <span className="text-xs text-muted-foreground">{words} words, about {Math.round(words / 2.4 + form.scenes.length * 0.7)} seconds</span>
          <Button type="submit" size="sm" className="ml-auto">{busy ? 'Saving…' : 'Save script'}</Button>
        </div>
      </fieldset>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </form>
  );
}

export function Photos({ base, photos, disabled, reload }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const act = async (jobs) => {
    setBusy(true); setProblems([]);
    for (const [name, job] of jobs) { try { await job(); } catch (e) { setProblems((p) => [...p, `${name}: ${e.message}`]); } }
    await reload();
    setBusy(false);
  };
  const add = async (files) => {
    await act(files.map((f) => [f.name, () => uploadFile(`${base}/photos`, f, { isPrivate: false })]));
    if (input.current) input.current.value = '';
  };
  return (
    <div className="space-y-3">
      <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Photos to add" className="sr-only" tabIndex={-1} onChange={(e) => add([...e.target.files])} />
      {photos.length ? (
        <ul className="grid grid-cols-3 gap-2">
          {photos.map((p) => (
            <li key={p.id} className="relative">
              <img src={`/api/v1${base}/photos/${p.id}`} alt={p.name} className="aspect-square w-full rounded-md object-cover" />
              <span className="block truncate text-[11px] text-muted-foreground">{p.name}</span>
              {disabled ? null : <Button size="icon" variant="secondary" className="absolute right-1 top-1 h-6 w-6" aria-label={`Remove ${p.name}`} disabled={busy} onClick={() => act([[p.name, () => api(`${base}/photos/${p.id}`, { method: 'DELETE' })]])}><X /></Button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted-foreground">Give files clear names, such as front-of-house.jpg: the AI chooses by name and can't see the pictures.</p>}
      {disabled ? null : <Button size="sm" variant="outline" disabled={busy || photos.length >= 12} onClick={() => input.current.click()}><Upload />{busy ? 'Working…' : 'Add photos'}</Button>}
      {problems.length ? <ul role="alert" className="space-y-1 text-xs text-destructive">{problems.map((p) => <li key={p} className="break-words">{p}</li>)}</ul> : null}
    </div>
  );
}

const POSTED = { waiting: ['warning', 'Waiting'], sending: ['warning', 'Being posted'], done: ['success', 'Posted'], failed: ['warning', 'Not posted'], unknown: ['warning', 'Unclear'] };

/** Ask for approval to post the finished file. Nothing is public before an owner or admin approved it. */
export function Instagram({ base, video: v, site, disabled, canWrite }) {
  const [caption, setCaption] = useState('');
  const [aiLabel, setAiLabel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asked, setAsked] = useState(false);
  const ask = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`${base}/post`, { method: 'POST', body: { version: v.version, caption, aiLabel } }); setAsked(true); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const block = v.renderedVersion !== v.version ? 'The script was changed after this video was made. Make it again first.' : v.unverified.length ? 'First correct or remove the marked claims.' : null;
  return (
    <div className="space-y-3 text-xs">
      {v.isPrivate ? <p className="text-muted-foreground">Private videos never leave this PC.</p>
        : !v.instagram ? <p className="text-muted-foreground">Not connected. <a href={`${site}/integrations`} className="text-primary hover:underline">Connect Instagram</a></p>
          : block ? <p className="text-muted-foreground">{block}</p>
            : canWrite ? asked ? <p>Waiting for approval. <a href={`${site}/approvals`} className="text-primary hover:underline">Open approvals</a></p> : (
              <form onSubmit={ask} className="space-y-3">
                <Field label="Text under the video" htmlFor="ig-caption" hint={`${caption.length} of 2,200 characters, at most 30 hashtags. Say how people can reach you.`}><Textarea id="ig-caption" rows={5} maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>
                <label className="flex items-start gap-2"><input type="checkbox" checked={aiLabel} onChange={(e) => setAiLabel(e.target.checked)} className="mt-0.5" /><span>Mark as made with AI. Keep this on for videos with an AI voice or AI pictures.</span></label>
                <Button size="sm" type="submit" disabled={busy || disabled}>Ask for approval to post as {v.instagram}</Button>
              </form>
            ) : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      {v.posts.length ? (
        <ul className="space-y-2">{v.posts.map((p) => (
          <li key={p.id} className="space-y-1">
            <span className="flex items-center justify-between gap-2"><span className="truncate">{new Date(p.createdAt).toLocaleDateString()} → {p.url?.startsWith('https://') ? <a href={p.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{p.account}</a> : p.account}</span><Badge tone={POSTED[p.status][0]}>{POSTED[p.status][1]}</Badge></span>
            {p.error ? <span className="block text-destructive">{p.error}</span> : null}
          </li>
        ))}</ul>
      ) : null}
    </div>
  );
}
