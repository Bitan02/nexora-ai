import { requestJson } from './http.js';
import { fingerprint, trimUrl } from './common.js';
import { estimateTokens } from '../cost.js';
import { LLMError } from '../errors.js';

/** Ollama can also proxy models hosted on ollama.com ("-cloud" tags). Those are not local. */
const isCloudModel = (id) => /(^|[-:])cloud$/i.test(id);
/** Extra output room for reasoning, which Ollama counts against num_predict. */
const THINKING_TOKENS = 1024;
const canonical = (id) => (id.includes(':') ? id : `${id}:latest`);

/**
 * Ollama running on this machine: no key, no per-token cost.
 * One installed model serves every capability, because a small GPU can only hold one at a time.
 * @param {{ enabled?: boolean, model?: string, baseUrl?: string, contextTokens?: number,
 *           minTimeoutMs?: number, fetch?: typeof fetch }} cfg
 */
export function createOllamaProvider({
  enabled = false, model = 'qwen3:4b', baseUrl = 'http://127.0.0.1:11434', contextTokens = 8192,
  minTimeoutMs = 280_000, // local generation is slow; stays under Node fetch's 300 s header timeout
  fetch = globalThis.fetch,
} = {}) {
  if (enabled && isCloudModel(model)) {
    throw new Error(`OLLAMA_MODEL "${model}" runs on Ollama's cloud, not on this computer. Choose a local model.`);
  }
  const base = trimUrl(baseUrl);
  const common = { fetch, headers: {}, provider: 'ollama', secrets: [] };

  const listModels = async (timeoutMs = 15_000) => {
    const json = await requestJson({ ...common, method: 'GET', timeoutMs, url: `${base}/api/tags` });
    return (json?.models ?? []).map((m) => m.name);
  };

  let thinks; // does the model reason? Asked once, remembered only after a successful answer
  const canThink = async (id) => {
    if (thinks === undefined) {
      try {
        const info = await requestJson({ ...common, timeoutMs: 5000, url: `${base}/api/show`, body: { model: id } });
        thinks = (info?.capabilities ?? []).includes('thinking');
      } catch { return false; } // the chat call below reports the real problem
    }
    return thinks;
  };

  return {
    id: 'ollama',
    /** Runs on this computer, so private data may be sent to it. */
    local: true,
    configured: enabled,
    keyFingerprint: fingerprint(base),
    /** Added to the gateway's registry and used as a candidate for each capability. */
    models: enabled ? [{
      provider: 'ollama', id: model, capabilities: ['reasoning', 'code', 'summarize', 'classify', 'fast'],
      inputPer1M: 0, outputPer1M: 0, contextTokens, priceVerified: true,
    }] : [],

    /** @param {import('./common.js').CompleteArgs} a @returns {Promise<import('./common.js').CompleteResult>} */
    async complete(a) {
      // Ollama silently drops the start of prompts that don't fit, so refuse them instead.
      const promptTokens = estimateTokens(a.system) + a.messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0);
      if (promptTokens + a.maxOutputTokens > contextTokens) {
        throw new LLMError('too_large',
          `Request needs about ${promptTokens + a.maxOutputTokens} tokens but the local context is ${contextTokens}. Shorten it or raise OLLAMA_CONTEXT_TOKENS.`,
          { provider: 'ollama', model: a.model });
      }
      // Some models (qwen3:4b) reason even when told not to, and then mix it into the answer. Asking for
      // thinking makes Ollama return it separately. JSON output is constrained by its grammar, so it needs none.
      const think = !a.json && await canThink(a.model);
      const json = await requestJson({
        ...common, model: a.model, timeoutMs: Math.max(a.timeoutMs, minTimeoutMs), url: `${base}/api/chat`,
        body: {
          model: a.model, stream: false, think,
          messages: [...(a.system ? [{ role: 'system', content: a.system }] : []), ...a.messages],
          ...(a.json ? { format: a.jsonSchema ?? 'json' } : {}),
          options: {
            num_ctx: contextTokens, num_predict: think ? Math.min(a.maxOutputTokens + THINKING_TOKENS, contextTokens - promptTokens) : a.maxOutputTokens,
            ...(a.temperature !== undefined ? { temperature: a.temperature } : {}),
          },
        },
      });
      return {
        text: String(json?.message?.content ?? ''),
        usage: { inputTokens: json?.prompt_eval_count ?? 0, outputTokens: json?.eval_count ?? 0 },
        truncated: json?.done_reason === 'length',
      };
    },

    listModels,

    /** Live readiness: is Ollama running, and is the chosen model downloaded? */
    async probe() {
      try {
        const names = await listModels(2000);
        return names.includes(canonical(model)) ? { ok: true } : { ok: false, reason: 'model_not_installed' };
      } catch {
        return { ok: false, reason: 'not_running' };
      }
    },
  };
}
