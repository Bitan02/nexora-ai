import { AppError } from '@nexora/shared';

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

const COLUMNS = {
  name: ['name', 'full name', 'contact', 'contact name'], first: ['first name', 'firstname', 'given name'], last: ['last name', 'lastname', 'surname', 'family name'],
  email: ['email', 'e-mail', 'email address', 'mail'], company: ['company', 'company name', 'organisation', 'organization', 'business'],
  phone: ['phone', 'phone number', 'telephone', 'mobile'], notes: ['notes', 'note', 'comment', 'comments'],
};

/** A lead from the parts a list may have. Someone without a name is shown by their email address. */
export const asLead = ({ name = '', first = '', last = '', email = '', company = '', phone = '', notes = '' }) => ({ name: name || `${first} ${last}`.trim() || email || company, email, company, phone, notes });

/** Rows of a CSV file as leads, found by the names of its columns. */
export function leadsFromCsv(text) {
  const [head, ...rows] = parseCsv(text);
  const at = {};
  head?.forEach((h, i) => { const key = Object.keys(COLUMNS).find((k) => COLUMNS[k].includes(h.toLowerCase().replaceAll('_', ' '))); if (key) at[key] ??= i; });
  if (at.name === undefined && at.first === undefined && at.email === undefined) throw new AppError('validation_error', 'The first line must name the columns, for example: name, email, company, phone, notes');
  return rows.map((r, i) => ({ row: i + 2, ...asLead(Object.fromEntries(Object.entries(at).map(([k, n]) => [k, r[n] ?? '']))) }));
}
