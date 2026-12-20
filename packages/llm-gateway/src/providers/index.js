import { createGeminiProvider } from './gemini.js';
import { createMistralProvider } from './mistral.js';
import { createXaiProvider } from './xai.js';

/** Build all provider adapters from environment variables. Missing keys = "unconfigured". */
export function providersFromEnv(env = process.env, fetchImpl = globalThis.fetch) {
  const opt = (v) => (v && v.trim() ? v.trim() : undefined);
  return {
    gemini: createGeminiProvider({ apiKey: opt(env.GEMINI_API_KEY), baseUrl: opt(env.GEMINI_BASE_URL), fetch: fetchImpl }),
    xai: createXaiProvider({ apiKey: opt(env.XAI_API_KEY), baseUrl: opt(env.XAI_BASE_URL), fetch: fetchImpl }),
    mistral: createMistralProvider({ apiKey: opt(env.MISTRAL_API_KEY), baseUrl: opt(env.MISTRAL_BASE_URL), fetch: fetchImpl }),
  };
}
export { createGeminiProvider, createMistralProvider, createXaiProvider };
