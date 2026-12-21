import { AppError } from '@nexora/shared';

/** The name of an uploaded file travels in a header, so it never appears in the request log. Only its last part is kept. */
export function fileName(req) {
  let name = '';
  try { name = decodeURIComponent(req.get('x-file-name') ?? ''); } catch { /* reported below */ }
  // eslint-disable-next-line no-control-regex
  name = name.split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!name || name.length > 200) throw new AppError('validation_error', 'The file needs a name of at most 200 characters');
  return name;
}
