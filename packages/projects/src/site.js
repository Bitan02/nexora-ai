import path from 'node:path';
import { DomUtils, parseDocument } from 'htmlparser2';
import { claimsIn } from '@nexora/video';

const { findAll, getAttributeValue: attr, textContent, removeElement } = DomUtils;
const external = (url) => /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url);
const special = (url) => /^(?:data|mailto|tel|sms|javascript|blob|about):/i.test(url) || url.startsWith('#');

/** Which project file an address on `page` points to, or null when it is something else. */
export function resolveLink(page, url) {
  if (!url || external(url) || special(url)) return null;
  const clean = url.split(/[?#]/)[0];
  if (!clean) return null;
  let name = clean;
  try { name = decodeURIComponent(clean); } catch { /* keep as it is */ }
  const p = path.posix.normalize(name.startsWith('/') ? name.slice(1) || '.' : path.posix.join(path.posix.dirname(page), name));
  return p === '.' || p === './' ? 'index.html' : p.endsWith('/') ? `${p}index.html` : p;
}
const all = (doc, test) => findAll(test, doc.children);

/** Scripts written directly in a page, as files, so the sandbox can check them too. */
export function inlineScripts(files) {
  return files.filter((f) => f.path.endsWith('.html')).flatMap((f) => all(parseDocument(f.content), (e) => e.name === 'script' && !attr(e, 'src') && /^(?:|module|(?:text|application)\/javascript)$/i.test(attr(e, 'type') ?? ''))
    .map((e, i) => ({ path: `${f.path.replace(/\.html$/, '')}-inline-${i + 1}.js`, content: textContent(e) })));
}

/** What code alone can see in a website. `problems` must be fixed, `notes` are for the owner. */
export function checkSite(files) {
  const names = new Set(files.map((f) => f.path));
  const problems = [], notes = new Set();
  if (!names.has('index.html')) problems.push('There is no index.html, so the website has no start page');
  for (const f of files.filter((x) => x.path.endsWith('.html'))) {
    const doc = parseDocument(f.content);
    if (!all(doc, (e) => e.name === 'title').some((t) => textContent(t).trim())) problems.push(`${f.path}: the page has no title`);
    for (const e of all(doc, (x) => Boolean(attr(x, 'src') || attr(x, 'href')))) {
      const url = attr(e, 'src') ?? attr(e, 'href');
      const target = resolveLink(f.path, url);
      if (target && !names.has(target) && !names.has(`${target}/index.html`)) problems.push(`${f.path}: "${url.slice(0, 100)}" does not exist`);
      if (external(url) && e.name !== 'a' && attr(e, 'rel') !== 'canonical') notes.add(`${f.path} loads ${url.slice(0, 100)} from another website. The preview blocks this, and visitors' addresses would be sent there.`);
      if (/^\s*javascript:/i.test(url)) problems.push(`${f.path}: a link contains code`);
    }
    for (const e of all(doc, (x) => x.name === 'img' && attr(x, 'alt') === undefined)) problems.push(`${f.path}: the picture "${(attr(e, 'src') ?? '').slice(0, 60)}" has no alt text`);
    if (all(doc, (e) => e.name === 'form').length) notes.add(`${f.path} has a form. It needs a form service or a server before it can receive anything.`);
  }
  return { problems: [...new Set(problems)].slice(0, 20), notes: [...notes].slice(0, 10) };
}

const DESCRIBES = /description|title/i;
/** Text a visitor reads. Code and styles are left out. */
function visibleText(files) {
  return files.filter((f) => /\.(?:html|md|txt)$/.test(f.path)).map((f) => {
    if (!f.path.endsWith('.html')) return f.content;
    const doc = parseDocument(f.content);
    const hidden = all(doc, (e) => ['meta', 'img', 'a'].includes(e.name)).map((e) => {
      if (e.name === 'a') return /^(?:mailto|tel):(.*)/i.exec(attr(e, 'href') ?? '')?.[1] ?? '';
      if (e.name === 'img') return attr(e, 'alt') ?? '';
      return DESCRIBES.test(attr(e, 'name') ?? attr(e, 'property') ?? '') ? attr(e, 'content') ?? '' : '';
    });
    for (const e of all(doc, (x) => ['script', 'style', 'svg'].includes(x.name))) removeElement(e);
    const text = all(doc, () => true).flatMap((e) => e.children.filter((c) => c.type === 'text').map((c) => c.data));
    return [...text, ...hidden].join(' \n ');
  }).join(' \n ');
}

/** Numbers, contact details and words like "thousands" that visitors would read but that are not in the given information. */
export function siteClaims(files, known) {
  const year = String(new Date().getFullYear());
  return [...claimsIn(visibleText(files))].filter((c) => !known.has(c) && c !== year).slice(0, 50);
}

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";
/** Links between pages ask the surrounding NEXORA page to show the other file; all other links do nothing. */
const LINKS = "addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');if(h.charAt(0)==='#')return;e.preventDefault();parent.postMessage({nexoraPreview:h},'*')},true);";
const inside = (code) => code.replaceAll('</', '<\\/');

/**
 * One page with its own styles, scripts and drawings put inside, for a sandboxed frame. The policy comes first, so
 * nothing in the page can load from or send to the internet.
 */
export function previewPage(files, page) {
  const at = new Map(files.map((f) => [f.path, f.content]));
  const source = at.get(page);
  if (source === undefined || !page.endsWith('.html')) return null;
  const doc = parseDocument(source);
  for (const e of all(doc, () => true)) {
    const url = attr(e, e.name === 'link' ? 'href' : 'src');
    const content = url ? at.get(resolveLink(page, url)) : undefined;
    if (content === undefined) continue;
    if (e.name === 'link' && /stylesheet/i.test(attr(e, 'rel') ?? '')) {
      e.name = 'style';
      e.type = /** @type {any} */ ('style');
      e.attribs = {};
      e.children = parseDocument(`<style>${inside(content)}</style>`).children[0].children;
    } else if (e.name === 'script') {
      delete e.attribs.src;
      e.children = parseDocument(`<script>${inside(content)}</script>`).children[0].children;
    } else if (e.name === 'img' && url.split(/[?#]/)[0].endsWith('.svg')) {
      e.attribs.src = `data:image/svg+xml;base64,${Buffer.from(content).toString('base64')}`;
    }
  }
  const html = DomUtils.getOuterHTML(doc.children, { encodeEntities: 'utf8' }).replace(/^\s*<!doctype[^>]*>/i, '');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${LINKS}</script>${html}`;
}
