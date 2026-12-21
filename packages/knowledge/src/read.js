import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_BYTES = 10_000_000;
const MAX_OUTPUT = 20_000_000;
const TEXT = new Set(['.txt', '.md', '.markdown', '.csv']);

/** A problem with the file that the user can understand and fix. */
export class FileError extends Error {
  constructor(message) { super(message); this.name = 'FileError'; }
}

/** The name says what a file claims to be, the first bytes say what it is; both must agree. */
export function detectType(name, bytes) {
  const ext = path.extname(name).toLowerCase();
  const starts = (s) => bytes.subarray(0, s.length).equals(Buffer.from(s, 'latin1'));
  if (ext === '.pdf' && starts('%PDF-')) return 'pdf';
  if (ext === '.docx' && starts('PK\x03\x04')) return 'docx';
  if (TEXT.has(ext) && !starts('%PDF-') && !starts('PK\x03\x04')) return 'text';
  if (ext === '.pdf' || ext === '.docx') throw new FileError(`This is not a real ${ext.slice(1).toUpperCase()} file`);
  throw new FileError('Only PDF, Word (.docx), text, Markdown and CSV files can be added');
}

const here = path.dirname(fileURLToPath(import.meta.url));
const modules = path.resolve(here, '../../../node_modules');

/**
 * Read a file in a separate process that gets none of our settings or keys, may read only its own code, has a memory
 * limit, and is stopped after a time limit. A broken or hostile file can only end that process.
 * @returns {Promise<{ pages: Array<{ page: number | null, text: string }>, shortened: boolean }>}
 */
export function readFileText(type, bytes, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--permission', `--allow-fs-read=${here}`, `--allow-fs-read=${modules}`, '--max-old-space-size=512', path.join(here, 'read-child.js'), type,
    ], { env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: timeoutMs, killSignal: 'SIGKILL' });
    const out = [];
    let size = 0;
    let problem = '';
    child.stdout.on('data', (c) => { size += c.length; if (size > MAX_OUTPUT) child.kill('SIGKILL'); else out.push(c); });
    child.stderr.on('data', (c) => { if (problem.length < 4000) problem += c; });
    child.stdin.on('error', () => {}); // the process may end before it has read everything
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) {
        try { return resolve(JSON.parse(Buffer.concat(out).toString('utf8'))); } catch { /* reported below */ }
      }
      if (problem.startsWith('PasswordException')) return reject(new FileError('The file is protected with a password'));
      if (signal) return reject(new FileError('The file is too large or complex to read'));
      if (type === 'text') return reject(new FileError('The file is not plain text (save it as UTF-8)'));
      return reject(Object.assign(new FileError('The file is damaged or could not be read'), { cause: problem.slice(-1000) }));
    });
    child.stdin.end(bytes);
  });
}
