import { describe, it, expect } from 'vitest';
import { ServiceError, buildEmail, createGoogle, createHubSpot, googleFromEnv } from '../src/index.js';

const app = { clientId: 'client', clientSecret: 'hidden' };
const mail = { from: 'me@x.test', to: 'you@y.test', subject: 'Hello', body: 'Hi\nthere' };
const idToken = (claims) => `a.${Buffer.from(JSON.stringify({ aud: 'client', email: 'Me@X.test', email_verified: true, ...claims })).toString('base64url')}.c`;
const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });

describe('emails', () => {
  it('writes a plain message that keeps any language', () => {
    const [head, body] = buildEmail({ ...mail, subject: 'Grüße für dich', body: `Zeile 1\n${'ü'.repeat(100)}` }).split('\r\n\r\n');
    expect(head).toContain('To: you@y.test\r\n');
    expect(Buffer.from(/=\?UTF-8\?B\?(.*?)\?=/.exec(head)[1], 'base64').toString()).toBe('Grüße für dich');
    expect(Buffer.from(body, 'base64').toString()).toBe(`Zeile 1\r\n${'ü'.repeat(100)}`);
  });
  it('refuses hidden recipients and extra headers', () => {
    for (const bad of [{ subject: 'x\r\nBcc: all@z.test' }, { to: 'a@b.test\nBcc: c@d.test' }, { to: 'a@b.test, c@d.test' }, { from: 'x <a@b.test>' }]) expect(() => buildEmail({ ...mail, ...bad })).toThrow(ServiceError);
  });
});

describe('Google', () => {
  it('asks only for sending and for a lasting permission', () => {
    const u = new URL(createGoogle(app).authUrl({ redirectUri: 'http://localhost:3000/cb', state: 's' }));
    expect(u.origin).toBe('https://accounts.google.com');
    expect(u.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.send');
    expect([u.searchParams.get('access_type'), u.searchParams.get('state')]).toEqual(['offline', 's']);
    expect(u.href).not.toContain('hidden');
    expect(googleFromEnv({ GOOGLE_CLIENT_ID: 'x' })).toBe(null);
  });
  it('connects only with the permission, a lasting token and a proven address', async () => {
    const good = { scope: 'openid email https://www.googleapis.com/auth/gmail.send', refresh_token: 'r', id_token: idToken() };
    const connect = (o) => createGoogle(app, { fetch: answer(200, { ...good, ...o }) }).connect({ code: 'c', redirectUri: 'u' });
    expect(await connect()).toMatchObject({ account: 'me@x.test', secret: { refreshToken: 'r' } });
    await expect(connect({ scope: 'openid email' })).rejects.toMatchObject({ code: 'missing_scope' });
    await expect(connect({ refresh_token: undefined })).rejects.toThrow(/lasting/);
    await expect(connect({ id_token: idToken({ aud: 'someone else' }) })).rejects.toThrow(/which account/);
    await expect(connect({ id_token: idToken({ email_verified: false }) })).rejects.toThrow(/which account/);
  });
  it('knows when an email may have been sent, and when it surely was not', async () => {
    const send = (fetch) => createGoogle(app, { fetch }).send('t', mail);
    expect(await send(answer(200, { id: 'm1' }))).toBe('m1');
    await expect(send(answer(503, {}))).rejects.toMatchObject({ uncertain: true, retry: false });
    await expect(send(async () => { throw new TypeError('cut'); })).rejects.toMatchObject({ uncertain: true, retry: false });
    await expect(send(answer(429, {}))).rejects.toMatchObject({ uncertain: false, retry: true });
    await expect(send(answer(400, { error: { message: 'private detail' } }))).rejects.toMatchObject({ message: 'Gmail refused this email', uncertain: false, retry: false });
  });
  it('asks to connect again when the permission ended', async () => {
    await expect(createGoogle(app, { fetch: answer(400, { error: 'invalid_grant' }) }).accessToken({ refreshToken: 'r' })).rejects.toMatchObject({ auth: true, retry: false });
    await expect(createGoogle(app, { fetch: answer(500, {}) }).accessToken({ refreshToken: 'r' })).rejects.toMatchObject({ auth: false, retry: true });
  });
});

describe('HubSpot', () => {
  it('reads all pages up to a limit', async () => {
    const seen = [];
    const fetch = async (url, o) => {
      expect(o.headers.Authorization).toBe('Bearer key');
      const after = new URL(url).searchParams.get('after'); seen.push(after);
      return Response.json({ results: [{ id: after ?? '1', properties: { email: 'a@b.test', firstname: null } }], paging: after === '3' ? undefined : { next: { after: after ? '3' : '2' } } });
    };
    const hs = createHubSpot({ token: 'key' }, { fetch });
    expect(await hs.contacts(100)).toMatchObject({ more: false, contacts: [{ hubspotId: '1', firstname: '' }, { hubspotId: '2' }, { hubspotId: '3' }] });
    expect(seen).toEqual([null, '2', '3']);
    expect(await hs.contacts(2)).toMatchObject({ more: true, contacts: [{}, {}] });
  });
  it('updates by address, adds when missing, and never empties a field', async () => {
    const calls = []; let exists = false;
    const fetch = async (url, o) => {
      calls.push([o.method, new URL(url).pathname, JSON.parse(o.body).properties]);
      if (o.method === 'PATCH') return Response.json({ id: '9' }, { status: exists ? 200 : 404 });
      return Response.json({ id: '9' }, { status: 201 });
    };
    const hs = createHubSpot({ token: 'key' }, { fetch });
    const contact = { email: 'a+b@c.test', firstname: 'Ann', lastname: '', company: '', phone: '' };
    expect(await hs.save(contact)).toBe('9');
    exists = true;
    await hs.save(contact);
    expect(calls).toEqual([
      ['PATCH', '/crm/v3/objects/contacts/a%2Bb%40c.test', { firstname: 'Ann' }], ['POST', '/crm/v3/objects/contacts', { firstname: 'Ann', email: 'a+b@c.test' }],
      ['PATCH', '/crm/v3/objects/contacts/a%2Bb%40c.test', { firstname: 'Ann' }]]);
  });
  it('explains a refused key without repeating what HubSpot said', async () => {
    await expect(createHubSpot({ token: 'key' }, { fetch: answer(401, { message: 'key pat-123' }) }).check()).rejects.toMatchObject({ auth: true, message: expect.not.stringContaining('pat-123') });
  });
});
