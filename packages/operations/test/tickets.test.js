import { describe, it, expect } from 'vitest';
import { openClaims, ticketFields } from '../src/tickets.js';

describe('drafts of answers', () => {
  it('marks numbers and promised times that nobody gave the AI', () => {
    expect(openClaims('You get 90% off. We come back to you by tomorrow or on Friday, guaranteed.', new Set())).toEqual(['90', 'tomorrow', 'friday', 'guaranteed']);
    expect(openClaims('Money back within 14 days, but not within two weeks.', new Set(['14']))).toEqual(['within two weeks']);
    expect(openClaims('Hello Dana, I will check this and come back to you.', new Set())).toEqual([]);
  });
  it('takes tickets without contact details, but no broken addresses', () => {
    expect(ticketFields.parse({ subject: 'Hi', message: 'x', email: '' })).toMatchObject({ email: null, customerName: '' });
    expect(ticketFields.safeParse({ subject: 'Hi', message: 'x', email: 'a@b.test\nBcc: c@d.test' }).success).toBe(false);
  });
});
