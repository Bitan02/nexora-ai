/* global process, console */
// Runs inside the sandbox container, never on this PC. Reads { files, kind } from stdin, writes them to the
// container's own memory and runs the checks. Prints plain text; the exit code says whether everything passed.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
let text = '';
process.stdin.on('data', (d) => { text += d; }).on('end', () => {
  const { files, kind, seconds } = JSON.parse(text);
  // A second clock, in case the worker that started this container is gone.
  const until = Date.now() + seconds * 1000;
  for (const f of files) {
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    fs.writeFileSync(f.path, f.content);
  }
  const node = (...args) => {
    const r = spawnSync(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'], timeout: Math.max(1, until - Date.now()), killSignal: 'SIGKILL', env: { PATH: process.env.PATH, HOME: '/work', NO_COLOR: '1' } });
    if (r.error) console.log(r.error.code === 'ETIMEDOUT' ? 'Stopped: it took too long.' : `Could not run: ${r.error.message}`);
    return r.status === 0;
  };
  let ok = true;
  for (const f of files.filter((x) => /\.m?js$/.test(x.path))) ok = node('--check', f.path) && ok;
  if (ok && kind === 'tool') ok = node('--test', '--test-reporter=spec', '--test-timeout=20000');
  process.exit(ok ? 0 : 1);
});
