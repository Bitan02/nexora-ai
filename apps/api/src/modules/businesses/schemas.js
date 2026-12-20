import { z } from 'zod';
import { text } from '../../lib/schemas.js';

export const profileSchema = z.object({
  targetMarket: z.string().trim().max(2000),
  productsServices: z.string().trim().max(4000),
  brandVoice: z.string().trim().max(2000),
  region: z.string().trim().max(200),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. USD'),
  website: z.string().trim().url().max(500).nullable(),
  autonomyLevel: z.number().int().min(1).max(4),
}).partial();

export const createBusinessSchema = z.object({
  name: text(120),
  industry: text(120),
  description: z.string().trim().max(4000).default(''),
  profile: profileSchema.default({}),
});

export const updateBusinessSchema = z.object({
  name: text(120),
  industry: text(120),
  description: z.string().trim().max(4000),
  status: z.enum(['active', 'archived']),
  profile: profileSchema,
}).partial();
