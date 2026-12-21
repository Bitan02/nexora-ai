// Turns one uploaded file into text. Runs as its own process (see read.js), because uploaded files are not trusted.
// In: the file on stdin, its type as the argument. Out: JSON on stdout.
const MAX_UNZIPPED = 100_000_000;
const MAX_TEXT = 3_000_000;

// Only the error itself: Node would also print a line of the library's code, which says nothing about the file.
process.on('uncaughtException', (err) => { process.stderr.write(`${err?.name}: ${err?.message}`, () => process.exit(1)); });

const parts = [];
for await (const c of process.stdin) parts.push(c);
const bytes = Buffer.concat(parts);

const readers = {
  async pdf() {
    const { getDocumentProxy, extractText } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: false });
    return text.map((t, i) => ({ page: i + 1, text: t }));
  },
  async docx() {
    const { default: JSZip } = await import('jszip');
    const { default: mammoth } = await import('mammoth');
    const zip = await JSZip.loadAsync(bytes);
    const total = Object.values(zip.files).reduce((n, f) => n + (f._data?.uncompressedSize ?? 0), 0);
    if (total > MAX_UNZIPPED) throw new Error('too large when unpacked');
    return [{ page: null, text: (await mammoth.extractRawText({ buffer: bytes })).value }];
  },
  async text() {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    return [{ page: null, text: new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes) }];
  },
};

let left = MAX_TEXT;
const pages = [];
for (const p of await readers[process.argv[2]]()) {
  pages.push({ page: p.page, text: p.text.slice(0, left) });
  left -= p.text.length;
  if (left <= 0) break;
}
process.stdout.write(JSON.stringify({ pages, shortened: left <= 0 }));
