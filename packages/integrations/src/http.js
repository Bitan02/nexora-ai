/**
 * A service said no or could not be reached. The message is ours: what the service answered may contain private data.
 *  retry: nothing happened and trying again can help · uncertain: it may have happened · auth: the connection no longer works
 */
export class ServiceError extends Error {
  constructor(message, { status = 0, retry = false, uncertain = false, auth = false, code } = {}) {
    super(message);
    Object.assign(this, { name: 'ServiceError', status, retry, uncertain, auth, code });
  }
}

/**
 * One call to a fixed address of a service.
 * @param {{ name: string, fetch?: typeof fetch, reasons?: Record<number, string>, repeatable?: boolean, method?: string, token?: string, json?: any, form?: Record<string, string>, headers?: any }} o
 */
export async function callService(url, { name, fetch = globalThis.fetch, reasons = {}, repeatable = true, method = 'GET', token, json, form, headers = {} }) {
  let res; let body;
  try {
    res = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(json ? { body: JSON.stringify(json) } : form ? { body: new URLSearchParams(form) } : {}),
    });
    body = await res.json().catch(() => null);
  } catch { throw new ServiceError(`${name} could not be reached`, { retry: repeatable, uncertain: !repeatable }); }
  if (res.ok) return body;
  const { status } = res;
  const broken = status >= 500;
  throw new ServiceError(reasons[status] ?? (status === 429 ? `${name} asks to slow down. Try again later.` : `${name} answered with an error (${status})`), {
    status, retry: status === 429 || (broken && repeatable), uncertain: broken && !repeatable, auth: status === 401, code: typeof body?.error === 'string' ? body.error : undefined });
}
