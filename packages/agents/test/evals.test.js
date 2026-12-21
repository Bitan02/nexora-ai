import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { CASES } from '../evals/cases.js';
import { runCase, score } from '../evals/harness.js';

/**
 * Replays real AI replies saved by `npm run eval:live -w @nexora/agents -- --record`, so a change to the validation,
 * fact checks or web limits that breaks good answers shows up without calling an AI.
 * It can't judge a changed prompt: only the live run does that.
 */
describe('recorded agent replies', () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const file = new URL(`../evals/recorded/${c.id}.json`, import.meta.url);
      expect(existsSync(file), 'no recording yet').toBe(true);
      const { replies, failed } = JSON.parse(readFileSync(file, 'utf8'));
      const output = await runCase(c, async ({ schema }) => {
        const data = schema.parse(replies.shift());
        return { data, text: JSON.stringify(data) };
      });
      expect(replies).toHaveLength(0);
      expect(score(c, output).failed).toEqual(failed);
    });
  }
});
