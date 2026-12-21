import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Runs code written by an AI in a throw-away Docker container: no network, no files of this PC, no secrets,
 * no root, a read-only system and hard limits. Nothing is ever downloaded (--pull never).
 */
export const DEFAULT_IMAGE = 'node:24-alpine';
const BOOT = readFileSync(new URL('./boot.cjs', import.meta.url), 'utf8');
const MAX_OUTPUT = 20_000;
const LABEL = 'nexora.sandbox';
const OLD_MS = 5 * 60_000;

/** Docker is missing, not running, or lacks the image. The code itself was not judged. */
export class SandboxUnavailable extends Error {}

export const dockerArgs = (name, image, startedAt = Date.now()) => ['run', '--rm', '-i', '--init', '--pull', 'never', '--name', name, '--label', `${LABEL}=${startedAt}`,
  '--network', 'none', '--read-only', '--tmpfs', '/work:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000', '--workdir', '/work',
  '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--ipc', 'none', '--log-driver', 'none',
  '--memory', '256m', '--memory-swap', '256m', '--cpus', '1', '--pids-limit', '128', '--ulimit', 'nofile=256:256', '--ulimit', 'core=0',
  '--entrypoint', 'node', image, '-e', BOOT];

/** Runs a docker command and returns what it printed, cut to a safe size. */
function docker(args, { input, signal, onStop } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', tooLong = false;
    const stop = () => { onStop?.(); };
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    child.stdout.setEncoding('utf8').on('data', (d) => {
      if (out.length + err.length > MAX_OUTPUT) { if (!tooLong) { tooLong = true; stop(); } } else out += d;
    });
    child.stderr.setEncoding('utf8').on('data', (d) => {
      if (out.length + err.length > MAX_OUTPUT) { if (!tooLong) { tooLong = true; stop(); } } else err += d;
    });
    child.on('error', reject);
    child.on('close', (code) => { signal?.removeEventListener('abort', stop); resolve({ code, out, err, tooLong }); });
    child.stdin.on('error', () => {}); // the container may end before reading everything
    child.stdin.end(input ?? '');
  });
}

/** Output is shown to people and to the AI, so terminal codes and control characters are removed. */
// eslint-disable-next-line no-control-regex
const plain = (s) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, MAX_OUTPUT);

/** Containers left behind by a worker that was killed. */
async function clearOld() {
  const { out } = await docker(['ps', '-a', '--filter', `label=${LABEL}`, '--format', `{{.ID}} {{.Label "${LABEL}"}}`]);
  const old = out.split('\n').map((l) => l.trim().split(' ')).filter(([id, at]) => id && Date.now() - Number(at) > OLD_MS).map(([id]) => id);
  if (old.length) await docker(['rm', '-f', ...old]);
}

/**
 * @param {{ files: Array<{ path: string, content: string }>, kind: 'website'|'tool', signal?: AbortSignal, seconds?: number, image?: string }} o
 * @returns {Promise<{ ok: boolean, output: string, ms: number }>}
 */
export async function runInSandbox({ files, kind, signal, seconds = 45, image = process.env.SANDBOX_IMAGE || DEFAULT_IMAGE }) {
  const name = `nexora-sandbox-${randomUUID()}`;
  const started = Date.now();
  const late = AbortSignal.timeout((seconds + 15) * 1000);
  const all = signal ? AbortSignal.any([signal, late]) : late;
  signal?.throwIfAborted();
  let r;
  try {
    await clearOld();
    r = await docker(dockerArgs(name, image, started), { input: JSON.stringify({ files, kind, seconds }), signal: all, onStop: () => { docker(['kill', name]).catch(() => {}); } });
  } catch (err) {
    if (err.code === 'ENOENT') throw new SandboxUnavailable('Docker is not installed, so the code could not be checked.');
    throw err;
  }
  signal?.throwIfAborted();
  if (r.code === 125) { // the docker command itself failed, the code never started
    if (/no such image|unable to find image/i.test(r.err)) throw new SandboxUnavailable(`The Docker image ${image} is not on this PC, so the code could not be checked.`);
    throw new SandboxUnavailable('Docker could not start the sandbox. Is Docker Desktop running?');
  }
  if (r.code !== 0 && /cannot connect to the docker daemon|error during connect|failed to connect to the docker api/i.test(r.err)) throw new SandboxUnavailable('Docker is not running, so the code could not be checked.');
  const why = r.tooLong ? '\nStopped: it printed too much.' : late.aborted ? '\nStopped: it took too long.' : r.code === 137 ? '\nStopped: it used too much memory or time.' : '';
  return { ok: r.code === 0 && !why, output: plain(`${r.out}\n${r.err}`) + why, ms: Date.now() - started };
}
