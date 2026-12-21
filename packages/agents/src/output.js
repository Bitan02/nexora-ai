import { z } from 'zod';

/** What every agent returns. Claims are typed, so a guess can't pass as a fact. */
export const reportSchema = z.object({
  summary: z.string().min(1).max(2000),
  items: z.array(z.object({
    kind: z.enum(['fact', 'estimate', 'assumption', 'recommendation']),
    text: z.string().min(1).max(1000),
    source: z.string().max(100).nullish().describe('Required for facts: one of the listed source ids'),
  })).min(1).max(25),
  deliverable: z.string().max(20_000).describe('The full work product in markdown'),
});

/**
 * Deterministic check: a "fact" must cite a source the agent was actually given.
 * Anything else is relabelled as an assumption, whatever the model claims.
 * @param {z.infer<typeof reportSchema>} output
 * @param {Set<string>} sources
 */
export function checkFacts(output, sources) {
  let relabelled = 0;
  const items = output.items.map((i) => {
    if (i.kind !== 'fact' || (i.source && sources.has(i.source))) return { ...i, source: i.source ?? null };
    relabelled += 1;
    return { ...i, kind: 'assumption', source: null };
  });
  return { ...output, items, checks: { relabelledFacts: relabelled } };
}
