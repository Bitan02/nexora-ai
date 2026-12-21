import { AppError } from './errors.js';

/** Reads quoted fields, quotes inside quotes and line breaks inside fields. */
export function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const head = src.slice(0, src.search(/\r|\n|$/));
  const separator = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = []; let field = ''; let quoted = false;
  const endField = () => { row.push(field.trim()); field = ''; };
  const endRow = () => { endField(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && !field.trim()) { quoted = true; field = ''; } else if (c === separator) endField();
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; endRow(); } else field += c;
  }
  if (quoted) throw new AppError('validation_error', 'A quotation mark in this file is never closed');
  endRow();
  return rows;
}
