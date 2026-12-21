/**
 * Model registry and routing table.
 *
 * PRICES ARE ESTIMATES (USD per 1M tokens), gathered 2026-12-20 from provider pages and
 * third-party trackers that disagree in places. Where sources conflicted the HIGHER price
 * is used so budget checks err on the safe side. `priceVerified: false` until checked
 * against the provider's billing page. Model ids are checked against each provider's live
 * model list by `npm run llm:smoke`: Gemini and Mistral ids confirmed 2026-12-20; xAI ids
 * not yet confirmed (the configured key was rejected).
 *
 * Capability tags: reasoning, code, summarize, classify, fast.
 */
export const MODELS = [
  // Groq (groq.com). Ids confirmed against the live /models list on 2026-12-21. The free plan has low daily limits.
  { provider: 'groq', id: 'openai/gpt-oss-20b', capabilities: ['classify', 'fast', 'summarize'], inputPer1M: 0.10, outputPer1M: 0.50, contextTokens: 131_072, priceVerified: false },
  { provider: 'groq', id: 'openai/gpt-oss-120b', capabilities: ['reasoning', 'code', 'summarize'], inputPer1M: 0.15, outputPer1M: 0.75, contextTokens: 131_072, priceVerified: false },
  // Google Gemini. gemini-3.6-flash rises from $0.75/$3.75 to $1.50/$7.50 on 2027-01-01; the higher price is used.
  { provider: 'gemini', id: 'gemini-3.5-flash-lite', capabilities: ['classify', 'fast', 'summarize'], inputPer1M: 0.30, outputPer1M: 2.50, contextTokens: 1_000_000, priceVerified: false },
  { provider: 'gemini', id: 'gemini-3.6-flash', capabilities: ['summarize', 'fast', 'reasoning', 'code'], inputPer1M: 1.50, outputPer1M: 7.50, contextTokens: 1_000_000, priceVerified: false },
  { provider: 'gemini', id: 'gemini-3.1-pro-preview', capabilities: ['reasoning', 'code'], inputPer1M: 2.00, outputPer1M: 12.00, contextTokens: 200_000, priceVerified: false },
  // xAI Grok. No free API tier reported.
  { provider: 'xai', id: 'grok-4.3', capabilities: ['summarize', 'fast', 'reasoning', 'classify'], inputPer1M: 1.25, outputPer1M: 2.50, contextTokens: 200_000, priceVerified: false },
  { provider: 'xai', id: 'grok-4.7', capabilities: ['reasoning', 'code'], inputPer1M: 2.00, outputPer1M: 6.00, contextTokens: 200_000, priceVerified: false },
  // Mistral. Ids confirmed against the live /v1/models list on 2026-12-20 (pinned versions, not -latest).
  // No "large" model is offered to this account; Medium 3.5 (2604) is the strongest available.
  // Docs list Medium 3.5 as retiring 2027-04-30. codestral-2508 retires 2026-12-31 and is absent.
  { provider: 'mistral', id: 'mistral-small-2603', capabilities: ['classify', 'fast', 'summarize'], inputPer1M: 0.15, outputPer1M: 0.60, contextTokens: 262_144, priceVerified: false },
  { provider: 'mistral', id: 'mistral-medium-2604', capabilities: ['reasoning', 'code', 'summarize'], inputPer1M: 1.50, outputPer1M: 7.50, contextTokens: 262_144, priceVerified: false },
];

/**
 * Ordered candidates per capability: first entry is preferred, the rest are fallbacks.
 * Ordered cheapest-acceptable first (project priority is low cost), with providers
 * interleaved so a single provider outage always leaves another provider to try.
 */
export const ROUTES = {
  classify:  ['groq:openai/gpt-oss-20b', 'mistral:mistral-small-2603', 'gemini:gemini-3.5-flash-lite', 'xai:grok-4.3'],
  fast:      ['groq:openai/gpt-oss-20b', 'mistral:mistral-small-2603', 'gemini:gemini-3.5-flash-lite', 'xai:grok-4.3'],
  summarize: ['groq:openai/gpt-oss-20b', 'gemini:gemini-3.5-flash-lite', 'mistral:mistral-small-2603', 'xai:grok-4.3'],
  reasoning: ['gemini:gemini-3.6-flash', 'groq:openai/gpt-oss-120b', 'xai:grok-4.3', 'mistral:mistral-medium-2604', 'gemini:gemini-3.1-pro-preview'],
  code:      ['xai:grok-4.7', 'gemini:gemini-3.6-flash', 'groq:openai/gpt-oss-120b', 'mistral:mistral-medium-2604'],
};

export const CAPABILITIES = /** @type {const} */ (['reasoning', 'code', 'summarize', 'classify', 'fast']);

/** @param {string} ref "provider:modelId" */
export function findModel(ref, models = MODELS) {
  const at = ref.indexOf(':'); // Ollama ids contain ':' themselves (qwen3:4b)
  const [provider, id] = [ref.slice(0, at), ref.slice(at + 1)];
  return models.find((m) => m.provider === provider && m.id === id);
}
