import { LLMError, redact } from './errors.js';

/** Parse a Retry-After header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value, now = Date.now()) {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

function extractMessage(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (typeof body.error === 'string') return [body.error, body.message, body.detail].filter(Boolean).join(' | ');
  const e = body.error ?? body;
  const parts = [e.message, e.status, e.code, e.type, body.detail, body.message];
  for (const d of e.details ?? []) parts.push(d.reason, d.metadata?.quota_metric, d.violations?.map((v) => v.quotaId).join(' '));
  return parts.filter((p) => typeof p === 'string' && p).join(' | ');
}

const DAY_HINT = /per[ _-]?day|perday/i;
const RATE_HINT = /per[ _-]?minute|perminute|per[ _-]?second|requests? per|rate[ _-]?limit|too many requests|slow down/i;
const QUOTA_HINT = /credit|billing|spend|balance|insufficient|payment|per[ _-]?day|perday|daily|monthly|quota exceeded for metric.*day|exhausted your/i;
const AUTH_HINT = /api[ _-]?key|unauthori[sz]ed|invalid.*(key|token|credential)|API_KEY_INVALID|permission denied|forbidden/i;
const MODEL_HINT = /model.*(not found|does not exist|not supported|deprecated|retired|unknown|invalid model)|no such model|unknown model/i;

/**
 * Map a provider HTTP error to an LLMError kind. Providers document error formats
 * unevenly, so this is a heuristic over status codes and message text, covered by tests
 * with representative bodies. Rate limit vs exhausted quota is the hardest call; both
 * are fallback-eligible, the difference is whether we retry the same provider first.
 * @param {{ status: number, body?: any, headers?: Headers, provider?: string, model?: string, secrets?: string[] }} r
 */
export function classifyHttpError({ status, body, headers, provider, model, secrets }) {
  const raw = extractMessage(body);
  const msg = redact(raw || `HTTP ${status}`, secrets);
  const info = { provider, model, status };
  const retryAfterMs = parseRetryAfter(headers?.get?.('retry-after'));

  if (status === 401 || status === 403) return new LLMError('auth', msg, info);
  if (status === 402) return new LLMError('quota', msg, info);
  if (status === 413) return new LLMError('too_large', msg, info); // e.g. Groq: prompt exceeds tokens per minute
  // tool_use_failed: Groq's gpt-oss sometimes tries a function call although none are offered; another try or model works.
  if (/json_validate_failed|tool_use_failed/.test(raw)) return new LLMError('schema_validation', msg, info);
  if (status === 429) {
    if (DAY_HINT.test(raw)) return new LLMError('quota', msg, info);
    if (RATE_HINT.test(raw) || (retryAfterMs !== undefined && !QUOTA_HINT.test(raw))) {
      return new LLMError('rate_limit', msg, { ...info, retryAfterMs });
    }
    if (QUOTA_HINT.test(raw)) return new LLMError('quota', msg, info);
    return new LLMError('rate_limit', msg, { ...info, retryAfterMs });
  }
  if (status === 404 || MODEL_HINT.test(raw)) return new LLMError('model_unavailable', msg, info);
  if (status === 400 && AUTH_HINT.test(raw)) return new LLMError('auth', msg, info); // Gemini reports bad keys as 400
  if (status === 408 || status === 504) return new LLMError('timeout', msg, info);
  if (status >= 500) return new LLMError('server', msg, { ...info, retryAfterMs });
  if (status >= 400) return new LLMError('invalid_request', msg, info);
  return new LLMError('unknown', msg, info);
}

/** Errors thrown by fetch itself (no HTTP response). */
export function classifyFetchError(err, { provider, model }) {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return new LLMError('timeout', 'Request timed out', { provider, model });
  }
  return new LLMError('server', `Network error: ${err?.cause?.code ?? err?.message ?? 'unknown'}`, { provider, model });
}
