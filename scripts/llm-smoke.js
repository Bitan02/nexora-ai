// Live check of configured LLM providers. Reads keys from .env.
//   node scripts/llm-smoke.js          → lists each provider's models and checks our registry ids exist (free)
//   node scripts/llm-smoke.js --call   → also sends one tiny prompt per provider (costs a fraction of a cent)
import './load-env.js';
import { providersFromEnv, llmMode, createGateway, createMemoryUsageStore, MODELS, LLMError } from '@nexora/llm-gateway';

const doCall = process.argv.includes('--call');
const providers = providersFromEnv();
const ctx = { workspaceId: '00000000-0000-4000-8000-000000000000', businessId: '00000000-0000-4000-8000-000000000000' };
let failures = 0;
console.log(`Mode: ${llmMode()}${llmMode() === 'local' ? ' (nothing is sent to cloud providers)' : ''}`);

for (const [id, p] of Object.entries(providers)) {
  console.log(`\n== ${id} ==`);
  if (!p.configured) { console.log(`  ${p.disabledReason ? 'off in this mode' : 'unconfigured (no API key)'} — skipped`); continue; }

  let available = [];
  try {
    available = await p.listModels();
    console.log(`  reachable; ${available.length} models visible`);
  } catch (err) {
    if (id === 'ollama' && llmMode() === 'hybrid') {
      console.log('  not running. Needed only for private data: https://ollama.com/download');
      continue;
    }
    failures++;
    console.log(`  FAILED to list models: ${err instanceof LLMError ? `${err.kind}: ${err.message}` : err.message}`);
    if (id === 'ollama') console.log('  Install and start Ollama from https://ollama.com/download');
    continue;
  }
  const registry = [...MODELS, ...(p.models ?? [])];
  for (const m of registry.filter((x) => x.provider === id)) {
    const found = available.includes(m.id);
    if (!found) failures++;
    console.log(`  ${found ? 'ok     ' : 'MISSING'} ${m.id}${found ? '' : id === 'ollama' ? `  ← run: ollama pull ${m.id}` : '  ← update packages/llm-gateway/src/models.js'}`);
  }

  if (doCall) {
    const model = registry.find((x) => x.provider === id && available.includes(x.id));
    if (!model) continue;
    const usageStore = createMemoryUsageStore();
    const gateway = createGateway({ providers, usageStore });
    try {
      const r = await gateway.complete({ ctx, capability: model.capabilities[0], policy: { models: [`${id}:${model.id}`] },
        messages: [{ role: 'user', content: 'Reply with the single word: ready' }], maxOutputTokens: 256 });
      console.log(`  call ok via ${r.model}: "${r.text.trim().slice(0, 60)}" — ${r.usage.inputTokens} in / ${r.usage.outputTokens} out, ~$${r.usage.costUsd.toFixed(6)}`);
    } catch (err) {
      failures++;
      console.log(`  call FAILED: ${err.kind ?? 'error'}: ${err.message}`);
    }
  }
}
const configured = Object.values(providers).filter((p) => p.configured).length;
if (!configured) console.log('\nNo providers configured. Add GROQ_API_KEY, GEMINI_API_KEY, XAI_API_KEY and/or MISTRAL_API_KEY to .env.');
else console.log(failures ? `\n${failures} problem(s) found.` : `\n${configured} configured provider(s) look good.`);
process.exitCode = failures || !configured ? 1 : 0;
