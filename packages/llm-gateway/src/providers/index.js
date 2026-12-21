import { createGeminiProvider } from './gemini.js';
import { createMistralProvider } from './mistral.js';
import { createXaiProvider } from './xai.js';
import { createOllamaProvider } from './ollama.js';
import { createGroqProvider } from './groq.js';

const opt = (v) => (v && v.trim() ? v.trim() : undefined);

export const LLM_MODES = ['local', 'hybrid', 'cloud'];

/** @returns {'local'|'hybrid'|'cloud'} */
export function llmMode(env = process.env) {
  const mode = opt(env.LLM_MODE) ?? 'cloud';
  if (!LLM_MODES.includes(mode)) throw new Error(`LLM_MODE must be one of ${LLM_MODES.join(', ')}; got "${mode}"`);
  return mode;
}

/**
 * Build all provider adapters from environment variables.
 *  - LLM_MODE=local: only Ollama is active. Cloud adapters never receive their keys, so no prompt can reach them.
 *  - LLM_MODE=hybrid: cloud providers with keys do normal work; Ollama takes private data and is the last fallback.
 *  - LLM_MODE=cloud: Groq, Gemini, xAI and Mistral, each active when its key is set. Ollama is off.
 */
export function providersFromEnv(env = process.env, fetchImpl = globalThis.fetch) {
  const mode = llmMode(env);
  const local = mode === 'local';
  const cloud = (create, name) => {
    const p = create({ apiKey: local ? undefined : opt(env[`${name}_API_KEY`]), baseUrl: opt(env[`${name}_BASE_URL`]), fetch: fetchImpl });
    return local ? { ...p, disabledReason: 'local_only' } : p;
  };
  const contextTokens = Number(opt(env.OLLAMA_CONTEXT_TOKENS) ?? 8192);
  if (!Number.isInteger(contextTokens) || contextTokens < 2048) throw new Error('OLLAMA_CONTEXT_TOKENS must be a whole number of at least 2048');
  const ollama = createOllamaProvider({
    enabled: mode !== 'cloud', model: opt(env.OLLAMA_MODEL), baseUrl: opt(env.OLLAMA_BASE_URL), contextTokens, fetch: fetchImpl,
  });
  return {
    ollama: mode !== 'cloud' ? ollama : { ...ollama, disabledReason: 'cloud_mode' },
    groq: cloud(createGroqProvider, 'GROQ'),
    gemini: cloud(createGeminiProvider, 'GEMINI'),
    xai: cloud(createXaiProvider, 'XAI'),
    mistral: cloud(createMistralProvider, 'MISTRAL'),
  };
}
export { createGeminiProvider, createMistralProvider, createXaiProvider, createOllamaProvider, createGroqProvider };
