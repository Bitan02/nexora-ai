/** Rough token estimate (≈4 chars/token). Used only for pre-call budget checks. */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? '').length / 4);
}

const round8 = (n) => Math.round(n * 1e8) / 1e8;

/** @param {{inputPer1M:number, outputPer1M:number}} model */
export function costUsd(model, { inputTokens = 0, outputTokens = 0 }) {
  return round8((inputTokens * model.inputPer1M + outputTokens * model.outputPer1M) / 1_000_000);
}

/** Upper-bound cost of a request: estimated prompt + the full output allowance. */
export function estimateMaxCost(model, { system, messages, maxOutputTokens }) {
  const inputTokens = estimateTokens(system) + messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0);
  return costUsd(model, { inputTokens, outputTokens: maxOutputTokens });
}
