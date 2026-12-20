import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { withTenant } from '@nexora/database';
import { resetDb, closeAll, registerUser, createBusiness, appDb } from './helpers.js';

let alice, bob, aBiz1, aBiz2, bBiz, aObj;

beforeAll(async () => {
  await resetDb();
  alice = await registerUser({ name: 'Alice' });
  bob = await registerUser({ name: 'Bob' });
  aBiz1 = await createBusiness(alice.http, alice.workspaceId, { name: 'Alpha Agency', industry: 'Marketing' });
  aBiz2 = await createBusiness(alice.http, alice.workspaceId, { name: 'Alpha Realty', industry: 'Real estate' });
  bBiz = await createBusiness(bob.http, bob.workspaceId, { name: 'Bravo Shop', industry: 'E-commerce' });
  const o = await alice.http.post(`/workspaces/${alice.workspaceId}/businesses/${aBiz1.id}/objectives`)
    .send({ title: 'Launch agency' });
  aObj = o.body.data;
});
afterAll(closeAll);

describe('acceptance 1: multiple businesses per account', () => {
  it('lists every business the user created, each with its own profile', async () => {
    const res = await alice.http.get(`/workspaces/${alice.workspaceId}/businesses`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((b) => b.name).sort()).toEqual(['Alpha Agency', 'Alpha Realty']);
    expect(new Set(res.body.data.map((b) => b.profile.id)).size).toBe(2);
  });
});

describe('acceptance 13: API tenant isolation', () => {
  it('hides another workspace entirely (404, not 403)', async () => {
    const ws = alice.workspaceId;
    for (const url of [`/workspaces/${ws}`, `/workspaces/${ws}/businesses`, `/workspaces/${ws}/members`,
      `/workspaces/${ws}/businesses/${aBiz1.id}`, `/workspaces/${ws}/businesses/${aBiz1.id}/objectives`]) {
      const res = await bob.http.get(url);
      expect(res.status, url).toBe(404);
    }
    expect((await bob.http.patch(`/workspaces/${ws}/businesses/${aBiz1.id}`).send({ name: 'pwned' })).status).toBe(404);
    expect((await bob.http.delete(`/workspaces/${ws}/businesses/${aBiz1.id}`)).status).toBe(404);
  });

  it('cannot reach a foreign business by placing it under its own workspace path', async () => {
    const res = await bob.http.get(`/workspaces/${bob.workspaceId}/businesses/${aBiz1.id}`);
    expect(res.status).toBe(404);
    const post = await bob.http.post(`/workspaces/${bob.workspaceId}/businesses/${aBiz1.id}/objectives`).send({ title: 'x' });
    expect(post.status).toBe(404);
  });

  it('ignores tenant ids smuggled in the request body', async () => {
    const res = await bob.http.post(`/workspaces/${bob.workspaceId}/businesses`)
      .send({ name: 'Sneaky', industry: 'x', workspaceId: alice.workspaceId });
    expect(res.status).toBe(201);
    expect(res.body.data.workspaceId).toBe(bob.workspaceId);
  });

  it('keeps business data separate within one workspace', async () => {
    const other = await alice.http.get(`/workspaces/${alice.workspaceId}/businesses/${aBiz2.id}/objectives`);
    expect(other.body.data).toHaveLength(0);
    // Patching business 1's objective through business 2's path must not work.
    const res = await alice.http.patch(`/workspaces/${alice.workspaceId}/businesses/${aBiz2.id}/objectives/${aObj.id}`)
      .send({ title: 'moved' });
    expect(res.status).toBe(404);
  });

  it('rejects malformed ids with 404', async () => {
    expect((await alice.http.get('/workspaces/not-a-uuid/businesses')).status).toBe(404);
    expect((await alice.http.get(`/workspaces/${alice.workspaceId}/businesses/123`)).status).toBe(404);
  });
});

describe('database Row-Level Security (as nexora_app)', () => {
  it('returns nothing when no tenant context is set', async () => {
    expect(await appDb.business.count()).toBe(0);
    expect(await appDb.workspace.count()).toBe(0);
    expect(await appDb.businessObjective.count()).toBe(0);
  });

  it('scopes reads to the workspace, and to the business when set', async () => {
    const inA = await withTenant({ workspaceId: alice.workspaceId }, (tx) => tx.business.findMany(), { prisma: appDb });
    expect(inA.map((b) => b.id).sort()).toEqual([aBiz1.id, aBiz2.id].sort());
    const one = await withTenant({ workspaceId: alice.workspaceId, businessId: aBiz2.id },
      (tx) => tx.business.findMany(), { prisma: appDb });
    expect(one.map((b) => b.id)).toEqual([aBiz2.id]);
    // Acceptance 2 at the DB layer: business 2's context cannot see business 1's objectives.
    const objs = await withTenant({ workspaceId: alice.workspaceId, businessId: aBiz2.id },
      (tx) => tx.businessObjective.findMany(), { prisma: appDb });
    expect(objs).toHaveLength(0);
  });

  it('blocks writes into another workspace (WITH CHECK)', async () => {
    await expect(withTenant({ workspaceId: bob.workspaceId }, (tx) =>
      tx.businessObjective.create({ data: { workspaceId: alice.workspaceId, businessId: aBiz1.id, title: 'x' } }),
      { prisma: appDb })).rejects.toThrow();
  });

  it('cannot update or delete rows of another workspace', async () => {
    const r = await withTenant({ workspaceId: bob.workspaceId }, (tx) =>
      tx.business.updateMany({ where: { id: aBiz1.id }, data: { name: 'pwned' } }), { prisma: appDb });
    expect(r.count).toBe(0);
  });

  it('rejects a child row pointing at a business in a different workspace (composite FK)', async () => {
    await expect(withTenant({ workspaceId: bob.workspaceId }, (tx) =>
      tx.businessObjective.create({ data: { workspaceId: bob.workspaceId, businessId: aBiz1.id, title: 'x' } }),
      { prisma: appDb })).rejects.toThrow();
  });

  it('does not leak tenant context across pooled connections', async () => {
    await withTenant({ workspaceId: alice.workspaceId }, (tx) => tx.business.count(), { prisma: appDb });
    const counts = await Promise.all(Array.from({ length: 10 }, () => appDb.business.count()));
    expect(counts.every((c) => c === 0)).toBe(true);
  });

  it('does not let the user-membership policy widen tenant-scoped queries (regression)', async () => {
    const extra = await alice.http.post('/workspaces').send({ name: 'Alice Two' });
    expect(extra.status).toBe(201);
    const members = await withTenant({ workspaceId: alice.workspaceId, userId: alice.user.id },
      (tx) => tx.workspaceMember.findMany(), { prisma: appDb });
    expect(members.every((m) => m.workspaceId === alice.workspaceId)).toBe(true);
    const workspaces = await withTenant({ workspaceId: alice.workspaceId, userId: alice.user.id },
      (tx) => tx.workspace.findMany(), { prisma: appDb });
    expect(workspaces.map((w) => w.id)).toEqual([alice.workspaceId]);
  });

  it('keeps audit logs append-only for the app role', async () => {
    await expect(withTenant({ workspaceId: alice.workspaceId }, (tx) =>
      tx.auditLog.updateMany({ data: { action: 'tampered' } }), { prisma: appDb })).rejects.toThrow(/permission denied/);
    await expect(withTenant({ workspaceId: alice.workspaceId }, (tx) =>
      tx.auditLog.deleteMany({}), { prisma: appDb })).rejects.toThrow(/permission denied/);
  });
});
