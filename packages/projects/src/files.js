import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '@nexora/shared';

export const KINDS = /** @type {const} */ (['website', 'tool']);
export const LIMITS = { files: 40, fileBytes: 200_000, totalBytes: 500_000, versions: 20, projects: 50 };
const TYPES = ['html', 'css', 'js', 'mjs', 'json', 'md', 'txt', 'svg', 'csv', 'xml', 'webmanifest'];
// No hidden files (.env, .git, .github/workflows), nothing outside the project, and names that also work on Windows.
const PATH = new RegExp(`^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/){0,5}[A-Za-z0-9_-][A-Za-z0-9._-]*\\.(?:${TYPES.join('|')})$`);
const RESERVED = /(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\/|$)/i;

export const filesSchema = z.array(z.strictObject({ path: z.string().min(1).max(120), content: z.string().max(LIMITS.fileBytes) })).min(1).max(LIMITS.files);

const SECRETS = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['an AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['an API key', /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|sk_live_[A-Za-z0-9]{20,}|rk_live_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{35}|gsk_[A-Za-z0-9]{30,}|tvly-[A-Za-z0-9-]{20,}|xox[abprs]-[A-Za-z0-9-]{20,}|hf_[A-Za-z0-9]{30,})/],
];
const bad = (message) => new AppError('validation_error', message);

/** Checks files from a person or an AI and returns them in one fixed order. Throws a message anyone can understand. */
export function cleanFiles(input) {
  const parsed = filesSchema.safeParse(input);
  if (!parsed.success) throw bad(`A project needs 1 to ${LIMITS.files} files of at most ${LIMITS.fileBytes / 1000} KB each`);
  const files = parsed.data.map((f) => ({ path: f.path, content: f.content.replaceAll('\r\n', '\n') })).sort((a, b) => (a.path < b.path ? -1 : 1));
  const seen = new Set();
  for (const { path, content } of files) {
    const name = path.slice(0, 80);
    if (!PATH.test(path) || path.includes('..') || RESERVED.test(path)) throw bad(`"${name}" is not an allowed file name. Use letters, numbers, - and _, no hidden files, and one of: ${TYPES.join(', ')}`);
    if (seen.has(path.toLowerCase())) throw bad(`"${name}" is there twice`);
    seen.add(path.toLowerCase());
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(content)) throw bad(`"${name}" is not a plain text file`);
    const secret = SECRETS.find(([, re]) => re.test(content));
    if (secret) throw bad(`"${name}" seems to contain ${secret[0]}. Remove it: secrets never belong in project files.`);
  }
  for (const { path } of files) {
    const parts = path.toLowerCase().split('/');
    for (let i = 1; i < parts.length; i++) if (seen.has(parts.slice(0, i).join('/'))) throw bad(`"${parts.slice(0, i).join('/')}" can't be a file and a folder`);
  }
  if (files.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > LIMITS.totalBytes) throw bad(`A project can have at most ${LIMITS.totalBytes / 1000} KB in total`);
  return files;
}

/** The same files always give the same hash; an approval is tied to it. */
export const filesHash = (files) => createHash('sha256').update(JSON.stringify(files.map((f) => [f.path, f.content]))).digest('hex');

/** New state after replacing, adding and removing some files. */
export function applyChanges(files, changed, removed = []) {
  const all = new Map(files.map((f) => [f.path, f.content]));
  for (const p of removed) all.delete(p);
  for (const f of changed) all.set(f.path, f.content);
  return [...all].map(([path, content]) => ({ path, content }));
}
