import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { withTenant } from '@nexora/database';
import { createIndexer, createSearch } from '@nexora/knowledge';
import { createRunner } from '@nexora/agents';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness, fakeEmbedder } from './helpers.js';

let alice, bob, biz, base;
const indexer = (over = {}) => createIndexer({ prisma: appDb, embedder: fakeEmbedder, ...over });
const search = createSearch({ prisma: appDb, embedder: fakeEmbedder });
const upload = (who, name, body, { isPrivate, at = base } = {}) => who.http.post(`${at}/documents`)
  .set({ 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), ...(isPrivate ? { 'X-Private': 'true' } : {}) }).send(Buffer.from(body));
async function work(over) { // what the worker does with waiting jobs
  const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: { in: ['document.index', 'memory.index'] } } });
  await ownerDb.jobOutbox.deleteMany();
  for (const j of jobs) await indexer(over).run(j);
}
async function add(name, body, opts) {
  const res = await upload(alice, name, body, opts);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await work();
  return res.body.data.id;
}
const find = async (query, over = {}, at = base) => (await alice.http.post(`${at}/search`).send({ query, ...over })).body.data;

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser();
  await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'viewer' }).expect(201);
});
beforeEach(async () => {
  fakeEmbedder.down = false; fakeEmbedder.seen = [];
  await ownerDb.jobOutbox.deleteMany();
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  base = `/workspaces/${alice.workspaceId}/businesses/${biz.id}/knowledge`;
});
afterAll(closeAll);

describe('documents', () => {
  it('stores, reads and embeds a file, finds it by meaning, and gives back the original', async () => {
    const id = await add('../../Preise für 2026.md', 'Listing video: $350 per property.');
    const list = (await alice.http.get(`${base}/documents`)).body;
    expect(list.data).toEqual([expect.objectContaining({ id, title: 'Preise für 2026.md', status: 'ready', pieces: 1, embedded: 1 })]);
    expect(await find('How much does it cost?')).toMatchObject({ byMeaning: true, results: [{ source: `doc:${id}`, text: 'Listing video: $350 per property.' }] });
    const file = await alice.http.get(`${base}/documents/${id}/file`).buffer(true).parse((res, cb) => { const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p))); });
    expect(file.body.toString()).toBe('Listing video: $350 per property.');
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['content-type']).toContain('application/octet-stream');
    expect(await ownerDb.auditLog.count({ where: { action: 'knowledge.document_added', targetId: id } })).toBe(1);
  });

  it('refuses wrong types, empty files, bad names, duplicates and files over the limit', async () => {
    expect((await upload(alice, 'a.pdf', 'MZ not a pdf')).body.error.message).toContain('not a real PDF');
    expect((await upload(alice, 'a.exe', 'MZ')).status).toBeGreaterThanOrEqual(400);
    expect((await upload(alice, 'a.txt', '')).status).toBeGreaterThanOrEqual(400);
    expect((await upload(alice, '', 'text')).status).toBeGreaterThanOrEqual(400);
    expect((await upload(alice, 'big.txt', Buffer.alloc(10_000_001, 97))).status).toBe(413);
    await add('a.txt', 'same');
    expect((await upload(alice, 'b.txt', 'same')).status).toBe(409);
    expect(await ownerDb.knowledgeDocument.count({ where: { businessId: biz.id } })).toBe(1);
  });

  it('says why a file could not be read, and can read it again', async () => {
    const id = await add('scan.pdf', '%PDF-1.4 broken');
    expect((await alice.http.get(`${base}/documents/${id}`)).body.data).toMatchObject({ status: 'failed', error: expect.stringContaining('damaged') });
    expect((await alice.http.post(`${base}/documents/${id}/reindex`)).status).toBe(202);
    await work({ read: async () => ({ pages: [{ page: 3, text: 'Now it works' }], shortened: true }) });
    expect((await alice.http.get(`${base}/documents/${id}`)).body.data).toMatchObject({ status: 'ready', error: null, note: expect.stringContaining('first part'), chunks: [{ page: 3, content: 'Now it works' }] });
  });

  it('reading a document twice adds its text once', async () => {
    const id = (await upload(alice, 'a.txt', 'Our price is $5')).body.data.id;
    const job = { kind: 'document.index', workspaceId: alice.workspaceId, businessId: biz.id, refId: id };
    await Promise.all([indexer().run(job), indexer().run(job)]);
    await indexer().run(job);
    expect(await ownerDb.knowledgeChunk.count({ where: { documentId: id } })).toBe(1);
  });

  it('still finds words while the embedding model is off, and catches up later', async () => {
    fakeEmbedder.down = true;
    const id = await add('Travel.txt', 'Travel outside Austin is billed per mile.');
    expect(await ownerDb.jobOutbox.findMany({ where: { refId: id } })).toEqual([expect.objectContaining({ kind: 'document.index' })]);
    expect(await find('Is travel billed?')).toMatchObject({ byMeaning: false, results: [{ source: `doc:${id}` }] });
    expect((await find('Which laptop is billed?')).results).toEqual([]); // one shared word is not a match
    fakeEmbedder.down = false;
    await work();
    expect((await alice.http.get(`${base}/documents`)).body.data[0]).toMatchObject({ pieces: 1, embedded: 1 });
    expect(await ownerDb.jobOutbox.count()).toBe(0);
  });

  it('stops retrying after a few attempts', async () => {
    fakeEmbedder.down = true;
    await add('a.txt', 'text');
    for (let i = 0; i < 8; i += 1) await work();
    expect(await ownerDb.jobOutbox.count()).toBe(0);
  });

  it('deleting removes the original, the text and the embeddings', async () => {
    const id = await add('a.txt', 'Our price is $5');
    expect((await alice.http.delete(`${base}/documents/${id}`)).status).toBe(204);
    expect(await Promise.all(['knowledgeDocument', 'knowledgeFile', 'knowledgeChunk'].map((t) => ownerDb[t].count({ where: { businessId: biz.id } })))).toEqual([0, 0, 0]);
    expect((await find('price')).results).toEqual([]);
  });
});

describe('notes', () => {
  const note = { category: 'prices', content: 'A video costs $350', isPrivate: false };
  it('is searchable at once, keeps every wording, and refuses to overwrite a newer one', async () => {
    const { id } = (await alice.http.post(`${base}/memories`).send(note)).body.data;
    expect((await find('video costs')).results[0].source).toBe(`memory:${id}`);
    const put = (body) => alice.http.put(`${base}/memories/${id}`).send({ ...note, ...body });
    expect((await put({ content: 'A video costs $400', version: 1 })).body.data.version).toBe(2);
    expect((await put({ content: 'A video costs $1', version: 1 })).status).toBe(409);
    expect((await find('video costs')).results.map((r) => r.text)).toEqual(['A video costs $400']);
    expect((await alice.http.get(`${base}/memories/${id}/versions`)).body.data.map((v) => v.content)).toEqual(['A video costs $400', 'A video costs $350']);
    expect((await alice.http.delete(`${base}/memories/${id}`)).status).toBe(204);
    expect(await ownerDb.businessMemoryVersion.count({ where: { memoryId: id } })).toBe(0);
  });
});

describe('isolation', () => {
  it('keeps every table inside its business and workspace', async () => {
    const id = await add('a.txt', 'Our price is $5');
    const m = (await alice.http.post(`${base}/memories`).send({ category: 'other', content: 'x y' })).body.data;
    const other = await createBusiness(alice.http, alice.workspaceId, { name: 'Other' });
    const at = `/workspaces/${alice.workspaceId}/businesses/${other.id}/knowledge`;
    expect((await find('price', { includePrivate: true }, at)).results).toEqual([]);
    for (const url of [`documents/${id}`, `documents/${id}/file`, `memories/${m.id}/versions`]) expect((await alice.http.get(`${at}/${url}`)).status, url).toBe(404);
    expect((await alice.http.delete(`${at}/documents/${id}`)).status).toBe(404);
    expect((await alice.http.delete(`${at}/memories/${m.id}`)).status).toBe(404);
    const stranger = await registerUser();
    expect((await stranger.http.get(`${base}/documents`)).status).toBe(404);
    const seen = await withTenant({ workspaceId: stranger.workspaceId }, async (tx) => [await tx.knowledgeDocument.count(), await tx.knowledgeFile.count(), await tx.knowledgeChunk.count(), await tx.businessMemory.count(), await tx.businessMemoryVersion.count()], { prisma: appDb });
    expect(seen).toEqual([0, 0, 0, 0, 0]);
  });

  it('lets viewers read and search, but not add or delete', async () => {
    const id = await add('a.txt', 'Our price is $5');
    expect((await bob.http.get(`${base}/documents`)).status).toBe(200);
    expect((await bob.http.post(`${base}/search`).send({ query: 'price' })).status).toBe(200);
    expect((await upload(bob, 'b.txt', 'hi')).status).toBe(403);
    expect((await bob.http.post(`${base}/memories`).send({ category: 'other', content: 'x' })).status).toBe(403);
    expect((await bob.http.delete(`${base}/documents/${id}`)).status).toBe(403);
  });
});

describe('agents and documents', () => {
  async function run(agent, body, reply, web) {
    const requests = [];
    const gateway = { complete: async (req, { schema }) => {
      requests.push(req);
      const data = schema.parse(reply(requests.length));
      return { data, text: JSON.stringify(data), usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 }, provider: 'fake', model: 'scripted' };
    } };
    const at = base.replace('/knowledge', '');
    const res = await alice.http.post(`${at}/agents/${agent}/runs`).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    await createRunner({ prisma: appDb, gateway, web, searchKnowledge: search }).run({ runId: res.body.data.id, workspaceId: alice.workspaceId, businessId: biz.id });
    const done = (await alice.http.get(`${at}/agent-runs/${res.body.data.id}`)).body.data;
    expect(done.error).toBeNull();
    return { requests, run: done };
  }
  const output = (items = [{ kind: 'recommendation', text: 'Go' }]) => ({ summary: 'Done', deliverable: '# Result', items });

  it('gives the agent fitting passages, and only real ones count as a source', async () => {
    const id = await add('Prices.txt', 'Listing video: $350');
    const fake = 'doc:00000000-0000-4000-8000-000000000000';
    const r = await run('strategist', { instruction: 'What do we charge?' }, () => ({ lookups: [], output: output([{ kind: 'fact', text: '$350', source: `doc:${id}` }, { kind: 'fact', text: '$9', source: fake }]), actions: [] }));
    expect(r.requests[0].messages[0].content).toContain('Listing video: $350');
    expect(r.run.output.items).toEqual([{ kind: 'fact', text: '$350', source: `doc:${id}` }, { kind: 'assumption', text: '$9', source: null }]);
    expect(r.run.output.documents).toEqual([{ source: `doc:${id}`, title: 'Prices.txt' }]);
  });

  it('can search for more', async () => {
    const id = await add('Refunds.txt', 'Refund within 14 days');
    const r = await run('analyzer', { instruction: 'Summarise our terms' }, (n) => (n === 1 ? { lookups: [{ tool: 'knowledge.search', args: { query: 'cancel' } }], output: null } : { lookups: [], output: output([{ kind: 'fact', text: '14 days', source: `doc:${id}` }]) }));
    expect(r.requests[0].messages[0].content).not.toContain('14 days');
    expect(r.requests[1].messages.at(-1).content).toContain('Refund within 14 days');
    expect(r.run.output.items[0].kind).toBe('fact');
  });

  it('shows private documents only to private runs, which stay on this computer', async () => {
    await add('Salaries.txt', 'Secret: the price of our staff is $90k', { isPrivate: true });
    const open = await run('strategist', { instruction: 'What price do we pay?' }, () => ({ lookups: [], output: output(), actions: [] }));
    expect(JSON.stringify(open.requests)).not.toContain('Secret');
    expect(open.requests[0].system).not.toContain('knowledge.search'); // it is not even told that something exists
    expect((await find('price')).results).toEqual([]);
    expect((await find('price', { includePrivate: true })).results).toHaveLength(1);
    const closed = await run('strategist', { instruction: 'What price do we pay?', isPrivate: true }, () => ({ lookups: [], output: output(), actions: [] }));
    expect(closed.requests.every((q) => q.sensitivity === 'private')).toBe(true);
    expect(closed.requests[0].messages[0].content).toContain('Secret');
  });

  it('never gives documents to the agent that uses the web', async () => {
    await add('Prices.txt', 'Listing video: $350');
    const web = { search: async () => [], read: async () => ({}) };
    const r = await run('researcher', { instruction: 'What price do others charge?' }, () => ({ lookups: [], output: output() }), web);
    expect(JSON.stringify(r.requests)).not.toContain('$350');
    expect(r.requests[0].system).not.toContain('knowledge.search');
  });

  it('remembers something only after a person approves it', async () => {
    await run('strategist', { instruction: 'Remember that we never work on Sundays' }, () => ({ lookups: [], output: output(), actions: [{ tool: 'memory.save', args: { category: 'process', content: 'We never work on Sundays' }, reason: 'You asked' }] }));
    expect((await alice.http.get(`${base}/memories`)).body.data).toEqual([]);
    const a = await ownerDb.approval.findFirst({ where: { businessId: biz.id } });
    const at = base.replace('/knowledge', '');
    const res = await alice.http.post(`${at}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await alice.http.get(`${base}/memories`)).body.data).toEqual([expect.objectContaining({ content: 'We never work on Sundays', origin: 'agent' })]);
  });
});
