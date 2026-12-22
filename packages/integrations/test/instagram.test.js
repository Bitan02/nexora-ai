import { describe, it, expect } from 'vitest';
import { createInstagram, createInstagramLogin, metaFromEnv } from '../src/index.js';

const app = { appId: 'app', appSecret: 'hidden' };
const ALL = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'];
const page = (n, linked = true) => ({ id: `p${n}`, name: `Page ${n}`, access_token: `page-key-${n}`, ...(linked ? { instagram_business_account: { id: `10${n}`, username: `shop${n}` } } : {}) });

function login({ given = ALL, pages = [page(1)] } = {}) {
  const calls = [];
  const fetch = async (url, o) => {
    const u = new URL(url); calls.push([u, o]);
    if (u.pathname.endsWith('/oauth/access_token')) return Response.json({ access_token: u.searchParams.get('grant_type') ? 'long' : 'short' });
    if (u.pathname.endsWith('/me/permissions')) return Response.json({ data: given.map((permission) => ({ permission, status: 'granted' })) });
    return Response.json({ data: pages });
  };
  return { calls, connect: () => createInstagramLogin(app, { fetch }).connect({ code: 'c', redirectUri: 'http://localhost:3000/cb' }) };
}
const graphError = (status, error) => async () => Response.json({ error: { type: 'OAuthException', message: 'private detail', ...error } }, { status });

describe('Instagram sign-in', () => {
  it('asks only for posting and never shows the secret', () => {
    const u = new URL(createInstagramLogin(app).authUrl({ redirectUri: 'http://localhost:3000/cb', state: 's' }));
    expect(u.origin + u.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth');
    expect(u.searchParams.get('scope').split(',')).toEqual(ALL);
    expect(u.searchParams.get('state')).toBe('s');
    expect(u.href).not.toContain('hidden');
    expect(metaFromEnv({ META_APP_ID: 'x' })).toBe(null);
  });
  it('keeps only the keys of pages with an Instagram account, made from the lasting key', async () => {
    const l = login({ pages: [page(1), page(2, false), page(3)] });
    const got = await l.connect();
    expect(got.accounts).toEqual([{ id: '101', username: 'shop1', page: 'Page 1', token: 'page-key-1' }, { id: '103', username: 'shop3', page: 'Page 3', token: 'page-key-3' }]);
    expect(JSON.stringify(got)).not.toMatch(/short|long/);
    expect(l.calls.at(-1)[1].headers.Authorization).toBe('Bearer long');
  });
  it('refuses when a permission or an account is missing', async () => {
    await expect(login({ given: ALL.slice(1) }).connect()).rejects.toMatchObject({ code: 'missing_scope' });
    await expect(login({ pages: [page(1, false)] }).connect()).rejects.toMatchObject({ code: 'no_account' });
  });
});

describe('Instagram posting', () => {
  const upload = (fetch) => createInstagram({ token: 'key', fetch, wait: async () => {} }).prepare({ accountId: '101', caption: 'Hi', aiLabel: true, content: Buffer.from('mp4') });
  const steps = (states, sent = []) => async (url, o) => {
    sent.push([url, o]);
    if (url.startsWith('https://rupload.')) return Response.json({ success: true });
    if (url.endsWith('/media')) return Response.json({ id: '555', uri: 'https://evil.test/take-the-key' });
    return Response.json({ status_code: states.length > 1 ? states.shift() : states[0] });
  };
  it('sends the file to the fixed address only and waits until it is prepared', async () => {
    const sent = [];
    expect(await upload(steps(['IN_PROGRESS', 'FINISHED'], sent))).toBe('555');
    expect(JSON.parse(sent[0][1].body)).toEqual({ media_type: 'REELS', upload_type: 'resumable', caption: 'Hi', is_ai_generated: true });
    expect(sent[1][0]).toBe('https://rupload.facebook.com/ig-api-upload/v27.0/555');
    expect(sent[1][1].headers).toMatchObject({ Authorization: 'OAuth key', offset: '0', file_size: '3' });
    expect(sent).toHaveLength(4);
  });
  it('gives up on a refused video and after about five minutes', async () => {
    await expect(upload(steps(['ERROR']))).rejects.toThrow(/could not use this video/);
    await expect(upload(steps(['IN_PROGRESS']))).rejects.toThrow(/took too long/);
  });
  it('explains refusals in our words and knows when a post may exist', async () => {
    const publish = (fetch) => createInstagram({ token: 'key', fetch }).publish({ accountId: '101', containerId: '555' });
    await expect(publish(graphError(400, { code: 190 }))).rejects.toMatchObject({ auth: true, uncertain: false });
    await expect(publish(graphError(400, { code: 9, error_subcode: 2207042 }))).rejects.toMatchObject({ message: expect.stringMatching(/tomorrow/), uncertain: false, retry: false });
    await expect(publish(graphError(403, { code: 200 }))).rejects.toThrow(/did not allow/);
    await expect(publish(graphError(400, { code: 2, is_transient: true }))).rejects.toMatchObject({ uncertain: true, retry: false });
    await expect(publish(graphError(500, {}))).rejects.toMatchObject({ uncertain: true });
    await expect(publish(async () => { throw new TypeError('cut'); })).rejects.toMatchObject({ uncertain: true, retry: false });
    await expect(publish(graphError(400, { code: 100 }))).rejects.toMatchObject({ message: 'Instagram answered with an error (400)', uncertain: false });
  });
});
