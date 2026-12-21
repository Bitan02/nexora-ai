import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { withTenant } from '@nexora/database';
import { createProjectBuilder, createPublisher, SandboxUnavailable } from '@nexora/projects';
import { TOOLS, decide, getAgent } from '@nexora/agents';
import { saveIntegration } from '@nexora/integrations';
import { vault, appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, bob, biz, base, root;
const f = (path, content) => ({ path, content });
const html = (body) => `<!doctype html><html lang="en"><head><title>Home</title></head><body>${body}</body></html>`;
const site = (body = 'Listing videos for $385') => [f('index.html', html(body))];
const reply = (o = {}) => ({ summary: 'Made it', files: site(), remove: [], ...o });
/** The text an AI would send. */
const asText = (r) => (typeof r === 'string' ? r : [`SUMMARY: ${r.summary}`, ...r.files.flatMap((x) => [`=== FILE: ${x.path} ===`, x.content, '=== END FILE ===']), ...r.remove.map((x) => `=== REMOVE: ${x} ===`)].join('\n'));
const passes = async () => ({ ok: true, output: '' });

/** The real builder and database; the AI and the sandbox are scripted. Real containers are tested in packages/projects. */
async function work({ replies = [reply()], sandbox = passes, during, ...deps } = {}) {
  const requests = [];
  const gateway = { complete: async (req) => {
    requests.push(structuredClone(req));
    await during?.(requests.length);
    const r = replies[Math.min(requests.length, replies.length) - 1];
    if (r instanceof Error) throw r;
    return { text: asText(r) };
  } };
  const builder = createProjectBuilder({ prisma: appDb, gateway, sandbox, watchMs: 20, ...deps });
  const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: { in: ['project.write', 'project.check'] } } });
  await ownerDb.jobOutbox.deleteMany({ where: { kind: { in: ['project.write', 'project.check'] } } });
  for (const j of jobs) await builder.run(j);
  return { requests, jobs, builder };
}
const create = async (body = {}) => {
  const res = await alice.http.post(base).send({ name: 'My site', kind: 'website', brief: 'A page about our videos', files: null, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};
const get = async (id) => (await alice.http.get(`${base}/${id}`)).body.data;
const save = (p, files, over = {}) => alice.http.put(`${base}/${p.id}/files`).send({ version: p.version, files, ...over });

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser();
  await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'viewer' }).expect(201);
});
beforeEach(async () => {
  biz = await createBusiness(alice.http, alice.workspaceId, { description: 'Listing videos for $385' });
  root = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
  base = `${root}/projects`;
});
afterEach(async () => { await ownerDb.jobOutbox.deleteMany(); });
afterAll(closeAll);

describe('projects written by the AI', () => {
  it('writes, checks and stores a first version, and marks invented claims', async () => {
    const p = await create();
    expect(p).toMatchObject({ stage: 'writing', version: 0 });
    const { requests } = await work({ replies: [reply({ files: site('Videos for $385, loved by 412 brokers') })] });
    expect(requests[0]).toMatchObject({ capability: 'code', sensitivity: 'standard' });
    expect(requests[0].messages[0].content).toContain('A page about our videos');
    const got = await get(p.id);
    expect(got).toMatchObject({ stage: 'idle', version: 1, error: null, current: { origin: 'ai', summary: 'Made it', unverified: ['412'], check: { status: 'passed' } } });
    expect((await alice.http.get(base)).body.data[0]).toMatchObject({ checked: 'passed' });
  });

  it('lets the AI repair what the checks found, a few times', async () => {
    const p = await create();
    const broken = reply({ files: [f('index.html', html('<a href="gone.html">x</a>'))] });
    const { requests } = await work({ replies: [broken, reply({ summary: 'Fixed' })] });
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.at(-1).content).toContain('gone.html\\" does not exist');
    expect((await get(p.id)).current).toMatchObject({ summary: 'Made it', check: { status: 'passed' } });

    const q = await create();
    expect((await work({ replies: [broken] })).requests).toHaveLength(4);
    expect((await get(q.id)).current.check).toMatchObject({ status: 'failed', problems: ['index.html: "gone.html" does not exist'] });
  });

  it('never stores forbidden files or secrets', async () => {
    const p = await create();
    const { requests } = await work({ replies: [reply({ files: [f('../../evil.js', 'x')] }), reply({ files: [...site(), f('key.js', `AKIA${'Z'.repeat(16)}`)] }), reply({ files: [f('.env', 'x')] })] });
    expect(requests).toHaveLength(4);
    expect(await get(p.id)).toMatchObject({ version: 0, stage: 'idle', current: null, error: expect.stringContaining('did not deliver usable files') });
  });

  it('continues an answer that was cut off', async () => {
    const p = await create();
    const { requests } = await work({ replies: ['SUMMARY: Two pages\n=== FILE: about.html ===\n' + html('About') + '\n=== END FILE ===\n=== FILE: index.html ===\n<!doctype ht', reply({ summary: 'rest' })] });
    expect(requests[1].messages.at(-1).content).toContain('cut off in \\"index.html\\"');
    expect((await get(p.id)).current).toMatchObject({ summary: 'Two pages', files: [{ path: 'about.html' }, { path: 'index.html' }], check: { status: 'passed' } });
  });

  it('changes only what was asked and treats project files as data', async () => {
    const p = await create();
    await work({ replies: [reply({ files: [...site(), f('styles.css', 'p{}')] })] });
    await alice.http.post(`${base}/${p.id}/write`).send({ request: 'Make it blue' }).expect(202);
    const { requests } = await work({ replies: [reply({ summary: 'Blue', files: [f('styles.css', 'p{color:blue}')] })] });
    expect(requests[0].messages[0].content).toMatch(/current_files[\s\S]*Change the project like this:\nMake it blue$/);
    const got = await get(p.id);
    expect(got.current.files.map((x) => x.path)).toEqual(['index.html', 'styles.css']);
    expect(got.versions.map((v) => v.summary)).toEqual(['Blue', 'Made it']);
  });

  it('throws the result away when stopped, and is safe to repeat', async () => {
    const p = await create();
    const { jobs, builder } = await work({ during: () => alice.http.post(`${base}/${p.id}/stop`).expect(200) });
    expect(await get(p.id)).toMatchObject({ version: 0, stage: 'idle', error: null });
    await builder.run(jobs[0]);
    // Stopped and started again: the older job must not deliver for the new one.
    await alice.http.post(`${base}/${p.id}/write`).send({ request: 'one' }).expect(202);
    await work({ during: async () => { await alice.http.post(`${base}/${p.id}/stop`); await alice.http.post(`${base}/${p.id}/write`).send({ request: 'two' }).expect(202); } });
    expect(await get(p.id)).toMatchObject({ version: 0, stage: 'writing' });
    await work();
    expect(await get(p.id)).toMatchObject({ version: 1, stage: 'idle' });
  });

  it('uses only the AI on this PC for private projects', async () => {
    await create({ isPrivate: true });
    const searches = [];
    const { requests } = await work({ searchKnowledge: async (q) => { searches.push(q); return { results: [] }; } });
    expect(requests[0].sensitivity).toBe('private');
    expect(searches[0].includePrivate).toBe(true);
  });

  it('says so when the sandbox is not available', async () => {
    const p = await create({ kind: 'tool' });
    await work({ replies: [reply({ files: [f('test/a.test.js', '1')] })], sandbox: async () => { throw new SandboxUnavailable('Docker is not running'); } });
    expect((await get(p.id)).current.check).toMatchObject({ status: 'unavailable', notes: ['Docker is not running'] });
  });
});

describe('files, versions and access', () => {
  it('saves by hand, detects other changes, restores and downloads', async () => {
    const p = await create({ files: site('one') });
    expect(p).toMatchObject({ version: 1, stage: 'checking' });
    await save(p, site('two')).expect(409); // still being checked
    await work();
    await save(p, site('one')).expect(409); // nothing changed
    await save(p, site('two')).expect(200);
    await work();
    await save(p, site('three')).expect(409); // based on an old version
    await save({ ...p, version: 2 }, [f('../x.js', '')]).expect(400);
    await alice.http.post(`${base}/${p.id}/versions/1/restore`).expect(200);
    const got = await get(p.id);
    expect(got).toMatchObject({ version: 3, current: { summary: 'Version 1 again', files: site('one'), check: { status: 'passed' } } });
    const zip = await alice.http.get(`${base}/${p.id}/versions/3/zip`).buffer(true).parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(zip.headers['content-disposition']).toContain('my-site-v3.zip');
    expect(zip.body.toString('latin1')).toContain('my-site/index.html');
  });

  it('gives previews only as data, never as a page of this site', async () => {
    const p = await create({ files: [...site('<a href="more/">x</a>'), f('more/index.html', html('More'))] });
    const res = await alice.http.get(`${base}/${p.id}/versions/1/preview?page=index.html&link=more/`).expect(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.data).toMatchObject({ page: 'more/index.html', html: expect.stringContaining("default-src 'none'") });
    await alice.http.get(`${base}/${p.id}/versions/1/preview?link=https://evil.example`).expect(404);
  });

  it('checks what Claude claims, and the owner can confirm it', async () => {
    const p = await create({ files: site('Since 1987 for $385'), source: 'claude' });
    await work();
    expect((await get(p.id)).current.unverified).toEqual(['1987']);
    await save(p, site('Since 1987 for $385. Edited 77')).expect(200); // a person's own number is theirs
    await work();
    expect((await get(p.id)).current.unverified).toEqual(['1987']);
    await alice.http.post(`${base}/${p.id}/versions/2/confirm-claims`).expect(200);
    expect((await get(p.id)).current.unverified).toEqual([]);
  });

  it('keeps businesses and roles apart', async () => {
    const p = await create({ files: site() });
    const other = await createBusiness(alice.http, alice.workspaceId);
    const otherBase = `/workspaces/${alice.workspaceId}/businesses/${other.id}/projects/${p.id}`;
    await alice.http.get(otherBase).expect(404);
    await alice.http.get(`${otherBase}/versions/1/zip`).expect(404);
    await alice.http.delete(otherBase).expect(404);
    await bob.http.get(`${base}/${p.id}`).expect(200);
    await bob.http.put(`${base}/${p.id}/files`).send({ version: 1, files: site('x') }).expect(403);
    await bob.http.post(`${base}/${p.id}/write`).send({ request: 'x' }).expect(403);
    const seen = await withTenant({ workspaceId: alice.workspaceId, businessId: other.id }, (tx) => Promise.all([tx.project.count(), tx.projectVersion.count(), tx.projectPublication.count()]), { prisma: appDb });
    expect(seen).toEqual([0, 0, 0]);
    // Even a bug in the app cannot rewrite what was approved.
    await expect(withTenant({ workspaceId: alice.workspaceId, businessId: biz.id }, (tx) => tx.projectVersion.updateMany({ data: { files: [] } }), { prisma: appDb })).rejects.toThrow(/permission denied/);
  });
});

describe('GitHub only after approval', () => {
  const connect = () => { const t = { workspaceId: alice.workspaceId, businessId: biz.id }; return withTenant(t, (tx) => saveIntegration(tx, t, vault, { provider: 'github', account: 'o', settings: { repos: ['o/site'] }, secret: { token: 'test-token' } }), { prisma: appDb }); };
  const level = (n) => ownerDb.businessProfile.updateMany({ where: { businessId: biz.id }, data: { autonomyLevel: n } });
  const ask = (p, over = {}) => alice.http.post(`${base}/${p.id}/publish`).send({ version: p.version, contentHash: p.current.contentHash, repo: 'o/site', title: 'Site', ...over });
  async function ready() { const p = await create({ files: site() }); await work(); return get(p.id); }
  const publish = async (deps, o) => {
    const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: 'project.publish' } });
    for (const j of jobs) await createPublisher({ prisma: appDb, vault, audit: (tx, e) => tx.auditLog.createMany({ data: [e] }), ...deps }).run(j, o);
    return jobs.length;
  };

  it('is refused when not connected, not allowed or not checked', async () => {
    const p = await ready();
    await level(3);
    expect((await ask(p).expect(409)).body.error.message).toMatch(/not connected/);
    await connect();
    await level(2);
    expect((await ask(p).expect(409)).body.error.message).toMatch(/autonomy level 3/);
    await level(3);
    expect((await ask(p, { repo: 'o/other' }).expect(409)).body.error.message).toMatch(/not in the list/);
    await ask(p, { contentHash: 'a'.repeat(64) }).expect(409);
    await ask(p, { folder: '../x' }).expect(400);
    const secret = await create({ files: site('private'), isPrivate: true });
    await work({ sandbox: passes });
    expect((await ask(await get(secret.id)).expect(409)).body.error.message).toMatch(/never leaves/);
    const failed = await create({ files: [f('a.html', html('x'))] });
    await work();
    expect((await ask(await get(failed.id)).expect(409)).body.error.message).toMatch(/passed its checks/);
    expect(await ownerDb.approval.count({ where: { businessId: biz.id } })).toBe(0);
  });

  it('sends exactly the approved files once', async () => {
    await connect(); await level(3);
    const p = await ready();
    const { approvalId } = (await ask(p).expect(201)).body.data;
    await ask(p).expect(409); // already waiting
    expect(await publish()).toBe(0); // nothing happens before the decision
    const a = (await alice.http.get(`${root}/approvals?status=pending`)).body.data[0];
    expect(a).toMatchObject({ id: approvalId, runId: null, summary: 'Send version 1 of "My site" (1 files) to GitHub as a pull request in o/site', risk: 'medium' });
    await bob.http.post(`${root}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash }).expect(403);
    await alice.http.post(`${root}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash }).expect(200);
    // A later change must not slip into what was approved.
    await save(p, site('changed later')).expect(200);

    let down = true; const sent = [];
    const fetch = async (url, o) => {
      if (down) throw new TypeError('no internet');
      const at = new URL(url).pathname.replace('/repos/o/site', ''), body = o.body && JSON.parse(o.body);
      expect(o.headers.Authorization).toBe('Bearer test-token');
      if (body) sent.push([at, body]);
      if (at.startsWith('/git/ref/heads/nexora')) return new Response('{}', { status: 404 });
      return Response.json(at === '/pulls' ? (body ? { html_url: 'https://github.com/o/site/pull/7' } : []) : { default_branch: 'main', object: { sha: 'h' }, tree: { sha: 't' }, sha: 's' });
    };
    await expect(publish({ fetch }, { lastTry: false })).rejects.toThrow(/could not be reached/);
    expect((await get(p.id)).publications[0]).toMatchObject({ status: 'waiting' });
    down = false;
    await publish({ fetch });
    expect((await get(p.id)).publications[0]).toMatchObject({ status: 'done', url: 'https://github.com/o/site/pull/7', version: 1 });
    expect(sent.find(([at]) => at === '/git/trees')[1].tree).toEqual([{ path: 'index.html', mode: '100644', type: 'blob', content: site()[0].content }]);
    const n = sent.length;
    await publish({ fetch });
    expect(sent).toHaveLength(n);
    expect(JSON.stringify(await ownerDb.auditLog.findMany({ where: { businessId: biz.id } }))).not.toContain('test-token');
  });

  it('can never be asked for by an agent', () => {
    const q = { agent: getAgent('creator'), enabled: true, tool: 'github.pull_request', autonomyLevel: 4 };
    expect(decide(q).decision).toBe('deny');
    expect(decide({ ...q, byPerson: true }).decision).toBe('approval');
  });
});

it('the Creator agent can start a project as a draft', async () => {
  const tenant = { workspaceId: alice.workspaceId, businessId: biz.id };
  expect(decide({ agent: getAgent('creator'), enabled: true, tool: 'project.create', autonomyLevel: 1 }).decision).toBe('deny');
  expect(decide({ agent: getAgent('creator'), enabled: true, tool: 'project.create', autonomyLevel: 2 }).decision).toBe('allow');
  const { projectId } = await withTenant(tenant, (tx) => TOOLS['project.create'].execute(tx, tenant, { name: 'Landing', kind: 'website', brief: 'One page' }), { prisma: appDb });
  await work();
  expect(await get(projectId)).toMatchObject({ name: 'Landing', version: 1 });
});
