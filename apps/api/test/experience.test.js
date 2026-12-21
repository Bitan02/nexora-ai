import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ownerDb, resetDb, closeAll, registerUser, createBusiness, client } from './helpers.js';

let alice, bob, eve, ws, one, two, root;
const url = (b) => `/workspaces/${ws}/businesses/${b.id}`;
const ref = (b = one) => ({ workspaceId: ws, businessId: b.id });
const give = (who, body) => alice.http.put(`/workspaces/${ws}/members/${who.user.id}/access`).send({ allBusinesses: true, businesses: [], ...body }).expect(200);
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
const flow = (data = {}, b = one) => ownerDb.workflow.create({ data: { ...ref(b), title: 'Flow', goal: 'g', budgetUsd: 0.5, ...data } });
const run = (data = {}, b = one) => ownerDb.agentRun.create({ data: { ...ref(b), agentKey: 'strategist', agentVersion: '1', instruction: 'Do it', ...data } });
const task = (workflowId, data = {}) => ownerDb.task.create({ data: { ...ref(), workflowId, position: 1, dependsOn: [], title: 'T', agentKey: 'strategist', instruction: 'i', acceptance: 'a', ...data } });
const figures = async (who, q = '', b = one) => (await who.http.get(`${url(b)}/analytics${q}`).expect(200)).body.data;
const notes = async (who) => (await who.http.get(`/workspaces/${ws}/notifications`).expect(200)).body.data;
const kinds = (list) => list.map((i) => i.kind).sort();

beforeAll(async () => {
  await resetDb();
  [alice, bob, eve] = [await registerUser(), await registerUser(), await registerUser()];
  ws = alice.workspaceId;
  await alice.http.post(`/workspaces/${ws}/members`).send({ email: bob.email, role: 'member' }).expect(201);
  one = await createBusiness(alice.http, ws, { name: 'One' }); two = await createBusiness(alice.http, ws, { name: 'Two' });
  root = url(one);
});
afterAll(closeAll);

describe('analytics', () => {
  it('shows nothing instead of invented numbers for a new business', async () => {
    const d = await figures(alice, '?days=7', two);
    expect(d.workflows).toMatchObject({ completed: 0, failed: 0, successRate: null, medianSeconds: null });
    expect(d.usage).toMatchObject({ calls: 0, costUsd: 0, providers: [] });
    expect(d.agents).toEqual([]);
    expect(d.perDay).toHaveLength(7);
    expect(d.business.finance).toBeNull();
    expect(d.business.support.medianAnswerSeconds).toBeNull();
  });

  it('counts recorded work, compares it with the period before and leaves other businesses out', async () => {
    const done = await flow({ status: 'completed', createdAt: ago(30), finishedAt: ago(20) });
    await flow({ status: 'completed', createdAt: ago(40), finishedAt: ago(10) });
    await flow({ status: 'failed', createdAt: ago(40), finishedAt: ago(10) });
    await flow({ status: 'cancelled', finishedAt: ago(10) });
    await flow({ status: 'completed', finishedAt: ago(60 * 24 * 9) });
    await flow({ status: 'completed', finishedAt: ago(5) }, two);
    await task(done.id, { status: 'completed', finishedAt: ago(21) });
    await run({ status: 'completed', startedAt: ago(30), finishedAt: ago(28), inputTokens: 100, outputTokens: 20, costUsd: 0.01 });
    await run({ status: 'failed', errorKind: 'timeout', startedAt: ago(30), finishedAt: ago(29) });
    const use = (data) => ownerDb.aiUsage.create({ data: { ...ref(), capability: 'text', provider: 'groq', model: 'm', outcome: 'success', inputTokens: 100, outputTokens: 20, costUsd: 0.01, latencyMs: 200, ...data } });
    await use(); await use({ outcome: 'error', errorKind: 'rate_limited', inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 9000 });
    const d = await figures(alice, '?days=7');
    expect(d.workflows).toMatchObject({ completed: 2, failed: 1, cancelled: 1, medianSeconds: 1200, previous: { completed: 1 } });
    expect(d.workflows.successRate).toBeCloseTo(2 / 3);
    expect(d.tasks.completed).toBe(1);
    expect(d.agents).toEqual([expect.objectContaining({ key: 'strategist', runs: 2, completed: 1, failed: 1, successRate: 0.5, medianSeconds: 120, tokens: 120, costUsd: 0.01 })]);
    expect(d.failures).toEqual([{ kind: 'timeout', count: 1 }]);
    expect(d.usage).toMatchObject({ calls: 2, errors: 1, inputTokens: 100, costUsd: 0.01 });
    expect(d.usage.providers).toEqual([{ provider: 'groq', calls: 2, errors: 1, tokens: 120, costUsd: 0.01, latencyMs: 200 }]);
    expect(d.perDay.reduce((n, x) => n + x.completed, 0)).toBe(1);
    expect(d.perDay.reduce((n, x) => n + x.tokens, 0)).toBe(120);
  });

  it('leaves work with money figures and closed areas out for people without them', async () => {
    const before = await figures(bob);
    const w = await flow({ status: 'completed', title: 'Margins', createdAt: ago(600), finishedAt: ago(1) });
    await task(w.id, { agentKey: 'finance', status: 'completed', finishedAt: ago(1) });
    await run({ agentKey: 'finance', workflowId: w.id, status: 'completed', startedAt: ago(2), finishedAt: ago(1) });
    await run({ agentKey: 'strategist', workflowId: w.id, status: 'completed', startedAt: ago(2), finishedAt: ago(1) });
    await ownerDb.financeEntry.create({ data: { ...ref(), date: new Date(), kind: 'income', category: 'Sales', amount: 500 } });
    const after = await figures(bob);
    for (const k of ['workflows', 'tasks', 'agents']) expect(after[k], k).toEqual(before[k]);
    expect(after.business).toEqual({ objectives: { active: 0, achieved: 0 }, published: 0 });
    expect(JSON.stringify((await bob.http.get(`${root}/analytics/overview`).expect(200)).body)).not.toContain('Margins');
    const full = await figures(alice);
    expect(full.workflows.completed).toBe(before.workflows.completed + 1);
    expect(full.business.finance).toMatchObject({ income: 500, expenses: 0, profit: 500 });
  });

  it('gives the overview what is going on and the newest results', async () => {
    const { body: { data } } = await alice.http.get(`${root}/analytics/overview`).expect(200);
    expect(data.activity[0]).toHaveProperty('agentName');
    expect(data.deliverables.map((x) => x.title)).toContain('Margins');
  });

  it('counts days in the time zone of the reader and refuses unknown ones', async () => {
    const { perDay } = await figures(alice, '?days=7&tz=Pacific/Kiritimati');
    expect(perDay.at(-1).day).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date()));
    expect(perDay).toHaveLength(7);
    const old = await figures(alice, '?days=7&tz=Asia/Calcutta'); // an old name that browsers still send
    expect(old.perDay.at(-1).day).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    expect(new Date(old.since).toISOString()).toContain('T18:30:00');
    await alice.http.get(`${root}/analytics?tz=Nowhere/City`).expect(400);
    await alice.http.get(`${root}/analytics?days=5`).expect(400);
  });

  it('is closed to outsiders', async () => {
    await eve.http.get(`${root}/analytics`).expect(404);
    await eve.http.get(`/workspaces/${ws}/notifications`).expect(404);
  });
});

describe('notifications', () => {
  it('shows each person only what they may see, and marks news as read', async () => {
    await ownerDb.workspaceMember.updateMany({ where: { workspaceId: ws }, data: { notificationsSeenAt: ago(60) } });
    const q = await flow({ status: 'needs_input', title: 'Question' });
    await ownerDb.integration.create({ data: { ...ref(), provider: 'hubspot', account: 'x', status: 'problem', error: 'Key was withdrawn' } });
    const a = await notes(alice);
    expect(kinds(a.needsYou)).toEqual(['connection', 'question']);
    expect(a.needsYou.find((i) => i.kind === 'question')).toMatchObject({ targetId: q.id, businessName: 'One' });
    expect(a.news.map((i) => i.title)).toContain('Margins');
    expect(a.unread).toBeGreaterThan(0);
    const b = await notes(bob);
    expect(kinds(b.needsYou)).toEqual(['question']);
    expect(b.news.map((i) => i.title)).not.toContain('Margins');

    await alice.http.post(`/workspaces/${ws}/notifications/seen`).send({ asOf: a.asOf }).expect(204);
    expect((await notes(alice)).unread).toBe(0);
    expect((await notes(bob)).unread).toBe(b.unread); // everyone has their own
    await flow({ status: 'failed', title: 'Broken', finishedAt: new Date() });
    expect((await notes(alice)).news[0]).toMatchObject({ kind: 'workflow_failed', title: 'Broken', unread: true });
  });

  it('forgets a business as soon as the access is gone', async () => {
    await give(bob, { allBusinesses: false, businesses: [{ businessId: two.id, role: 'member', areas: [] }] });
    expect((await notes(bob)).needsYou).toEqual([]);
    expect(new Set((await notes(bob)).news.map((i) => i.businessName))).toEqual(new Set(['Two']));
    await give(bob, { allBusinesses: false });
    expect(await notes(bob)).toMatchObject({ needsYou: [], news: [], unread: 0 });
    await give(bob, {});
  });

  it('tells admins when the AI budget is nearly used up', async () => {
    await ownerDb.aiBudget.create({ data: { ...ref(), monthlyLimitUsd: 0.01 } });
    expect((await notes(alice)).needsYou.find((i) => i.kind === 'budget')).toMatchObject({ reached: true });
    expect(kinds((await notes(bob)).needsYou)).not.toContain('budget');
  });
});

describe('invitations', () => {
  const invite = (body, who = alice) => who.http.post(`/workspaces/${ws}/invitations`).send(body);
  const accept = (token, who) => who.http.post('/invitations/accept').send({ token });

  it('lets exactly the invited person join, once', async () => {
    const email = `new-${Date.now()}@example.test`;
    const { body: { data } } = await invite({ email: email.toUpperCase(), role: 'viewer', allBusinesses: false }).expect(201);
    expect((await ownerDb.workspaceInvitation.findUnique({ where: { id: data.id } })).tokenHash).not.toContain(data.token);
    const list = await alice.http.get(`/workspaces/${ws}/invitations`).expect(200);
    expect(JSON.stringify(list.body)).not.toMatch(/token/i);
    const seen = await client().post('/invitations/preview').send({ token: data.token }).expect(200);
    expect(seen.body.data).toMatchObject({ email, role: 'viewer' });
    await accept(data.token, { http: client() }).expect(401);
    await accept(data.token, eve).expect(403);
    const joined = await registerUser({ email });
    await accept(data.token, joined).expect(200);
    expect(await ownerDb.workspaceMember.findFirst({ where: { workspaceId: ws, userId: joined.user.id } })).toMatchObject({ role: 'viewer', allBusinesses: false });
    await accept(data.token, joined).expect(404);
    expect(await ownerDb.auditLog.count({ where: { workspaceId: ws, action: { in: ['member.invited', 'member.joined'] } } })).toBe(2);
    expect(JSON.stringify(await ownerDb.auditLog.findMany({ where: { workspaceId: ws } }))).not.toContain(data.token);
  });

  it('refuses withdrawn, replaced and expired links, and roles above the own', async () => {
    const email = 'someone@example.test';
    const first = (await invite({ email }).expect(201)).body.data;
    const second = (await invite({ email }).expect(201)).body.data;
    const look = (token) => client().post('/invitations/preview').send({ token });
    await look(first.token).expect(404);
    await look(second.token).expect(200);
    await look(`${two.id}.${second.token.split('.')[1]}`).expect(404);
    await ownerDb.workspaceInvitation.update({ where: { id: second.id }, data: { expiresAt: ago(1) } });
    await look(second.token).expect(404);
    const third = (await invite({ email }).expect(201)).body.data;
    await alice.http.delete(`/workspaces/${ws}/invitations/${third.id}`).expect(204);
    await look(third.token).expect(404);
    await invite({ email, role: 'owner' }).expect(400);
    await invite({ email }, bob).expect(403);
    await invite({ email: bob.email }).expect(409);
  });

  it('stops working when the person who invited may no longer invite', async () => {
    await alice.http.post(`/workspaces/${ws}/members`).send({ email: eve.email, role: 'admin' }).expect(201);
    const { body: { data } } = await invite({ email: 'later@example.test' }, eve).expect(201);
    await alice.http.delete(`/workspaces/${ws}/members/${eve.user.id}`).expect(204);
    await client().post('/invitations/preview').send({ token: data.token }).expect(404);
  });
});

describe('own account', () => {
  it('changes name and password, and ends other sessions', async () => {
    const carl = await registerUser();
    const login = async (password) => client().post('/auth/login').send({ email: carl.email, password });
    const other = client((await login(carl.password)).body.data.token);
    expect((await carl.http.patch('/auth/me').send({ name: 'Carl' }).expect(200)).body.data).toMatchObject({ name: 'Carl' });
    const { data } = (await carl.http.get('/auth/sessions').expect(200)).body;
    expect(data.filter((s) => s.current)).toHaveLength(1);
    expect(data).toHaveLength(2);
    await carl.http.post('/auth/password').send({ current: 'not-the-password', password: 'another-long-password' }).expect(400);
    await other.get('/auth/me').expect(200);
    await carl.http.post('/auth/password').send({ current: carl.password, password: 'another-long-password' }).expect(204);
    await other.get('/auth/me').expect(401);
    await carl.http.get('/auth/me').expect(200);
    expect((await login(carl.password)).status).toBe(401);
    const again = client((await login('another-long-password')).body.data.token);
    expect((await carl.http.post('/auth/sessions/end-others').send({}).expect(200)).body.data).toEqual({ ended: 1 });
    await again.get('/auth/me').expect(401);
  });
});

describe('agent control', () => {
  it('says who is working and filters the runs', async () => {
    await run({ agentKey: 'researcher', status: 'running', startedAt: new Date() });
    const { agents } = (await alice.http.get(`${root}/agents`).expect(200)).body.data;
    expect(agents.find((a) => a.key === 'researcher')).toMatchObject({ running: 1, queued: 0 });
    const rows = (await alice.http.get(`${root}/agent-runs?agentKey=strategist&status=failed`).expect(200)).body.data;
    expect(rows.map((r) => [r.agentKey, r.status])).toEqual([['strategist', 'failed']]);
  });
});
