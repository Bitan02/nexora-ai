// Loads the repo-root .env (if present) without overriding variables already set.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, '.env');
if (existsSync(file)) {
  const before = { ...process.env };
  process.loadEnvFile(file);
  Object.assign(process.env, before); // real env wins over .env
}
export { root };
