import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { withTenant } from '@nexora/database';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, bob, a1, a2, base;
beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser();
  a1 = await createBusiness(alice.http, alice.workspaceId, { name: 'A1' });
  a2 = await createBusiness(alice.http, alice.workspaceId, { name: 'A2' });
  base = (b) => `/workspaces/${alice.workspaceId}/businesses/${b.id}/plans`;
});
afterAll(closeAll);

describe('business plans', () => {
  let id;
  it('saves, lists without content, and reads a plan', async () => {
    const res = await alice.http.post(base(a1)).send({ title: '30 day plan', content: '# Week 1', source: 'claude' });
    expect(res.status).toBe(201);
    id = res.body.data.id;
    const list = await alice.http.get(base(a1));
    expect(list.body.data).toEqual([expect.objectContaining({ id, title: '30 day plan', source: 'claude' })]);
    expect(list.body.data[0].content).toBeUndefined();
    expect((await alice.http.get(`${base(a1)}/${id}`)).body.data.content).toBe('# Week 1');
    expect(await ownerDb.auditLog.count({ where: { action: 'plan.created', targetId: id } })).toBe(1);
  });

  it('keeps plans inside their business and workspace', async () => {
    expect((await alice.http.get(base(a2))).body.data).toEqual([]);
    expect((await alice.http.get(`${base(a2)}/${id}`)).status).toBe(404);
    expect((await alice.http.delete(`${base(a2)}/${id}`)).status).toBe(404);
    expect((await bob.http.get(`${base(a1)}/${id}`)).status).toBe(404);
    const seen = await withTenant({ workspaceId: bob.workspaceId }, (tx) => tx.businessPlan.count(), { prisma: appDb });
    expect(seen).toBe(0);
  });

  it('enforces roles and validation', async () => {
    await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'viewer' }).expect(201);
    expect((await bob.http.get(base(a1))).status).toBe(200);
    expect((await bob.http.post(base(a1)).send({ title: 'x', content: 'y' })).status).toBe(403);
    expect((await bob.http.delete(`${base(a1)}/${id}`)).status).toBe(403);
    expect((await alice.http.post(base(a1)).send({ title: '', content: 'y' })).status).toBeGreaterThanOrEqual(400);
    expect((await alice.http.delete(`${base(a1)}/${id}`)).status).toBe(204);
  });
});
