/**
 * How the AI hands over files: as plain text between markers. Whole files inside JSON go wrong too often
 * (every quote and line break must be escaped) and some providers refuse them.
 */
export const REPLY_RULES = [
  'Reply only in exactly this form, without any other text and without code fences:',
  'SUMMARY: what you made or changed, in one or two plain sentences',
  '=== FILE: index.html ===',
  'the complete content of the file',
  '=== END FILE ===',
  'Repeat the FILE part for every new or changed file, each complete: never shorten a file with "...". To delete a file, write the line: === REMOVE: old.html ===',
].join('\n');

const FILE = /^=== ?FILE: ?(.+?) ?===\s*$/i, END = /^=== ?END FILE ?===\s*$/i, REMOVE = /^=== ?REMOVE: ?(.+?) ?===\s*$/i, SUMMARY = /^\W*SUMMARY:\W*(.*)$/i;
const unfence = (lines) => (/^```[\w-]*\s*$/.test(lines[0] ?? '') && /^```\s*$/.test(lines.at(-1) ?? '') ? lines.slice(1, -1) : lines);

/**
 * @param {string} text
 * @returns {{ summary: string, files: Array<{ path: string, content: string }>, remove: string[], cut: string | null }}  cut: a file that was not finished
 */
export function parseReply(text) {
  const out = { summary: '', files: [], remove: [], cut: null };
  let open = null;
  const close = () => { out.files.push({ path: open.path, content: `${unfence(open.lines).join('\n').replace(/\n+$/, '')}\n` }); open = null; };
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const file = FILE.exec(line);
    if (open) {
      if (END.test(line)) close();
      else if (file) { close(); open = { path: file[1], lines: [] }; } // the end marker was forgotten
      else open.lines.push(line);
    } else if (file) open = { path: file[1], lines: [] };
    else if (REMOVE.test(line)) out.remove.push(REMOVE.exec(line)[1]);
    else if (!out.summary && SUMMARY.test(line)) out.summary = SUMMARY.exec(line)[1].trim().slice(0, 500);
  }
  if (open) out.cut = open.path;
  return out;
}
