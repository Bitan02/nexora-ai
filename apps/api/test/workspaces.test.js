import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let owner, admin, viewer, outsider, ws;

beforeAll(async () => {
  await resetDb();
  owner = await registerUser();
  admin = await registerUser();
  viewer = await registerUser();
  outsider = await registerUser();
  ws = owner.workspaceId;
  await owner.http.post(`/workspaces/${ws}/members`).send({ email: admin.email, role: 'admin' }).expect(201);
  await owner.http.post(`/workspaces/${ws}/members`).send({ email: viewer.email, role: 'viewer' }).expect(201);
});
afterAll(closeAll);

describe('workspaces and roles', () => {
  it('lets a user create additional workspaces and lists them', async () => {
    const res = await owner.http.post('/workspaces').send({ name: 'Second Co' });
    expect(res.status).toBe(201);
    const list = await owner.http.get('/workspaces');
    expect(list.body.data.map((w) => w.name)).toContain('Second Co');
    expect(list.body.data).toHaveLength(2);
    // The outsider sees only their own.
    expect((await outsider.http.get('/workspaces')).body.data).toHaveLength(1);
  });

  it('shows the workspace to new members with their role', async () => {
    const res = await viewer.http.get(`/workspaces/${ws}`);
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('viewer');
  });

  it('enforces RBAC on business management', async () => {
    expect((await viewer.http.post(`/workspaces/${ws}/businesses`).send({ name: 'V', industry: 'x' })).status).toBe(403);
    const b = await createBusiness(admin.http, ws, { name: 'Admin Biz' });
    expect((await viewer.http.get(`/workspaces/${ws}/businesses/${b.id}`)).status).toBe(200);
    expect((await viewer.http.post(`/workspaces/${ws}/businesses/${b.id}/objectives`).send({ title: 'x' })).status).toBe(403);
    expect((await admin.http.delete(`/workspaces/${ws}/businesses/${b.id}`)).status).toBe(403); // owner only
    expect((await owner.http.delete(`/workspaces/${ws}/businesses/${b.id}`)).status).toBe(204);
    expect((await owner.http.get(`/workspaces/${ws}/businesses/${b.id}`)).status).toBe(404);
    // Slug is released after soft delete.
    const again = await createBusiness(owner.http, ws, { name: 'Admin Biz' });
    expect(again.slug).toBe('admin-biz');
  });

  it('prevents privilege escalation and orphaned workspaces', async () => {
    expect((await admin.http.post(`/workspaces/${ws}/members`).send({ email: outsider.email, role: 'admin' })).status).toBe(403);
    expect((await admin.http.patch(`/workspaces/${ws}/members/${viewer.user.id}`).send({ role: 'admin' })).status).toBe(403);
    expect((await admin.http.delete(`/workspaces/${ws}/members/${owner.user.id}`)).status).toBe(403);
    expect((await owner.http.delete(`/workspaces/${ws}/members/${owner.user.id}`)).status).toBe(409); // last owner
    expect((await owner.http.patch(`/workspaces/${ws}/members/${owner.user.id}`).send({ role: 'member' })).status).toBe(409);
  });

  it('lets members leave and removes their access', async () => {
    expect((await viewer.http.delete(`/workspaces/${ws}/members/${viewer.user.id}`)).status).toBe(204);
    expect((await viewer.http.get(`/workspaces/${ws}`)).status).toBe(404);
  });

  it('records audit logs visible to admins only', async () => {
    const res = await owner.http.get(`/workspaces/${ws}/audit-logs?limit=100`);
    expect(res.status).toBe(200);
    const actions = res.body.data.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['member.added', 'business.created', 'business.deleted']));
  });

  it('paginates with cursors', async () => {
    for (let i = 0; i < 3; i++) await createBusiness(owner.http, ws, { name: `Page ${i}` });
    const p1 = await owner.http.get(`/workspaces/${ws}/businesses?limit=2`);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await owner.http.get(`/workspaces/${ws}/businesses?limit=2&cursor=${p1.body.nextCursor}`);
    expect(p2.body.data[0].id).not.toBe(p1.body.data[1].id);
  });

  it('updates a business profile', async () => {
    const b = await createBusiness(owner.http, ws, { name: 'Profiled' });
    const res = await owner.http.patch(`/workspaces/${ws}/businesses/${b.id}`)
      .send({ description: 'New', profile: { currency: 'eur', autonomyLevel: 3, targetMarket: 'SMBs' } });
    expect(res.status).toBe(200);
    expect(res.body.data.profile).toMatchObject({ currency: 'EUR', autonomyLevel: 3, targetMarket: 'SMBs' });
    const bad = await owner.http.patch(`/workspaces/${ws}/businesses/${b.id}`).send({ profile: { autonomyLevel: 9 } });
    expect(bad.status).toBe(400);
  });
});

describe('idempotency', () => {
  it('replays the original response for the same key and body', async () => {
    const send = () => owner.http.post(`/workspaces/${ws}/businesses`).set('Idempotency-Key', 'create-biz-0001')
      .send({ name: 'Idem Biz', industry: 'x' });
    const first = await send();
    const second = await send();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
  });

  it('refuses the same key with a different body', async () => {
    const res = await owner.http.post(`/workspaces/${ws}/businesses`).set('Idempotency-Key', 'create-biz-0001')
      .send({ name: 'Different', industry: 'x' });
    expect(res.status).toBe(409);
  });
});
