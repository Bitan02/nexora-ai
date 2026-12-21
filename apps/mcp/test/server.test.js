import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { createApi } from '../src/api.js';
import { checkApiUrl } from '../src/session.js';

const W = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const session = { apiUrl: 'http://localhost:4000', token: 'secret-session-token' };
const reply = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : { error: data }), { status });

let client;
async function connect(handler, current = session) {
  const fetch = vi.fn(async (url, init) => {
    if (url.endsWith('/auth/me')) return reply({ memberships: [{ role: 'owner', workspace: { id: W, name: 'Mine' } }] });
    if (url.endsWith('/businesses?limit=100')) return reply([{ id: B, name: 'Northstar', industry: 'Marketing' }]);
    return handler(url, init);
  });
  client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(createApi({ getSession: () => current, fetch })).connect(a), client.connect(b)]);
  return fetch;
}
afterEach(() => client?.close());
const call = (name, args = {}) => client.callTool({ name, arguments: args });

describe('NEXORA MCP connector', () => {
  it('offers no tool that deletes, sends or publishes', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_objective', 'add_text', 'add_video_photo', 'create_campaign', 'create_project', 'create_video', 'get_ai_spending', 'get_business', 'get_campaign', 'get_finance_report', 'get_pipeline', 'get_plan', 'get_project', 'get_video', 'get_workload',
      'import_video', 'list_businesses', 'list_campaigns', 'list_objectives', 'list_plans', 'list_procedures', 'list_projects', 'list_videos', 'make_video', 'save_plan', 'save_procedure', 'search_knowledge', 'update_project', 'update_text', 'update_video_script']);
    expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name).sort()).toEqual(['add_objective', 'add_text', 'add_video_photo', 'create_campaign', 'create_project', 'create_video', 'import_video', 'make_video', 'save_plan', 'save_procedure', 'update_project', 'update_text', 'update_video_script']);
  });

  it('changes single files of a project and leaves private projects alone', async () => {
    const P = '22222222-2222-4222-8222-222222222222';
    let isPrivate = false;
    const fetch = await connect((url, o) => reply(o?.method === 'PUT' ? { version: 3 } : { id: P, name: 'Site', kind: 'website', version: 2, stage: 'idle', isPrivate, current: { files: [{ path: 'a.txt', content: '1' }, { path: 'b.txt', content: '2' }], unverified: [], check: null } }));
    const args = { businessId: B, projectId: P, version: 2, changed: [{ path: 'a.txt', content: 'new' }], removed: ['b.txt'], summary: 'Shorter' };
    expect((await call('update_project', args)).isError).toBeFalsy();
    const puts = () => fetch.mock.calls.filter(([, o]) => o?.method === 'PUT');
    expect(JSON.parse(puts()[0][1].body)).toEqual({ version: 2, summary: 'Shorter', source: 'claude', files: [{ path: 'a.txt', content: 'new' }] });
    isPrivate = true;
    for (const [name, a] of [['get_project', { businessId: B, projectId: P }], ['update_project', args]]) expect((await call(name, a)).content[0].text).toContain('private');
    expect(puts()).toHaveLength(1);
  });

  it('saves campaigns as Claude and passes on what has to be checked', async () => {
    const C = '33333333-3333-4333-8333-333333333333';
    const item = { id: C, version: 1, channel: 'email', title: 'Hi {{first_name}}', body: '900 videos', plannedFor: '2027-03-01T00:00:00.000Z', status: 'draft', unverified: ['900'] };
    const fetch = await connect((url, o) => reply(o.method === 'POST' ? { id: C } : { id: C, name: 'Spring', content: [item] }));
    const r = JSON.parse((await call('create_campaign', { businessId: B, name: 'Spring', items: [{ channel: 'email', title: item.title, body: item.body }] })).content[0].text);
    expect(r.texts[0]).toMatchObject({ plannedFor: '2027-03-01', checkWithUser: ['900'] });
    const post = fetch.mock.calls.find(([, o]) => o.method === 'POST');
    expect(post[0]).toMatch(/\/campaigns$/);
    expect(JSON.parse(post[1].body)).toMatchObject({ source: 'claude', items: [{ plannedFor: null }] });
  });

  it('shows money figures only when the owner allows it, and saves procedures as drafts', async () => {
    let shared = false;
    const P = '44444444-4444-4444-8444-444444444444';
    const fetch = await connect((url) => reply(url.endsWith('/finance/report') ? { shared, entries: 3, months: [{ month: '2026-12', income: 777 }] } : { id: P, version: 3, status: 'draft', title: 'Refunds', purpose: '', steps: ['Check'] }));
    const hidden = await call('get_finance_report', { businessId: B });
    expect(hidden.isError).toBe(true);
    expect(hidden.content[0].text).not.toContain('777');
    shared = true;
    expect((await call('get_finance_report', { businessId: B })).content[0].text).toContain('777');
    const args = { businessId: B, title: 'Refunds', steps: ['Check'] };
    await call('save_procedure', args);
    await call('save_procedure', { ...args, procedureId: P, version: 2 });
    const sent = fetch.mock.calls.filter(([, o]) => o.method !== 'GET').map(([url, o]) => [o.method, url.replace(/.*operations/, ''), JSON.parse(o.body)]);
    const body = { title: 'Refunds', purpose: '', steps: ['Check'], source: 'claude' };
    expect(sent).toEqual([['POST', '/procedures', body], ['PATCH', `/procedures/${P}`, { ...body, version: 2 }]]);
  });

  it('saves a plan through the API as the signed-in user, marked as written by Claude', async () => {
    const fetch = await connect(() => reply({ id: 'p1', title: 'Plan' }, 201));
    const r = await call('save_plan', { businessId: B, title: 'Plan', content: '# Go' });
    expect(JSON.parse(r.content[0].text)).toMatchObject({ saved: true, id: 'p1' });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toBe(`http://localhost:4000/api/v1/workspaces/${W}/businesses/${B}/plans`);
    expect(init.headers.Authorization).toBe('Bearer secret-session-token');
    expect(JSON.parse(init.body)).toEqual({ title: 'Plan', content: '# Go', source: 'claude' });
  });

  it('searches documents without ever asking for private ones', async () => {
    const fetch = await connect(() => reply({ byMeaning: true, results: [{ source: 'doc:1', title: 'Prices.pdf', text: '$350' }] }));
    const r = await call('search_knowledge', { businessId: B, query: 'prices' });
    expect(JSON.parse(r.content[0].text)[0].title).toBe('Prices.pdf');
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({ query: 'prices' });
  });

  it('writes a script as Claude, so that its claims are checked', async () => {
    const V = '00000000-0000-4000-8000-000000000003';
    const fetch = await connect((url, init) => reply(init.method === 'PUT' ? { id: V, stage: 'idle', version: 2, unverified: ['500'] } : { id: V, version: 1 }, 201));
    const r = JSON.parse((await call('create_video', { businessId: B, title: 'Offer', scenes: [{ narration: '500 happy clients.' }] })).content[0].text);
    expect(r).toMatchObject({ id: V, status: 'draft', checkWithUser: ['500'] });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toMatch(new RegExp(`/videos/${V}$`));
    expect(JSON.parse(init.body)).toMatchObject({ source: 'claude', version: 1, format: '9:16', scenes: [{ headline: '', points: [], photoId: null }] });
  });

  it('neither shows nor changes private videos', async () => {
    const V = '00000000-0000-4000-8000-000000000003';
    const secret = { id: V, title: 'Dana', isPrivate: true, stage: 'idle', version: 1, scenes: [], photos: [] };
    const fetch = await connect((url) => reply(url.includes('?limit') ? [secret] : secret));
    expect((await call('list_videos', { businessId: B })).content[0].text).toBe('[]');
    for (const [name, extra] of [['get_video'], ['make_video'], ['update_video_script', { scenes: [{ narration: 'x' }] }], ['add_video_photo', { filePath: import.meta.filename }]]) {
      const r = await call(name, { businessId: B, videoId: V, ...extra });
      expect(r.isError, name).toBe(true);
      expect(r.content[0].text).not.toContain('Dana');
    }
    expect(fetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });

  it('uploads only existing MP4 files with a full path', async () => {
    const fetch = await connect(() => reply({ id: 'v', stage: 'idle', version: 1, renderedVersion: 1, durationMs: 9000, sizeBytes: 4 }, 201));
    const go = (filePath) => call('import_video', { businessId: B, title: 'Grüße', filePath });
    for (const bad of ['v.mp4', import.meta.filename, path.join(os.tmpdir(), 'missing-nexora.mp4')]) expect((await go(bad)).isError, bad).toBe(true);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-test-'));
    await writeFile(path.join(dir, 'v.mp4'), 'data');
    expect(JSON.parse((await go(path.join(dir, 'v.mp4'))).content[0].text)).toMatchObject({ status: 'ready', seconds: 9 });
    await rm(dir, { recursive: true });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toMatch(/videos\/import$/);
    expect(decodeURIComponent(init.headers['X-File-Name'])).toBe('Grüße');
    expect(Buffer.from(init.body).toString()).toBe('data');
  });

  it('gives clear errors without leaking the token', async () => {
    await connect(() => reply({ message: 'Forbidden' }, 403));
    const denied = await call('save_plan', { businessId: B, title: 'x', content: 'y' });
    expect(denied).toMatchObject({ isError: true });
    expect(denied.content[0].text).toBe('Forbidden');
    expect((await call('get_business', { businessId: W })).content[0].text).toContain('Business not found');
    await client.close();
    await connect(undefined, null);
    const out = await call('list_businesses');
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('mcp:login');
    expect(JSON.stringify([denied, out])).not.toContain('secret-session-token');
  });

  it('sends the token only over https or to this computer', () => {
    expect(checkApiUrl('http://localhost:4000/x')).toBe('http://localhost:4000');
    expect(checkApiUrl('https://app.example.com')).toBe('https://app.example.com');
    expect(() => checkApiUrl('http://example.com')).toThrow('https');
  });
});
