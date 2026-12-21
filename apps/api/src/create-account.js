// Creates an account from the terminal, for the first person on a server where registration needs an invitation.
// Asks for email, name and password; the password is not shown. Without a terminal it reads three lines instead.
import '../../../scripts/load-env.js';
import readline from 'node:readline';
import { text as readAll } from 'node:stream/consumers';
import { z } from 'zod';
import { getPrisma, disconnectPrisma } from '@nexora/database';
import { PASSWORD_MAX, PASSWORD_MIN } from '@nexora/security';
import { getConfig } from './config.js';
import { createAuthService } from './modules/auth/service.js';

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
    if (hidden) rl._writeToOutput = () => {}; // don't echo what is typed
  });
}

const config = getConfig();
const [email, name, password] = process.stdin.isTTY
  ? [await ask('Email: '), await ask('Name: '), await ask(`Password (hidden, at least ${PASSWORD_MIN} characters): `, { hidden: true })]
  : (await readAll(process.stdin)).split(/\r?\n/);
const input = z.object({ email: z.string().trim().toLowerCase().email().max(254), name: z.string().trim().min(1).max(100), password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX) }).safeParse({ email, name, password });
try {
  if (!input.success) throw new Error(`Not valid: ${input.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  const auth = createAuthService({ prisma: getPrisma(), config });
  const { user } = await auth.register(input.data, { userAgent: 'create-account' });
  await auth.endAllSessions(user.id); // registering signs in; nobody uses that session here
  console.log(`Created ${user.email}. Sign in at ${config.WEB_ORIGIN}`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
await disconnectPrisma();
