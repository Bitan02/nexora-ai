import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { withTenant } from '@nexora/database';
import { createVideoMaker, VideoError } from '@nexora/video';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, bob, biz, base;
const scene = (o = {}) => ({ narration: 'We film your listing for $385.', headline: 'Hello', points: [], bars: [], unit: '', photoId: null, ...o });
const MP4 = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
const scripted = (over = {}) => ({ title: 'Listing videos', scenes: [{ ...scene(), photoId: undefined, photo: null }], ...over });

/** The real maker and database; the AI and the renderer are scripted. */
async function work({ reply = scripted(), render = async () => ({ content: MP4, durationMs: 4000 }), searchKnowledge, requests = [] } = {}) {
  const gateway = { complete: async (req, { schema }) => {
    requests.push(req);
    if (reply instanceof Error) throw reply;
    return { data: schema.parse(reply), text: '{}' };
  } };
  const maker = createVideoMaker({ prisma: appDb, gateway, searchKnowledge, render, checkMs: 20 });
  const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: { startsWith: 'video.' } } });
  await ownerDb.jobOutbox.deleteMany();
  for (const j of jobs) await maker.run(j);
  return { requests, jobs, maker };
}
const create = async (body = {}) => {
  const res = await alice.http.post(base).send({ brief: 'Sell our listing video', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};
const get = async (id) => (await alice.http.get(`${base}/${id}`)).body.data;
const post = (id, action) => alice.http.post(`${base}/${id}/${action}`);
const save = (v, over = {}) => alice.http.put(`${base}/${v.id}`).send({ version: v.version, title: 'T', scenes: [scene()], format: '1:1', voice: 'bf_emma', accent: '#112233', ...over });
async function made() {
  const v = await create();
  await save(v).expect(200);
  await post(v.id, 'render').expect(202);
  await work();
  return get(v.id);
}

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser();
  await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'viewer' }).expect(201);
});
beforeEach(async () => {
  await ownerDb.jobOutbox.deleteMany();
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  base = `/workspaces/${alice.workspaceId}/businesses/${biz.id}/videos`;
});
afterAll(closeAll);

describe('videos', () => {
  it('writes a script, makes the file, and plays any part of it', async () => {
    const { id } = await create();
    expect((await post(id, 'render')).status).toBe(409); // no script yet
    await post(id, 'write').expect(202);
    expect((await post(id, 'write')).status).toBe(409);
    await work();
    expect(await get(id)).toMatchObject({ title: 'Listing videos', stage: 'idle', version: 2, unverified: ['385'], renderedVersion: null });
    await post(id, 'render').expect(202);
    await work();
    expect(await get(id)).toMatchObject({ stage: 'idle', renderedVersion: 2, sizeBytes: 5000, durationMs: 4000 });

    const read = (range, q = '') => { const r = alice.http.get(`${base}/${id}/file${q}`).buffer(true).parse((res, cb) => { const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p))); }); return range ? r.set('Range', range) : r; };
    const whole = await read(null, '?download');
    expect(whole.body.equals(MP4)).toBe(true);
    expect(whole.headers['content-disposition']).toBe('attachment; filename="Listing videos.mp4"');
    const middle = await read('bytes=100-199');
    expect([middle.status, middle.headers['content-range'], middle.headers['content-type']]).toEqual([206, 'bytes 100-199/5000', 'video/mp4']);
    expect(middle.body.equals(MP4.subarray(100, 200))).toBe(true);
    expect((await read('bytes=-10')).body.equals(MP4.subarray(4990))).toBe(true);
    expect((await read('bytes=4000-')).body.length).toBe(1000);
    expect((await read('bytes=9000-')).status).toBe(416);
  });

  it('gives the AI fitting documents, and private work only to the local one', async () => {
    const asked = [];
    const searchKnowledge = async (q) => { asked.push(q); return { results: [{ title: 'Prices.pdf', text: 'Listing video $385' }] }; };
    const a = await create();
    await post(a.id, 'write');
    const open = await work({ searchKnowledge });
    expect(open.requests[0].messages[0].content).toContain('Listing video $385');
    expect(open.requests[0].sensitivity).toBe('standard');
    expect((await get(a.id)).unverified).toEqual([]);
    const b = await create({ isPrivate: true });
    await post(b.id, 'write');
    const closed = await work({ searchKnowledge });
    expect(closed.requests[0].sensitivity).toBe('private');
    expect(asked.map((q) => q.includePrivate)).toEqual([false, true]);
  });

  it('does not overwrite newer edits, and shows when the file is out of date', async () => {
    const v = await made();
    expect((await save(v, { title: 'New' })).body.data).toMatchObject({ title: 'New', version: v.version + 1, renderedVersion: v.version });
    expect((await save(v)).status).toBe(409);
    expect((await save(v, { scenes: [] })).status).toBeGreaterThanOrEqual(400);
    expect((await save(v, { accent: 'red' })).status).toBeGreaterThanOrEqual(400);
  });

  it('keeps a made-up number marked until it is gone', async () => {
    const { id } = await create();
    await post(id, 'write');
    await work();
    let v = await get(id);
    v = (await save(v, { scenes: [scene({ narration: 'Still $385, open since 1999.' })] })).body.data;
    expect(v.unverified).toEqual(['385']); // 1999 was typed by a person
    v = (await save(v, { scenes: [scene({ narration: 'Ask us for the price.' })] })).body.data;
    expect(v.unverified).toEqual([]);
  });

  it('stops while working, throws the result away and can start again', async () => {
    const v = await create();
    await save(v).expect(200);
    await post(v.id, 'render').expect(202);
    expect((await save(await get(v.id))).status).toBe(409); // not while it is being made
    let stopped = false;
    await work({ render: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => { stopped = true; reject(signal.reason); });
      post(v.id, 'stop').expect(200).then(() => {});
    }) });
    expect(stopped).toBe(true);
    expect(await get(v.id)).toMatchObject({ stage: 'idle', error: null, renderedVersion: null });
    expect((await post(v.id, 'stop')).status).toBe(409);
    await post(v.id, 'render').expect(202);
    await work();
    expect((await get(v.id)).renderedVersion).toBe(2);
  });

  it('shows clear problems and hides internal ones', async () => {
    const v = await create();
    await save(v).expect(200);
    await post(v.id, 'render');
    await work({ render: async () => { throw new VideoError('The voice is not installed on this PC.'); } });
    expect(await get(v.id)).toMatchObject({ stage: 'idle', error: 'The voice is not installed on this PC.' });
    await post(v.id, 'write');
    await work({ reply: new Error('secret path C:/x') });
    const after = await get(v.id);
    expect(after.error).toBe('Something went wrong while writing the script');
    expect(after.scenes).toHaveLength(1); // the old script is still there
  });

  it('does nothing when a finished job is delivered again', async () => {
    const v = await create();
    await save(v).expect(200);
    await post(v.id, 'render');
    let n = 0;
    const { jobs, maker } = await work({ render: async () => { n += 1; return { content: MP4, durationMs: 1 }; } });
    await maker.run(jobs[0]);
    expect(n).toBe(1);
  });
});

describe('videos made by Claude', () => {
  it('marks claims that are in no document, also after a change', async () => {
    const v = await create();
    await alice.http.post(`/workspaces/${alice.workspaceId}/businesses/${biz.id}/knowledge/memories`).send({ category: 'company', content: 'A listing video costs $385.' }).expect(201);
    await alice.http.post(`/workspaces/${alice.workspaceId}/businesses/${biz.id}/knowledge/memories`).send({ category: 'company', content: 'We lost 77 clients.', isPrivate: true }).expect(201);
    const r = await save(v, { source: 'claude', scenes: [scene({ narration: '$385 for each of 900 clients, not 77.' })] });
    expect(r.body.data.unverified).toEqual(['900', '77']);
  });
  it.skipIf(spawnSync('ffmpeg', ['-version']).error)('stores a finished MP4 only if a browser can play it', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'import-test-'));
    const movie = async (size, codec = 'libx264') => {
      spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}:duration=1:rate=10`, '-pix_fmt', 'yuv420p', '-c:v', codec, path.join(dir, 'v.mp4')]);
      return readFile(path.join(dir, 'v.mp4'));
    };
    const send = (who, body) => who.http.post(`${base}/import`).set({ 'Content-Type': 'application/octet-stream', 'X-File-Name': 'Launch%20film' }).send(body);
    const good = await movie('180x320');
    const v = (await send(alice, good).expect(201)).body.data;
    expect(v).toMatchObject({ title: 'Launch film', format: '9:16', renderedVersion: 1, version: 1, durationMs: 1000, sizeBytes: good.length, scenes: null });
    expect((await alice.http.get(`${base}/${v.id}/file`)).status).toBe(200);
    for (const a of ['write', 'render']) expect((await post(v.id, a)).status).toBe(409);
    expect((await save(v)).status).toBe(409);
    expect((await send(bob, good)).status).toBe(403);
    for (const bad of [Buffer.from('#EXTM3U\nhttp://x'), good.subarray(0, 200), await movie('200x300'), await movie('180x320', 'mpeg4')]) {
      const r = await send(alice, bad);
      expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    await rm(dir, { recursive: true });
  }, 30_000);
});

describe('photos of a video', () => {
  const upload = (who, id, body, name = 'front.png') => who.http.post(`${base}/${id}/photos`).set({ 'Content-Type': 'application/octet-stream', 'X-File-Name': name }).send(body);
  it('adds, shows and protects photos that are in use', async () => {
    const v = await create();
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: 'blue' } }).png().toBuffer();
    const p = (await upload(alice, v.id, png)).body.data;
    expect(p).toMatchObject({ name: 'front.png', width: 40, height: 20 });
    expect((await alice.http.get(`${base}/${v.id}/photos/${p.id}`)).headers['content-type']).toBe('image/jpeg');
    expect((await upload(alice, v.id, Buffer.from('<svg/>'))).status).toBeGreaterThanOrEqual(400);
    await save(v, { scenes: [scene({ photoId: p.id })] }).expect(200);
    expect((await alice.http.delete(`${base}/${v.id}/photos/${p.id}`)).status).toBe(409);
    const other = await create();
    expect((await save(other, { scenes: [scene({ photoId: p.id })] })).status).toBe(404); // a photo of another video
    await save(await get(v.id)).expect(200);
    expect((await alice.http.delete(`${base}/${v.id}/photos/${p.id}`)).status).toBe(204);
  });
});

describe('isolation', () => {
  it('keeps videos inside their business and workspace, and enforces roles', async () => {
    const v = await made();
    const other = await createBusiness(alice.http, alice.workspaceId, { name: 'Other' });
    const at = `/workspaces/${alice.workspaceId}/businesses/${other.id}/videos/${v.id}`;
    for (const url of [at, `${at}/file`]) expect((await alice.http.get(url)).status).toBe(404);
    for (const a of ['write', 'render', 'stop']) expect((await alice.http.post(`${at}/${a}`)).status).toBe(404);
    expect((await alice.http.delete(at)).status).toBe(404);
    const stranger = await registerUser();
    expect((await stranger.http.get(`${base}/${v.id}/file`)).status).toBe(404);
    expect(await withTenant({ workspaceId: stranger.workspaceId }, async (tx) => [await tx.video.count(), await tx.videoPhoto.count(), await tx.videoFile.count()], { prisma: appDb })).toEqual([0, 0, 0]);
    expect((await bob.http.get(`${base}/${v.id}/file`)).status).toBe(200);
    expect((await bob.http.post(`${base}/${v.id}/render`)).status).toBe(403);
    expect((await bob.http.delete(`${base}/${v.id}`)).status).toBe(403);
    expect((await alice.http.delete(`${base}/${v.id}`)).status).toBe(204);
    expect(await ownerDb.videoFile.count({ where: { videoId: v.id } })).toBe(0);
  });
});
