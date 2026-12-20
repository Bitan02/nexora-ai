import { hash, verify, Algorithm } from '@node-rs/argon2';

// OWASP Password Storage Cheat Sheet baseline for argon2id.
const OPTIONS = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 256;

/** @param {string} password */
export function hashPassword(password) {
  return hash(password, OPTIONS);
}

/**
 * @param {string | null | undefined} storedHash  null when the user does not exist
 * @param {string} password
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(storedHash, password) {
  if (!storedHash) {
    // Spend comparable time for unknown accounts to reduce user enumeration by timing.
    await hash(password, OPTIONS);
    return false;
  }
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}
