const SIZE = 1200; // characters, about 300 tokens: one clear point per piece, far inside the embedding model's limit
const OVERLAP = 150;
const MAX_CHUNKS = 2000;

const tidy = (s) => s.replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Where to end a piece: after a paragraph, line, sentence or word, but never in its first half. */
function cutAt(text) {
  for (const mark of ['\n\n', '\n', '. ', ' ']) {
    const i = text.lastIndexOf(mark, SIZE - mark.length);
    if (i >= SIZE / 2) return i + mark.length;
  }
  return SIZE;
}

/**
 * Split text into overlapping pieces that keep their page number.
 * @param {Array<{ page: number | null, text: string }>} pages
 * @returns {{ chunks: Array<{ page: number | null, content: string }>, shortened: boolean }}
 */
export function chunkPages(pages) {
  const chunks = [];
  for (const { page, text } of pages) {
    let rest = tidy(text);
    while (rest) {
      if (chunks.length >= MAX_CHUNKS) return { chunks, shortened: true };
      if (rest.length <= SIZE) { chunks.push({ page, content: rest.toWellFormed() }); break; }
      const end = cutAt(rest);
      chunks.push({ page, content: rest.slice(0, end).trim().toWellFormed() }); // a cut may split an emoji, which Postgres refuses
      const from = end - OVERLAP;
      const space = rest.indexOf(' ', from); // start the overlap at a whole word
      rest = rest.slice(space >= 0 && space < end ? space + 1 : from);
    }
  }
  return { chunks, shortened: false };
}
