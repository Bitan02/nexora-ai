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

export const baseConfigShape = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
};
