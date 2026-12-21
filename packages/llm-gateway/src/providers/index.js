import { createGeminiProvider } from './gemini.js';
import { createMistralProvider } from './mistral.js';
import { createXaiProvider } from './xai.js';
import { createOllamaProvider } from './ollama.js';

const opt = (v) => (v && v.trim() ? v.trim() : undefined);

/** @returns {'local'|'cloud'} */
export function llmMode(env = process.env) {
  const mode = opt(env.LLM_MODE) ?? 'cloud';
  if (mode !== 'local' && mode !== 'cloud') throw new Error(`LLM_MODE must be "local" or "cloud", got "${mode}"`);
  return mode;
}

/**
 * Build all provider adapters from environment variables.
 *  - LLM_MODE=local: only Ollama is active. Cloud adapters never receive their keys, so no prompt can reach them.
 *  - LLM_MODE=cloud: Gemini, xAI and Mistral, each active when its key is set. Ollama is off.
 */
export function providersFromEnv(env = process.env, fetchImpl = globalThis.fetch) {
  const local = llmMode(env) === 'local';
  const cloud = (create, name) => {
    const p = create({ apiKey: local ? undefined : opt(env[`${name}_API_KEY`]), baseUrl: opt(env[`${name}_BASE_URL`]), fetch: fetchImpl });
    return local ? { ...p, disabledReason: 'local_only' } : p;
  };
  const contextTokens = Number(opt(env.OLLAMA_CONTEXT_TOKENS) ?? 8192);
  if (!Number.isInteger(contextTokens) || contextTokens < 2048) throw new Error('OLLAMA_CONTEXT_TOKENS must be a whole number of at least 2048');
  const ollama = createOllamaProvider({
    enabled: local, model: opt(env.OLLAMA_MODEL), baseUrl: opt(env.OLLAMA_BASE_URL), contextTokens, fetch: fetchImpl,
  });
  return {
    ollama: local ? ollama : { ...ollama, disabledReason: 'cloud_mode' },
    gemini: cloud(createGeminiProvider, 'GEMINI'),
    xai: cloud(createXaiProvider, 'XAI'),
    mistral: cloud(createMistralProvider, 'MISTRAL'),
  };
}
export { createGeminiProvider, createMistralProvider, createXaiProvider, createOllamaProvider };
