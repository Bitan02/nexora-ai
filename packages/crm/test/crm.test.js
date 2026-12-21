import { describe, it, expect } from 'vitest';
import { asLead, fillIn, leadFields, leadPatch, leadsFromCsv, parseCsv } from '../src/index.js';

describe('CSV', () => {
  it('reads quotes, line breaks in fields, other separators and a byte order mark', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","line 1\nline 2"\r\n\r\n1,2')).toEqual([['a', 'b'], ['x, "y"', 'line 1\nline 2'], ['1', '2']]);
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
    expect(() => parseCsv('a\n"open')).toThrow(/never closed/);
  });
  it('finds the columns by name, in any order', () => {
    expect(leadsFromCsv('Company,E-Mail,First_Name,Last Name,Other\nAcme,a@b.test,Ann,Lee,x\nBolt,c@d.test,,,')).toEqual([
      { row: 2, name: 'Ann Lee', email: 'a@b.test', company: 'Acme', phone: '', notes: '' }, { row: 3, name: 'c@d.test', email: 'c@d.test', company: 'Bolt', phone: '', notes: '' }]);
    expect(() => leadsFromCsv('1,2\n3,4')).toThrow(/first line/);
    expect(() => leadsFromCsv('')).toThrow(/first line/);
  });
});

describe('lead fields', () => {
  it('normalises addresses and refuses line breaks', () => {
    expect(leadFields.parse({ name: ' Ann ', email: ' Ann@B.TEST ' })).toMatchObject({ name: 'Ann', email: 'ann@b.test', stage: 'new', doNotContact: false });
    expect(leadFields.parse({ name: 'Ann', email: '' }).email).toBe(null);
    for (const bad of [{ name: 'A\nBcc: x' }, { name: '' }, { name: 'A', email: 'nope' }, { name: 'A', email: 'a@b.test,c@d.test' }, { name: 'A', stage: 'x' }, { name: 'A', hubspotId: '1' }]) expect(leadFields.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it('a change contains only what was sent', () => {
    expect(leadPatch.parse({ stage: 'won' })).toEqual({ stage: 'won' });
    expect(leadPatch.parse({ email: '', value: null })).toEqual({ email: null, value: null });
    expect(leadPatch.safeParse({ workspaceId: 'x' }).success).toBe(false);
  });
});

describe('filling in emails', () => {
  const lead = { name: 'Ann Lee', company: 'Acme' };
  it('uses the lead, and refuses anything unknown, missing or incomplete', () => {
    expect(fillIn('Hi {{first_name}} ({{ name }}) of {{company}}', lead)).toBe('Hi Ann (Ann Lee) of Acme');
    expect(() => fillIn('{{email}}', lead)).toThrow(/unknown/);
    expect(() => fillIn('{{constructor}}', lead)).toThrow(/unknown/);
    expect(() => fillIn('{{first_name', lead)).toThrow(/not complete/);
    expect(() => fillIn('{{company}}', { ...lead, company: '' })).toThrow(/no company/);
    expect(() => fillIn('Hi {{first_name}}', { ...lead, name: 'ann@x.test' })).toThrow(/no first name/);
  });
  it('does not treat text from a lead as a placeholder or pattern', () => {
    expect(fillIn('{{company}}', { ...lead, company: '$& Co' })).toBe('$& Co');
  });
  it('shows someone without a name by their address', () => expect(asLead({ email: 'a@b.test' }).name).toBe('a@b.test'));
});
