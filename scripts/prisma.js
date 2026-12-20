// Runs the Prisma CLI with the owner (migration) connection when one is configured.
import { spawn } from 'node:child_process';
import './load-env.js';

if (process.env.MIGRATION_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATION_DATABASE_URL;
// Arguments come from package.json scripts (trusted), passed as one command string for Windows .cmd shims.
const command = ['npx', 'prisma', ...process.argv.slice(2)].join(' ');
const child = spawn(command, { stdio: 'inherit', shell: true, env: process.env });
child.on('exit', (code) => process.exit(code ?? 1));
