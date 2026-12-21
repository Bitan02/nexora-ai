// Signs the Claude Code connector in to NEXORA. Run it yourself in a terminal; the password is not shown or stored.
import readline from 'node:readline';
import { checkApiUrl, sessionFile, writeSession } from './session.js';

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
    if (hidden) rl._writeToOutput = () => {}; // don't echo what is typed
  });
}

if (!process.stdin.isTTY) {
  console.error('Run this in your own terminal: npm run mcp:login');
  process.exit(1);
}
const apiUrl = checkApiUrl(process.env.NEXORA_API_URL || 'http://localhost:4000');
console.log(`Sign in to NEXORA (${apiUrl}) with your NEXORA account, not your Claude account.`);
const email = (await ask('Email: ')).trim();
const password = await ask('Password (hidden): ', { hidden: true });
try {
  const res = await fetch(`${apiUrl}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'nexora' }, body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
  writeSession({ apiUrl, token: json.data.token, expiresAt: json.data.expiresAt });
  console.log(`Signed in as ${json.data.user.email} until ${new Date(json.data.expiresAt).toDateString()}. Saved to ${sessionFile()}`);
} catch (err) {
  console.error(`Sign-in failed: ${err.cause?.code === 'ECONNREFUSED' ? 'the NEXORA API is not running (npm run dev:api)' : err.message}`);
  process.exitCode = 1;
}
