import { z } from 'zod';
import { WebError } from './errors.js';

const MAX_URL = 500;
const responseSchema = z.object({ results: z.array(z.object({ title: z.string().nullish(), url: z.string(), content: z.string().nullish() })) });

/**
 * Tavily web search (docs.tavily.com, read 2026-12-21). A basic search costs 1 credit; the free plan has 1,000 a month.
 * Error text never includes the response body, which could echo the request.
 * @param {{ apiKey: string, fetch?: typeof fetch }} o
 */
export function createTavily({ apiKey, fetch = globalThis.fetch }) {
  return async function search(query) {
    let res;
    try {
      res = await fetch('https://api.tavily.com/search', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ query, search_depth: 'basic', max_results: 6 }),
      });
    } catch { throw new WebError('The search service could not be reached'); }
    if (res.status === 401) throw new WebError('The search service did not accept TAVILY_API_KEY. Check it in .env and restart the worker.', { fatal: true });
    if (res.status === 432 || res.status === 433) throw new WebError('No web searches are left this month on your Tavily plan', { fatal: true });
    if (!res.ok) throw new WebError(res.status === 429 ? 'Too many searches at once; try fewer' : `The search service failed (${res.status})`);
    const body = responseSchema.safeParse(await res.json().catch(() => null));
    if (!body.success) throw new WebError('The search service sent an unexpected answer');
    return body.data.results
      .filter((r) => r.url.length <= MAX_URL && /^https?:\/\//i.test(r.url) && URL.canParse(r.url))
      .map((r) => ({ title: (r.title ?? '').slice(0, 200), url: new URL(r.url).href, snippet: (r.content ?? '').slice(0, 800) }));
  };
}
