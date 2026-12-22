import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { withTenant } from '@nexora/database';
import { createRunner } from '@nexora/agents';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, admin, bob, ws, one, two, root;
const url = (b) => `/workspaces/${ws}/businesses/${b.id}`;
const give = (who, body, by = alice) => by.http.put(`/workspaces/${ws}/members/${who.user.id}/access`).send({ allBusinesses: true, businesses: [], ...body });
const report = { summary: 'Done', deliverable: '# Result', items: [{ kind: 'recommendation', text: 'x' }] };
const ref = (b) => ({ workspaceId: ws, businessId: b.id });
const setLevel = (autonomyLevel, b = one) => alice.http.patch(url(b)).send({ profile: { autonomyLevel } }).expect(200);

/** Real runner and database; only the reply of the model is scripted. */
async function runAgent(agentKey, actions, { run, now, before } = {}) {
  const id = run?.id ?? (await alice.http.post(`${root}/agents/${agentKey}/runs`).send({ instruction: 'Help' }).expect(202)).body.data.id;
  const replies = [...(before ? [before] : []), { lookups: [], output: report, actions }];
  const gateway = { complete: async (_r, { schema }) => ({ data: schema.parse(replies.shift()), text: '', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 }, provider: 'fake', model: 'scripted' }) };
  await createRunner({ prisma: appDb, gateway, audit: (tx, e) => tx.auditLog.createMany({ data: [e] }), ...(now ? { now } : {}) }).run({ ...ref(one), runId: id });
  return ownerDb.agentRun.findUnique({ where: { id } });
}
const remember = (content) => ({ tool: 'memory.save', args: { category: 'decision', content }, reason: 'Asked for' });
const addRule = (body = {}, by = alice) => by.http.post(`${root}/autonomy/rules`).send({ agentKey: 'strategist', tool: 'memory.save', perDay: 2, days: 30, ...body });

beforeAll(async () => {
  await resetDb();
  [alice, admin, bob] = [await registerUser(), await registerUser(), await registerUser()];
  ws = alice.workspaceId;
  await alice.http.post(`/workspaces/${ws}/members`).send({ email: admin.email, role: 'admin' }).expect(201);
  await alice.http.post(`/workspaces/${ws}/members`).send({ email: bob.email, role: 'member' }).expect(201);
});
beforeEach(async () => {
  await ownerDb.business.deleteMany({ where: { workspaceId: ws } });
  one = await createBusiness(alice.http, ws, { name: 'One' }); two = await createBusiness(alice.http, ws, { name: 'Two' });
  root = url(one);
  await give(bob, {}).expect(200);
});
afterAll(closeAll);

describe('access per business', () => {
  it('keeps money, customers and leads closed until an admin opens them', async () => {
    for (const path of ['finance/report', 'tickets', 'sales/leads']) {
      expect((await bob.http.get(`${root}/${path}`)).status, path).toBe(403);
      expect((await admin.http.get(`${root}/${path}`)).status, path).toBe(200);
    }
    expect((await bob.http.post(`${root}/agents/finance/runs`).send({ instruction: 'x', isPrivate: true })).status).toBe(403);
    await give(bob, { businesses: [{ businessId: one.id, role: 'member', areas: ['support'] }] }).expect(200);
    await bob.http.get(`${root}/tickets`).expect(200);
    await bob.http.get(`${root}/finance/report`).expect(403);
    await bob.http.get(`${url(two)}/tickets`).expect(403);
  });

  it('hides businesses, and gives a different role in one', async () => {
    await give(bob, { allBusinesses: false, businesses: [{ businessId: two.id, role: 'viewer', areas: [] }] }).expect(200);
    const list = (await bob.http.get(`/workspaces/${ws}/businesses`)).body.data;
    expect(list.map((b) => [b.name, b.access])).toEqual([['Two', { role: 'viewer', areas: [] }]]);
    await bob.http.get(root).expect(404);
    await bob.http.post(`${url(two)}/objectives`).send({ title: 'x' }).expect(403);
    await createBusiness(alice.http, ws, { name: 'Three' }); // a new one stays closed
    expect((await bob.http.get(`/workspaces/${ws}/businesses`)).body.data).toHaveLength(1);

    await give(bob, { businesses: [{ businessId: one.id, role: 'none' }, { businessId: two.id, role: 'admin' }] }).expect(200);
    await bob.http.get(root).expect(404);
    await bob.http.patch(url(two)).send({ description: 'by its admin' }).expect(200);
    await bob.http.get(`${url(two)}/finance/report`).expect(200);
    await bob.http.delete(url(two)).expect(403);
    await bob.http.post(`/workspaces/${ws}/businesses`).send({ name: 'x', industry: 'x' }).expect(403);
  });

  it('is decided only from above, and leaves a trace', async () => {
    const asAdmin = { businesses: [{ businessId: one.id, role: 'admin' }] };
    await give(bob, asAdmin, bob).expect(403);
    await give(bob, asAdmin, admin).expect(403); // only an owner makes someone admin of a business
    await give(bob, asAdmin).expect(200);
    await give(bob, asAdmin, bob).expect(403);
    await give(bob, {}, admin).expect(403); // nor takes it away
    await give(admin, {}).expect(409);
    const foreign = await registerUser();
    const theirs = await createBusiness(foreign.http, foreign.workspaceId);
    await give(bob, { businesses: [{ businessId: theirs.id, role: 'viewer' }] }).expect(404);
    await give(foreign, {}).expect(404);
    const [last] = (await alice.http.get(`/workspaces/${ws}/audit-logs?group=member&limit=1`)).body.data;
    expect(last).toMatchObject({ action: 'member.access_changed', targetId: bob.user.id, metadata: { to: { businesses: { [one.id]: 'admin' } } } });
    // Only those who decide about access see that of others.
    expect((await admin.http.get(`/workspaces/${ws}/members`)).body.data[0]).toHaveProperty('access');
    expect((await bob.http.get(`/workspaces/${ws}/members`)).body.data[0]).not.toHaveProperty('access');
  });

  it('ends with the membership', async () => {
    const eve = await registerUser();
    const join = () => alice.http.post(`/workspaces/${ws}/members`).send({ email: eve.email, role: 'viewer', allBusinesses: false }).expect(201);
    await join();
    await give(eve, { businesses: [{ businessId: one.id, role: 'admin' }] }).expect(200);
    await alice.http.delete(`/workspaces/${ws}/members/${eve.user.id}`).expect(204);
    await eve.http.get(root).expect(404);
    await join();
    await eve.http.get(root).expect(404);
    await alice.http.delete(`/workspaces/${ws}/members/${eve.user.id}`).expect(204);
  });

  it('hides results that contain money figures, also in workflows, tasks and plans', async () => {
    const run = await ownerDb.agentRun.create({ data: { ...ref(one), agentKey: 'finance', agentVersion: '1', instruction: 'secret', status: 'completed', output: report } });
    const wf = await ownerDb.workflow.create({ data: { ...ref(one), title: 'secret goal', goal: 'x', budgetUsd: 1, status: 'completed' } });
    await ownerDb.task.create({ data: { ...ref(one), workflowId: wf.id, position: 1, title: 'secret task', instruction: 'x', acceptance: 'x', agentKey: 'finance', status: 'completed' } });
    const review = await ownerDb.agentRun.create({ data: { ...ref(one), workflowId: wf.id, agentKey: 'ceo', purpose: 'review', agentVersion: '1', instruction: 'secret', status: 'completed', output: report } });
    const plan = (await alice.http.post(`${root}/agent-runs/${review.id}/save-plan`).send({ title: 'secret plan' }).expect(201)).body.data;
    expect(plan.area).toBe('finance');
    const lists = ['agent-runs', 'workflows', 'tasks', 'plans'];
    const single = [`agent-runs/${run.id}`, `agent-runs/${review.id}`, `workflows/${wf.id}`, `plans/${plan.id}`];
    for (const p of lists) { const r = await bob.http.get(`${root}/${p}`); expect(r.status).toBe(200); expect(JSON.stringify(r.body), p).not.toContain('secret'); expect(JSON.stringify((await alice.http.get(`${root}/${p}`)).body), p).toContain('secret'); }
    for (const p of single) { await bob.http.get(`${root}/${p}`).expect(404); await alice.http.get(`${root}/${p}`).expect(200); }
    await bob.http.post(`${root}/agent-runs/${run.id}/save-plan`).send({ title: 'x' }).expect(404);
    await bob.http.post(`${root}/workflows/${wf.id}/retry`).expect(404);
  });

  it('does not give figures to work started by someone who has lost access since', async () => {
    await give(bob, { businesses: [{ businessId: one.id, role: 'member', areas: ['finance'] }] }).expect(200);
    const { id } = (await bob.http.post(`${root}/agents/finance/runs`).send({ instruction: 'x', isPrivate: true }).expect(202)).body.data;
    await give(bob, {}).expect(200);
    expect(await runAgent('finance', [], { run: { id } })).toMatchObject({ status: 'failed', errorKind: 'access' });
  });
});

describe('autonomy level 4 and its rules', () => {
  const memories = () => ownerDb.businessMemory.count({ where: { businessId: one.id } });

  it('lets an agent act alone only with a rule, only at level 4, and only as often as the rule says', async () => {
    await setLevel(4);
    expect((await runAgent('strategist', [remember('a')])).output.actions[0].status).toBe('waiting_for_approval');
    const rule = (await addRule().expect(201)).body.data;
    await setLevel(3);
    expect((await runAgent('strategist', [remember('b')])).output.actions[0].status).toBe('waiting_for_approval');
    await setLevel(4);
    const done = (await runAgent('strategist', [remember('c'), remember('d'), remember('e')])).output.actions;
    expect(done.map((a) => [a.status, a.automatic ?? false])).toEqual([['done', true], ['done', true], ['waiting_for_approval', false]]);
    expect(await memories()).toBe(2);
    const auto = (await alice.http.get(`${root}/approvals?automatic=true`)).body.data;
    expect(auto).toHaveLength(2);
    expect(auto[0]).toMatchObject({ status: 'executed', ruleId: rule.id, decidedById: null, tool: 'memory.save' });
    expect(auto[0].payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await ownerDb.auditLog.count({ where: { action: 'approval.automatic', actorType: 'agent', actorId: 'strategist', businessId: one.id } })).toBe(2);
    expect((await alice.http.get(`${root}/autonomy`)).body.data).toMatchObject({ level: 4, rules: [{ id: rule.id, active: true, usedToday: 2 }] });
    // The limit counts a moving day.
    expect((await runAgent('strategist', [remember('f')], { now: () => Date.now() + 25 * 3600_000 })).output.actions[0].automatic).toBe(true);
  });

  it('two runs at the same time cannot share the last one of the day', async () => {
    await setLevel(4); await addRule({ perDay: 1 }).expect(201);
    const runs = await Promise.all([runAgent('strategist', [remember('a')]), runAgent('strategist', [remember('b')])]);
    expect(runs.map((r) => r.output.actions[0].status).sort()).toEqual(['done', 'waiting_for_approval']);
  });

  it('asks again once a rule was ended, ran out, or its author may no longer decide', async () => {
    await setLevel(4);
    const status = async () => (await runAgent('strategist', [remember(`${Math.random()}`)])).output.actions[0].status;
    const { id } = (await addRule().expect(201)).body.data;
    await alice.http.delete(`${root}/autonomy/rules/${id}`).expect(204);
    await alice.http.delete(`${root}/autonomy/rules/${id}`).expect(404);
    expect(await status()).toBe('waiting_for_approval');
    const second = (await addRule().expect(201)).body.data;
    await ownerDb.autonomyRule.update({ where: { id: second.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await status()).toBe('waiting_for_approval');
    await addRule({}, admin).expect(201); // the one that ran out makes room
    await alice.http.patch(`/workspaces/${ws}/members/${admin.user.id}`).send({ role: 'member' }).expect(200);
    expect(await status()).toBe('waiting_for_approval');
    await alice.http.patch(`/workspaces/${ws}/members/${admin.user.id}`).send({ role: 'admin' }).expect(200);
    expect(await status()).toBe('done');
  });

  it('still asks when a colleague in the same workflow read the web', async () => {
    await setLevel(4); await addRule().expect(201);
    const wf = await ownerDb.workflow.create({ data: { ...ref(one), title: 'x', goal: 'x', budgetUsd: 1 } });
    const task = (position, agentKey) => ownerDb.task.create({ data: { ...ref(one), workflowId: wf.id, position, title: 'x', instruction: 'x', acceptance: 'x', agentKey } });
    const mine = await task(2, 'strategist');
    const start = () => ownerDb.agentRun.create({ data: { ...ref(one), workflowId: wf.id, taskId: mine.id, agentKey: 'strategist', agentVersion: '1', instruction: 'x', createdById: alice.user.id } });
    expect((await runAgent('', [remember('a')], { run: await start() })).output.actions[0].status).toBe('done');
    await task(1, 'researcher');
    expect((await runAgent('', [remember('b')], { run: await start() })).output.actions[0].status).toBe('waiting_for_approval');
  });

  it('does not cover an action that the agent dropped after looking something up', async () => {
    await setLevel(4); await addRule().expect(201);
    const plan = await ownerDb.businessPlan.create({ data: { ...ref(one), title: 'Plan', content: 'x' } });
    const before = { lookups: [{ tool: 'plan.read', args: { planId: plan.id } }], output: null, actions: [remember('a')] };
    expect((await runAgent('strategist', [], { before })).output.actions.map((a) => a.status)).toEqual(['waiting_for_approval']);
    expect(await memories()).toBe(0);
  });

  it('can never cover anything that leaves NEXORA or replaces what the owner wrote', async () => {
    for (const [agentKey, tool] of [['sales', 'email.send'], ['support', 'support.reply'], ['sales', 'hubspot.save_contacts'], ['creator', 'github.pull_request'], ['strategist', 'business.update_profile'], ['strategist', 'objective.activate'], ['strategist', 'constructor']])
      expect((await addRule({ agentKey, tool })).status, tool).toBe(400);
    for (const over of [{ perDay: 21 }, { days: 91 }, { perDay: 0 }]) await addRule(over).expect(400);
    await addRule({}, bob).expect(403);
    await addRule().expect(201);
    await addRule().expect(409);
    // The database itself refuses to change a rule.
    await expect(withTenant(ref(one), (tx) => tx.autonomyRule.updateMany({ data: { perDay: 20 } }), { prisma: appDb })).rejects.toThrow(/permission denied/i);
  });

  it('records a change of the level', async () => {
    await setLevel(3); await setLevel(3);
    const log = (await alice.http.get(`${root}/audit-logs?group=autonomy`)).body.data;
    expect(log.map((l) => l.metadata)).toEqual([{ from: 2, to: 3 }]);
  });
});

describe('approval center', () => {
  const email = { from: 'me@example.test', messages: [{ leadId: crypto.randomUUID(), to: 'lead@example.test', subject: 'Hi', body: 'secret text' }] };
  const ask = (b, tool = 'email.send', args = email, over = {}) => ownerDb.approval.create({ data: { ...ref(b), agentKey: 'sales', tool, args, risk: 'high', summary: 'Send', payloadHash: '0'.repeat(64), expiresAt: new Date(Date.now() + 1e6), requestedById: alice.user.id, ...over } });

  it('says where an action goes, what follows, who asked, and what became of it', async () => {
    const lead = await ownerDb.lead.create({ data: { ...ref(one), name: 'L', email: 'lead@example.test' } });
    const sent = await ownerDb.outboundAction.create({ data: { ...ref(one), leadId: lead.id, kind: 'email', payload: {}, status: 'failed', error: 'Mailbox full' } });
    await ask(one);
    await ask(one, 'email.send', email, { status: 'executed', decidedById: alice.user.id, executionResult: { queued: 1, outboundIds: [sent.id] } });
    const [past] = (await alice.http.get(`${root}/approvals?status=executed`)).body.data;
    expect(past).toMatchObject({ decidedBy: alice.user.name, outcome: { total: 1, done: 0, failed: 1, errors: ['Mailbox full'] } });
    const [waiting] = (await alice.http.get(`${root}/approvals?status=pending`)).body.data;
    expect(waiting).toMatchObject({ requestedBy: alice.user.name, destination: '1 person outside your business, by email from me@example.test', effect: expect.stringContaining('can not be called back') });
  });

  it('counts a request as expired when its time is over', async () => {
    await ask(one, undefined, undefined, { expiresAt: new Date(Date.now() - 1000) });
    const count = async (q) => (await alice.http.get(`${root}/approvals?${q}`)).body.data.map((a) => a.status);
    expect([await count('status=pending'), await count('status=expired'), await count('view=past')]).toEqual([[], ['expired'], ['expired']]);
  });

  it('collects the requests of all businesses, but only those a person may see', async () => {
    const note = { category: 'decision', content: 'x' };
    await ask(one); await ask(two); await ask(one, 'memory.save', note); await ask(two, 'memory.save', note);
    const seen = async (who) => (await who.http.get(`/workspaces/${ws}/approvals?status=pending`)).body.data.map((a) => `${a.businessName} ${a.tool}`).sort();
    expect(await seen(alice)).toEqual(['One email.send', 'One memory.save', 'Two email.send', 'Two memory.save']);
    expect(await seen(bob)).toEqual(['One memory.save', 'Two memory.save']);
    await give(bob, { allBusinesses: false, businesses: [{ businessId: two.id, role: 'member', areas: ['sales'] }] }).expect(200);
    expect(await seen(bob)).toEqual(['Two email.send', 'Two memory.save']);
    await give(bob, { allBusinesses: false }).expect(200);
    expect(await seen(bob)).toEqual([]);
    expect((await (await registerUser()).http.get(`/workspaces/${ws}/approvals`)).status).toBe(404);
  });

  it('lets the admin of a business decide there and nowhere else', async () => {
    const pending = async () => { const r = await runAgent('strategist', [remember('x')]); return ownerDb.approval.findUnique({ where: { id: r.output.actions[0].approvalId } }); };
    const a = await pending();
    const decide = () => bob.http.post(`${root}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash });
    await give(bob, { businesses: [{ businessId: two.id, role: 'admin' }] }).expect(200);
    await decide().expect(403);
    await give(bob, { businesses: [{ businessId: one.id, role: 'admin' }] }).expect(200);
    await decide().expect(200);
  });
});

describe('audit log', () => {
  it('can be filtered and shows names', async () => {
    await runAgent('strategist', [{ tool: 'objective.propose', args: { title: 'x' }, reason: '' }]);
    const get = async (q, who = alice, base = `/workspaces/${ws}`) => (await who.http.get(`${base}/audit-logs?${q}`).expect(200)).body.data;
    const agents = await get(`actorType=agent&businessId=${one.id}`);
    expect(agents.map((a) => a.action)).toEqual(['agent.objective.propose']);
    expect(agents[0].businessName).toBe('One');
    expect((await get(`group=business&businessId=${two.id}`))[0]).toMatchObject({ action: 'business.created', actorName: alice.user.name });
    expect(await get(`to=${encodeURIComponent('2020-01-01T00:00:00Z')}`)).toEqual([]);
    await alice.http.get(`/workspaces/${ws}/audit-logs?group=${encodeURIComponent('a%')}`).expect(400);
  });

  it('shows the admin of one business only that business, also at database level', async () => {
    await give(bob, { businesses: [{ businessId: one.id, role: 'admin' }] }).expect(200);
    await bob.http.get(`/workspaces/${ws}/audit-logs`).expect(403);
    await bob.http.get(`${url(two)}/audit-logs`).expect(403);
    const rows = (await bob.http.get(`${root}/audit-logs?businessId=${two.id}`).expect(200)).body.data;
    expect(new Set(rows.map((r) => r.businessId))).toEqual(new Set([one.id]));
    expect(await withTenant(ref(one), (tx) => tx.auditLog.count({ where: { businessId: two.id } }), { prisma: appDb })).toBe(0);
  });
});

describe('every address of the API', () => {
  it('names the permission it needs', () => {
    // Before sign-in, about oneself, or checked inside: leaving a workspace, an invitation link, and the way back from Google or Facebook.
    const open = ["links.post('/preview'", "links.post('/accept'", "root.get('/'", "root.post('/'", "scoped.delete('/members/:userId'", "callback.get('/:provider/callback'"];
    const missing = [];
    for (const name of readdirSync(new URL('../src/modules', import.meta.url))) {
      if (['auth', 'health'].includes(name)) continue;
      const lines = readFileSync(new URL(`../src/modules/${name}/routes.js`, import.meta.url), 'utf8').split('\n');
      for (const l of lines) if (/^\s*\w+\.(get|post|put|patch|delete)\(['`]/.test(l) && !l.includes("requirePermission('") && !open.some((o) => l.includes(o))) missing.push(`${name}: ${l.trim()}`);
    }
    expect(missing).toEqual([]);
  });
});
