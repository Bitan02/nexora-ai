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
  return send(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Send one file as it is. Its name goes in a header, so it does not end up in address logs. */
export function uploadFile(path, file, { isPrivate }) {
  return send(path, { method: 'POST', body: file, headers: {
    'X-Requested-With': 'nexora', 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), 'X-Private': String(isPrivate) } });
}

async function send(path, init) {
  const res = await fetch(`/api/v1${path}`, { ...init, credentials: 'same-origin' });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const newIdempotencyKey = () => `web-${crypto.randomUUID()}`;
