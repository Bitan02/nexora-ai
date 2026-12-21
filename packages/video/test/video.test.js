import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { writeFile, mkdir, mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { captionLines, preparePhoto, renderVideo, scenesSchema, sentencesOf, unverifiedClaims } from '../src/index.js';
import { subtitles } from '../src/captions.js';
import { arrange, MODEL_DIR } from '../src/render.js';
import { writeScript, claimsIn } from '../src/script.js';

const scene = (o = {}) => ({ narration: 'Hello there.', headline: 'Hi', points: [], bars: [], unit: '', photoId: null, ...o });
const hasFfmpeg = !spawnSync('ffmpeg', ['-version']).error;

describe('script', () => {
  const video = { brief: 'Explain our price', targetSeconds: 15 };
  const reply = (scenes, title = 'T') => ({ data: { title, scenes: scenes.map((s) => ({ ...scene(s), photoId: undefined, photo: s.photo ?? null })) }, text: '{}' });

  it('turns photo numbers into the real photos and ignores numbers that do not exist', async () => {
    const photos = [{ id: randomUUID(), name: 'front.jpg' }];
    const r = await writeScript({ video, photos, data: {}, today: '2026-12-21', ask: async () => reply([{ photo: 1 }, { photo: 7 }, { photo: 0 }]) });
    expect(r.scenes.map((s) => s.photoId)).toEqual([photos[0].id, null, null]);
  });
  it('asks once for a shorter text when it is far too long', async () => {
    const asked = [];
    const long = reply([{ narration: 'word '.repeat(90).trim() }]);
    const r = await writeScript({ video, photos: [], data: {}, today: '2026-12-21', ask: async (q) => { asked.push(q.messages.length); return asked.length === 1 ? long : reply([{ narration: 'Short now.' }]); } });
    expect(asked).toHaveLength(2);
    expect(r.scenes[0].narration).toBe('Short now.');
  });
  it('marks numbers that are not in the given information', async () => {
    const r = await writeScript({ video, photos: [], data: { knowledge: [{ text: 'A video costs $1,385.00' }] }, today: '2026-12-21',
      ask: async () => reply([{ narration: 'Only $1385, trusted by 500 brokers.', bars: [{ label: 'Growth', value: 80 }] }]) });
    expect(r.unverified).toEqual(['500', '80']);
    expect(unverifiedClaims([scene({ narration: 'It takes 2.5 days' })], claimsIn('2.50'))).toEqual([]);
  });
  it('marks invented contact details and crowds, but not the ones that were given', () => {
    // What the small local model really wrote in a live test.
    const s = [scene({ narration: 'Join thousands of brokers.' }), scene({ narration: 'Call 1-800-555-0199 or visit www.QA-sample.com today at 9:30 a.m.' })];
    expect(unverifiedClaims(s, new Set())).toEqual(['qa-sample.com', '18005550199', '9', '30', 'thousands']);
    expect(unverifiedClaims(s, claimsIn('Open 9:30, 1 800 555 0199, https://qa-sample.com/contact, thousands'))).toEqual([]);
  });
  it('limits what can be stored', () => {
    expect(scenesSchema.safeParse([scene()]).success).toBe(true);
    for (const bad of [[], [scene({ narration: ' ' })], [scene({ photoId: '../x' })], [scene({ extra: 1 })], Array(13).fill(scene()), Array(6).fill(scene({ narration: 'x'.repeat(499) }))]) expect(scenesSchema.safeParse(bad).success).toBe(false);
  });
});

describe('captions and timing', () => {
  it('splits long text into pieces the voice can speak, without losing words', () => {
    const text = `Visit at 9:30 a.m. today. ${'many words, and more '.repeat(40)}${'y'.repeat(600)}`;
    const parts = sentencesOf(text);
    expect(parts.every((p) => p.length <= 250)).toBe(true);
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });
  it('covers the time of a sentence without gaps', () => {
    const l = captionLines({ text: 'We film your listing for $385 today', start: 2, end: 5 }, 14);
    expect(l.map((x) => x.text)).toEqual(['We film your', 'listing for', '$385 today']);
    expect(l[0].start).toBe(2);
    expect(l.at(-1).end).toBeCloseTo(5);
    expect(l[1].start).toBe(l[0].end);
  });
  it('cannot be used to inject subtitle commands', () => {
    const s = subtitles([{ text: '{\\fs200}Big\nDialogue: x', start: 0, end: 1 }], { width: 100, height: 100, captionBottom: 0.1, font: 'Arial' });
    expect(s).toContain(',C,(/fs200)Big Dialogue: x');
  });
  it('keeps sound and pictures the same length', () => {
    const say = (n) => ({ text: 'x', audio: new Float32Array(n) });
    const r = arrange([[say(12_345), say(999)], [say(1)]]);
    expect(r.track.length).toBe(r.frames.reduce((a, b) => a + b) * 800); // 24000 samples / 30 frames
    expect(r.spokenAt).toHaveLength(3);
  });
});

describe('photos', () => {
  it('stores a new JPEG without location data, and refuses other files', async () => {
    const input = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: 'red' } }).withExif({ IFD0: { Copyright: 'secret-place' } }).jpeg().toBuffer();
    expect(input.includes('secret-place')).toBe(true);
    const p = await preparePhoto(input);
    expect(p).toMatchObject({ width: 2160, height: 720 });
    expect(p.content.includes('secret-place')).toBe(false);
    for (const bad of ['not a picture', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>']) await expect(preparePhoto(Buffer.from(bad))).rejects.toMatchObject({ name: 'PhotoError' });
  });
});

describe.skipIf(!hasFfmpeg)('making a video', () => {
  const tone = async ({ lines, onLine }) => lines.map((_, i) => { onLine(String(i)); return Float32Array.from({ length: 24_000 }, (_x, n) => Math.sin(n / 10) * 0.3); });
  const base = { format: '1:1', voice: 'af_heart', accent: '#112233', businessName: 'A & B <i>"x"</i>', photos: new Map(), say: tone };
  const leftovers = async () => (await readdir(os.tmpdir())).filter((f) => f.startsWith('nexora-video-')).length;

  it('makes a standard MP4 with picture and sound of the right length', async () => {
    const id = randomUUID();
    const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: 'green' } }).jpeg().toBuffer();
    const seen = [];
    const before = await leftovers();
    const abandoned = path.join(os.tmpdir(), `nexora-video-test-${id}`);
    await mkdir(abandoned);
    await utimes(abandoned, new Date(0), new Date(0));
    const r = await renderVideo({ ...base, photos: new Map([[id, photo]]), onProgress: (n) => seen.push(n),
      scenes: [scene({ photoId: id }), scene({ headline: 'Prices & <b>more</b> '.repeat(4).trim(), bars: [{ label: 'A&B', value: 0 }, { label: 'C', value: 3 }], unit: '$' }), scene({ headline: '', points: ['One', 'Two', 'Three', 'Four'] })] });
    const dir = await mkdtemp(path.join(os.tmpdir(), 'video-check-'));
    const file = path.join(dir, 'v.mp4');
    await writeFile(file, r.content);
    const probe = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }).stdout).streams;
    await rm(dir, { recursive: true });
    expect(probe[0]).toMatchObject({ codec_name: 'h264', width: 1080, height: 1080, pix_fmt: 'yuv420p' });
    expect(probe[1]).toMatchObject({ codec_name: 'aac' });
    for (const s of probe) expect(Math.abs(Number(s.duration) * 1000 - r.durationMs)).toBeLessThan(80);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(existsSync(abandoned)).toBe(false);
    expect(await leftovers()).toBe(before);
  }, 60_000);
  it('stops when told to and cleans up', async () => {
    const before = await leftovers();
    const stop = new AbortController();
    const job = renderVideo({ ...base, scenes: Array(6).fill(scene()), signal: stop.signal, onProgress: (n) => { if (n >= 65) stop.abort(); } });
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(await leftovers()).toBe(before);
  }, 60_000);
  it('says what is missing', async () => {
    await expect(renderVideo({ ...base, scenes: [scene()], ffmpeg: 'no-such-program' })).rejects.toThrow('FFmpeg was not found');
    await expect(renderVideo({ ...base, scenes: [scene({ narration: '😀 …' })] })).rejects.toThrow('no words');
    await expect(renderVideo({ ...base, scenes: [scene({ photoId: randomUUID() })] })).rejects.toThrow('no longer exists');
  }, 60_000);
  it.skipIf(!existsSync(path.join(MODEL_DIR, 'onnx/model_quantized.onnx')))('speaks with the real local voice', async () => {
    const r = await renderVideo({ ...base, say: undefined, scenes: [scene({ narration: 'We film your listing for $385.' })] });
    expect(r.durationMs).toBeGreaterThan(2000);
    expect(r.durationMs).toBeLessThan(6000);
  }, 60_000);
});
