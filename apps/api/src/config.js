import { z } from 'zod';
import { loadConfig, baseConfigShape } from '@nexora/shared';

export function getConfig(env = process.env) {
  return loadConfig(
    {
      ...baseConfigShape,
      API_PORT: z.coerce.number().int().positive().default(4000),
      WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
      SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
      TRUST_PROXY: z.coerce.number().int().min(0).default(0),
      RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().positive().default(10),
      RATE_LIMIT_API_PER_MIN: z.coerce.number().int().positive().default(300),
      /** Monthly AI spend limit for businesses without their own budget. Kept low on purpose. */
      LLM_DEFAULT_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(5),
    },
    env,
  );
}

/** @typedef {ReturnType<typeof getConfig>} ApiConfig */
