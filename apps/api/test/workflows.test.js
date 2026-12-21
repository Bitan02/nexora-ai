import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import http from 'node:http';
import { LLMError } from '@nexora/llm-gateway';
import { createRunner, orderTasks, relayJobs, STALE_MS } from '@nexora/agents';
import { advanceWorkflow } from '@nexora/orchestration';
import { app, appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, bob, biz, base;
const report = (summary, over = {}) => ({ summary, deliverable: `# ${summary}`, items: [{ kind: 'recommendation', text: 'Do it' }], ...over });
const task = (id, agent, dependsOn = []) => ({ id, title: `Title ${id}`, agent, instruction: `Do ${id}`, acceptance: `${id} is good`, dependsOn });
const DIAMOND = [task('final', 'planner', ['copy', 'swot']), task('swot', 'analyzer'), task('copy', 'marketing')];
const planOf = (tasks, over = {}) => ({ title: 'The plan', assumptions: ['Small team'], questions: [], tasks, ...over });

/**
 * Real database, outbox, scheduler and runner. Only the model's replies are scripted, per kind of request:
 * plan, review, or the title of a task.
 */
function world(script) {
  const seen = [];
  const next = (key) => { const s = script[key]; return Array.isArray(s) ? s.shift() : s; };
  const gateway = { complete: async (req, { schema }) => {
    const text = req.messages[0].content;
    const key = req.ctx.agentKey === 'ceo' ? (req.system.includes('small plan') ? 'plan' : 'review') : text.match(/Title (\w+)/g).at(-1).slice(6);
    seen.push({ key, req });
    let data = next(key) ?? (key === 'review' ? { output: report('Final'), revise: [] } : { output: report(`${key} result`) });
    if (typeof data === 'function') data = await data(req);
    if (data instanceof Error) throw data;
    if (req.ctx.agentKey !== 'ceo') data = { actions: [], ...data };
    return { data: schema.parse(data), text: JSON.stringify(data), usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001 }, provider: 'fake', model: 'scripted' };
  } };
  const runner = createRunner({ prisma: appDb, gateway });
  const work = (job) => (job.kind === 'workflow.tick'
    ? advanceWorkflow({ prisma: appDb, workspaceId: job.workspaceId, businessId: job.businessId, workflowId: job.refId })
    : runner.run({ ...job, runId: job.refId, recheck: job.kind === 'agent.recheck' }));
  const due = async (aheadMs = 0) => { const jobs = []; await relayJobs({ prisma: appDb, deliver: async (j) => { jobs.push(j); }, now: new Date(Date.now() + aheadMs) }); return jobs; };
  /** Work like a worker pool until nothing is left: every due job of a round runs at the same time. */
  const drain = async (aheadMs) => { for (let n = 0; n < 40; n++) { const jobs = await due(aheadMs); if (!jobs.length) return; await Promise.all(jobs.map(work)); } throw new Error('never finished'); };
  return { seen, work, due, drain, count: (key) => seen.filter((s) => s.key === key).length };
}

const begin = async (body = {}) => {
  const res = await alice.http.post(`${base}/workflows`).send({ goal: 'Win more brokers', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return res.body.data.id;
};
const get = async (id) => (await alice.http.get(`${base}/workflows/${id}`)).body.data;
const command = (id, c, user = alice) => user.http.post(`${base}/workflows/${id}/${c}`);
const statuses = (wf) => wf.tasks.map((t) => t.status);

beforeAll(async () => { await resetDb(); alice = await registerUser(); bob = await registerUser(); });
beforeEach(async () => {
  await ownerDb.jobOutbox.deleteMany();
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  base = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
});
afterAll(closeAll);

describe('planning', () => {
  it('orders tasks by dependency and rejects cycles, unknown ids and duplicates', () => {
    expect(orderTasks(DIAMOND).tasks.map((t) => [t.position, t.agentKey, t.dependsOn])).toEqual([[1, 'analyzer', []], [2, 'marketing', []], [3, 'planner', [1, 2]]]);
    expect(orderTasks([task('a', 'sales', ['b']), task('b', 'sales', ['a'])]).problem).toContain('wait for each other');
    expect(orderTasks([task('a', 'sales', ['x'])]).problem).toContain('does not exist');
    expect(orderTasks([task('a', 'sales'), task('a', 'sales')]).problem).toContain('same id');
  });

  it('sends an impossible plan back to the CEO', async () => {
    const w = world({ plan: [planOf([task('a', 'sales', ['a'])]), planOf([task('a', 'sales')])] });
    const id = await begin();
    await w.drain();
    expect((await get(id)).status).toBe('completed');
    expect(w.seen[1].req.messages.at(-1).content).toContain('wait for each other');
  });

  it('offers only agents that are turned on', async () => {
    await alice.http.patch(`${base}/agents/sales`).send({ enabled: false }).expect(200);
    const w = world({ plan: planOf([task('a', 'sales')]) });
    const id = await begin();
    await w.drain();
    expect(await get(id)).toMatchObject({ status: 'failed', tasks: [] });
    expect(w.seen[0].req.messages[0].content).not.toContain('"sales"');
  });

  it('asks the owner once, then plans with the answer', async () => {
    const w = world({ plan: [planOf([], { questions: ['Which city?'] }), planOf([task('a', 'sales')])] });
    const id = await begin();
    await w.drain();
    expect(await get(id)).toMatchObject({ status: 'needs_input', questions: ['Which city?'] });
    await alice.http.post(`${base}/workflows/${id}/answer`).send({ answer: 'Austin' }).expect(200);
    await w.drain();
    expect((await get(id)).status).toBe('completed');
    expect(w.seen[1].req.messages[0].content).toContain('Austin');
    expect((await alice.http.post(`${base}/workflows/${id}/answer`).send({ answer: 'x' })).status).toBe(409);
  });
});

describe('running tasks', () => {
  it('runs independent tasks together, passes results on, and writes one report', async () => {
    const w = world({ plan: planOf(DIAMOND) });
    const id = await begin();
    await w.drain();
    const wf = await get(id);
    expect(wf).toMatchObject({ status: 'completed', title: 'The plan', output: { summary: 'Final' } });
    expect(statuses(wf)).toEqual(['completed', 'completed', 'completed']);
    expect(w.seen.map((s) => s.key).slice(1, 3).sort()).toEqual(['copy', 'swot']);
    const text = (key) => w.seen.find((s) => s.key === key).req.messages[0].content;
    expect(text('final')).toContain('copy result');
    expect(text('copy')).not.toContain('swot result');
    expect(new Set(w.seen.map((s) => s.req.ctx.workflowRunId))).toEqual(new Set([id]));
    // CEO and specialist runs stay out of the list of single runs.
    expect((await alice.http.get(`${base}/agent-runs`)).body.data).toEqual([]);
  });

  it('cannot turn a colleague\'s guess into a fact', async () => {
    const w = world({ plan: planOf([task('a', 'analyzer')]),
      a: { output: report('a result', { items: [{ kind: 'assumption', text: 'Market is huge' }, { kind: 'fact', text: 'Goal given', source: 'request' }] }) },
      review: { output: report('Final', { items: [{ kind: 'fact', text: 'Market is huge', source: 'task:1' }, { kind: 'fact', text: 'Goal given', source: 'request' }] }), revise: [] } });
    const id = await begin();
    await w.drain();
    expect((await get(id)).output.items.map((i) => i.kind)).toEqual(['assumption', 'fact']);
  });

  it('sends weak work back once, updates what depends on it, and repeats no actions', async () => {
    const w = world({ plan: planOf([task('goal', 'strategist'), task('next', 'planner', ['goal']), task('other', 'sales')]),
      goal: [{ output: report('v1'), actions: [{ tool: 'objective.propose', args: { title: 'Win 5' }, reason: '' }] }, { output: report('v2') }],
      review: [{ output: report('Draft'), revise: [{ task: 1, feedback: 'Too vague' }] }, { output: report('Final') }] });
    const id = await begin();
    await w.drain();
    expect((await get(id))).toMatchObject({ status: 'completed', reviews: 2, output: { summary: 'Final' } });
    expect([w.count('goal'), w.count('next'), w.count('other')]).toEqual([2, 2, 1]);
    const second = w.seen.filter((s) => s.key === 'goal')[1].req;
    expect(second.messages[0].content).toContain('Too vague');
    expect(second.system).not.toContain('objective.propose');
    expect(w.seen.filter((s) => s.key === 'next')[1].req.messages[0].content).toContain('v2');
    expect(await ownerDb.businessObjective.count({ where: { businessId: biz.id } })).toBe(1);
  });

  it('skips what depends on a failed task and still reports on the rest', async () => {
    const w = world({ plan: planOf(DIAMOND), swot: new LLMError('content_filter', 'Refused') });
    const id = await begin();
    await w.drain();
    const wf = await get(id);
    expect(wf.status).toBe('completed');
    expect(statuses(wf)).toEqual(['failed', 'completed', 'skipped']);
    expect(w.count('swot')).toBe(1);
  });

  it('tries a rate-limited task once more, later', async () => {
    const w = world({ plan: planOf([task('a', 'sales')]), a: [new LLMError('rate_limit', 'Slow down')] });
    const id = await begin();
    await w.drain();
    expect(await get(id)).toMatchObject({ status: 'running' });
    await w.drain(61_000);
    expect((await get(id)).status).toBe('completed');
    expect(w.count('a')).toBe(2);
  });
});

describe('stopping and continuing', () => {
  it('stops when the budget runs out, and continues where it was on retry', async () => {
    const w = world({ plan: planOf(DIAMOND), final: [new LLMError('budget_exceeded', 'Workflow AI budget reached')] });
    const id = await begin({ budgetUsd: 0.1 });
    await w.drain();
    expect(await get(id)).toMatchObject({ status: 'failed', errorKind: 'budget_exceeded' });
    expect(w.count('review')).toBe(0);
    expect(w.seen[0].req.ctx.workflowBudgetUsd).toBe(0.1);
    await command(id, 'retry').expect(200);
    await w.drain();
    expect((await get(id)).status).toBe('completed');
    expect([w.count('plan'), w.count('swot'), w.count('final')]).toEqual([1, 1, 2]);
  });

  it('pause lets current work finish but starts nothing new', async () => {
    let id;
    const w = world({ plan: planOf(DIAMOND), swot: async () => { await command(id, 'pause').expect(200); return { output: report('swot result') }; } });
    id = await begin();
    await w.drain();
    expect(await get(id)).toMatchObject({ status: 'paused' });
    expect(w.count('final')).toBe(0);
    await command(id, 'resume').expect(200);
    await w.drain();
    expect(statuses(await get(id))).toEqual(['completed', 'completed', 'completed']);
    expect(w.count('swot')).toBe(1);
  });

  it('cancel stops everything and discards work in progress', async () => {
    let id;
    const w = world({ plan: planOf(DIAMOND), swot: async () => { await command(id, 'cancel').expect(200); return { output: report('late') }; } });
    id = await begin();
    await w.drain();
    const wf = await get(id);
    expect(wf.status).toBe('cancelled');
    expect(wf.tasks[2].status).toBe('cancelled');
    expect(wf.runs.find((r) => r.taskId === wf.tasks[0].id).status).toBe('cancelled');
    expect(w.count('final') + w.count('review')).toBe(0);
    expect((await command(id, 'resume')).status).toBe(409);
  });

  it('continues after a worker dies in the middle of a task', async () => {
    const w = world({ plan: planOf([task('a', 'analyzer'), task('b', 'sales', ['a'])]) });
    const id = await begin();
    let job;
    while (!job) { // work until task a is queued, then "die" right after claiming it
      const jobs = await w.due();
      job = jobs.find((j) => j.kind === 'agent.run' && w.count('plan'));
      for (const j of jobs) if (j !== job) await w.work(j);
    }
    await ownerDb.agentRun.update({ where: { id: job.refId }, data: { status: 'running', startedAt: new Date() } });
    await w.work(job); // the queue delivers the job again to another worker
    await w.drain();
    const wf = await get(id);
    expect(statuses(wf)).toEqual(['completed', 'completed']);
    expect(wf.runs.filter((r) => r.taskId === wf.tasks[0].id).map((r) => r.status)).toEqual(['failed', 'completed']);
    expect(w.count('plan')).toBe(1);
  });

  it('recovers when the queue loses its jobs, and leaves a healthy long run alone', async () => {
    const w = world({ plan: planOf([task('a', 'sales')]) });
    const id = await begin();
    for (const j of await w.due()) await w.work(j);
    await w.due(); // the plan's job is taken from the outbox and lost
    await w.drain();
    expect(w.count('plan')).toBe(0);
    await w.drain(STALE_MS + 1000);
    expect((await get(id)).status).toBe('completed');

    const run = await ownerDb.agentRun.create({ data: { workspaceId: alice.workspaceId, businessId: biz.id, agentKey: 'sales', agentVersion: '1', instruction: 'x', status: 'running', startedAt: new Date() } });
    await w.work({ kind: 'agent.recheck', workspaceId: alice.workspaceId, businessId: biz.id, refId: run.id });
    expect((await ownerDb.agentRun.findUnique({ where: { id: run.id } })).status).toBe('running');
  });

  it('handles the same step arriving twice at once without starting work twice', async () => {
    const w = world({ plan: planOf(DIAMOND) });
    const id = await begin();
    const jobs = await w.due();
    await Promise.all([...jobs, ...jobs, ...jobs].map(w.work));
    expect(await ownerDb.agentRun.count({ where: { workflowId: id } })).toBe(1);
    await w.drain();
    expect((await get(id)).runs).toHaveLength(5);
  });
});

describe('access', () => {
  it('keeps private workflows on local AI, all the way through', async () => {
    const w = world({ plan: planOf(DIAMOND) });
    const id = await begin({ isPrivate: true });
    await w.drain();
    expect((await get(id)).status).toBe('completed');
    expect(w.seen.length).toBe(5);
    expect(new Set(w.seen.map((s) => s.req.sensitivity))).toEqual(new Set(['private']));
  });

  it('blocks other tenants and viewers, limits open workflows, and never lets people run the CEO as an agent', async () => {
    const id = await begin();
    for (const path of ['workflows', `workflows/${id}`, 'tasks', 'events']) expect((await bob.http.get(`${base}/${path}`)).status).toBe(404);
    await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'viewer' }).expect(201);
    expect((await bob.http.get(`${base}/workflows/${id}`)).status).toBe(200);
    expect((await command(id, 'cancel', bob)).status).toBe(403);
    expect((await alice.http.post(`${base}/agents/ceo/runs`).send({ instruction: 'x' })).status).toBe(404);
    const other = await createBusiness(alice.http, alice.workspaceId, { name: 'Other' });
    expect((await alice.http.get(`/workspaces/${alice.workspaceId}/businesses/${other.id}/workflows/${id}`)).status).toBe(404);
    await begin(); await begin();
    expect((await alice.http.post(`${base}/workflows`).send({ goal: 'x' })).status).toBe(409);
  });

  it('tells open pages about changes in their own business only', async () => {
    const server = app.listen(0);
    const other = await createBusiness(alice.http, alice.workspaceId, { name: 'Quiet' });
    const listen = (businessId) => new Promise((resolve) => {
      const s = { n: 0 };
      s.req = http.get({ port: server.address().port, path: `/api/v1/workspaces/${alice.workspaceId}/businesses/${businessId}/events`, headers: { Authorization: `Bearer ${alice.token}` } }, (res) => {
        s.type = res.headers['content-type'];
        res.on('data', (d) => { s.n += (String(d).match(/event: changed/g) ?? []).length; resolve(s); });
      });
    });
    const [mine, quiet] = await Promise.all([listen(biz.id), listen(other.id)]);
    await new Promise((r) => { setTimeout(r, 200); }); // subscription is set up in the background
    await begin();
    await expect.poll(() => mine.n).toBe(2);
    expect(quiet.n).toBe(1);
    expect(mine.type).toContain('text/event-stream');
    mine.req.destroy(); quiet.req.destroy();
    await new Promise((r) => { server.close(r); });
  });
});
