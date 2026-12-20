import { requestJson } from './http.js';
import { fingerprint, trimUrl } from './common.js';

/**
 * xAI Grok via the Responses API (documented by xAI as its primary text interface).
 * The base URL follows xAI's current docs examples; override with XAI_BASE_URL if needed.
 * JSON mode is requested through the prompt only (the gateway adds a schema instruction
 * and validates), because xAI's response-format options could not be confirmed.
 * @param {{ apiKey?: string, baseUrl?: string, fetch?: typeof fetch }} cfg
 */
export function createXaiProvider({ apiKey, baseUrl = 'https://api.grok.com/v1', fetch = globalThis.fetch } = {}) {
  const base = trimUrl(baseUrl);
  const common = { fetch, headers: { Authorization: `Bearer ${apiKey ?? ''}` }, provider: 'xai', secrets: [apiKey] };

  return {
    id: 'xai',
    configured: Boolean(apiKey),
    keyFingerprint: fingerprint(apiKey),

    /** @param {import('./common.js').CompleteArgs} a @returns {Promise<import('./common.js').CompleteResult>} */
    async complete(a) {
      const body = {
        model: a.model,
        ...(a.system ? { instructions: a.system } : {}),
        input: a.messages.map((m) => ({ role: m.role, content: m.content })),
        max_output_tokens: a.maxOutputTokens,
        ...(a.temperature !== undefined ? { temperature: a.temperature } : {}),
      };
      const json = await requestJson({ ...common, model: a.model, timeoutMs: a.timeoutMs, url: `${base}/responses`, body });
      // Accept the convenience field, the structured output list, or a chat-style shape.
      let text = typeof json?.output_text === 'string' ? json.output_text : '';
      if (!text && Array.isArray(json?.output)) {
        text = json.output.filter((o) => o.type === 'message')
          .flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text' || c.type === 'text')
          .map((c) => c.text).join('');
      }
      if (!text && json?.choices) text = json.choices[0]?.message?.content ?? '';
      const u = json?.usage ?? {};
      return {
        text,
        usage: { inputTokens: u.input_tokens ?? u.prompt_tokens ?? 0, outputTokens: u.output_tokens ?? u.completion_tokens ?? 0 },
        truncated: json?.status === 'incomplete' || json?.incomplete_details?.reason === 'max_output_tokens',
      };
    },

    async listModels() {
      const json = await requestJson({ ...common, method: 'GET', timeoutMs: 15_000, url: `${base}/models` });
      return (json?.data ?? []).map((m) => m.id);
    },
  };
}
