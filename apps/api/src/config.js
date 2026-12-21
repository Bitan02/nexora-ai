import { z } from 'zod';
import { loadConfig, baseConfigShape, checkProduction } from '@nexora/shared';

export function getConfig(env = process.env) {
  checkProduction(env, { web: true });
  const config = loadConfig(
    {
      ...baseConfigShape,
      API_PORT: z.coerce.number().int().positive().default(4000),
      /** Only this PC by default. A container needs 0.0.0.0. */
      API_HOST: z.string().min(1).default('127.0.0.1'),
      WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
      SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
      TRUST_PROXY: z.coerce.number().int().min(0).default(0),
      RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().positive().default(10),
      /** Sign-ins for one address in 15 minutes, from wherever they come. */
      RATE_LIMIT_LOGIN_PER_EMAIL: z.coerce.number().int().positive().default(20),
      /** open: anyone who reaches the site can register and use the AI keys of this server. invite: only with an invitation. */
      REGISTRATION: z.enum(['open', 'invite']).optional(),
      RATE_LIMIT_API_PER_MIN: z.coerce.number().int().positive().default(300),
      /** Monthly AI spend limit for businesses without their own budget. Kept low on purpose. */
      LLM_DEFAULT_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(5),
    },
    env,
  );
  return { ...config, REGISTRATION: config.REGISTRATION ?? (config.NODE_ENV === 'production' ? 'invite' : 'open') };
}

/** @typedef {ReturnType<typeof getConfig>} ApiConfig */
