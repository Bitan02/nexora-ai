import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const FORMATS = ['9:16', '1:1', '16:9'];
const VOICES = ['af_heart', 'am_michael', 'bf_emma', 'bm_george'];

const scene = z.object({
  narration: z.string().min(1).max(500).describe('What the voice says, in short spoken English sentences. Also shown as captions'),
  headline: z.string().max(90).default('').describe('Short text on screen, not a copy of the narration'),
  points: z.array(z.string().min(1).max(70)).max(4).default([]).describe('Up to 4 very short lines. Not shown when there are bars'),
  bars: z.array(z.object({ label: z.string().min(1).max(24), value: z.number().min(0) })).max(5).default([]).describe('A bar chart of comparable numbers'),
  unit: z.string().max(12).default('').describe('Unit of the bars, for example $ or %'),
  photoId: z.string().uuid().nullable().default(null).describe('Background photo, an id from add_video_photo'),
});
const look = {
  format: z.enum(FORMATS).describe('9:16 for Reels, Shorts and TikTok; 1:1 for feeds; 16:9 for YouTube and websites'),
  voice: z.enum(VOICES).describe('American woman, American man, British woman, British man'),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).describe('Brand colour'),
};

/** Reads a file the user has on this computer, only if it has the expected type and size. */
async function localFile(file, types, maxBytes) {
  if (!path.isAbsolute(file)) throw new Error('Give the full path of the file');
  if (!types.includes(path.extname(file).toLowerCase())) throw new Error(`Only these files are possible: ${types.join(', ')}`);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new Error('The file was not found');
  if (info.size > maxBytes) throw new Error(`The file can have at most ${maxBytes / 1e6} MB`);
  return readFile(file);
}

/** Tools for videos. Private videos are never shown to Claude or changed by it. */
export function videoTools({ tool, api, businessId, READ, ADD }) {
  const CHANGE = { ...ADD, idempotentHint: true };
  const base = async (id) => `${await api.businessPath(id)}/videos`;
  const video = { businessId, videoId: z.string().uuid().describe('Video id from list_videos') };

  /** Every tool that takes a video id goes through here. */
  async function open(a) {
    const url = `${await base(a.businessId)}/${a.videoId}`;
    const v = await api.request(url);
    if (v.isPrivate) throw new Error('This video is private and can only be opened in NEXORA.');
    return { url, v };
  }
  const show = (v) => ({
    id: v.id, title: v.title, format: v.format, voice: v.voice, accent: v.accent,
    status: v.stage === 'idle' ? (v.error ? 'problem' : !v.renderedVersion ? 'draft' : v.renderedVersion === v.version ? 'ready' : 'changed since the last video') : `${v.stage} ${v.progress}%`,
    ...(v.error ? { problem: v.error } : {}),
    ...(v.renderedVersion ? { seconds: Math.round(v.durationMs / 1000), megabytes: Math.round(v.sizeBytes / 1e5) / 10 } : {}),
    ...(v.unverified?.length ? { checkWithUser: v.unverified, note: 'These claims are not in the business profile or its documents. Ask the user whether they are true, or remove them.' } : {}),
  });

  tool('list_videos', 'List the videos of a business with their status. Private ones are left out.', { businessId }, READ,
    async (a) => (await api.request(`${await base(a.businessId)}?limit=100`)).filter((v) => !v.isPrivate).map(show));

  tool('get_video', 'Read one video: its script, photos and status. Use it to follow the progress after make_video.', video, READ, async (a) => {
    const { v } = await open(a);
    return { ...show(v), scenes: v.scenes, photos: v.photos.map((p) => ({ photoId: p.id, name: p.name })) };
  });

  tool('create_video', `Start a short video with a script that you write. It becomes spoken text, captions, headlines, lists, bar charts and the user's photos, made on the user's computer for free. Read the business (and search_knowledge) first and use only facts from there or from the user; never invent numbers, customers, results or contact details. About 2.4 spoken words fit in a second; 15 to 60 seconds and 3 to 10 scenes work well. Then call make_video.`, {
    businessId, title: z.string().min(1).max(100),
    format: look.format.default('9:16'), voice: look.voice.default('af_heart'), accent: look.accent.default('#4f46e5'),
    scenes: z.array(scene).min(1).max(12),
  }, ADD, async ({ businessId: id, scenes, title, ...rest }) => {
    if (scenes.some((s) => s.photoId)) throw new Error('A new video has no photos yet. Create it without photoId, then use add_video_photo and update_video_script.');
    const url = await base(id);
    const v = await api.request(url, { method: 'POST', body: { brief: title, ...rest } });
    return show(await api.request(`${url}/${v.id}`, { method: 'PUT', body: { ...rest, title, scenes, version: v.version, source: 'claude' } }));
  });

  tool('update_video_script', 'Replace the script or look of a video. Read it with get_video first; send all scenes, also unchanged ones.', {
    ...video, title: z.string().min(1).max(100).optional(), format: look.format.optional(), voice: look.voice.optional(), accent: look.accent.optional(), scenes: z.array(scene).min(1).max(12),
  }, { ...CHANGE, destructiveHint: true }, async (a) => {
    const { url, v } = await open(a);
    return show(await api.request(url, { method: 'PUT', body: { title: a.title ?? v.title, format: a.format ?? v.format, voice: a.voice ?? v.voice, accent: a.accent ?? v.accent, scenes: a.scenes, version: v.version, source: 'claude' } }));
  });

  tool('add_video_photo', "Add a picture from the user's computer to a video. Use only files the user named or that you made for this video. Returns the photoId for a scene.", {
    ...video, filePath: z.string().max(1000).describe('Full path of a JPEG, PNG or WebP file'),
  }, ADD, async (a) => {
    const { url } = await open(a);
    const p = await api.upload(`${url}/photos`, path.basename(a.filePath), await localFile(a.filePath, ['.jpg', '.jpeg', '.png', '.webp'], 15_000_000));
    return { photoId: p.id, name: p.name };
  });

  tool('make_video', "Make the MP4 from the saved script on the user's computer. Takes about as long as the video itself. Follow it with get_video. Nothing is published.", video, CHANGE, async (a) => {
    const { url } = await open(a);
    await api.request(`${url}/render`, { method: 'POST' });
    return { started: true, note: 'Check get_video until the status is "ready". The user can watch and download it in Creator Studio.' };
  });

  tool('import_video', 'Put a finished MP4 that you made on this computer, for example with a video skill, into Creator Studio. It must be H.264 with AAC sound, 9:16, 1:1 or 16:9, at most 60 MB and 10 minutes. It is stored as it is and not published.', {
    businessId, title: z.string().min(1).max(100), filePath: z.string().max(1000).describe('Full path of the MP4 file'),
  }, ADD, async (a) => {
    const url = await base(a.businessId);
    return show(await api.upload(`${url}/import`, a.title, await localFile(a.filePath, ['.mp4'], 60_000_000)));
  });
}
