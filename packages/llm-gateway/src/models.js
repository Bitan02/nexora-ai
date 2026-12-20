/**
 * Model registry and routing table.
 *
 * PRICES ARE ESTIMATES (USD per 1M tokens), gathered 2026-12-20 from provider pages and
 * third-party trackers that disagree in places. Where sources conflicted the HIGHER price
 * is used so budget checks err on the safe side. `priceVerified: false` until checked
 * against the provider's billing page. Model ids are checked against each provider's live
 * model list by `npm run llm:smoke` once API keys are configured.
 *
 * Capability tags: reasoning, code, summarize, classify, fast.
 */
export const MODELS = [
  // Google Gemini. gemini-3.6-flash rises from $0.75/$3.75 to $1.50/$7.50 on 2027-01-01; the higher price is used.
  { provider: 'gemini', id: 'gemini-3.5-flash-lite', capabilities: ['classify', 'fast', 'summarize'], inputPer1M: 0.30, outputPer1M: 2.50, contextTokens: 1_000_000, priceVerified: false },
  { provider: 'gemini', id: 'gemini-3.6-flash', capabilities: ['summarize', 'fast', 'reasoning', 'code'], inputPer1M: 1.50, outputPer1M: 7.50, contextTokens: 1_000_000, priceVerified: false },
  { provider: 'gemini', id: 'gemini-3.1-pro-preview', capabilities: ['reasoning', 'code'], inputPer1M: 2.00, outputPer1M: 12.00, contextTokens: 200_000, priceVerified: false },
  // xAI Grok. No free API tier reported.
  { provider: 'xai', id: 'grok-4.3', capabilities: ['summarize', 'fast', 'reasoning', 'classify'], inputPer1M: 1.25, outputPer1M: 2.50, contextTokens: 200_000, priceVerified: false },
  { provider: 'xai', id: 'grok-4.7', capabilities: ['reasoning', 'code'], inputPer1M: 2.00, outputPer1M: 6.00, contextTokens: 200_000, priceVerified: false },
  // Mistral. codestral-2508 retires 2026-12-31 and is intentionally absent.
  { provider: 'mistral', id: 'mistral-small-4-0-26-03', capabilities: ['classify', 'fast', 'summarize'], inputPer1M: 0.15, outputPer1M: 0.60, contextTokens: 128_000, priceVerified: false },
  { provider: 'mistral', id: 'mistral-large-4-0', capabilities: ['reasoning', 'code', 'summarize'], inputPer1M: 1.36, outputPer1M: 4.18, contextTokens: 128_000, priceVerified: false },
];

/**
 * Ordered candidates per capability: first entry is preferred, the rest are fallbacks.
 * Ordered cheapest-acceptable first (project priority is low cost), with providers
 * interleaved so a single provider outage always leaves another provider to try.
 */
export const ROUTES = {
  classify:  ['mistral:mistral-small-4-0-26-03', 'gemini:gemini-3.5-flash-lite', 'xai:grok-4.3'],
  fast:      ['mistral:mistral-small-4-0-26-03', 'gemini:gemini-3.5-flash-lite', 'xai:grok-4.3'],
  summarize: ['gemini:gemini-3.5-flash-lite', 'mistral:mistral-small-4-0-26-03', 'xai:grok-4.3'],
  reasoning: ['gemini:gemini-3.6-flash', 'xai:grok-4.3', 'mistral:mistral-large-4-0', 'gemini:gemini-3.1-pro-preview'],
  code:      ['xai:grok-4.7', 'gemini:gemini-3.6-flash', 'mistral:mistral-large-4-0'],
};

export const CAPABILITIES = /** @type {const} */ (['reasoning', 'code', 'summarize', 'classify', 'fast']);

/** @param {string} ref "provider:modelId" */
export function findModel(ref, models = MODELS) {
  const [provider, id] = ref.split(':');
  return models.find((m) => m.provider === provider && m.id === id);
}
