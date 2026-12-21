import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { withTenant } from '@nexora/database';
import { LLMError } from '@nexora/llm-gateway';
import { createRunner } from '@nexora/agents';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, bob, biz, base;
const jobOf = (runId) => ({ runId, workspaceId: alice.workspaceId, businessId: biz.id });
const report = (over = {}) => ({ summary: 'Done', deliverable: '# Result', items: [{ kind: 'recommendation', text: 'Focus on brokers' }], ...over });

/** Real runner and database; only the model's replies are scripted. */
function runnerWith(replies) {
  const requests = [];
  const gateway = { complete: async (req, { schema }) => {
    requests.push(req);
    const next = replies.shift();
    const data = typeof next === 'function' ? await next(req) : next;
    if (data instanceof Error) throw data;
    return { data: schema.parse(data), text: JSON.stringify(data), usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 }, provider: 'fake', model: 'scripted' };
  } };
  return { requests, runner: createRunner({ prisma: appDb, gateway, audit: (tx, e) => tx.auditLog.createMany({ data: [e] }) }) };
}

async function run(agent, replies, body = {}) {
  const res = await alice.http.post(`${base}/agents/${agent}/runs`).send({ instruction: 'Help me', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  const { runner, requests } = runnerWith(replies);
  await runner.run(jobOf(res.body.data.id));
  return { requests, run: (await alice.http.get(`${base}/agent-runs/${res.body.data.id}`)).body.data };
}
const addPlan = (businessId, title, isPrivate = false) => ownerDb.businessPlan.create({ data: { workspaceId: alice.workspaceId, businessId, title, content: `content of ${title}`, isPrivate } });
const setLevel = (autonomyLevel) => ownerDb.businessProfile.update({ where: { businessId: biz.id }, data: { autonomyLevel } });
const profile = () => ownerDb.businessProfile.findUnique({ where: { businessId: biz.id } });
const change = { tool: 'business.update_profile', args: { field: 'targetMarket', value: 'Boutique brokerages' }, reason: 'Clearer focus' };
async function requestChange() {
  const { run: r } = await run('strategist', [{ lookups: [], output: report(), actions: [change] }]);
  return ownerDb.approval.findUnique({ where: { id: r.output.actions[0].approvalId } });
}
const decide = (http, a, over = {}) => http.post(`${base}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash, ...over });

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser();
});
beforeEach(async () => {
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  base = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
  await setLevel(2);
});
afterAll(closeAll);

describe('running agents', () => {
  it('runs in the background and stores the result, cost and message trail', async () => {
    const { run: r, requests } = await run('analyzer', [{ lookups: [], output: report({ items: [{ kind: 'fact', text: 'Made up', source: 'the internet' }] }) }]);
    expect(r).toMatchObject({ status: 'completed', model: 'fake:scripted', steps: 1, costUsd: 0.001 });
    expect(r.output.items[0].kind).toBe('assumption');
    expect(r.messages.map((m) => m.messageType)).toEqual(['task.delegate', 'task.complete']);
    expect(requests[0].ctx).toMatchObject({ businessId: biz.id, workflowRunId: r.id, agentKey: 'analyzer' });
  });

  it('reads saved plans on request, but not another business\'s or private ones', async () => {
    const other = await createBusiness(alice.http, alice.workspaceId, { name: 'Other' });
    const [mine, foreign, secret] = await Promise.all([addPlan(biz.id, 'mine'), addPlan(other.id, 'foreign'), addPlan(biz.id, 'secret', true)]);
    const { requests } = await run('analyzer', [
      { lookups: [mine, foreign, secret].map((p) => ({ tool: 'plan.read', args: { planId: p.id } })), output: null },
      { lookups: [], output: report() }]);
    const seen = JSON.stringify(requests);
    expect(seen).toContain('content of mine');
    expect(seen).not.toContain('content of foreign');
    expect(seen).not.toContain('secret');
  });

  it('stops at the step limit, on cancel, and on model failure', async () => {
    await addPlan(biz.id, 'something to read');
    const looping = await run('analyzer', Array(2).fill({ lookups: [], output: null }).concat(new LLMError('quota', 'Daily limit reached')));
    expect(looping.run).toMatchObject({ status: 'failed', errorKind: 'quota', error: 'Daily limit reached' });
    expect(looping.requests).toHaveLength(3);

    const cancelled = await run('strategist', [async () => {
      const [r] = (await alice.http.get(`${base}/agent-runs?limit=1`)).body.data;
      await alice.http.post(`${base}/agent-runs/${r.id}/cancel`).expect(200);
      return { lookups: [], output: report(), actions: [{ tool: 'objective.propose', args: { title: 'Too late' }, reason: '' }] };
    }]);
    expect(cancelled.run).toMatchObject({ status: 'cancelled', output: null });
    expect(await ownerDb.businessObjective.count({ where: { businessId: biz.id } })).toBe(0);
  });

  it('does not repeat a run that was interrupted or already finished', async () => {
    const { run: r } = await run('analyzer', [{ lookups: [], output: report() }]);
    const job = jobOf(r.id);
    const again = runnerWith([]);
    await again.runner.run(job);
    await ownerDb.agentRun.update({ where: { id: r.id }, data: { status: 'running' } });
    await again.runner.run(job);
    expect(again.requests).toHaveLength(0);
    expect(await ownerDb.agentRun.findUnique({ where: { id: r.id } })).toMatchObject({ status: 'failed', errorKind: 'interrupted' });
  });

  it('refuses disabled agents, too many runs, viewers and other tenants', async () => {
    await alice.http.patch(`${base}/agents/sales`).send({ enabled: false }).expect(200);
    expect((await alice.http.post(`${base}/agents/sales/runs`).send({ instruction: 'x' })).status).toBe(409);
    expect((await alice.http.post(`${base}/agents/nobody/runs`).send({ instruction: 'x' })).status).toBe(404);
    expect((await bob.http.get(`${base}/agent-runs`)).status).toBe(404);
    for (let i = 0; i < 5; i++) await alice.http.post(`${base}/agents/planner/runs`).send({ instruction: 'x' }).expect(202);
    expect((await alice.http.post(`${base}/agents/planner/runs`).send({ instruction: 'x' })).status).toBe(409);
  });
});

describe('private runs', () => {
  it('use only private-capable AI, take no actions, and stay private when saved', async () => {
    const { run: r, requests } = await run('strategist', [{ output: report() }], { isPrivate: true });
    expect(requests[0].sensitivity).toBe('private');
    expect(requests[0].system).not.toContain('Tools:');
    const saved = await alice.http.post(`${base}/agent-runs/${r.id}/save-plan`).send({ title: 'Client notes' });
    expect(saved.body.data).toMatchObject({ isPrivate: true, source: 'agent', content: '# Result' });
    const next = await run('analyzer', [{ lookups: [], output: report() }]);
    expect(JSON.stringify(next.requests)).not.toContain('Client notes');
  });
});

describe('approvals', () => {
  it('acceptance 7: a change waits, then runs once when approved', async () => {
    const a = await requestChange();
    expect(a).toMatchObject({ status: 'pending', summary: 'Change the target market to: "Boutique brokerages"' });
    expect((await profile()).targetMarket).toBe('');
    const [one, two] = await Promise.all([decide(alice.http, a), decide(alice.http, a)]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    expect((await profile()).targetMarket).toBe('Boutique brokerages');
    expect(await ownerDb.auditLog.count({ where: { action: 'approval.executed', targetId: a.id } })).toBe(1);
  });

  it('acceptance 8: a rejected or expired request never runs', async () => {
    const a = await requestChange();
    await decide(alice.http, a, { decision: 'reject', reason: 'No' }).expect(200);
    expect((await decide(alice.http, a)).status).toBe(409);
    const late = await requestChange();
    await ownerDb.approval.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await decide(alice.http, late)).status).toBe(409);
    expect((await ownerDb.approval.findUnique({ where: { id: late.id } })).status).toBe('expired');
    expect((await profile()).targetMarket).toBe('');
  });

  it('acceptance 9: changed content is refused, and the app role cannot change it', async () => {
    const a = await requestChange();
    expect((await decide(alice.http, a, { payloadHash: '0'.repeat(64) })).status).toBe(409);
    await expect(withTenant({ workspaceId: alice.workspaceId, businessId: biz.id },
      (tx) => tx.approval.updateMany({ where: { id: a.id }, data: { args: { field: 'targetMarket', value: 'evil' } } }), { prisma: appDb })).rejects.toThrow(/permission denied/i);
    await ownerDb.approval.update({ where: { id: a.id }, data: { args: { field: 'targetMarket', value: 'evil' } } });
    expect((await decide(alice.http, a)).status).toBe(409);
    expect((await profile()).targetMarket).toBe('');
  });

  it('checks the rules again at approval time, and needs an admin', async () => {
    const a = await requestChange();
    await setLevel(1);
    expect((await decide(alice.http, a)).body.error.message).toContain('No longer allowed');
    await setLevel(2);
    await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'member' }).expect(201);
    expect((await decide(bob.http, a)).status).toBe(403);
    expect((await ownerDb.approval.findUnique({ where: { id: a.id } })).status).toBe('pending');
  });

  it('keeps valid actions that a later reply leaves out, and shows invalid ones as not done', async () => {
    const { run: r, requests } = await run('strategist', [
      { lookups: [], output: report(), actions: [change, { tool: 'memory.save', args: { category: 'pricing', content: 'x' }, reason: '' }] },
      { lookups: [], output: report({ summary: 'Both are saved' }), actions: [] }]);
    expect(requests[1].messages.at(-1).content).toContain('need no repeating');
    expect(r.output.actions.map((a) => [a.tool, a.status])).toEqual([['business.update_profile', 'waiting_for_approval'], ['memory.save', 'refused']]);
    expect(await ownerDb.approval.count({ where: { businessId: biz.id } })).toBe(1);
  });

  it('asks a person about a change that the agent dropped after looking something up, and drops the rest', async () => {
    const plan = await addPlan(biz.id, 'Spring plan');
    const { run: r, requests } = await run('strategist', [
      { lookups: [{ tool: 'plan.read', args: { planId: plan.id } }], output: null, actions: [change, { tool: 'objective.propose', args: { title: 'Win 5 brokers' }, reason: '' }] },
      { lookups: [], output: report(), actions: [] }]);
    expect(requests[1].messages[2].content).toContain('they are not done');
    expect(r.output.actions.map((a) => [a.tool, a.status])).toEqual([['business.update_profile', 'waiting_for_approval'], ['objective.propose', 'refused']]);
    expect((await ownerDb.approval.findFirst({ where: { businessId: biz.id } })).reason).toContain('left it out of its final answer');
  });

  it('keeps a valid action when only the corrected one with the same tool comes back', async () => {
    const save = (category, content) => ({ tool: 'memory.save', args: { category, content }, reason: '' });
    const { run: r } = await run('strategist', [
      { lookups: [], output: report(), actions: [save('process', 'one'), save('pricing', 'two')] },
      { lookups: [], output: report(), actions: [save('prices', 'two')] }]);
    expect(r.output.actions.map((a) => [a.args.content, a.status])).toEqual([['one', 'waiting_for_approval'], ['two', 'waiting_for_approval']]);
  });

  it('refuses tools the agent was not given and sends invalid arguments back once', async () => {
    // The analyzer has no action tools: the reply format drops the field entirely.
    const analyzer = await run('analyzer', [{ lookups: [], output: report(), actions: [change] }]);
    expect(analyzer.run.output.actions).toEqual([]);
    const { run: r, requests } = await run('strategist', [
      { lookups: [], output: report(), actions: [{ ...change, args: { field: 'autonomyLevel', value: '4' } }] },
      { lookups: [], output: report(), actions: [{ tool: 'objective.propose', args: { title: 'Win 5 brokers' }, reason: '' }] }]);
    expect(requests[1].messages.at(-1).content).toContain('Invalid arguments');
    // The user sees the invalid attempt too, as not done.
    expect(r.output.actions.map((a) => [a.tool, a.status])).toEqual([['business.update_profile', 'refused'], ['objective.propose', 'done']]);
    expect((await profile()).autonomyLevel).toBe(2);
    expect(await ownerDb.auditLog.count({ where: { action: 'agent.objective.propose', actorType: 'agent', targetId: r.id } })).toBe(1);
  });
});
