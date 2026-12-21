import { AppError, parseCsv } from '@nexora/shared';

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
