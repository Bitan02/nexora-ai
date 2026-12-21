import { describe, it, expect, vi, afterEach } from 'vitest';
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
  it('offers only read and add tools', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_objective', 'get_ai_spending', 'get_business', 'get_plan',
      'list_businesses', 'list_objectives', 'list_plans', 'save_plan', 'search_knowledge']);
    expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name).sort()).toEqual(['add_objective', 'save_plan']);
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
