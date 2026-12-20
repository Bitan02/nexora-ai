import { describe, it, expect } from 'vitest';
import {
  hashPassword, verifyPassword, generateToken, hashToken, safeEqual,
  can, canManageRole, canonicalJson, payloadHash,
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

describe('canonical payload hashing', () => {
  it('ignores key order but not values', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: 'x' } })).toBe('{"a":{"c":"x","d":[1,2]},"b":1}');
    expect(payloadHash({ to: 'a@x.com', body: 'hi' })).toBe(payloadHash({ body: 'hi', to: 'a@x.com' }));
    expect(payloadHash({ to: 'a@x.com', body: 'hi' })).not.toBe(payloadHash({ to: 'a@x.com', body: 'hi!' }));
  });
});
