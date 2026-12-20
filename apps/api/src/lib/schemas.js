import { z } from 'zod';

export const uuid = z.string().uuid();
export const idParam = (name) => z.object({ [name]: uuid });

export const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: uuid.optional(),
});

/** Trimmed, non-empty, bounded text. */
export const text = (max, min = 1) => z.string().trim().min(min).max(max);
