// Thin client for the NEXORA API. All requests go to same-origin /api/v1 (proxied by Next).

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

/**
 * @param {string} path  e.g. "/workspaces"
 * @param {{ method?: string, body?: unknown, idempotencyKey?: string }} [opts]
 */
export async function api(path, { method = 'GET', body, idempotencyKey } = {}) {
  const headers = { 'X-Requested-With': 'nexora' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const newIdempotencyKey = () => `web-${crypto.randomUUID()}`;
