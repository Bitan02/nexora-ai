import { createTavily } from './tavily.js';
import { readPage } from './page.js';

export { WebError } from './errors.js';
export { createTavily } from './tavily.js';
export { readPage, isPublicAddress } from './page.js';

/** True when agents can search. Without a key they can only read addresses the user gives them. */
export const searchConfigured = (env = process.env) => Boolean(env.TAVILY_API_KEY?.trim());

/**
 * The only way agents reach the internet.
 * @returns {{ search: null | ((query: string) => Promise<Array<{ title: string, url: string, snippet: string }>>), read: (url: string) => Promise<{ url: string, title: string, text: string }> }}
 */
export const createWeb = (env = process.env) => ({
  search: searchConfigured(env) ? createTavily({ apiKey: env.TAVILY_API_KEY.trim() }) : null,
  read: (url) => readPage(url),
});
