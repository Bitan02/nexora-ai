import JSZip from 'jszip';

/** A name that is safe in file names and branches. */
export const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '') || 'project';

/** All files in one folder of a ZIP. */
export function zipFiles(name, files) {
  const zip = new JSZip();
  for (const f of files) zip.file(`${slug(name)}/${f.path}`, f.content);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
