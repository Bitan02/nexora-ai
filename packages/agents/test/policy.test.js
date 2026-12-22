import { describe, it, expect } from 'vitest';
import { TOOLS, checkFacts, decide, getAgent, listAgents, sendMessage } from '../src/index.js';

const strategist = getAgent('strategist');
const ask = (over) => decide({ agent: strategist, enabled: true, tool: 'business.update_profile', autonomyLevel: 3, ...over });

describe('policy', () => {
  it('skips the approval only with a rule, at level 4, for tools marked as harmless', () => {
    const save = (over) => ask({ tool: 'memory.save', hasRule: true, ...over }).decision;
    expect([1, 2, 3, 4].map((autonomyLevel) => save({ autonomyLevel }))).toEqual(['deny', 'approval', 'approval', 'automatic']);
    expect(save({ autonomyLevel: 4, hasRule: false })).toBe('approval');
    expect(save({ autonomyLevel: 4, isPrivate: true })).toBe('deny');
    expect(save({ autonomyLevel: 4, enabled: false })).toBe('deny');
    expect(ask({ autonomyLevel: 4, hasRule: true }).decision).toBe('approval'); // the business profile
    const harmless = Object.keys(TOOLS).filter((t) => TOOLS[t].automatable);
    expect(harmless).toEqual(['objective.activate', 'memory.save']); // adding one needs a decision here
    for (const t of harmless) expect(TOOLS[t]).toMatchObject({ kind: 'change', risk: 'low' });
  });
  it('explains every action that needs approval', () => {
    for (const [key, t] of Object.entries(TOOLS)) if (['change', 'external'].includes(t.kind)) { expect(t.effect, key).toMatch(/\.$/); expect(typeof t.target, key).toBe('function'); }
  });
  it('requires approval for changes at every level that allows them, including level 4', () => {
    expect([1, 2, 3, 4].map((autonomyLevel) => ask({ autonomyLevel }).decision)).toEqual(['deny', 'approval', 'approval', 'approval']);
  });
  it('allows drafts from level 2 and reads always', () => {
    expect([1, 2].map((autonomyLevel) => ask({ tool: 'objective.propose', autonomyLevel }).decision)).toEqual(['deny', 'allow']);
    expect(ask({ tool: 'plan.read', autonomyLevel: 1 }).decision).toBe('allow');
  });
  it('denies tools the agent was not given, unknown tools, disabled agents and private runs', () => {
    expect(ask({ agent: getAgent('analyzer') }).decision).toBe('deny');
    expect(ask({ tool: 'payment.send' }).decision).toBe('deny');
    expect(ask({ tool: 'constructor' }).decision).toBe('deny');
    expect(ask({ enabled: false }).decision).toBe('deny');
    expect(ask({ isPrivate: true }).decision).toBe('deny');
    expect(ask({ agent: undefined }).decision).toBe('deny');
  });
  it('has only known tools in every agent, none that pays, and none that lets an agent reach outside', () => {
    for (const a of listAgents()) for (const t of a.allowedTools) expect(TOOLS[t], `${a.key}: ${t}`).toBeDefined();
    const external = Object.keys(TOOLS).filter((t) => TOOLS[t].kind === 'external');
    expect(external).toEqual(['email.send', 'support.reply', 'hubspot.save_contacts', 'github.pull_request', 'instagram.post']); // adding one needs a decision here
    for (const agent of listAgents()) for (const tool of external) for (const autonomyLevel of [1, 2, 3, 4]) expect(ask({ agent, tool, autonomyLevel }).decision).toBe('deny');
    // A person may ask, but it still waits for approval and needs level 3.
    for (const [key, tool] of [['sales', 'email.send'], ['support', 'support.reply'], ['sales', 'hubspot.save_contacts'], ['creator', 'github.pull_request'], ['marketing', 'instagram.post']])
      expect([2, 3, 4].map((autonomyLevel) => ask({ agent: getAgent(key), tool, byPerson: true, autonomyLevel }).decision)).toEqual(['deny', 'approval', 'approval']);
  });
});

describe('facts', () => {
  it('relabels facts that cite nothing the agent was given', () => {
    const out = checkFacts({ summary: 's', deliverable: '', items: [
      { kind: 'fact', text: 'real', source: 'business_profile' }, { kind: 'fact', text: 'invented', source: 'Gartner 2026' }, { kind: 'fact', text: 'bare' },
    ] }, new Set(['business_profile']));
    expect(out.items.map((i) => i.kind)).toEqual(['fact', 'assumption', 'assumption']);
    expect(out.checks.relabelledFacts).toBe(2);
  });
});

describe('agent messages', () => {
  const run = { id: 'r', workspaceId: 'w', businessId: 'b' };
  it('stores valid messages under the tenant of the run', async () => {
    let saved;
    const tx = { agentMessage: { createMany: async ({ data }) => { saved = data[0]; } } };
    await sendMessage(tx, run, { sender: 'user', recipient: 'planner', messageType: 'task.delegate', payload: { instruction: 'go' } });
    expect(saved).toMatchObject({ runId: 'r', workspaceId: 'w', businessId: 'b', sender: 'user' });
  });
  it('rejects unknown parties, unknown types, wrong payloads and tenant fields', async () => {
    const good = { sender: 'user', recipient: 'planner', messageType: 'task.delegate', payload: { instruction: 'go' } };
    for (const bad of [{ recipient: 'hacker' }, { messageType: 'approval.grant' }, { payload: { instruction: 1 } }, { workspaceId: 'other' }]) {
      await expect(sendMessage({}, run, { ...good, ...bad })).rejects.toThrow();
    }
  });
});
