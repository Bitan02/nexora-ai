// Usage: node scripts/with-env.js TEST <command...>
// Swaps DATABASE_URL / MIGRATION_DATABASE_URL for their TEST_ variants, then runs the command.
import { spawn } from 'node:child_process';
import './load-env.js';

const [profile, ...cmd] = process.argv.slice(2);
if (profile !== 'TEST' || cmd.length === 0) {
  console.error('usage: with-env.js TEST <command...>');
  process.exit(2);
}
for (const key of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  const v = process.env[`TEST_${key}`];
  if (!v) { console.error(`TEST_${key} is not set`); process.exit(2); }
  process.env[key] = v;
}
const child = spawn(cmd.join(' '), { stdio: 'inherit', shell: true, env: process.env });
child.on('exit', (code) => process.exit(code ?? 1));
