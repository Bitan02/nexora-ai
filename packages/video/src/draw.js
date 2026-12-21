import sharp from 'sharp';

export const FONT = process.platform === 'win32' ? 'Segoe UI' : 'Noto Sans';
const escape = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Text as an image, as large as `size` but small enough for the box. */
async function text(value, { width, height, size, color = '#ffffff', weight = 'Bold', align = 'left' }) {
  for (let s = size; ; s = Math.floor(s * 0.88)) {
    const { data, info } = await sharp({ text: { text: `<span foreground="${color}">${escape(value)}</span>`, font: `${FONT} ${weight} ${s}`, width, dpi: 72, rgba: true, wrap: 'word-char', align } })
      .png().toBuffer({ resolveWithObject: true });
    if ((info.height <= height && info.width <= width) || s < 18) {
      const input = info.height > height || info.width > width ? await sharp(data).resize(width, height, { fit: 'inside' }).png().toBuffer() : data;
      return { input, width: Math.min(info.width, width), height: Math.min(info.height, height) };
    }
  }
}

/** Dark brand colours would vanish on the dark background, so they are lightened. */
function visible(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const mix = light < 0.35 ? 0.45 : 0;
  return `#${c.map((x) => Math.round(x + (255 - x) * mix).toString(16).padStart(2, '0')).join('')}`;
}
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);
const number = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
const withUnit = (v, unit) => (/^[$€£₹¥]$/.test(unit) ? `${unit}${number(v)}` : `${number(v)}${unit ? (unit === '%' ? '%' : ` ${unit}`) : ''}`);

/** The still background of a scene: the photo, or a plain gradient. Photos are larger than the frame, to zoom into. */
export async function background({ format, accent, photo }) {
  const { width: w, height: h } = format;
  if (photo) return sharp(photo).resize(Math.round(w * 1.25), Math.round(h * 1.25), { fit: 'cover' }).jpeg({ quality: 92 }).toBuffer();
  return sharp(svg(w, h, `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#141a2e"/><stop offset="1" stop-color="#090b14"/></linearGradient>
    <radialGradient id="a" cx="1" cy="0" r="0.9"><stop offset="0" stop-color="${accent}" stop-opacity="0.32"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#g)"/><rect width="${w}" height="${h}" fill="url(#a)"/>`)).jpeg({ quality: 95 }).toBuffer();
}

/** Everything written on a scene, as a transparent image of the size of the frame. */
export async function foreground({ format, accent: chosen, scene, businessName }) {
  const { width: w, height: h, captionBottom } = format;
  const accent = visible(chosen);
  const unit = Math.min(w, h);
  const left = Math.round(w * 0.08), inner = w - 2 * left, gap = Math.round(unit * 0.035);
  const top = Math.round(h * 0.13), bottom = Math.round(h * (1 - captionBottom) - unit * 0.16); // captions start below
  const layers = [];
  if (scene.photoId) layers.push({ input: svg(w, h, `<defs><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.45"/><stop offset="0.3" stop-color="#000" stop-opacity="0.1"/><stop offset="0.75" stop-color="#000" stop-opacity="0.72"/><stop offset="1" stop-color="#000" stop-opacity="0.8"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#d)"/>`), left: 0, top: 0 });
  const brand = await text(businessName, { width: inner, height: Math.round(unit * 0.05), size: Math.round(unit * 0.034), color: '#d5d9e6' });
  layers.push({ input: brand.input, left, top: Math.round(h * 0.06) });

  const blocks = []; // top to bottom: { height, layers relative to the block }
  const hasMore = scene.points.length || scene.bars.length;
  if (scene.headline) {
    const t = await text(scene.headline, { width: inner, height: Math.round((bottom - top) * (hasMore ? 0.4 : 0.8)), size: Math.round(unit * (hasMore ? 0.085 : 0.115)) });
    const bar = Math.round(unit * 0.012);
    blocks.push({ height: t.height + bar + gap, layers: [{ input: svg(Math.round(unit * 0.12), bar, `<rect width="100%" height="100%" rx="${bar / 2}" fill="${accent}"/>`), left, top: 0 }, { input: t.input, left, top: bar + gap }] });
  }
  const rows = scene.bars.length || scene.points.length;
  const space = bottom - top - blocks.reduce((n, b) => n + b.height + gap, 0);
  const rowHeight = rows ? Math.min(Math.round(unit * 0.15), Math.floor(space / rows) - Math.round(gap / 2)) : 0;
  if (scene.bars.length) {
    const max = Math.max(...scene.bars.map((b) => b.value)) || 1;
    for (const b of scene.bars) {
      const labelHeight = Math.round(rowHeight * 0.45), barHeight = Math.round(rowHeight * 0.38);
      const value = await text(withUnit(b.value, scene.unit), { width: Math.round(inner * 0.35), height: labelHeight, size: Math.round(labelHeight * 0.8) });
      const label = await text(b.label, { width: Math.round(inner * 0.62), height: labelHeight, size: Math.round(labelHeight * 0.8), color: '#d5d9e6', weight: 'Semi-Bold' });
      const filled = Math.max(barHeight, Math.round(inner * b.value / max));
      blocks.push({ height: rowHeight, layers: [{ input: label.input, left, top: 0 }, { input: value.input, left: left + inner - value.width, top: 0 },
        { input: svg(inner, barHeight, `<rect width="${inner}" height="${barHeight}" rx="${barHeight / 2}" fill="#fff" fill-opacity="0.12"/><rect width="${filled}" height="${barHeight}" rx="${barHeight / 2}" fill="${accent}"/>`), left, top: Math.round(rowHeight * 0.55) }] });
    }
  } else {
    for (const p of scene.points) {
      const dot = Math.round(unit * 0.018), indent = dot * 3;
      const t = await text(p, { width: inner - indent, height: rowHeight, size: Math.round(unit * 0.052), weight: 'Semi-Bold' });
      blocks.push({ height: t.height, layers: [{ input: svg(dot, dot, `<circle cx="${dot / 2}" cy="${dot / 2}" r="${dot / 2}" fill="${accent}"/>`), left, top: Math.max(0, Math.round(Math.min(t.height, unit * 0.055) / 2 - dot / 2)) }, { input: t.input, left: left + indent, top: 0 }] });
    }
  }
  const total = blocks.reduce((n, b) => n + b.height + gap, -gap);
  let y = scene.photoId ? bottom - total : Math.round(top + (bottom - top - total) / 2);
  y = Math.max(top, y);
  for (const b of blocks) {
    layers.push(...b.layers.map((l) => ({ ...l, top: y + l.top })));
    y += b.height + gap;
  }
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
}
