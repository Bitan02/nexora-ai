import { describe, expect, it } from 'vitest';
import { converse } from '../src/index.js';

const fail = (kind, attempts) => Object.assign(new Error(kind), { kind, attempts });
const job = () => ({
  system: 's', first: (chars) => `first ${chars ?? 'full'}`, schema: () => null,
  handle: async (data) => (data === 'more' ? { feedback: [{ source: 'https://a.test', text: 'x'.repeat(6000) }] } : { result: data }),
});

/** Answers from a list; errors are thrown. Keeps what was asked. */
function ai(answers) {
  const asked = [];
  return { asked, ask: async (q) => { asked.push(q); const a = answers.shift(); if (a instanceof Error) throw a; return { data: a, text: 't'.repeat(20_000) }; } };
}

describe('requests that are too long for every AI', () => {
  it('are sent again shorter, and the sources stay readable', async () => {
    const { asked, ask } = ai(['more', fail('too_large'), fail('too_large'), fail('schema_validation', [{ error: 'too_large' }]), 'done']);
    expect(await converse(job(), { maxSteps: 3, ask })).toBe('done');
    const size = asked.map((q) => JSON.stringify(q.messages).length);
    expect(size[1]).toBeGreaterThan(17_000);
    expect(size[2]).toBeLessThan(11_000);
    expect(size[3]).toBeLessThan(6000);
    expect(size[4]).toBeLessThan(2500);
    expect(asked.map((q) => q.maxOutputTokens)).toEqual([undefined, undefined, 4000, 4000, 2500]);
    expect(asked[4].messages.at(-1).content).toContain('https://a.test');
    expect(asked[4].messages.at(-1).content).toContain('5600 more characters exist');
    expect(asked.map((q) => q.step)).toEqual([1, 2, 2, 2, 2]);
  });

  it('give up after the shortest version, and other errors are not repeated', async () => {
    const long = ai([1, 2, 3, 4, 5].map(() => fail('too_large')));
    await expect(converse(job(), { maxSteps: 3, ask: long.ask })).rejects.toMatchObject({ kind: 'too_large' });
    expect(long.asked).toHaveLength(4);
    const busy = ai([fail('rate_limit', [{ error: 'too_large' }])]);
    await expect(converse(job(), { maxSteps: 3, ask: busy.ask })).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(busy.asked).toHaveLength(1);
  });

  it('waits for a limit per minute and goes on from there, but not for a daily limit', async () => {
    const waited = [];
    const sleep = async (ms) => { waited.push(ms); };
    const limit = (retryAfterMs) => Object.assign(fail('rate_limit'), { retryAfterMs });
    const soon = ai(['more', limit(20_000), 'done']);
    expect(await converse(job(), { maxSteps: 3, ask: soon.ask, sleep })).toBe('done');
    expect(waited).toEqual([21_000]);
    expect(soon.asked[2].messages).toHaveLength(3);
    await expect(converse(job(), { maxSteps: 3, ask: ai([limit(3_600_000)]).ask, sleep })).rejects.toMatchObject({ kind: 'rate_limit' });
    await expect(converse(job(), { maxSteps: 3, ask: ai([1, 2, 3, 4, 5].map(() => limit(1000))).ask, sleep })).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(waited).toHaveLength(5);
  });
});
