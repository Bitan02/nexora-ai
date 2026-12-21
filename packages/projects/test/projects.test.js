import { describe, it, expect, vi } from 'vitest';
import { parseReply } from '../src/reply.js';
import { applyChanges, checkFiles, checkSite, cleanFiles, createGitHub, filesHash, githubFromEnv, previewPage, resolveLink, SandboxUnavailable, siteClaims, slug } from '../src/index.js';

const f = (path, content = 'x') => ({ path, content });
const page = (body, head = '<title>T</title>') => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

describe('files', () => {
  it('refuses paths that leave the project, hide or break on Windows', () => {
    for (const p of ['../a.js', 'a/../../b.js', '/etc/x.txt', 'C:/x.js', 'a\\b.js', '.env', '.github/workflows/x.xml', 'a/.git/x.txt', 'run.sh', 'x.exe', 'noending', 'con.js', 'a/NUL.txt', 'a//b.js', 'a b.js', 'x.js\n', 'a/b/c/d/e/f/g.js'])
      expect(() => cleanFiles([f(p)]), p).toThrow(/file name/);
    expect(() => cleanFiles([f('A.js'), f('a.js')])).toThrow(/twice/);
    expect(() => cleanFiles([f('a.js/b.js'), f('a.js')])).toThrow(/file and a folder/);
    expect(cleanFiles([f('src/b.js', 'a\r\nb'), f('index.html')])).toEqual([f('index.html'), f('src/b.js', 'a\nb')]);
  });
  it('refuses secrets, binary content and too much', () => {
    for (const s of [`-----BEGIN RSA ${'PRIVATE KEY'}-----`, `AKIA${'A'.repeat(16)}`, `ghp_${'a1'.repeat(18)}`, `const k = "sk-ant-${'x'.repeat(30)}"`, `gsk_${'b'.repeat(40)}`])
      expect(() => cleanFiles([f('a.js', s)]), s).toThrow(/secrets/);
    expect(() => cleanFiles([f('a.js', 'a\u0000b')])).toThrow(/plain text/);
    expect(() => cleanFiles(Array.from({ length: 4 }, (_, i) => f(`a${i}.txt`, 'x'.repeat(150_000))))).toThrow(/in total/);
    expect(() => cleanFiles([])).toThrow();
  });
  it('applies changes and hashes the same files the same way', () => {
    const next = applyChanges([f('a.js', '1'), f('b.js', '2')], [f('a.js', '3'), f('c.js', '4')], ['b.js']);
    expect(next).toEqual([f('a.js', '3'), f('c.js', '4')]);
    expect(filesHash(cleanFiles([...next].reverse()))).toBe(filesHash(cleanFiles(next)));
    expect(slug('  Crème & Co. — Site! ')).toBe('creme-co-site');
  });
});

describe('replies of the AI', () => {
  it('reads files exactly, with quotes, fences and forgotten markers', () => {
    const r = parseReply('Sure!\n**SUMMARY:** Done\n=== FILE: a.js ===\n```js\nconst a = "x\\n";\n```\n=== END FILE ===\n=== FILE: b.md ===\n# B\n=== FILE: c.md ===\n\n```\ncode\n```\nend\n\n=== END FILE ===\n=== REMOVE: old.js ===');
    expect(r).toEqual({ summary: 'Done', cut: null, remove: ['old.js'], files: [f('a.js', 'const a = "x\\n";\n'), f('b.md', '# B\n'), f('c.md', '\n```\ncode\n```\nend\n')] });
    expect(parseReply('SUMMARY: x\n=== FILE: a.js ===\nconst')).toMatchObject({ files: [], cut: 'a.js' });
    expect(parseReply('{"files":[]}')).toMatchObject({ files: [], cut: null });
  });
});

describe('websites', () => {
  it('finds broken links, missing titles and outside resources', () => {
    const r = checkSite([f('index.html', page('<a href="about.html">x</a><a href="contact/">y</a><img src="logo.svg"><a href="#top">z</a><a href="mailto:a@b.co">m</a><script src="https://cdn.example/x.js"></script><form></form>')), f('contact/index.html', page('<a href="../index.html">b</a><a href="/">home</a>', ''))]);
    expect(r.problems).toEqual(['index.html: "about.html" does not exist', 'index.html: "logo.svg" does not exist', 'index.html: the picture "logo.svg" has no alt text', 'contact/index.html: the page has no title']);
    expect(r.notes.join()).toMatch(/cdn\.example.*form/s);
    expect(checkSite([f('a.html', page(''))]).problems[0]).toMatch(/no index/);
  });
  it('resolves links only inside the project', () => {
    expect(resolveLink('contact/index.html', '../about.html?x#y')).toBe('about.html');
    expect(resolveLink('index.html', 'https://evil.example')).toBe(null);
    expect(resolveLink('index.html', '//evil.example/a')).toBe(null);
  });
  it('marks invented claims a visitor would read, not numbers in code', () => {
    const files = [f('index.html', page('<p>From $385. Loved by thousands.</p><a href="tel:+1 555 010 9999">Call</a><style>p{margin:77px}</style><script>const a=88</script>', '<title>T</title><meta name="description" content="Since 1987">')), f('styles.css', 'a{top:99px}')];
    expect(siteClaims(files, new Set(['385'])).sort()).toEqual(['15550109999', '1987', 'thousands']);
  });
  it('builds a closed preview', () => {
    const files = [f('index.html', page('<img src="a.svg" alt=""><script src="app.js"></script><p>5 &lt; 6 ü</p>', '<title>T</title><link rel="stylesheet" href="styles.css">')), f('styles.css', 'p{color:red}'), f('app.js', 'let s = "</script><b>"; if (1 < 2 && s) {}'), f('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')];
    const html = previewPage(files, 'index.html');
    // The policy stands before anything written by the AI.
    expect(html).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
    expect(html).toContain('<style>p{color:red}</style>');
    expect(html).toContain('let s = "<\\/script><b>"; if (1 < 2 && s) {}');
    expect(html).toContain('data:image/svg+xml;base64,');
    expect(html).toContain('5 &lt; 6 ü');
    expect(previewPage(files, 'app.js')).toBe(null);
    expect(previewPage(files, 'nope.html')).toBe(null);
  });
  it('says when code could not be checked, and never calls that a pass', async () => {
    const sandbox = async () => { throw new SandboxUnavailable('Docker is not running'); };
    const r = await checkFiles({ kind: 'website', files: [f('index.html', page('<script>1</script>'))], sandbox });
    expect(r).toMatchObject({ status: 'unavailable', notes: ['Docker is not running'] });
    expect(await checkFiles({ kind: 'tool', files: [f('index.js')], sandbox: async () => ({ ok: true, output: '' }) })).toMatchObject({ status: 'failed' });
    const seen = vi.fn(async () => ({ ok: true, output: '' }));
    expect((await checkFiles({ kind: 'website', files: [f('index.html', page('<script>let a</script><script type="application/ld+json">{}</script>'))], sandbox: seen })).status).toBe('passed');
    expect(seen.mock.calls[0][0].files).toEqual([f('index-inline-1.js', 'let a')]);
  });
});

/** Behaves like the few GitHub addresses that are used. */
export function fakeGitHub({ branches = {}, pulls = [], fail } = {}) {
  const calls = [];
  const fetch = async (url, o) => {
    const { pathname, searchParams } = new URL(url);
    const p = decodeURIComponent(pathname).replace('/repos/o/site', '');
    const body = o.body && JSON.parse(o.body);
    calls.push({ method: o.method, p, body, host: new URL(url).host });
    const status = fail?.(o.method, p);
    const send = (s, data) => new Response(JSON.stringify(data), { status: s });
    if (status) return send(status, { message: 'token abc' });
    if (p === '') return send(200, { default_branch: 'main' });
    if (o.method === 'GET' && p.startsWith('/git/ref/heads/')) { const b = p.slice(15); return b === 'main' ? send(200, { object: { sha: 'head' } }) : branches[b] ? send(200, { object: { sha: branches[b] } }) : send(404, {}); }
    if (o.method === 'GET' && p === '/git/commits/head') return send(200, { tree: { sha: 'tree0' } });
    if (p === '/git/trees') return send(201, { sha: 'tree1' });
    if (p === '/git/commits') return send(201, { sha: 'commit1' });
    if (p === '/git/refs') { branches[body.ref.slice(11)] = body.sha; return send(201, {}); }
    if (p === '/pulls' && o.method === 'GET') return send(200, pulls.filter((x) => `o:${x.head}` === searchParams.get('head')));
    if (p === '/pulls') { const pr = { html_url: `https://github.com/o/site/pull/${pulls.length + 1}`, head: body.head }; pulls.push(pr); return send(201, pr); }
    throw new Error(`unexpected ${o.method} ${p}`);
  };
  return { fetch, calls, branches, pulls };
}

describe('GitHub', () => {
  const request = { repo: 'o/site', branch: 'nexora/x-v1-1234', folder: 'web', files: [f('index.html', 'hi')], title: 'T', body: 'B' };
  it('adds a branch and a pull request and never touches the main branch', async () => {
    const gh = fakeGitHub();
    const open = createGitHub({ token: 't', fetch: gh.fetch });
    expect(await open(request)).toBe('https://github.com/o/site/pull/1');
    expect(gh.calls.find((c) => c.p === '/git/trees').body).toEqual({ base_tree: 'tree0', tree: [{ path: 'web/index.html', mode: '100644', type: 'blob', content: 'hi' }] });
    expect(Object.keys(gh.branches)).toEqual(['nexora/x-v1-1234']);
    expect(gh.calls.every((c) => ['GET', 'POST'].includes(c.method) && c.host === 'api.github.com')).toBe(true);
    expect(await open(request)).toBe('https://github.com/o/site/pull/1'); // a repeat finds the same one
    expect(gh.pulls).toHaveLength(1);
  });
  it('explains problems without repeating what GitHub said', async () => {
    await expect(createGitHub({ token: 't', fetch: fakeGitHub({ fail: () => 401 }).fetch })(request)).rejects.toMatchObject({ message: expect.stringContaining('refused the token'), retry: false });
    await expect(createGitHub({ token: 't', fetch: fakeGitHub({ fail: () => 502 }).fetch })(request)).rejects.toMatchObject({ retry: true });
  });
  it('is off without a token, without repositories and in production', () => {
    expect(githubFromEnv({ GITHUB_TOKEN: 't', GITHUB_REPOS: 'o/a, bad, x/.., o/b' }).repos).toEqual(['o/a', 'o/b']);
    for (const env of [{}, { GITHUB_TOKEN: 't' }, { GITHUB_REPOS: 'o/a' }, { GITHUB_TOKEN: 't', GITHUB_REPOS: 'o/a', NODE_ENV: 'production' }]) expect(githubFromEnv(env).token).toBe(null);
  });
});
