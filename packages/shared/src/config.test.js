import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('parses valid env and applies defaults', () => {
    const cfg = loadConfig({ PORT: z.coerce.number().default(4000) }, {});
    expect(cfg.PORT).toBe(4000);
  });
  it('reports invalid keys without echoing values', () => {
    expect(() => loadConfig({ DATABASE_URL: z.string().url() }, { DATABASE_URL: 'super-secret' }))
      .toThrow(/DATABASE_URL/);
    try { loadConfig({ DATABASE_URL: z.string().url() }, { DATABASE_URL: 'super-secret' }); }
    catch (e) { expect(e.message).not.toContain('super-secret'); }
  });
});
