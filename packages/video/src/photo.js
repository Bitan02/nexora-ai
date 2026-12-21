import sharp from 'sharp';

export class PhotoError extends Error {
  constructor(message) { super(message); this.name = 'PhotoError'; }
}

/** Checks a picture and stores it anew as a JPEG, which also drops location and camera data. */
export async function preparePhoto(bytes) {
  try {
    const image = sharp(bytes, { limitInputPixels: 60_000_000, failOn: 'error' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new PhotoError('Only JPEG, PNG and WebP pictures can be added');
    const { data, info } = await image.rotate().flatten({ background: '#ffffff' }).resize(2160, 2160, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
    return { content: data, width: info.width, height: info.height };
  } catch (err) {
    if (err instanceof PhotoError) throw err;
    throw new PhotoError('This picture could not be read. Use a JPEG, PNG or WebP file.');
  }
}
