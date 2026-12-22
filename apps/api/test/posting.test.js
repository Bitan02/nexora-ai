import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { withTenant } from '@nexora/database';
import { createPoster } from '@nexora/video';
import { decide, getAgent } from '@nexora/agents';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness, services, vault } from './helpers.js';

const FILE = Buffer.from('the finished video');
const ALL = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'];
const audit = (tx, e) => tx.auditLog.createMany({ data: [e] });
let alice, bob, mallory, biz, root;

/** Stands in for Meta. `on` replaces single answers. */
function fakeMeta({ accounts = 1, on = {} } = {}) {
  const log = [];
  services.fetch = async (url, o = {}) => {
    const u = new URL(url); const at = u.pathname.replace('/v27.0', '');
    const key = at.endsWith('/media') ? 'create' : at.endsWith('/media_publish') ? 'publish' : u.host.startsWith('rupload') ? 'upload' : u.searchParams.get('fields') === 'status_code' ? 'state' : u.searchParams.get('fields') === 'permalink' ? 'link' : at;
    log.push({ key, url, body: o.body, headers: o.headers });
    if (on[key]) return on[key]();
    return Response.json({ create: { id: '555' }, upload: { success: true }, state: { status_code: 'FINISHED' }, publish: { id: '900' }, link: { permalink: 'https://www.instagram.com/reel/abc/' },
      '/oauth/access_token': { access_token: 'person-key' }, '/me/permissions': { data: ALL.map((permission) => ({ permission, status: 'granted' })) },
      '/me/accounts': { data: Array.from({ length: accounts }, (_, i) => ({ id: `p${i}`, name: `Page ${i}`, access_token: `page-key-${i}`, instagram_business_account: { id: `10${i}`, username: `shop${i}` } })) } }[key]);
  };
  log.count = (k) => log.filter((x) => x.key === k).length;
  return log;
}
const start = async (provider = 'instagram') => new URL((await alice.http.post(`${root}/integrations/${provider}/start`).expect(200)).body.data.url).searchParams.get('state');
const comeBack = (state, provider = 'instagram') => alice.http.get(`/oauth/${provider}/callback?state=${state}&code=c1`).expect(303);
const service = async () => (await alice.http.get(`${root}/integrations`)).body.data.services.find((s) => s.key === 'instagram');
const connect = async () => { fakeMeta(); await comeBack(await start()); };
const level = (autonomyLevel) => ownerDb.businessProfile.upsert({ where: { businessId: biz.id }, create: { workspaceId: alice.workspaceId, businessId: biz.id, autonomyLevel }, update: { autonomyLevel } });

async function video(over = {}) {
  const ref = { workspaceId: alice.workspaceId, businessId: biz.id };
  const v = await ownerDb.video.create({ data: { ...ref, title: 'Demo', brief: 'x', format: '9:16', voice: 'af_heart', accent: '#112233', targetSeconds: 15, renderedVersion: 1, durationMs: 15_000, sizeBytes: FILE.length, ...over } });
  await ownerDb.videoFile.create({ data: { ...ref, videoId: v.id, content: FILE } });
  return v;
}
const ask = (v, over = {}, who = alice) => who.http.post(`${root}/videos/${v.id}/post`).send({ version: 1, caption: 'Call us #homes', aiLabel: true, ...over });
const decision = async (approvalId, who = alice) => {
  const a = await ownerDb.approval.findUnique({ where: { id: approvalId } });
  return who.http.post(`${root}/approvals/${approvalId}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash });
};
async function approved(v) {
  const { approvalId } = (await ask(v).expect(201)).body.data;
  expect((await decision(approvalId)).status).toBe(200);
  return approvalId;
}
const work = async (o, deps = {}) => {
  const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: 'video.post' }, orderBy: { id: 'asc' } });
  const poster = createPoster({ prisma: appDb, vault, fetch: services.fetch, wait: async () => {}, audit, ...deps });
  for (const j of jobs) await poster.run(j, o);
  return jobs.length;
};
const posts = async (v) => (await alice.http.get(`${root}/videos/${v.id}`).expect(200)).body.data.posts;

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser(); mallory = await registerUser();
  await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'member' }).expect(201);
});
beforeEach(async () => {
  await ownerDb.jobOutbox.deleteMany();
  services.fetch = null;
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  root = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
  await level(3);
});
afterAll(closeAll);

describe('connecting Instagram', () => {
  it('stores only the key of the page, encrypted, and shows no key', async () => {
    await connect();
    const s = await service();
    expect(s).toMatchObject({ configured: true, connection: { status: 'connected', account: '@shop0', settings: { accountId: '100', page: 'Page 0' } } });
    const c = await ownerDb.integrationCredential.findFirst({ where: { businessId: biz.id } });
    expect(vault.open(c.sealed, `${alice.workspaceId}:${biz.id}:instagram`)).toEqual({ token: 'page-key-0' });
    expect(JSON.stringify([s, c, await ownerDb.auditLog.findMany({ where: { businessId: biz.id } })])).not.toMatch(/page-key|person-key/);
  });
  it('lets the person choose when several accounts were allowed', async () => {
    fakeMeta({ accounts: 2 });
    expect((await comeBack(await start())).headers.location).toMatch(/instagram=choose$/);
    expect((await service()).connection).toBe(null);
    const list = await alice.http.get(`${root}/integrations/instagram/choices`).expect(200);
    expect(list.body.data).toEqual([{ id: '100', username: 'shop0', page: 'Page 0' }, { id: '101', username: 'shop1', page: 'Page 1' }]);
    await bob.http.get(`${root}/integrations/instagram/choices`).expect(403);
    await alice.http.post(`${root}/integrations/instagram/choose`).send({ id: '999' }).expect(409);
    await alice.http.post(`${root}/integrations/instagram/choose`).send({ id: '101' }).expect(201);
    expect((await service()).connection.account).toBe('@shop1');
    await alice.http.post(`${root}/integrations/instagram/choose`).send({ id: '100' }).expect(409); // works once
  });
  it('does not accept the sign-in of another service', async () => {
    fakeMeta();
    const state = await start('google');
    expect((await comeBack(state)).headers.location).not.toContain('instagram');
    expect((await service()).connection).toBe(null);
    await alice.http.post(`${root}/integrations/hubspot/start`).expect(404);
  });
});

describe('posting', () => {
  it('is refused when it is not connected, not allowed or not ready', async () => {
    const v = await video();
    expect((await ask(v).expect(409)).body.error.message).toMatch(/not connected/);
    await connect();
    await level(2);
    expect((await ask(v).expect(409)).body.error.message).toMatch(/autonomy level 3/);
    await level(3);
    expect((await ask(await video({ isPrivate: true })).expect(409)).body.error.message).toMatch(/never leaves/);
    expect((await ask(await video({ unverified: ['412 brokers'] })).expect(409)).body.error.message).toMatch(/412 brokers/);
    expect((await ask(await video({ version: 2 }), { version: 2 }).expect(409)).body.error.message).toMatch(/newest script/);
    expect((await ask(await video({ durationMs: 2000 })).expect(409)).body.error.message).toMatch(/between 3 seconds/);
    await ask(v, { caption: '#a '.repeat(31) }).expect(400);
    await mallory.http.post(`${root}/videos/${v.id}/post`).send({ version: 1, caption: '', aiLabel: true }).expect(404);
    expect(await ownerDb.approval.count({ where: { businessId: biz.id } })).toBe(0);
  });

  it('posts exactly the approved video once, only after an owner or admin said yes', async () => {
    await connect();
    const v = await video(); const meta = fakeMeta();
    const { approvalId } = (await ask(v, {}, bob).expect(201)).body.data; // a member may ask
    await ask(v).expect(409); // already waiting
    expect(await work()).toBe(0);
    expect(meta).toHaveLength(0);
    const shown = (await alice.http.get(`${root}/approvals?status=pending`)).body.data[0];
    expect(shown).toMatchObject({ summary: 'Post the video "Demo" on Instagram as @shop0', risk: 'high', destination: 'Instagram, account @shop0, visible to everyone',
      args: { caption: 'Call us #homes', aiLabel: true, contentHash: createHash('sha256').update(FILE).digest('hex') } });
    expect((await decision(approvalId, bob)).status).toBe(403);
    expect((await decision(approvalId)).status).toBe(200);
    expect((await posts(v))[0].status).toBe('waiting');
    await work();
    expect((await posts(v))[0]).toMatchObject({ status: 'done', account: '@shop0', url: 'https://www.instagram.com/reel/abc/' });
    expect(Buffer.from(meta.find((x) => x.key === 'upload').body).equals(FILE)).toBe(true);
    expect(JSON.parse(meta.find((x) => x.key === 'create').body)).toMatchObject({ caption: 'Call us #homes', is_ai_generated: true });
    await work();
    expect(meta.count('publish')).toBe(1);
    expect((await alice.http.get(`${root}/approvals?view=past`)).body.data[0].outcome).toMatchObject({ total: 1, done: 1, url: 'https://www.instagram.com/reel/abc/' });
    expect(JSON.stringify(await ownerDb.auditLog.findMany({ where: { businessId: biz.id } }))).not.toContain('page-key');
    // Posting it again is possible, but the request says so.
    await ask(v).expect(201);
    expect((await alice.http.get(`${root}/approvals?status=pending`)).body.data[0].summary).toMatch(/already posted/);
  });

  it('never sends a file or uses an account that was not approved', async () => {
    await connect();
    const swap = (v, text) => ownerDb.videoFile.update({ where: { videoId: v.id }, data: { content: Buffer.from(text) } });
    const early = await video();
    const { approvalId } = (await ask(early).expect(201)).body.data;
    await swap(early, 'other');
    expect((await decision(approvalId)).status).toBe(409);
    const late = await video(); await approved(late); await swap(late, 'other');
    const moved = await video(); await approved(moved);
    const meta = fakeMeta();
    await ownerDb.integration.updateMany({ where: { businessId: biz.id }, data: { settings: { accountId: '777' } } });
    await work();
    expect((await posts(moved))[0]).toMatchObject({ status: 'failed', error: 'Instagram is now connected to a different account' });
    await ownerDb.integration.updateMany({ where: { businessId: biz.id }, data: { settings: { accountId: '100' } } });
    await ownerDb.videoPost.updateMany({ where: { videoId: late.id }, data: { status: 'waiting' } });
    await work();
    expect((await posts(late))[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/changed after the approval/) });
    expect(meta).toHaveLength(0);
  });

  it('tries an upload again, but never repeats a post whose fate is unclear', async () => {
    await connect();
    const cut = () => { throw new TypeError('cut'); };
    const a = await video(); await approved(a);
    fakeMeta({ on: { upload: cut } });
    await expect(work({ lastTry: false })).rejects.toThrow(/could not be reached/);
    expect((await posts(a))[0].status).toBe('waiting');
    let meta = fakeMeta({ on: { publish: cut, state: () => Response.json({ status_code: meta.count('publish') ? 'PUBLISHED' : 'FINISHED' }) } });
    await work({ lastTry: false });
    expect((await posts(a))[0].status).toBe('done'); // looked up: it was posted after all

    const b = await video(); await approved(b);
    meta = fakeMeta({ on: { publish: cut } });
    await work({ lastTry: false });
    expect((await posts(b))[0]).toMatchObject({ status: 'unknown', error: expect.stringMatching(/Look at your Instagram/) });
    await work({ lastTry: false });
    expect(meta.count('publish')).toBe(1);

    const c = await video(); await approved(c);
    await ownerDb.videoPost.updateMany({ where: { videoId: c.id }, data: { status: 'sending', containerId: '555' } }); // the worker stopped here
    meta = fakeMeta();
    await work();
    expect((await posts(c))[0].status).toBe('unknown');
    expect(meta.count('publish') + meta.count('create')).toBe(0);
  });

  it('asks to connect again when the key no longer works, and does not post old approvals', async () => {
    await connect();
    const v = await video(); await approved(v);
    const meta = fakeMeta({ on: { create: () => Response.json({ error: { code: 190, message: 'private' } }, { status: 400 }) } });
    await work({}, { now: () => Date.now() + 25 * 3600 * 1000 });
    expect((await posts(v))[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/more than a day/) });
    expect(meta).toHaveLength(0);
    const w = await video(); await approved(w);
    await work();
    expect((await posts(w))[0].status).toBe('failed');
    expect((await service()).connection).toMatchObject({ status: 'problem', error: expect.stringMatching(/Connect Instagram again/) });
    expect((await ask(await video()).expect(409)).body.error.message).toMatch(/connected again/);
  });

  it('can never be asked for by an agent, and approved details can not be changed', async () => {
    const q = { agent: getAgent('marketing'), enabled: true, tool: 'instagram.post', autonomyLevel: 4, hasRule: true };
    expect(decide(q).decision).toBe('deny');
    expect(decide({ ...q, byPerson: true }).decision).toBe('approval');
    await connect();
    const v = await video(); await approved(v);
    const tenant = { workspaceId: alice.workspaceId, businessId: biz.id };
    await expect(withTenant(tenant, (tx) => tx.$executeRaw`UPDATE video_posts SET caption = 'other'`, { prisma: appDb })).rejects.toThrow(/permission denied/);
    expect(await withTenant({ workspaceId: mallory.workspaceId, businessId: null }, (tx) => tx.videoPost.count(), { prisma: appDb })).toBe(0);
  });
});
