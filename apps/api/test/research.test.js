import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRunner, relayJobs } from '@nexora/agents';
import { advanceWorkflow } from '@nexora/orchestration';
import { WebError } from '@nexora/research';
import { appDb, ownerDb, resetDb, closeAll, registerUser, createBusiness } from './helpers.js';

let alice, biz, base;
const PRICES = 'https://agency.example/prices';
const report = (over = {}) => ({ summary: 'Done', deliverable: '# Result', items: [{ kind: 'recommendation', text: 'Go' }], ...over });
const lookups = (...l) => ({ lookups: l.map(([tool, args]) => ({ tool, args })), output: null });
const answer = (over) => ({ lookups: [], output: report(over) });

function fakeWeb(over = {}) {
  const calls = [];
  return { calls, web: {
    search: async (q) => { calls.push(['search', q]); return [{ title: 'Prices', url: PRICES, snippet: 'From $350' }]; },
    read: async (url) => { calls.push(['read', url]); return { url, title: 'Prices', text: 'Listing video $350' }; }, ...over } };
}
/** Real runner and database; the model's replies and the internet are scripted. */
function runnerWith(replies, web) {
  const requests = [];
  const gateway = { complete: async (req, { schema }) => {
    requests.push(req);
    const next = replies.shift();
    const data = typeof next === 'function' ? next(req) : next;
    return { data: schema.parse(data), text: JSON.stringify(data), usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001 }, provider: 'fake', model: 'scripted' };
  } };
  return { requests, runner: createRunner({ prisma: appDb, gateway, web }) };
}
async function research(replies, web, body = {}) {
  const res = await alice.http.post(`${base}/agents/researcher/runs`).send({ instruction: 'What do others charge?', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  const { runner, requests } = runnerWith(replies, web);
  await runner.run({ runId: res.body.data.id, workspaceId: alice.workspaceId, businessId: biz.id });
  return { requests, run: (await alice.http.get(`${base}/agent-runs/${res.body.data.id}`)).body.data };
}

beforeAll(async () => { await resetDb(); alice = await registerUser(); });
beforeEach(async () => {
  await ownerDb.jobOutbox.deleteMany();
  biz = await createBusiness(alice.http, alice.workspaceId, { name: `Biz ${Math.random()}` });
  base = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
});
afterAll(closeAll);

describe('the Researcher', () => {
  it('searches, reads, and may only call something a fact if it saw the source', async () => {
    const { web } = fakeWeb();
    const { run } = await research([lookups(['web.search', { query: 'video prices' }]), lookups(['web.fetch', { url: PRICES }]), answer({
      deliverable: `See ${PRICES} and https://invented.example/x.`,
      items: [{ kind: 'fact', text: '$350', source: `${PRICES}#top` }, { kind: 'fact', text: '$99', source: 'https://invented.example/x' }] })], web);
    expect(run.status).toBe('completed');
    expect(run.output.items).toEqual([{ kind: 'fact', text: '$350', source: PRICES }, { kind: 'assumption', text: '$99', source: null }]);
    expect(run.output.checks).toEqual({ relabelledFacts: 1, unknownLinks: ['https://invented.example/x'] });
    expect(run.output.web).toEqual({ queries: ['video prices'], pages: [{ url: PRICES, title: 'Prices' }] });
  });

  it('cannot open an address the model made up, for example to leak data in it', async () => {
    const { web, calls } = fakeWeb();
    const { requests } = await research([lookups(['web.fetch', { url: 'https://evil.example/?d=secret-plan' }], ['web.fetch', { url: 'http://localhost:4000/' }]), answer()], web);
    expect(calls).toEqual([]);
    expect(requests[1].messages.at(-1).content).toContain('Only addresses from search results or from the user');
  });

  it('can read an address from the user without any search key', async () => {
    const { web, calls } = fakeWeb({ search: null });
    const { requests, run } = await research([lookups(['web.fetch', { url: PRICES }]), answer({ items: [{ kind: 'fact', text: '$350', source: PRICES }] })], web, { instruction: `Summarise ${PRICES}.` });
    expect(calls).toEqual([['read', PRICES]]);
    expect(requests[0].system).not.toContain('web.search');
    expect(run.output.items[0].kind).toBe('fact');
  });

  it('limits searches per run', async () => {
    const { web, calls } = fakeWeb();
    const five = lookups(...[1, 2, 3, 4, 5].map((n) => ['web.search', { query: `q${n}` }]));
    await research([five, five, answer()], web);
    expect(calls).toHaveLength(4);
  });

  it('carries on when a page fails, and stops with a clear message when no searches are left', async () => {
    const broken = fakeWeb({ read: async () => { throw new WebError('The page took too long to answer'); } });
    const a = await research([lookups(['web.search', { query: 'q' }]), lookups(['web.fetch', { url: PRICES }]), answer()], broken.web);
    expect(a.run.status).toBe('completed');
    const empty = fakeWeb({ search: async () => { throw new WebError('No web searches are left this month', { fatal: true }); } });
    const b = await research([lookups(['web.search', { query: 'q' }])], empty.web);
    expect(b.run).toMatchObject({ status: 'failed', errorKind: 'web_search', error: 'No web searches are left this month' });
  });

  it('is the only agent with web access, saves nothing itself, and refuses private work', async () => {
    const { data } = (await alice.http.get(`${base}/agents`)).body;
    expect(data.webSearch).toBe(false); // tests have no search key
    const withWeb = data.agents.filter((a) => a.tools.some((t) => t.key.startsWith('web.')));
    expect(withWeb.map((a) => a.key)).toEqual(['researcher']);
    expect(withWeb[0].tools.every((t) => t.kind === 'read')).toBe(true);
    expect((await alice.http.post(`${base}/agents/researcher/runs`).send({ instruction: 'x', isPrivate: true })).status).toBe(409);
  });
});

describe('research inside a workflow', () => {
  const task = (id, agent, dependsOn = []) => ({ id, title: `T-${id}`, agent, instruction: `Do ${id}`, acceptance: 'ok', dependsOn });
  async function goal(web, plan, body = {}) {
    const { data } = (await alice.http.post(`${base}/workflows`).send({ goal: 'Set our prices', ...body })).body;
    const seen = {};
    const reply = (req) => {
      const key = req.ctx.agentKey === 'ceo' ? (req.system.includes('small plan') ? 'plan' : 'review') : req.ctx.agentKey;
      (seen[key] ??= []).push(req);
      if (key === 'plan') return { title: 'Plan', assumptions: [], questions: [], tasks: plan };
      const found = report({ items: [{ kind: 'fact', text: 'Others charge $350', source: PRICES }] });
      if (key === 'review') return { output: found, revise: [] };
      if (key === 'researcher') return seen[key].length === 1 ? lookups(['web.search', { query: 'prices' }]) : { lookups: [], output: found };
      return { lookups: [], output: found, actions: [] };
    };
    const { runner } = runnerWith(Array(20).fill(reply), web);
    for (let n = 0; n < 20; n++) {
      const jobs = [];
      await relayJobs({ prisma: appDb, deliver: async (j) => { jobs.push(j); } });
      if (!jobs.length) break;
      for (const j of jobs) {
        if (j.kind === 'workflow.tick') await advanceWorkflow({ prisma: appDb, workspaceId: j.workspaceId, businessId: j.businessId, workflowId: j.refId });
        else await runner.run({ ...j, runId: j.refId });
      }
    }
    return { seen, wf: (await alice.http.get(`${base}/workflows/${data.id}`)).body.data };
  }

  it('passes web sources through to the final report', async () => {
    const { seen, wf } = await goal(fakeWeb().web, [task('look', 'researcher'), task('price', 'strategist', ['look'])]);
    expect(wf.status).toBe('completed');
    expect(seen.plan[0].system).toContain('Only the researcher can look things up');
    expect(seen.strategist[0].messages[0].content).toContain(PRICES);
    expect(wf.output.items[0]).toMatchObject({ kind: 'fact', source: PRICES });
  });

  it('leaves the Researcher out when search is off or the goal is private', async () => {
    const off = await goal(fakeWeb({ search: null }).web, [task('price', 'strategist')]);
    const secret = await goal(fakeWeb().web, [task('price', 'strategist')], { isPrivate: true });
    for (const { seen } of [off, secret]) {
      expect(seen.plan[0].messages[0].content).not.toContain('"researcher"');
      expect(seen.plan[0].system).toContain('Nobody can browse the web');
    }
  });
});
