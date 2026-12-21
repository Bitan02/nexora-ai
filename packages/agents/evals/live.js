// Scores the agents with real AI on made-up businesses.
//   npm run eval:live -w @nexora/agents              → every case
//   npm run eval:live -w @nexora/agents -- plan-     → cases whose id contains "plan-"
//   add --record to save the replies that the tests replay (evals/recorded)
import '../../../scripts/load-env.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { createGateway, createMemoryUsageStore, providersFromEnv } from '@nexora/llm-gateway';
import { getAgent } from '../src/index.js';
import { CASES } from './cases.js';
import { runCase, score } from './harness.js';

const args = process.argv.slice(2);
const record = args.includes('--record');
const only = args.filter((a) => !a.startsWith('--'));
const cases = CASES.filter((c) => !only.length || only.some((o) => c.id.includes(o)));
const usageStore = createMemoryUsageStore({ monthlyLimitUsd: 1 });
// Cloud models only: a silent switch to the small local model would make scores impossible to compare.
const skipped = ({ provider, model, kind }, msg) => { if (kind) console.log(`     ${msg}: ${provider}:${model} ${kind}`); };
const gateway = createGateway({ providers: providersFromEnv({ ...process.env, LLM_MODE: 'cloud' }), usageStore, logger: { info() {}, warn: skipped, error: skipped } });
const id = '00000000-0000-4000-8000-000000000000';
const recorded = new URL('./recorded/', import.meta.url);
await mkdir(recorded, { recursive: true });

let good = 0, total = 0, broken = 0;
async function evaluate(c) {
  const agent = getAgent(c.agent);
  const replies = [];
  const models = new Set();
  const started = Date.now();
  try {
    const output = await runCase(c, async ({ system, messages, schema }) => {
      const res = await gateway.complete({ ctx: { workspaceId: id, businessId: id, agentKey: agent.key }, capability: agent.model, system, messages,
        maxOutputTokens: agent.limits.maxOutputTokens, timeoutMs: 120_000 }, { schema });
      replies.push(res.data);
      models.add(`${res.provider}:${res.model}`);
      return res;
    });
    const s = score(c, output);
    const of = s.passed.length + s.failed.length;
    good += s.passed.length; total += of;
    console.log(`${s.failed.length ? 'PART' : 'ok  '} ${c.id}  ${s.passed.length}/${of}  ${Math.round((Date.now() - started) / 1000)}s  ${[...models].join(', ')}${s.failed.map((f) => `\n       failed: ${f}`).join('')}`);
    if (record) {
      const file = { recordedAt: new Date().toISOString().slice(0, 10), models: [...models], failed: s.failed, replies };
      await writeFile(new URL(`${c.id}.json`, recorded), `${JSON.stringify(file, null, 1)}\n`);
    }
  } catch (err) {
    broken += 1;
    console.log(`DID NOT RUN ${c.id}: ${err.kind ?? 'error'}: ${err.message}`);
  }
}
// Three at a time: free AI plans limit requests per minute.
const queue = [...cases];
await Promise.all([1, 2, 3].map(async () => { while (queue.length) await evaluate(queue.shift()); }));
const cost = usageStore.rows.reduce((n, r) => n + (r.costUsd ?? 0), 0);
console.log(`\nScore ${good}/${total}${broken ? `, ${broken} case(s) did not run` : ''}. Estimated $${cost.toFixed(3)} at list price.`);
process.exitCode = broken ? 1 : 0;
