import { z } from 'zod';
import { reportSchema } from './output.js';

export const MAX_TASKS = 8;

/** What the CEO returns when planning. Questions are only offered the first time, so it can't ask forever. */
export function planSchema(agentKeys, { mayAsk }) {
  return z.object({
    title: z.string().min(1).max(120),
    assumptions: z.array(z.string().max(500)).max(10),
    ...(mayAsk ? { questions: z.array(z.string().max(500)).max(3).describe('Only if the goal cannot be planned without an answer. Then leave tasks empty. Usually empty.') } : {}),
    tasks: z.array(z.object({
      id: z.string().min(1).max(40),
      title: z.string().min(1).max(200),
      agent: z.enum(agentKeys),
      instruction: z.string().min(1).max(3000).describe('Complete, self-contained instructions'),
      acceptance: z.string().min(1).max(1000).describe('How to check that the result is good enough'),
      dependsOn: z.array(z.string()).max(MAX_TASKS).describe('ids of tasks whose results this one needs'),
    })).max(MAX_TASKS),
  });
}

/**
 * Check a plan in code and put its tasks in an order where dependencies come first.
 * @returns {{ problem: string } | { tasks: Array<{ position: number, dependsOn: number[], title: string, agentKey: string, instruction: string, acceptance: string }> }}
 */
export function orderTasks(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  if (ids.size !== tasks.length) return { problem: 'Two tasks have the same id' };
  for (const t of tasks) for (const d of t.dependsOn) if (!ids.has(d)) return { problem: `Task "${t.id}" depends on "${d}", which does not exist` };
  const position = new Map();
  let left = tasks;
  while (left.length) {
    const ready = left.filter((t) => t.dependsOn.every((d) => position.has(d)));
    if (!ready.length) return { problem: `These tasks wait for each other: ${left.map((t) => t.id).join(', ')}` };
    for (const t of ready) position.set(t.id, position.size + 1);
    left = left.filter((t) => !position.has(t.id));
  }
  return { tasks: tasks.map((t) => ({
    position: position.get(t.id), dependsOn: [...new Set(t.dependsOn)].map((d) => position.get(d)).sort((a, b) => a - b),
    title: t.title, agentKey: t.agent, instruction: t.instruction, acceptance: t.acceptance,
  })).sort((a, b) => a.position - b.position) };
}

/** The CEO's final report. On the first review it may send tasks back once. */
export const reviewSchema = (positions, { mayRevise }) => z.object({
  output: reportSchema,
  ...(mayRevise ? { revise: z.array(z.object({
    task: z.number().int().refine((n) => positions.includes(n), 'Unknown task number'),
    feedback: z.string().min(1).max(1500),
  })).max(MAX_TASKS).describe('Only tasks that clearly fail their acceptance criteria. Usually empty.') } : {}),
});

export const planRules = ({ canResearch }) => [
  'Your job now: turn the goal into a small plan for your team. You do not do the work yourself.',
  `- Use as few tasks as the goal needs: usually 2 to 4, never more than ${MAX_TASKS}. One agent per task.`,
  '- Pick the agent whose capabilities fit. Do not give a task to an agent that cannot do it; say so in assumptions instead.',
  '- Tasks run in parallel unless dependsOn says otherwise. Add a dependency only when a task needs the other result.',
  '- Agents see the business profile, the goal, and results of the tasks they depend on. Nothing else.',
  '- The team writes documents and drafts. Nobody can contact people, publish or pay. Do not plan such tasks.',
  canResearch
    ? '- Only the researcher can look things up on the web. Use it only when the goal needs current outside facts, such as competitors or prices, and let the tasks that need its findings depend on it.'
    : '- Nobody can browse the web. Do not plan research on the web; say in assumptions which outside facts are missing.',
];

export const REVIEW_RULES = [
  'Your job now: check the results of your team against the acceptance criteria, then write one final report for the owner.',
  '- output.deliverable: the combined, usable result in markdown. Keep the useful detail from the tasks; resolve contradictions.',
  '- State plainly what failed or is missing. Do not claim anything was sent, published or changed.',
  '- The owner can open the full result of every task below your report. Refer to it by its title where you were not shown everything.',
];
