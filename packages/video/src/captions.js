const MAX_SENTENCE = 250; // the voice model silently drops what goes beyond about 400 characters
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

/** Pieces the voice can speak completely. */
export function sentencesOf(text) {
  const out = [];
  for (const { segment } of segmenter.segment(text)) {
    let rest = segment.trim();
    while (rest.length > MAX_SENTENCE) {
      const comma = rest.lastIndexOf(', ', MAX_SENTENCE - 1) + 1, space = rest.lastIndexOf(' ', MAX_SENTENCE);
      const cut = comma >= 80 ? comma : space > 0 ? space : MAX_SENTENCE;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/**
 * Splits a spoken sentence into short lines. Start and end of the sentence are measured from the voice;
 * inside it, time is shared by the length of the words.
 */
export function captionLines({ text, start, end }, maxChars) {
  const lines = [];
  for (const word of text.split(/\s+/)) {
    const last = lines.at(-1);
    if (last && last.length + word.length + 1 <= maxChars) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const total = lines.reduce((n, l) => n + l.length + 2, 0);
  let at = start;
  return lines.map((l) => {
    const from = at;
    at += (end - start) * (l.length + 2) / total;
    return { text: l, start: from, end: at };
  });
}

const time = (s) => {
  const cs = Math.round(s * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

/** Subtitle file for FFmpeg. Characters with a meaning in this format are replaced, so a script can't change the style. */
export function subtitles(lines, { width, height, captionBottom, font }) {
  const size = Math.round(Math.min(width, height) * 0.058);
  const safe = (t) => t.replaceAll('\\', '/').replaceAll('{', '(').replaceAll('}', ')').replace(/[\r\n]+/g, ' ');
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: C,${font},${size},&H00FFFFFF,&H00181010,&H00000000,-1,1,${Math.round(size / 11)},0,2,${Math.round(width * 0.08)},${Math.round(width * 0.08)},${Math.round(height * captionBottom)}

[Events]
Format: Layer, Start, End, Style, Text
${lines.map((l) => `Dialogue: 0,${time(l.start)},${time(l.end)},C,${safe(l.text)}`).join('\n')}
`;
}
