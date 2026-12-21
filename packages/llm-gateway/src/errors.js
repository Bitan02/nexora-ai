/**
 * Error kinds and how the gateway treats them.
 *  retry:    retry the same provider (bounded, with backoff)
 *  fallback: move on to the next candidate provider/model
 */
export const ERROR_KINDS = /** @type {const} */ ({
  auth:              { retry: false, fallback: true },  // bad/revoked key: never retried; provider disabled until the key changes
  quota:             { retry: false, fallback: true },  // credits/daily quota exhausted
  rate_limit:        { retry: true,  fallback: true },  // short-term throttling
  timeout:           { retry: true,  fallback: true },
  server:            { retry: true,  fallback: true },  // 5xx, network errors
  model_unavailable: { retry: false, fallback: true },  // model id unknown/retired at this provider
  too_large:         { retry: false, fallback: true },  // over this model's request or context limit; another may take it
  schema_validation: { retry: false, fallback: true },  // output failed schema after one repair attempt
  invalid_request:   { retry: false, fallback: false }, // our request is wrong; another provider won't fix it
  content_filter:    { retry: false, fallback: false }, // never shop for a less strict model
  budget_exceeded:   { retry: false, fallback: false },
  no_provider:       { retry: false, fallback: false },
  unknown:           { retry: false, fallback: true },
});

/** @typedef {keyof typeof ERROR_KINDS} ErrorKind */

export class LLMError extends Error {
  /**
   * @param {ErrorKind} kind
   * @param {string} message  must never contain credentials
   * @param {{ provider?: string, model?: string, status?: number, retryAfterMs?: number, attempts?: any[] }} [info]
   */
  constructor(kind, message, info = {}) {
    super(message);
    this.name = 'LLMError';
    this.kind = kind;
    Object.assign(this, info);
  }
  get retryable() { return ERROR_KINDS[this.kind]?.retry ?? false; }
  get fallbackEligible() { return ERROR_KINDS[this.kind]?.fallback ?? false; }
}

/** Remove anything that looks like a credential from text that may be logged or returned. */
export function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join('[REDACTED]');
  return out
    .replace(/(key=)[^&\s"]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/g, '$1[REDACTED]')
    .slice(0, 500);
}
