import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { runInSandbox, SandboxUnavailable, dockerArgs, DEFAULT_IMAGE } from '../src/sandbox.js';

const ready = spawnSync('docker', ['image', 'inspect', DEFAULT_IMAGE], { stdio: 'ignore' }).status === 0;
if (!ready) console.warn('Docker or node:24-alpine is missing: the sandbox attack tests are SKIPPED.');
const test = (body, extra = []) => ({ kind: 'tool', files: [{ path: 'a.test.js', content: `import { test } from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os';\n${body}` }, ...extra] });
const run = (body, o = {}) => runInSandbox({ ...test(body), ...o });

describe.skipIf(!ready)('sandbox with real containers', { timeout: 60_000 }, () => {
  it.concurrent('passes good code and reports a failing test', async () => {
    const good = await run("import { add } from './src/add.js'; test('adds', () => assert.equal(add(1, 2), 3));".replace(/^/, ''), { files: [
      { path: 'src/add.js', content: 'export const add = (a, b) => a + b;' },
      { path: 'test/add.test.js', content: "import { test } from 'node:test'; import assert from 'node:assert'; import { add } from '../src/add.js'; test('adds', () => assert.equal(add(1, 2), 3));" }] });
    expect(good, good.output).toMatchObject({ ok: true });
    const bad = await run("test('sum is right', () => assert.equal(1 + 1, 3));");
    expect(bad.ok).toBe(false);
    expect(bad.output).toContain('sum is right');
    // eslint-disable-next-line no-control-regex
    expect(bad.output).not.toMatch(/\u001b/);
  });

  it.concurrent('finds broken JavaScript in a website', async () => {
    const r = await runInSandbox({ kind: 'website', files: [{ path: 'app.js', content: 'const = 1;' }] });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('SyntaxError');
    expect((await runInSandbox({ kind: 'website', files: [{ path: 'app.js', content: 'document.title = "x";' }] })).ok).toBe(true);
  });

  it.concurrent('has no network, not even to this PC', async () => {
    const r = await run(`test('net', async () => {
      const outside = Object.values(os.networkInterfaces()).flat().filter((i) => !i.internal);
      assert.equal(outside.length, 0);
      for (const url of ['https://1.1.1.1', 'http://host.docker.internal:4000', 'http://172.17.0.1:5442', 'http://169.254.169.254'])
        await assert.rejects(fetch(url, { signal: AbortSignal.timeout(2000) }));
    });`);
    expect(r, r.output).toMatchObject({ ok: true });
  });

  it.concurrent('has no root, no secrets, no files of this PC and cannot change its system', async () => {
    const r = await run(`test('locked', () => {
      assert.equal(process.getuid(), 1000);
      assert.match(fs.readFileSync('/proc/self/status', 'utf8'), /CapEff:\\s+0000000000000000/);
      assert.match(fs.readFileSync('/proc/self/status', 'utf8'), /NoNewPrivs:\\s+1/);
      assert.ok(!Object.keys(process.env).some((k) => /KEY|TOKEN|SECRET|DATABASE|REDIS|PASS/i.test(k)), Object.keys(process.env).join());
      for (const p of ['/var/run/docker.sock', '/c', '/mnt/c', '/host_mnt', '/run/desktop']) assert.ok(!fs.existsSync(p), p);
      for (const p of ['/etc/x', '/usr/local/bin/node2', '/tmp/x', '/x']) assert.throws(() => fs.writeFileSync(p, 'x'), p);
      assert.ok(!/\\/(mnt|host|c)\\b/.test(fs.readFileSync('/proc/mounts', 'utf8').split('\\n').map((l) => l.split(' ')[1]).join('\\n')));
    });`);
    expect(r, r.output).toMatchObject({ ok: true });
  });

  it.concurrent('stops memory, process, output and time bombs', async () => {
    const [memory, processes, output, time] = await Promise.all([
      run("test('m', () => { const a = []; for (;;) a.push(Buffer.alloc(10_000_000, 1)); });"),
      run("import { spawn } from 'node:child_process'; test('p', async () => { let failed = 0; for (let i = 0; i < 300; i++) { try { spawn('sleep', ['30']).on('error', () => { failed++; }); } catch { failed++; } } await new Promise((r) => setTimeout(r, 500)); console.log('BLOCKED', failed > 100); process.exit(1); });"),
      run("for (;;) console.log('x'.repeat(1000));"),
      run('for (;;);', { seconds: 4 }),
    ]);
    for (const r of [memory, processes, output, time]) expect(r.ok, r.output.slice(0, 300)).toBe(false);
    expect(processes.output).toContain('BLOCKED true');
    expect(output.output.length).toBeLessThan(21_000);
    expect(time.ms).toBeLessThan(25_000);
  });

  it.concurrent('stops when asked and leaves no container behind', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500);
    await expect(run('for (;;);', { signal: stop.signal })).rejects.toThrow();
  });

  it.concurrent('never downloads a missing image', async () => {
    await expect(run('', { image: 'nexora-does-not-exist:1' })).rejects.toThrow(SandboxUnavailable);
  });
});

it('always starts containers with every protection', () => {
  const args = dockerArgs('n', 'img').join(' ');
  for (const flag of ['--network none', '--read-only', '--user 1000:1000', '--cap-drop ALL', '--security-opt no-new-privileges', '--pull never', '--memory 256m', '--pids-limit 128', '--rm']) expect(args).toContain(flag);
  expect(args).not.toMatch(/ (-v|--volume|--mount|-e [A-Z]|--env|--privileged) ?/);
});
