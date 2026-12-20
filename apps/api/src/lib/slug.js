import { randomBytes } from 'node:crypto';

/** @param {string} input */
export function slugify(input) {
  const s = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'item';
}

export const randomSuffix = () => randomBytes(3).toString('hex');
