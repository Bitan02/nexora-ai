import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FORMATS, claimsIn } from './script.js';
import { MAX_FILE, VideoError, run } from './render.js';
import { createVideo } from './store.js';

const MAX_SECONDS = 600;
const ffprobeFor = (ffmpeg) => (ffmpeg ? path.join(path.dirname(ffmpeg), path.basename(ffmpeg).replace(/ffmpeg/i, 'ffprobe')) : 'ffprobe');

/** Reads a finished MP4 that was made elsewhere, and refuses anything a browser could not play. */
export async function checkVideo(content, { ffprobe = ffprobeFor(process.env.FFMPEG_PATH) } = {}) {
  if (content.length > MAX_FILE) throw new VideoError(`A video can have at most ${MAX_FILE / 1e6} MB`);
  if (content.toString('latin1', 4, 8) !== 'ftyp') throw new VideoError('This is not an MP4 file');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nexora-video-'));
  let info;
  try {
    await writeFile(path.join(dir, 'in.mp4'), content);
    let out = '';
    // Read strictly as one local MP4 file, so it can't point to other files or addresses.
    await run(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,pix_fmt', '-of', 'json', 'in.mp4'],
      { cwd: dir, signal: AbortSignal.timeout(20_000), onLine: (l) => { out += l; } });
    info = JSON.parse(out);
  } catch (err) {
    if (err.code === 'ENOENT') throw new VideoError('FFmpeg was not found on this PC. Install it, or set FFMPEG_PATH in .env.');
    throw new VideoError('This video could not be read. The file may be damaged.');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
  const video = info.streams?.find((s) => s.codec_type === 'video');
  const audio = info.streams?.filter((s) => s.codec_type === 'audio') ?? [];
  const seconds = Number(info.format?.duration);
  if (!video || video.codec_name !== 'h264' || !/^yuvj?420p$/.test(video.pix_fmt) || audio.some((a) => !['aac', 'mp3'].includes(a.codec_name))) throw new VideoError('Export the video as MP4 with H.264 (yuv420p) and AAC sound');
  if (!(seconds > 0 && seconds <= MAX_SECONDS)) throw new VideoError(`A video can be at most ${MAX_SECONDS / 60} minutes long`);
  const format = Object.keys(FORMATS).find((k) => Math.abs((video.width / video.height) / (FORMATS[k].width / FORMATS[k].height) - 1) < 0.02);
  if (!format) throw new VideoError(`The shape ${video.width} × ${video.height} is not supported. Use ${Object.keys(FORMATS).join(', ')}.`);
  return { format, durationMs: Math.round(seconds * 1000) };
}

/** Stores a checked file as a video without a script. */
export async function importVideo(tx, tenant, { title, content, format, durationMs }) {
  const { id } = await createVideo(tx, tenant, { brief: title, format, voice: 'af_heart', accent: '#4f46e5', targetSeconds: Math.round(durationMs / 1000) });
  await tx.videoFile.createMany({ data: [{ workspaceId: tenant.workspaceId, businessId: tenant.businessId, videoId: id, content }] });
  return tx.video.update({ where: { id }, data: { renderedVersion: 1, progress: 100, durationMs, sizeBytes: content.length } });
}

/** Claims that are backed by the business profile or a document or note that is not private. Used when Claude writes the script. */
export async function knownClaims(tx, tenant) {
  const b = await tx.business.findFirst({ where: { id: tenant.businessId }, include: { profile: true } });
  const p = b?.profile;
  const chunks = await tx.knowledgeChunk.findMany({ where: { businessId: tenant.businessId, isPrivate: false }, select: { content: true }, take: 5000 });
  return claimsIn([b?.name, b?.industry, b?.description, p?.targetMarket, p?.productsServices, p?.brandVoice, p?.region, p?.website]
    .map((v) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))).concat(chunks.map((c) => c.content)).join('\n'));
}
