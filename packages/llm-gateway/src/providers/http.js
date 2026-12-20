import { classifyHttpError, classifyFetchError } from '../classify.js';

/**
 * JSON request with timeout and error classification. Never logs or returns headers.
 * @param {{ fetch: typeof fetch, url: string, method?: string, headers: Record<string,string>,
 *           body?: unknown, timeoutMs: number, provider: string, model?: string, secrets: string[] }} o
 */
export async function requestJson(o) {
  let res;
  try {
    res = await o.fetch(o.url, {
      method: o.method ?? 'POST',
      headers: { 'Content-Type': 'application/json', ...o.headers },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (err) {
    throw classifyFetchError(err, o);
  }
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  if (!res.ok) {
    throw classifyHttpError({ status: res.status, body: json, headers: res.headers, provider: o.provider, model: o.model, secrets: o.secrets });
  }
  return json;
}
