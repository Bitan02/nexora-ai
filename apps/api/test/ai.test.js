import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaUsageStore, createGateway } from '@nexora/llm-gateway';
import { withTenant } from '@nexora/database';
import { resetDb, closeAll, registerUser, createBusiness, appDb, ownerDb, llmProviders } from './helpers.js';

let owner, viewer, other, ws, biz, biz2, otherBiz;
const store = createPrismaUsageStore({ prisma: appDb, defaultMonthlyLimitUsd: 5 });
const row = (b, over = {}) => ({ workspaceId: b.workspaceId, businessId: b.id, capability: 'reasoning', provider: 'gemini',
  model: 'gemini-3.6-flash', outcome: 'success', inputTokens: 1000, outputTokens: 200, costUsd: 0.25, latencyMs: 900, ...over });

beforeAll(async () => {
  await resetDb();
  owner = await registerUser();
  viewer = await registerUser();
  other = await registerUser();
  ws = owner.workspaceId;
  await owner.http.post(`/workspaces/${ws}/members`).send({ email: viewer.email, role: 'viewer' }).expect(201);
  biz = await createBusiness(owner.http, ws, { name: 'Usage Biz' });
  biz2 = await createBusiness(owner.http, ws, { name: 'Quiet Biz' });
  otherBiz = await createBusiness(other.http, other.workspaceId, { name: 'Other Biz' });
});
afterAll(closeAll);

describe('Prisma usage store (runs as nexora_app under RLS)', () => {
  it('records usage rows scoped to the business', async () => {
    await store.record(row(biz));
    await store.record(row(biz, { outcome: 'error', errorKind: 'quota', costUsd: 0, inputTokens: 0, outputTokens: 0 }));
    await store.record(row(otherBiz, { costUsd: 3 }));
    const mine = await withTenant({ workspaceId: ws, businessId: biz.id }, (tx) => tx.aiUsage.findMany(), { prisma: appDb });
    expect(mine).toHaveLength(2);
    const quiet = await withTenant({ workspaceId: ws, businessId: biz2.id }, (tx) => tx.aiUsage.count(), { prisma: appDb });
    expect(quiet).toBe(0);
  });

  it('cannot record usage into another tenant', async () => {
    await expect(withTenant({ workspaceId: ws }, (tx) => tx.aiUsage.createMany({ data: [row(otherBiz)] }), { prisma: appDb }))
      .rejects.toThrow();
  });

  it('keeps usage append-only', async () => {
    await expect(withTenant({ workspaceId: ws }, (tx) => tx.aiUsage.updateMany({ data: { costUsd: 0 } }), { prisma: appDb }))
      .rejects.toThrow(/permission denied/);
  });

  it('applies the default budget, then a business budget', async () => {
    const ctx = { workspaceId: ws, businessId: biz.id };
    expect(await store.checkBudget(ctx, 1)).toMatchObject({ ok: true, limitUsd: 5, spentUsd: 0.25 });
    expect(await store.checkBudget(ctx, 4.8)).toMatchObject({ ok: false });
    await owner.http.put(`/workspaces/${ws}/businesses/${biz.id}/ai/budget`).send({ monthlyLimitUsd: 0.3, hardLimit: true }).expect(200);
    const r = await store.checkBudget(ctx, 0.1);
    expect(r).toMatchObject({ ok: false, limitUsd: 0.3 });
    expect(r.reason).toMatch(/Monthly AI budget reached/);
    // Another business in the same workspace is unaffected.
    expect((await store.checkBudget({ workspaceId: ws, businessId: biz2.id }, 0.1)).ok).toBe(true);
  });

  it('acceptance 12 end to end: the gateway makes no provider call once the budget is spent', async () => {
    let calls = 0;
    const providers = { gemini: { ...llmProviders.gemini, complete: async () => { calls++; throw new Error('should not be called'); } } };
    const gateway = createGateway({ providers, usageStore: store });
    await expect(gateway.complete({ ctx: { workspaceId: ws, businessId: biz.id }, capability: 'reasoning',
      // Remaining budget is $0.05; 20k output tokens could cost ~$0.15, so the call must be refused up front.
      messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 20_000 })).rejects.toMatchObject({ kind: 'budget_exceeded' });
    expect(calls).toBe(0);
  });
});

describe('AI API', () => {
  it('reports usage from recorded rows only', async () => {
    const res = await owner.http.get(`/workspaces/${ws}/businesses/${biz.id}/ai/usage`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totals).toMatchObject({ calls: 2, errors: 1, inputTokens: 1000, outputTokens: 200, costUsd: 0.25 });
    expect(d.byModel).toEqual([expect.objectContaining({ provider: 'gemini', model: 'gemini-3.6-flash', calls: 2 })]);
    expect(d.budget).toMatchObject({ limitUsd: 0.3, spentUsd: 0.25, source: 'business', hardLimit: true });
    expect(d.recent).toHaveLength(2);
    expect(d.costsAreEstimates).toBe(true);

    const empty = await owner.http.get(`/workspaces/${ws}/businesses/${biz2.id}/ai/usage`);
    expect(empty.body.data.totals.calls).toBe(0);
    expect(empty.body.data.budget).toMatchObject({ source: 'platform_default', limitUsd: 5 });
  });

  it('hides other tenants\' usage', async () => {
    expect((await other.http.get(`/workspaces/${ws}/businesses/${biz.id}/ai/usage`)).status).toBe(404);
    const theirs = await other.http.get(`/workspaces/${other.workspaceId}/businesses/${otherBiz.id}/ai/usage`);
    expect(theirs.body.data.totals.costUsd).toBe(3);
  });

  it('lets admins set budgets and audits it; viewers can read but not set', async () => {
    expect((await viewer.http.get(`/workspaces/${ws}/businesses/${biz.id}/ai/usage`)).status).toBe(200);
    expect((await viewer.http.put(`/workspaces/${ws}/businesses/${biz.id}/ai/budget`).send({ monthlyLimitUsd: 100 })).status).toBe(403);
    expect((await owner.http.put(`/workspaces/${ws}/businesses/${biz.id}/ai/budget`).send({ monthlyLimitUsd: -1 })).status).toBe(400);
    expect((await owner.http.put(`/workspaces/${ws}/businesses/${biz.id}/ai/budget`).send({ monthlyLimitUsd: 1.234 })).status).toBe(400);
    const logs = await ownerDb.auditLog.findMany({ where: { action: 'ai.budget.updated' } });
    expect(logs).toHaveLength(1);
  });

  it('shows provider configuration without exposing keys', async () => {
    const res = await viewer.http.get(`/workspaces/${ws}/ai/providers`);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.data.map((p) => [p.provider, p]));
    expect(byId.gemini).toMatchObject({ configured: true, available: true });
    expect(byId.xai).toMatchObject({ configured: false, available: false, reason: 'unconfigured' });
    expect(byId.mistral.models.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain('test-gemini-key');
  });
});
