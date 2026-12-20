import { LLMError } from '../errors.js';
import { requestJson } from './http.js';
import { fingerprint, trimUrl } from './common.js';

// Finish reasons that mean the output was withheld for safety/policy reasons.
const BLOCKED = new Set(['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'RECITATION']);

/**
 * Google Gemini via the generateContent REST endpoint.
 * @param {{ apiKey?: string, baseUrl?: string, fetch?: typeof fetch }} cfg
 */
export function createGeminiProvider({ apiKey, baseUrl = 'https://generativelanguage.googleapis.com/v1beta', fetch = globalThis.fetch } = {}) {
  const base = trimUrl(baseUrl);
  const headers = { 'x-goog-api-key': apiKey ?? '' };
  const common = { fetch, headers, provider: 'gemini', secrets: [apiKey] };

  return {
    id: 'gemini',
    configured: Boolean(apiKey),
    keyFingerprint: fingerprint(apiKey),

    /** @param {import('./common.js').CompleteArgs} a @returns {Promise<import('./common.js').CompleteResult>} */
    async complete(a) {
      const body = {
        contents: a.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        ...(a.system ? { systemInstruction: { parts: [{ text: a.system }] } } : {}),
        generationConfig: {
          maxOutputTokens: a.maxOutputTokens,
          ...(a.temperature !== undefined ? { temperature: a.temperature } : {}), // ignored by newer models
          ...(a.json ? { responseMimeType: 'application/json' } : {}),
        },
      };
      const json = await requestJson({ ...common, model: a.model, timeoutMs: a.timeoutMs,
        url: `${base}/models/${encodeURIComponent(a.model)}:generateContent`, body });

      if (json?.promptFeedback?.blockReason) {
        throw new LLMError('content_filter', `Prompt blocked: ${json.promptFeedback.blockReason}`, { provider: 'gemini', model: a.model });
      }
      const cand = json?.candidates?.[0];
      if (!cand) throw new LLMError('unknown', 'Gemini returned no candidates', { provider: 'gemini', model: a.model });
      if (BLOCKED.has(cand.finishReason)) {
        throw new LLMError('content_filter', `Output blocked: ${cand.finishReason}`, { provider: 'gemini', model: a.model });
      }
      const text = (cand.content?.parts ?? []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
      const u = json.usageMetadata ?? {};
      return {
        text,
        // Thinking tokens are billed as output.
        usage: { inputTokens: u.promptTokenCount ?? 0, outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) },
        truncated: cand.finishReason === 'MAX_TOKENS',
      };
    },

    /** Model ids available to this key (used by the smoke check). */
    async listModels() {
      const json = await requestJson({ ...common, method: 'GET', timeoutMs: 15_000, url: `${base}/models?pageSize=1000` });
      return (json?.models ?? []).map((m) => String(m.name).replace(/^models\//, ''));
    },
  };
}
