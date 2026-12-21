import { describe, it, expect } from 'vitest';
import { createVault,
  hashPassword, verifyPassword, generateToken, hashToken, safeEqual,
  can, canManageRole, allowed, resolveAccess, canonicalJson, payloadHash,
} from '../src/index.js';

describe('password hashing', () => {
  it('produces argon2id hashes that verify', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'wrong password!!')).toBe(false);
  });
  it('returns false for unknown users and malformed hashes', async () => {
    expect(await verifyPassword(null, 'anything-at-all')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'anything-at-all')).toBe(false);
  });
});

describe('tokens', () => {
  it('are random, url-safe and hash deterministically', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).toHaveLength(64);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('rbac', () => {
  it('enforces the role hierarchy', () => {
    expect(can('viewer', 'business.read')).toBe(true);
    expect(can('viewer', 'objective.write')).toBe(false);
    expect(can('member', 'objective.write')).toBe(true);
    expect(can('member', 'business.create')).toBe(false);
    expect(can('admin', 'business.create')).toBe(true);
    expect(can('admin', 'business.delete')).toBe(false);
    expect(can('owner', 'business.delete')).toBe(true);
  });
  it('denies unknown actions', () => {
    expect(can('owner', /** @type {any} */ ('payments.execute'))).toBe(false);
  });
  it('prevents privilege escalation when managing members', () => {
    expect(canManageRole('admin', 'member')).toBe(true);
    expect(canManageRole('admin', 'admin')).toBe(false);
    expect(canManageRole('admin', 'owner')).toBe(false);
    expect(canManageRole('owner', 'owner')).toBe(true);
  });
});

describe('access per business', () => {
  const member = { role: 'member', allBusinesses: true };
  it('lets the entry of a business count more than the role in the workspace', () => {
    expect(resolveAccess(null, { role: 'admin', areas: [] })).toBeNull();
    expect(resolveAccess(member, null)).toEqual({ role: 'member', areas: [] });
    expect(resolveAccess({ ...member, allBusinesses: false }, null)).toBeNull();
    expect(resolveAccess({ ...member, allBusinesses: false }, { role: 'viewer', areas: ['sales'] })).toEqual({ role: 'viewer', areas: ['sales'] });
    expect(resolveAccess(member, { role: 'none', areas: ['sales'] })).toBeNull();
    expect(resolveAccess({ role: 'owner', allBusinesses: false }, { role: 'none', areas: [] })).toEqual({ role: 'owner', areas: ['finance', 'support', 'sales'] });
  });
  it('needs the role and the area', () => {
    expect(allowed({ role: 'member', areas: [] }, 'finance.read')).toBe(false);
    expect(allowed({ role: 'viewer', areas: ['finance'] }, 'finance.read')).toBe(true);
    expect(allowed({ role: 'viewer', areas: ['finance'] }, 'finance.write')).toBe(false);
    expect(allowed({ role: 'viewer', areas: ['finance'] }, 'ticket.read')).toBe(false);
    expect(allowed(null, 'business.read')).toBe(false);
  });
});

describe('canonical payload hashing', () => {
  it('ignores key order but not values', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: 'x' } })).toBe('{"a":{"c":"x","d":[1,2]},"b":1}');
    expect(payloadHash({ to: 'a@x.com', body: 'hi' })).toBe(payloadHash({ body: 'hi', to: 'a@x.com' }));
    expect(payloadHash({ to: 'a@x.com', body: 'hi' })).not.toBe(payloadHash({ to: 'a@x.com', body: 'hi!' }));
  });
});

describe('vault', () => {
  const key = (n) => Buffer.alloc(32, n).toString('base64');
  it('opens a value only with the same key and for the same owner', () => {
    const vault = createVault(key(1));
    const sealed = vault.seal({ token: 'secret' }, 'w:b:google');
    expect(sealed).not.toContain('secret');
    expect(vault.seal({ token: 'secret' }, 'w:b:google')).not.toBe(sealed);
    expect(vault.open(sealed, 'w:b:google')).toEqual({ token: 'secret' });
    const changed = `${sealed.slice(0, -2)}${sealed.endsWith('AA') ? 'BB' : 'AA'}`;
    for (const open of [() => vault.open(sealed, 'w:other:google'), () => createVault(key(2)).open(sealed, 'w:b:google'), () => vault.open(changed, 'w:b:google'), () => vault.open('x', 'w:b:google')]) expect(open).toThrow(/Connect this service again/);
  });
  it('says what to do without a usable key', () => {
    for (const bad of ['', 'short']) { expect(createVault(bad).ready).toBe(false); expect(() => createVault(bad).seal({}, 'x')).toThrow(/setup:key/); }
  });
});
