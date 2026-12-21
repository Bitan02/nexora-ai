import { z } from 'zod';

/** What every agent returns. Claims are typed, so a guess can't pass as a fact. */
export const reportSchema = z.object({
  summary: z.string().min(1).max(2000),
  items: z.array(z.object({
    kind: z.enum(['fact', 'estimate', 'assumption', 'recommendation']),
    text: z.string().min(1).max(1000),
    source: z.string().max(500).nullish().describe('Required for facts: one of the listed source ids'),
  })).min(1).max(25),
  deliverable: z.string().max(20_000).describe('The full work product in markdown'),
});

/** Web addresses are compared in one normal form; other source ids stay as they are. */
export const sourceId = (s) => {
  if (!/^https?:\/\//i.test(s) || !URL.canParse(s)) return s;
  const u = new URL(s);
  u.hash = '';
  return u.href;
};

/** Web addresses written in a text. */
export const urlsIn = (text) => (text?.match(/https?:\/\/[^\s<>"'`)\]}]+/gi) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')).filter((u) => URL.canParse(u)).map(sourceId);

/**
 * Deterministic check: a "fact" must cite a source the agent was actually given.
 * Anything else is relabelled as an assumption, whatever the model claims.
 * @param {z.infer<typeof reportSchema>} output
 * Links in the text that the agent was never shown are listed, because models invent addresses.
 * @param {Set<string>} sources
 * @param {string[]} [givenLinks] addresses from the user
 */
export function checkFacts(output, sources, givenLinks = []) {
  let relabelled = 0;
  const items = output.items.map((i) => {
    const source = i.source ? sourceId(i.source.trim()) : null;
    if (i.kind !== 'fact' || sources.has(source)) return { ...i, source };
    relabelled += 1;
    return { ...i, kind: 'assumption', source: null };
  });
  const unknownLinks = [...new Set(urlsIn(`${output.summary} ${output.deliverable}`))].filter((u) => !sources.has(u) && !givenLinks.includes(u)).slice(0, 20);
  return { ...output, items, checks: { relabelledFacts: relabelled, unknownLinks } };
}
