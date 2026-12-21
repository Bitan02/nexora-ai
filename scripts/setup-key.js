// Adds NEXORA_MASTER_KEY to .env once. It encrypts the keys of connected services. Never prints or replaces it.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { root } from './load-env.js';

const file = path.join(root, '.env');
const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
const line = /^NEXORA_MASTER_KEY=(.*)$/m.exec(text);
if (line?.[1].trim()) console.log('NEXORA_MASTER_KEY is already set. Nothing was changed.');
else {
  const entry = `NEXORA_MASTER_KEY=${randomBytes(32).toString('base64')}`;
  if (line) writeFileSync(file, text.replace(/^NEXORA_MASTER_KEY=.*$/m, () => entry));
  else appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}\n# Encrypts the keys of connected services. If it is lost, connect them again.\n${entry}\n`);
  console.log('Added NEXORA_MASTER_KEY to .env. Restart the API and the worker.');
}
