// Live check of web access for the Researcher. Reads TAVILY_API_KEY from .env.
//   node scripts/web-smoke.js            → reads one public page (free) and confirms private addresses are refused
//   node scripts/web-smoke.js --search   → also does one search (uses 1 of the monthly free searches)
import './load-env.js';
import { createWeb } from '@nexora/research';

const web = createWeb();
let failures = 0;
const check = async (name, fn) => {
  try { console.log(`ok      ${name}: ${await fn()}`); } catch (err) { failures++; console.log(`FAILED  ${name}: ${err.message}`); }
};
await check('read a page', async () => { const p = await web.read('https://en.wikipedia.org/wiki/Real_estate_broker'); return `"${p.title}", ${p.text.length} characters`; });
await check('follow a redirect', async () => (await web.read('http://wikipedia.org/')).url);
await check('refuse this PC', async () => {
  const err = await web.read('http://localhost/').then(() => { throw new Error('it was allowed'); }, (e) => e);
  return err.message;
});
if (!web.search) console.log('off     search: TAVILY_API_KEY is empty');
else if (process.argv.includes('--search')) await check('search', async () => (await web.search('real estate listing video pricing')).map((r) => r.url).join(' '));
else console.log('ready   search: key present (add --search to try it)');
process.exitCode = failures ? 1 : 0;
