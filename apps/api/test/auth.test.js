import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app, resetDb, closeAll, registerUser, client, ownerDb } from './helpers.js';

beforeAll(resetDb);
afterAll(closeAll);

const post = (url) => request(app).post(`/api/v1${url}`).set('X-Requested-With', 'nexora');

describe('auth', () => {
  it('registers a user with a personal workspace and never returns the password hash', async () => {
    const res = await post('/auth/register').send({ email: 'Alice@Example.test', name: 'Alice', password: 'a-long-test-password' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('alice@example.test');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/nexora_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const stored = await ownerDb.user.findUnique({ where: { email: 'alice@example.test' } });
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    const session = await ownerDb.session.findFirst({ where: { userId: stored.id } });
    expect(session.tokenHash).not.toBe(res.body.data.token); // only the hash is stored
  });

  it('rejects duplicate emails case-insensitively', async () => {
    const res = await post('/auth/register').send({ email: 'ALICE@example.test', name: 'A2', password: 'a-long-test-password' });
    expect(res.status).toBe(409);
  });

  it('validates input', async () => {
    const res = await post('/auth/register').send({ email: 'not-an-email', name: '', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(res.body.error.details.map((d) => d.path).sort()).toEqual(['email', 'name', 'password']);
  });

  it('requires the CSRF header on state-changing cookie/anonymous requests', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.test', password: 'x' });
    expect(res.status).toBe(403);
  });

  it('logs in with a cookie session, serves /me, and logs out', async () => {
    const agent = request.agent(app);
    const bad = await agent.post('/api/v1/auth/login').set('X-Requested-With', 'nexora')
      .send({ email: 'alice@example.test', password: 'wrong-password' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.message).toBe('Invalid email or password');

    const ok = await agent.post('/api/v1/auth/login').set('X-Requested-With', 'nexora')
      .send({ email: 'alice@example.test', password: 'a-long-test-password' });
    expect(ok.status).toBe(200);

    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('alice@example.test');
    expect(me.body.data.memberships).toHaveLength(1);
    expect(me.body.data.memberships[0].role).toBe('owner');

    // Cookie-authenticated write without the CSRF header is refused.
    expect((await agent.post('/api/v1/auth/logout')).status).toBe(403);
    expect((await agent.post('/api/v1/auth/logout').set('X-Requested-With', 'nexora')).status).toBe(204);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('rejects revoked and expired bearer tokens', async () => {
    const u = await registerUser();
    expect((await u.http.get('/auth/me')).status).toBe(200);
    await ownerDb.session.updateMany({ where: { userId: u.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await u.http.get('/auth/me')).status).toBe(401);
    expect((await client('garbage-token').get('/auth/me')).status).toBe(401);
  });

  it('records audit entries for login failures', async () => {
    const rows = await ownerDb.auditLog.findMany({ where: { action: 'auth.login_failed' } });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('wrong-password');
  });
});
