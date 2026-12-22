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
 * @param {{ name: string, fetch?: typeof fetch, reasons?: Record<number, string>, repeatable?: boolean, method?: string, token?: string, json?: any, form?: Record<string, string>, body?: Buffer, headers?: any,
 *   timeoutMs?: number, explain?: (status: number, body: any) => { message?: string, auth?: boolean, transient?: boolean } }} o  explain: for services that say more in the answer than in the status
 */
export async function callService(url, { name, fetch = globalThis.fetch, reasons = {}, repeatable = true, method = 'GET', token, json, form, body: raw, headers = {}, timeoutMs = 30_000, explain }) {
  let res; let body;
  try {
    res = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(json ? { body: JSON.stringify(json) } : form ? { body: new URLSearchParams(form) } : raw ? { body: raw } : {}),
    });
    body = await res.json().catch(() => null);
  } catch { throw new ServiceError(`${name} could not be reached`, { retry: repeatable, uncertain: !repeatable }); }
  if (res.ok) return body;
  const { status } = res;
  const told = explain?.(status, body) ?? {};
  const broken = status >= 500 || told.transient === true;
  throw new ServiceError(told.message ?? reasons[status] ?? (status === 429 ? `${name} asks to slow down. Try again later.` : `${name} answered with an error (${status})`), {
    status, retry: status === 429 || (broken && repeatable), uncertain: broken && !repeatable, auth: told.auth ?? status === 401, code: typeof body?.error === 'string' ? body.error : undefined });
}
