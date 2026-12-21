import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { convert } from 'html-to-text';
import ipaddr from 'ipaddr.js';
import { WebError } from './errors.js';

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;
const MAX_TEXT = 200_000;

/** Only ordinary internet addresses. Refuses this PC, the home network, cloud metadata and every reserved range. */
export const isPublicAddress = (ip) => { try { return ipaddr.process(ip).range() === 'unicast'; } catch { return false; } };

/** Runs at connection time on the addresses really used, so a name can't pass a check and then point elsewhere. */
const guardedLookup = (allowed) => (host, options, callback) => {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return callback(new WebError('That website could not be found'));
    if (!found.length || !found.every((a) => allowed(a.address))) return callback(new WebError('That address is not on the public internet'));
    return options.all ? callback(null, found) : callback(null, found[0].address, found[0].family);
  });
};

function check(raw, allowed, ports) {
  if (!URL.canParse(raw)) throw new WebError('That is not a valid web address');
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new WebError('Only http and https addresses can be read');
  if (url.username || url.password) throw new WebError('Addresses with a login in them are not allowed');
  if (!ports.includes(url.port)) throw new WebError('Only the standard web ports can be read');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // No lookup happens for a literal IP address, so it is checked here.
  if (net.isIP(host) && !allowed(host)) throw new WebError('That address is not on the public internet');
  return url;
}

function get(url, { allowed, signal }) {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      agent: false, lookup: guardedLookup(allowed), signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ResearchReader/1.0)', Accept: 'text/html,text/plain', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const { statusCode: status, headers } = res;
      const done = (value) => { res.destroy(); resolve(value); };
      if (status >= 300 && status < 400 && headers.location) return done({ redirect: headers.location });
      if (status !== 200) return done({ problem: `The page answered with status ${status}` });
      const type = (headers['content-type'] ?? '').toLowerCase();
      if (!/^(text\/html|application\/xhtml\+xml|text\/plain)/.test(type)) return done({ problem: 'Only web pages and plain text can be read' });
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') return done({ problem: 'The page uses an unsupported format' });
      const chunks = [];
      let size = 0;
      const finish = () => done({ type, body: Buffer.concat(chunks) });
      res.on('data', (c) => { chunks.push(c); size += c.length; if (size >= MAX_BYTES) finish(); });
      res.on('end', finish);
      res.on('error', reject);
      return undefined;
    });
    req.on('error', reject);
  });
}

const decode = (body, type) => {
  const charset = /charset="?([\w-]+)/.exec(type)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(body); } catch { return new TextDecoder().decode(body); }
};
const toText = (html, selector) => convert(html, {
  wordwrap: false, baseElements: { selectors: selector },
  limits: { maxInputLength: MAX_BYTES, maxDepth: 200 },
  selectors: [
    { selector: 'a', options: { ignoreHref: true } }, { selector: 'img', format: 'skip' }, { selector: 'nav', format: 'skip' },
    { selector: 'footer', format: 'skip' }, { selector: 'form', format: 'skip' }, { selector: 'svg', format: 'skip' }, { selector: 'noscript', format: 'skip' },
  ],
}).replace(/\n{3,}/g, '\n\n').trim();

/**
 * Read one public web page as text. Never runs scripts, sends cookies or follows links in the page.
 * @param {string} address
 * @param {{ allowed?: (ip: string) => boolean, ports?: string[], timeoutMs?: number }} [o] `allowed` and `ports` change only in tests
 */
export async function readPage(address, { allowed = isPublicAddress, ports = [''], timeoutMs = 15_000 } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = check(address, allowed, ports);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await get(url, { allowed, signal });
      if (res.problem) throw new WebError(res.problem);
      if (res.redirect) {
        if (!URL.canParse(res.redirect, url)) throw new WebError('The page redirects to an invalid address');
        url = check(new URL(res.redirect, url).href, allowed, ports);
        continue;
      }
      const raw = decode(res.body, res.type);
      if (res.type.startsWith('text/plain')) return { url: url.href, title: '', text: raw.slice(0, MAX_TEXT) };
      const main = toText(raw, ['main', 'article']);
      return { url: url.href, title: toText(raw, ['title']).slice(0, 200), text: (main.length > 200 ? main : toText(raw, ['body'])).slice(0, MAX_TEXT) };
    }
    throw new WebError('The page redirects too many times');
  } catch (err) {
    if (err instanceof WebError) throw err;
    throw new WebError(signal.aborted ? 'The page took too long to answer' : 'The page could not be read');
  }
}
