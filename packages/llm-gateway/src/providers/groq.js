import { requestJson } from './http.js';
import { fingerprint, trimUrl } from './common.js';

/**
 * Groq (groq.com, not xAI's Grok) via its OpenAI-compatible chat completions endpoint.
 * @param {{ apiKey?: string, baseUrl?: string, fetch?: typeof fetch }} cfg
 */
export function createGroqProvider({ apiKey, baseUrl = 'https://api.groq.com/openai/v1', fetch = globalThis.fetch } = {}) {
  const base = trimUrl(baseUrl);
  const common = { fetch, headers: { Authorization: `Bearer ${apiKey ?? ''}` }, provider: 'groq', secrets: [apiKey] };

  return {
    id: 'groq',
    configured: Boolean(apiKey),
    keyFingerprint: fingerprint(apiKey),

    /** @param {import('./common.js').CompleteArgs} a @returns {Promise<import('./common.js').CompleteResult>} */
    async complete(a) {
      const body = {
        model: a.model,
        messages: [...(a.system ? [{ role: 'system', content: a.system }] : []), ...a.messages],
        max_completion_tokens: a.maxOutputTokens,
        ...(a.temperature !== undefined ? { temperature: a.temperature } : {}),
        ...(a.json ? { response_format: { type: 'json_object' } } : {}),
        // gpt-oss models always reason and those tokens count as output, so keep it short on the small one.
        ...(a.model.startsWith('openai/gpt-oss') ? { reasoning_effort: a.model.endsWith('20b') ? 'low' : 'medium', include_reasoning: false } : {}),
      };
      const json = await requestJson({ ...common, model: a.model, timeoutMs: a.timeoutMs, url: `${base}/chat/completions`, body });
      const choice = json?.choices?.[0];
      return {
        text: String(choice?.message?.content ?? ''),
        usage: { inputTokens: json?.usage?.prompt_tokens ?? 0, outputTokens: json?.usage?.completion_tokens ?? 0 },
        truncated: choice?.finish_reason === 'length',
      };
    },

    async listModels() {
      const json = await requestJson({ ...common, method: 'GET', timeoutMs: 15_000, url: `${base}/models` });
      return (json?.data ?? []).map((m) => m.id);
    },
  };
}
