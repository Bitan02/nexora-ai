import { z } from 'zod';

/**
 * Parse process.env against a Zod schema and fail fast with a readable message.
 * Values are never echoed, only the names of invalid keys.
 * @template {z.ZodRawShape} T
 * @param {T} shape
 * @returns {z.infer<z.ZodObject<T>>}
 */
export function loadConfig(shape, env = process.env) {
  const result = z.object(shape).safeParse(env);
  if (!result.success) {
    const keys = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${keys}`);
  }
  return result.data;
}

/**
 * Refuses to start in production with development settings. Names what is wrong, never the values.
 * @param {Record<string, string | undefined>} env
 * @param {{ web?: boolean }} [o] web: also check what only the API needs
 */
export function checkProduction(env, { web = false } = {}) {
  if (env.NODE_ENV !== 'production') return;
  const wrong = [];
  let password = '';
  try { password = decodeURIComponent(new URL(env.DATABASE_URL).password); } catch { /* reported by loadConfig */ }
  if (password.length < 16 || /_dev$/.test(password)) wrong.push('DATABASE_URL: needs its own password of at least 16 characters');
  if (Buffer.from(env.NEXORA_MASTER_KEY?.trim() ?? '', 'base64').length !== 32) wrong.push('NEXORA_MASTER_KEY: missing or not 32 bytes in base64');
  if (web && !env.WEB_ORIGIN?.startsWith('https://')) wrong.push('WEB_ORIGIN: must start with https://');
  if (web && !(Number(env.TRUST_PROXY) >= 1)) wrong.push('TRUST_PROXY: must say how many proxies are in front, or every visitor counts as one');
  if (wrong.length) throw new Error(`Not safe for production: ${wrong.join('; ')}`);
}

export const baseConfigShape = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
};
