import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Kept in the user's home folder so it can never be committed. Holds a session token, never a password. */
export const sessionFile = () => process.env.NEXORA_SESSION_FILE || path.join(homedir(), '.nexora', 'mcp-session.json');

export function readSession(file = sessionFile()) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function writeSession(session, file = sessionFile()) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(session, null, 2), { mode: 0o600 });
}

/** The token may only travel over HTTPS or stay on this computer. */
export function checkApiUrl(value) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('NEXORA_API_URL must use https unless it is on this computer');
  }
  return url.origin;
}
