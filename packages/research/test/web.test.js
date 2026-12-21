import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { createTavily, createWeb, isPublicAddress, readPage } from '../src/index.js';

let server, port, hits = 0;
const pages = {
  '/page': ['text/html; charset=utf-8', `<html><head><title>Prices</title><script>steal()</script></head><body><nav>Menu</nav><main><h1>Broker prices</h1><p>${'From $500 a month. '.repeat(20)}</p><a href="http://x.test/">more</a></main></body></html>`],
  '/image': ['image/png', 'x'], '/big': ['text/plain', 'a'.repeat(5_000_000)], '/deep': ['text/html', '<div>'.repeat(20_000) + 'hi'],
};
beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits += 1;
    if (req.url === '/hang') return;
    if (req.url.startsWith('/to?')) { res.writeHead(302, { location: decodeURIComponent(req.url.slice(4)) }).end(); return; }
    const p = pages[req.url];
    res.writeHead(p ? 200 : 404, { 'content-type': p?.[0] ?? 'text/html' }).end(p?.[1] ?? 'no');
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  port = String(server.address().port);
});
afterAll(() => { server.closeAllConnections(); server.close(); });
/** Lets the test server through, and nothing else that is private. */
const open = () => ({ allowed: (ip) => ip === '127.0.0.1', ports: [port] });
const at = (path) => `http://127.0.0.1:${port}${path}`;

describe('addresses agents may reach', () => {
  it('only allows public ones', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.3.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', 'nonsense']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('refuses private targets, odd ports, other protocols and logins, however they are written', async () => {
    const before = hits;
    for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/',
      'http://1.1.1.1:5442/', 'file:///etc/passwd', 'ftp://1.1.1.1/', 'http://user:pw@1.1.1.1/', 'nope']) {
      await expect(readPage(url), url).rejects.toMatchObject({ name: 'WebError' });
    }
    // The name resolves to this PC: caught when connecting, not only in the address text.
    await expect(readPage(`http://localhost:${port}/page`, { ports: [port] })).rejects.toThrow('not on the public internet');
    expect(hits).toBe(before);
  });

  it('checks every redirect again', async () => {
    await expect(readPage(at(`/to?${encodeURIComponent('http://192.168.1.1/admin')}`), { ...open(), ports: [port, ''] })).rejects.toThrow('not on the public internet');
    await expect(readPage(at(`/to?${encodeURIComponent('file:///etc/passwd')}`), open())).rejects.toThrow('Only http');
    expect((await readPage(at('/to?/page'), open())).url).toBe(at('/page'));
    let deep = '/page';
    for (let i = 0; i < 6; i++) deep = `/to?${encodeURIComponent(deep)}`;
    await expect(readPage(at(deep), open())).rejects.toThrow('too many times');
  });
});

describe('reading a page', () => {
  it('returns the readable text without scripts, menus or links', async () => {
    const p = await readPage(at('/page'), open());
    expect(p.title).toBe('Prices');
    expect(p.text).toContain('From $500 a month.');
    for (const bad of ['steal', 'Menu', 'x.test']) expect(p.text).not.toContain(bad);
  });
  it('limits size, depth, time and type', async () => {
    expect((await readPage(at('/big'), open())).text.length).toBeLessThanOrEqual(200_000);
    await readPage(at('/deep'), open());
    await expect(readPage(at('/image'), open())).rejects.toThrow('Only web pages');
    await expect(readPage(at('/missing'), open())).rejects.toThrow('404');
    await expect(readPage(at('/hang'), { ...open(), timeoutMs: 200 })).rejects.toThrow('too long');
  });
});

describe('Tavily search', () => {
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
  it('sends the documented request and keeps only usable results', async () => {
    let sent;
    const search = createTavily({ apiKey: 'tvly-secret', fetch: async (url, o) => { sent = { url, ...o, body: JSON.parse(o.body) }; return reply(200, { results: [
      { title: 'A', url: 'https://a.test/x', content: 'c'.repeat(5000), score: 1 }, { title: 'B', url: 'javascript:alert(1)', content: '' }, { title: null, url: 'https://b.test', content: null }] })(); } });
    const found = await search('broker prices');
    expect(sent).toMatchObject({ url: 'https://api.tavily.com/search', method: 'POST', headers: { Authorization: 'Bearer tvly-secret' }, body: { query: 'broker prices', search_depth: 'basic' } });
    expect(found.map((r) => r.url)).toEqual(['https://a.test/x', 'https://b.test/']);
    expect(found[0].snippet).toHaveLength(800);
  });
  it('explains problems without leaking the key, and marks the ones that will not go away', async () => {
    for (const [status, fatal] of [[401, true], [432, true], [433, true], [429, false], [500, false]]) {
      const err = await createTavily({ apiKey: 'tvly-secret', fetch: reply(status, { detail: 'tvly-secret' }) })('q').catch((e) => e);
      expect(err).toMatchObject({ name: 'WebError', fatal });
      expect(err.message).not.toContain('tvly-secret');
    }
    await expect(createTavily({ apiKey: 'k', fetch: reply(200, { nope: 1 }) })('q')).rejects.toThrow('unexpected');
  });
  it('is off without a key', () => {
    expect(createWeb({ TAVILY_API_KEY: ' ' }).search).toBeNull();
    expect(createWeb({ TAVILY_API_KEY: 'k' }).search).toBeTypeOf('function');
  });
});
