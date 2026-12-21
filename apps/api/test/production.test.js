import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deleteExpired } from '@nexora/database';
import { getConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { appDb, app, client, closeAll, config, events, fakeEmbedder, google, llmProviders, ownerDb, redis, registerUser, resetDb, vault } from './helpers.js';

beforeAll(resetDb);
afterAll(closeAll);

const build = (settings = {}, o = {}) => createApp({ prisma: appDb, redis, config: { ...config, ...settings }, llmProviders, events, webSearch: false, embedder: fakeEmbedder, vault, google, ...o });
const on = (a, url, body) => request(a).post(`/api/v1${url}`).set('X-Requested-With', 'nexora').send(body);
const person = (email) => ({ email, name: 'P', password: 'a-long-test-password' });

describe('settings for production', () => {
  const good = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://nexora_app:abcdefghijklmnopqrst@db:5432/nexora', REDIS_URL: 'redis://redis:6379',
    WEB_ORIGIN: 'https://example.test', TRUST_PROXY: '1', NEXORA_MASTER_KEY: Buffer.alloc(32, 1).toString('base64') };
  it('starts with safe settings and then needs invitations', () => {
    expect(getConfig(good)).toMatchObject({ REGISTRATION: 'invite', TRUST_PROXY: 1 });
    expect(getConfig({ ...good, NODE_ENV: 'development' }).REGISTRATION).toBe('open');
  });
  it.each([
    ['DATABASE_URL', 'postgresql://nexora_app:nexora_app_dev@db:5432/nexora'], ['DATABASE_URL', 'postgresql://nexora_app:short@db:5432/nexora'],
    ['WEB_ORIGIN', 'http://example.test'], ['TRUST_PROXY', undefined], ['NEXORA_MASTER_KEY', ''],
  ])('refuses an unsafe %s without showing it', (key, value) => {
    let message = '';
    try { getConfig({ ...good, [key]: value }); } catch (e) { message = e.message; }
    expect(message).toContain(key);
    expect(message).not.toMatch(/nexora_app_dev|:short@/);
  });
});

describe('registration by invitation only', () => {
  it('lets in only the invited address with a valid link', async () => {
    const closed = build({ REGISTRATION: 'invite' });
    expect((await request(closed).get('/api/v1/auth/options')).body.data).toEqual({ registration: 'invite' });
    const owner = await registerUser();
    const { body: { data } } = await owner.http.post(`/workspaces/${owner.workspaceId}/invitations`).send({ email: 'guest@example.test' });
    await on(closed, '/auth/register', person('guest@example.test')).expect(403);
    await on(closed, '/auth/register', { ...person('guest@example.test'), invitation: 'nonsense' }).expect(403);
    await on(closed, '/auth/register', { ...person('other@example.test'), invitation: data.token }).expect(403);
    await on(closed, '/auth/register', { ...person('Guest@example.test'), invitation: data.token }).expect(201);
    const guest = await on(closed, '/auth/login', { email: 'guest@example.test', password: 'a-long-test-password' }).expect(200);
    await client(guest.body.data.token).post('/invitations/accept').send({ token: data.token }).expect(200);
  });

  it('creates the first account from the terminal, without leaving a session', async () => {
    const run = (input) => spawnSync(process.execPath, [fileURLToPath(new URL('../src/create-account.js', import.meta.url))], { input, encoding: 'utf8', env: process.env });
    const ok = run('First@example.test\nFirst\na-long-test-password\n');
    expect(ok.stderr).toBe('');
    expect(ok.stdout).toContain('Created first@example.test');
    expect(ok.stdout).not.toContain('a-long-test-password');
    const user = await ownerDb.user.findUnique({ where: { email: 'first@example.test' } });
    expect(await ownerDb.session.count({ where: { userId: user.id } })).toBe(0);
    await on(app, '/auth/login', { email: 'first@example.test', password: 'a-long-test-password' }).expect(200);
    expect(run('first@example.test\nFirst\na-long-test-password\n').status).toBe(1);
    expect(run('x\n\nshort\n').stderr).toBe('Not valid: email, name, password\n');
  });
});

describe('limits', () => {
  it('stops guessing one password from many places', async () => {
    const strict = build({ RATE_LIMIT_LOGIN_PER_EMAIL: 3, TRUST_PROXY: 1 });
    const guess = (email, ip) => on(strict, '/auth/login', { email, password: 'wrong' }).set('X-Forwarded-For', ip);
    for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) await guess('victim@example.test', ip).expect(401);
    await guess('VICTIM@example.test ', '4.4.4.4').expect(429);
    await guess('someone@example.test', '4.4.4.4').expect(401);
    expect((await redis.keys('rl:login:*')).join()).not.toContain('victim');
  });

  it('keeps counting while Redis is down', async () => {
    const broken = { incr: async () => { throw new Error('down'); }, exists: async () => { throw new Error('down'); }, publish: async () => {} };
    const alone = build({ RATE_LIMIT_AUTH_PER_MIN: 2 }, { redis: broken });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await on(alone, '/auth/login', { email: `a${i}@example.test`, password: 'x' })).status);
    expect(statuses.slice(0, 2)).toEqual([401, 401]);
    expect(statuses).toContain(429);
  });
});

describe('small leaks', () => {
  it('answers broken requests with 400, not 500', async () => {
    await (await registerUser()).http.get('/workspaces/%').expect(400);
    await request(app).post('/api/v1/auth/login').set('X-Requested-With', 'nexora').set('Content-Type', 'application/json; charset=nonsense').send('{}').expect(415);
  });

  it('removes what expired long ago and keeps the rest', async () => {
    const { user } = await registerUser();
    const at = (days) => new Date(Date.now() + days * 86_400_000);
    const make = (h, data) => ownerDb.session.create({ data: { userId: user.id, tokenHash: h, ...data } });
    await make('old', { expiresAt: at(-8) }); await make('ended', { expiresAt: at(5), revokedAt: at(-8) });
    await make('recent', { expiresAt: at(-1) });
    await ownerDb.idempotencyKey.create({ data: { userId: user.id, key: 'old-key-1', route: 'r', requestHash: 'h', expiresAt: at(-8) } });
    expect(await deleteExpired(appDb)).toEqual({ sessions: 2, keys: 1 });
    expect(await ownerDb.session.count({ where: { userId: user.id } })).toBe(2);
  });
});
