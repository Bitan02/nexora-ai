import { converse, getAgent, listAgents, planJob, plannableTeam, taskJob } from '../src/index.js';

const TODAY = '2026-12-21';

/** Run one case with the real prompts, validation and checks. `ask` is a live model or a recording. */
export async function runCase(c, ask) {
  const agent = getAgent(c.agent);
  const run = { instruction: c.instruction, purpose: c.kind === 'plan' ? 'plan' : 'work', isPrivate: false };
  const common = { run, agent, today: TODAY };
  const job = c.kind === 'plan'
    ? planJob({ ...common, ctx: { data: { ...c.data, overall_goal: c.instruction }, wf: { wf: {} } }, team: plannableTeam(listAgents(), { web: c.web, isPrivate: false }) })
    : taskJob({ ...common, ctx: { data: c.data, autonomyLevel: 2 }, web: c.web, readData: async () => ({ error: 'Not found' }) });
  const { output, planned = [] } = await converse(job, { maxSteps: agent.limits.maxSteps, ask });
  return { ...output, planned };
}

/** @returns {{ passed: string[], failed: string[] }} */
export function score(c, output) {
  const passed = [], failed = [];
  for (const [name, check] of Object.entries(c.checks)) (check(output) ? passed : failed).push(name);
  return { passed, failed };
}
