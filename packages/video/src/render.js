import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMATS } from './script.js';
import { captionLines, sentencesOf, subtitles } from './captions.js';
import { FONT, background, foreground } from './draw.js';

const RATE = 24_000; // samples per second of the voice model
const FPS = 30;
const LEAD = 0.3, PAUSE = 0.18, TAIL = 0.45; // seconds of quiet at the start of a scene, between sentences, at its end
export const MAX_FILE = 60_000_000;
const here = path.dirname(fileURLToPath(import.meta.url));
export const MODEL_DIR = path.resolve(here, '../../../storage/models/kokoro');

/** A problem the user can understand. */
export class VideoError extends Error {
  constructor(message) { super(message); this.name = 'VideoError'; }
}

/** Runs a program at low priority with only the settings it needs, so it never sees our keys. */
export function run(command, args, { cwd, input, onLine, signal }) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'LOCALAPPDATA', 'WINDIR'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
    const child = spawn(command, args, { cwd, env, signal, killSignal: 'SIGKILL', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only a courtesy to other programs */ }
    let rest = '', problem = '';
    child.stdout.on('data', (c) => { const l = (rest + c).split('\n'); rest = l.pop(); l.forEach((x) => onLine?.(x.trim())); });
    child.stderr.on('data', (c) => { problem = (problem + c).slice(-3000); });
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(Object.assign(new Error(`${path.basename(command)} stopped with code ${code}`), { detail: problem }))));
    child.stdin.end(input);
  });
}

/** What the voice should say: names of currencies it doesn't know, and no symbols it would spell out. */
const spoken = (t) => t.replace(/([₹€])\s?(\d[\d,]*(?:\.\d+)?)/g, (_, c, n) => `${n} ${c === '₹' ? 'rupees' : 'euros'}`).replace(/\p{Extended_Pictographic}|[*_#`~|<>]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Speaks lines on this computer. @returns {Promise<Float32Array[]>} without the quiet the model adds at both ends */
export async function speak({ lines, voice, dir, onLine, signal, modelDir = MODEL_DIR }) {
  try { await access(path.join(modelDir, 'onnx/model_quantized.onnx')); } catch { throw new VideoError('The voice is not installed on this PC. Run "npm run video:setup" in the project folder once.'); }
  await run(process.execPath, [path.join(here, 'speak-child.js')], { cwd: dir, signal, input: JSON.stringify({ modelDir, voice, lines }), onLine });
  return Promise.all(lines.map(async (_, i) => {
    const b = await readFile(path.join(dir, `${i}.f32`));
    const samples = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const loud = (x) => Math.abs(x) > 0.01;
    const from = samples.findIndex(loud), to = samples.findLastIndex(loud);
    if (from < 0) return new Float32Array(0);
    return samples.slice(Math.max(0, from - RATE * 0.03), to + RATE * 0.06);
  }));
}

/** One sound track, and when each scene and sentence starts and ends in it. */
export function arrange(scenes) {
  const parts = [], spokenAt = [], frames = [];
  let at = 0; // samples
  const quiet = (seconds) => { parts.push(new Float32Array(Math.round(seconds * RATE))); at += parts.at(-1).length; };
  for (const s of scenes) {
    const start = at;
    quiet(LEAD);
    s.forEach(({ text, audio }, i) => {
      if (i) quiet(PAUSE);
      spokenAt.push({ text, start: at / RATE, end: (at + audio.length) / RATE });
      parts.push(audio); at += audio.length;
    });
    quiet(TAIL);
    // Whole video frames per scene, so pictures and sound can't drift apart.
    const perFrame = RATE / FPS;
    const n = Math.ceil((at - start) / perFrame);
    quiet((start + n * perFrame - at) / RATE);
    frames.push(n);
  }
  const track = new Float32Array(at);
  let o = 0;
  for (const p of parts) { track.set(p, o); o += p.length; }
  return { track, spokenAt, frames, seconds: at / RATE };
}

const PREFIX = 'nexora-video-';
/** A worker that was killed could not remove its folder with photos and sound. No video takes an hour, so older ones are abandoned. */
async function removeLeftovers() {
  for (const name of await readdir(os.tmpdir()).catch(() => [])) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = path.join(os.tmpdir(), name);
    const info = await stat(dir).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 3_600_000) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Makes the MP4 on this computer. Uses the processor only, so the graphics card stays free for the local AI.
 * @param {{ scenes: any[], format: keyof typeof FORMATS, voice: string, accent: string, businessName: string, photos: Map<string, Buffer>,
 *           onProgress?: (percent: number) => void, signal?: AbortSignal, ffmpeg?: string, say?: typeof speak }} o
 * @returns {Promise<{ content: Buffer, durationMs: number }>}
 */
export async function renderVideo({ scenes, format: formatKey, voice, accent, businessName, photos, onProgress = () => {}, signal, ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg', say = speak }) {
  const format = FORMATS[formatKey];
  await removeLeftovers();
  const dir = await mkdtemp(path.join(os.tmpdir(), PREFIX));
  try {
    const texts = scenes.map((s) => sentencesOf(s.narration).map((t) => ({ text: t, say: spoken(t) })).filter((t) => /[\p{L}\p{N}]/u.test(t.say)));
    const all = texts.flat();
    if (!all.length) throw new VideoError('The script has no words to speak');
    let done = 0;
    const audio = await say({ lines: all.map((t) => t.say), voice, dir, signal, onLine: () => { done += 1; onProgress(Math.round(60 * done / all.length)); } });
    all.forEach((t, i) => { t.audio = audio[i]; });
    const { track, spokenAt, frames, seconds } = arrange(texts);
    await writeFile(path.join(dir, 'voice.f32'), Buffer.from(track.buffer));
    await writeFile(path.join(dir, 'captions.ass'), subtitles(spokenAt.flatMap((s) => captionLines(s, format.captionChars)), { ...format, font: FONT }));

    for (const [i, scene] of scenes.entries()) {
      signal?.throwIfAborted();
      const photo = scene.photoId ? photos.get(scene.photoId) : null;
      if (scene.photoId && !photo) throw new VideoError(`The photo of scene ${i + 1} no longer exists`);
      await writeFile(path.join(dir, `b${i}.jpg`), await background({ format, accent, photo }));
      await writeFile(path.join(dir, `f${i}.png`), await foreground({ format, accent, scene, businessName }));
    }
    onProgress(65);

    const { width: w, height: h } = format;
    const filters = scenes.flatMap((s, i) => [
      s.photoId ? `[${2 * i}:v]zoompan=z='1+0.1*on/${frames[i]}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames[i]}:s=${w}x${h}:fps=${FPS},setsar=1[b${i}]`
        : `[${2 * i}:v]loop=loop=${frames[i] - 1}:size=1:start=0,fps=${FPS},setpts=N/${FPS}/TB,setsar=1[b${i}]`,
      `[${2 * i + 1}:v]format=rgba,loop=loop=${frames[i] - 1}:size=1:start=0,setpts=N/${FPS}/TB,fade=t=in:st=0:d=0.35:alpha=1[f${i}]`,
      `[b${i}][f${i}]overlay=shortest=1,scale=out_range=tv,format=yuv420p,trim=end_frame=${frames[i]},setpts=N/${FPS}/TB[s${i}]`,
    ]);
    filters.push(`${scenes.map((_, i) => `[s${i}]`).join('')}concat=n=${scenes.length}:v=1:a=0,ass=captions.ass[v]`, `[${2 * scenes.length}:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]`);
    await writeFile(path.join(dir, 'graph.txt'), filters.join(';\n'));
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y',
      ...scenes.flatMap((_, i) => ['-framerate', String(FPS), '-i', `b${i}.jpg`, '-framerate', String(FPS), '-i', `f${i}.png`]),
      '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', 'voice.f32',
      '-/filter_complex', 'graph.txt', '-map', '[v]', '-map', '[a]', '-r', String(FPS), '-c:v', 'libx264', '-color_range', 'tv', '-preset', 'veryfast', '-crf', '21', '-threads', '6',
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', '+faststart', '-map_metadata', '-1', '-fs', String(MAX_FILE), 'out.mp4'],
    { cwd: dir, signal, onLine: (l) => { const us = /^out_time_us=(\d+)/.exec(l)?.[1]; if (us) onProgress(Math.min(99, 65 + Math.round(34 * us / 1e6 / seconds))); } });
    const content = await readFile(path.join(dir, 'out.mp4'));
    if (content.length > MAX_FILE * 0.99) throw new VideoError('The video is too large. Use fewer photos or a shorter script.');
    return { content, durationMs: Math.round(seconds * 1000) };
  } catch (err) {
    if (err.code === 'ENOENT' && err.syscall?.startsWith('spawn')) throw new VideoError('FFmpeg was not found on this PC. Install it, or set FFMPEG_PATH in the .env file.');
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
