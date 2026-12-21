import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import JSZip from 'jszip';
import { chunkPages, detectType, readFileText } from '../src/index.js';

/** A small but valid PDF with one line per page. */
function pdf(lines) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${lines.length} /Kids [${lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  lines.forEach((l, i) => {
    const text = `BT /F1 12 Tf 50 700 Td (${l}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
async function docx(text) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

describe('file types', () => {
  it('needs the name and the content to agree', () => {
    expect(detectType('a.PDF', pdf(['x']))).toBe('pdf');
    expect(detectType('notes.md', Buffer.from('# hi'))).toBe('text');
    expect(() => detectType('a.pdf', Buffer.from('MZ program'))).toThrow('not a real PDF');
    expect(() => detectType('a.txt', pdf(['x']))).toThrow('Only PDF');
    expect(() => detectType('run.exe', Buffer.from('MZ'))).toThrow('Only PDF');
  });
});

describe('reading files', () => {
  it('reads PDF pages, Word and text', async () => {
    const [p, d, t] = await Promise.all([readFileText('pdf', pdf(['Price list', 'Terms apply'])), docx('Refunds within 14 days').then((b) => readFileText('docx', b)), readFileText('text', Buffer.from('Grüße'))]);
    expect(p.pages).toEqual([{ page: 1, text: 'Price list' }, { page: 2, text: 'Terms apply' }]);
    expect(d.pages[0].text).toContain('Refunds within 14 days');
    expect(t.pages).toEqual([{ page: null, text: 'Grüße' }]);
  });
  it('explains damaged files, wrong text and time limits', async () => {
    await Promise.all([
      expect(readFileText('pdf', Buffer.from('%PDF-1.4 broken'))).rejects.toThrow('damaged'),
      expect(readFileText('docx', Buffer.from('PK\x03\x04 broken'))).rejects.toThrow('damaged'),
      expect(readFileText('text', Buffer.from([0x66, 0xff, 0xfe, 0x80]))).rejects.toThrow('not plain text'),
      expect(readFileText('pdf', pdf(['x']), { timeoutMs: 1 })).rejects.toThrow('too large or complex'),
    ]);
  });
  it('refuses a small file that unpacks to something huge', async () => {
    const bytes = await docx('0'.repeat(101_000_000));
    expect(bytes.length).toBeLessThan(1_000_000);
    await expect(readFileText('docx', bytes)).rejects.toMatchObject({ name: 'FileError' });
  });
  it('the restrictions really block other files, programs and writing', () => {
    const src = path.resolve(import.meta.dirname, '../src');
    const env = path.resolve(import.meta.dirname, '../../../package.json').replaceAll('\\', '/');
    const attempt = (code) => spawnSync(process.execPath, ['--permission', `--allow-fs-read=${src}`, '--input-type=module', '-e', code], { encoding: 'utf8' }).stderr;
    expect(attempt(`import fs from 'node:fs'; fs.readFileSync('${env}')`)).toContain('ERR_ACCESS_DENIED');
    expect(attempt(`import fs from 'node:fs'; fs.writeFileSync('${env}.x', '')`)).toContain('ERR_ACCESS_DENIED');
    expect(attempt("import c from 'node:child_process'; c.execSync('whoami')")).toContain('ERR_ACCESS_DENIED');
  });
});

describe('splitting text', () => {
  it('keeps every word and the page, with overlap and a size limit', () => {
    const words = Array.from({ length: 1500 }, (_, i) => `word${i}`);
    const { chunks } = chunkPages([{ page: 1, text: 'short\0 page' }, { page: 2, text: words.join(' ') }, { page: 3, text: '  \n ' }]);
    expect(chunks[0]).toEqual({ page: 1, content: 'short page' });
    expect(chunks.every((c) => c.content.length <= 1200)).toBe(true);
    const seen = new Set(chunks.filter((c) => c.page === 2).flatMap((c) => c.content.split(' ')));
    expect(words.every((w) => seen.has(w))).toBe(true);
    expect(chunks.some((c) => c.page === 3)).toBe(false);
  });
  it('handles text without spaces and stops at a limit', () => {
    expect(chunkPages([{ page: null, text: `x${'😀'.repeat(3000)}` }]).chunks.every((c) => c.content.isWellFormed())).toBe(true);
    expect(chunkPages([{ page: null, text: 'x'.repeat(5000) }]).chunks.length).toBeGreaterThan(4);
    expect(chunkPages([{ page: null, text: 'x '.repeat(1_600_000) }])).toMatchObject({ shortened: true });
  });
});
