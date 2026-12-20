import { requestJson } from './http.js';
import { fingerprint, trimUrl } from './common.js';

/**
 * Mistral via the chat completions endpoint.
 * @param {{ apiKey?: string, baseUrl?: string, fetch?: typeof fetch }} cfg
 */
export function createMistralProvider({ apiKey, baseUrl = 'https://api.mistral.ai/v1', fetch = globalThis.fetch } = {}) {
  const base = trimUrl(baseUrl);
  const common = { fetch, headers: { Authorization: `Bearer ${apiKey ?? ''}` }, provider: 'mistral', secrets: [apiKey] };

  return {
    id: 'mistral',
    configured: Boolean(apiKey),
    keyFingerprint: fingerprint(apiKey),

    /** @param {import('./common.js').CompleteArgs} a @returns {Promise<import('./common.js').CompleteResult>} */
    async complete(a) {
      const body = {
        model: a.model,
        messages: [...(a.system ? [{ role: 'system', content: a.system }] : []), ...a.messages],
        max_tokens: a.maxOutputTokens,
        ...(a.temperature !== undefined ? { temperature: a.temperature } : {}),
        ...(a.json ? { response_format: { type: 'json_object' } } : {}),
      };
      const json = await requestJson({ ...common, model: a.model, timeoutMs: a.timeoutMs, url: `${base}/chat/completions`, body });
      const choice = json?.choices?.[0];
      const content = choice?.message?.content;
      const text = Array.isArray(content) ? content.map((c) => c.text ?? '').join('') : String(content ?? '');
      return {
        text,
        usage: { inputTokens: json?.usage?.prompt_tokens ?? 0, outputTokens: json?.usage?.completion_tokens ?? 0 },
        truncated: choice?.finish_reason === 'length' || choice?.finish_reason === 'model_length',
      };
    },

    async listModels() {
      const json = await requestJson({ ...common, method: 'GET', timeoutMs: 15_000, url: `${base}/models` });
      return (json?.data ?? []).flatMap((m) => [m.id, ...(m.aliases ?? [])]);
    },
  };
}
