import express, { Router } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { requestByPerson } from '@nexora/agents';
import { FORMATS, PhotoError, VOICES, VideoError, addPhoto, captionField, checkVideo, composePost, createVideo, importVideo, instagramAccount, knownClaims, preparePhoto, removePhoto, saveScenes, scenesSchema, startStage, stopStage } from '@nexora/video';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, uuid } from '../../lib/schemas.js';
import { fileName } from '../../lib/upload.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const look = {
  format: z.enum(/** @type {any} */ (Object.keys(FORMATS))),
  voice: z.enum(/** @type {any} */ (Object.keys(VOICES))),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
};
const createSchema = z.strictObject({ brief: text(4000), isPrivate: z.boolean().default(false), targetSeconds: z.union([15, 30, 45, 60].map((n) => z.literal(n))).default(30),
  format: look.format.default('9:16'), voice: look.voice.default('af_heart'), accent: look.accent.default('#4f46e5') });
const saveSchema = z.strictObject({ ...look, version: z.number().int().min(1), title: text(100), scenes: scenesSchema,
  source: z.enum(['person', 'claude']).default('person') }); // who wrote the text: what an AI claims is checked
const postSchema = z.strictObject({ version: z.number().int().min(1), caption: captionField, aiLabel: z.boolean() });
const listFields = { id: true, title: true, isPrivate: true, format: true, stage: true, progress: true, error: true, version: true, renderedVersion: true, durationMs: true, sizeBytes: true, createdAt: true };
const PART = 2_000_000; // bytes sent per request to a player that asks for "the rest"

/** Short videos of one business. The worker writes scripts and makes the files; posting waits for an approval. */
export function videoRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };
  const id = (req, name = 'id') => parse(uuid, req.params[name]);
  const log = (tx, req, action, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'video', targetId: req.params.id, metadata });

  r.get('/', requirePermission('video.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.video.findMany({ where: { businessId: req.tenant.businessId }, select: listFields, ...pageArgs(q) }), opts);
    res.json({ ...toPage(rows, q.limit), voices: VOICES });
  });

  r.post('/', requirePermission('video.write'), async (req, res) => {
    const body = parse(createSchema, req.body);
    const video = await withTenant(req.tenant, async (tx) => {
      const v = await createVideo(tx, req.tenant, body);
      req.params.id = v.id;
      await log(tx, req, 'video.created', { format: v.format, isPrivate: v.isPrivate });
      return v;
    }, opts);
    res.status(201).json({ data: video });
  });

  /** A finished MP4 made elsewhere, for example by Claude with a video skill. X-File-Name is its title. */
  r.post('/import', requirePermission('video.write'), express.raw({ type: 'application/octet-stream', limit: 60_000_000 }), async (req, res) => {
    const title = parse(text(100), fileName(req));
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError('validation_error', 'The file is empty');
    let info;
    try { info = await checkVideo(req.body); } catch (err) {
      if (err instanceof VideoError) throw new AppError('validation_error', err.message);
      throw err;
    }
    const video = await withTenant(req.tenant, async (tx) => {
      const v = await importVideo(tx, req.tenant, { title, content: req.body, ...info });
      req.params.id = v.id;
      await log(tx, req, 'video.imported', { sizeBytes: v.sizeBytes });
      return v;
    }, { ...opts, timeout: 60_000 });
    res.status(201).json({ data: video });
  });

  r.get('/:id', requirePermission('video.read'), async (req, res) => {
    const [video, instagram] = await withTenant(req.tenant, async (tx) => [await tx.video.findFirst({ where: { id: id(req), businessId: req.tenant.businessId },
      include: { photos: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, width: true, height: true } },
        posts: { orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, account: true, version: true, status: true, url: true, error: true, createdAt: true } } } }), await instagramAccount(tx, req.tenant)], opts);
    if (!video) throw notFound('Video');
    res.json({ data: { ...video, instagram } });
  });

  r.put('/:id', requirePermission('video.write'), async (req, res) => {
    const { source, ...body } = parse(saveSchema, req.body);
    const video = await withTenant(req.tenant, async (tx) => {
      const v = await saveScenes(tx, req.tenant, id(req), body, source === 'claude' ? await knownClaims(tx, req.tenant) : null);
      await log(tx, req, 'video.changed', { version: v.version, source });
      return v;
    }, opts);
    res.json({ data: video });
  });

  for (const [path, stage] of [['write', 'writing'], ['render', 'rendering']]) {
    r.post(`/:id/${path}`, requirePermission('video.write'), async (req, res) => {
      await withTenant(req.tenant, async (tx) => {
        await startStage(tx, req.tenant, id(req), stage);
        await log(tx, req, `video.${path}_requested`);
      }, opts);
      res.status(202).json({ data: { id: req.params.id, stage } });
    });
  }

  r.post('/:id/stop', requirePermission('video.write'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => { await stopStage(tx, req.tenant, id(req)); await log(tx, req, 'video.stopped'); }, opts);
    res.json({ data: { id: req.params.id, stage: 'idle' } });
  });

  /** Asks for approval. An owner or admin decides on the Approvals page; only then does anything go to Instagram. */
  r.post('/:id/post', requirePermission('video.write'), async (req, res) => {
    const body = parse(postSchema, req.body);
    const approval = await withTenant(req.tenant, async (tx) => {
      const args = await composePost(tx, req.tenant, id(req), body);
      const a = await requestByPerson(tx, req.tenant, { agentKey: 'marketing', tool: 'instagram.post', args });
      await log(tx, req, 'video.post_requested', { version: body.version, account: args.account, approvalId: a.id });
      return a;
    }, { ...opts, timeout: 30_000 });
    res.status(201).json({ data: { approvalId: approval.id } });
  });

  r.delete('/:id', requirePermission('video.delete'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      const { count } = await tx.video.deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound('Video');
      await log(tx, req, 'video.deleted');
    }, opts);
    res.status(204).end();
  });

  r.post('/:id/photos', requirePermission('video.write'), express.raw({ type: 'application/octet-stream', limit: 15_000_000 }), async (req, res) => {
    const name = fileName(req);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError('validation_error', 'The file is empty');
    let picture;
    try { picture = await preparePhoto(req.body); } catch (err) {
      if (err instanceof PhotoError) throw new AppError('validation_error', err.message);
      throw err;
    }
    const photo = await withTenant(req.tenant, (tx) => addPhoto(tx, req.tenant, id(req), { name, ...picture }), { ...opts, timeout: 30_000 });
    res.status(201).json({ data: photo });
  });

  r.get('/:id/photos/:photoId', requirePermission('video.read'), async (req, res) => {
    const p = await withTenant(req.tenant, (tx) => tx.videoPhoto.findFirst({ where: { id: id(req, 'photoId'), videoId: id(req), businessId: req.tenant.businessId }, select: { content: true } }), opts);
    if (!p) throw notFound('Photo');
    res.type('image/jpeg').set('Cache-Control', 'private, max-age=3600').send(Buffer.from(p.content));
  });

  r.delete('/:id/photos/:photoId', requirePermission('video.write'), async (req, res) => {
    await withTenant(req.tenant, (tx) => removePhoto(tx, req.tenant, id(req), id(req, 'photoId')), opts);
    res.status(204).end();
  });

  /** The MP4. Players ask for parts of it, so only the requested part is read from the database. */
  r.get('/:id/file', requirePermission('video.read'), async (req, res) => {
    const videoId = id(req);
    const where = { id: videoId, businessId: req.tenant.businessId, file: { isNot: null } };
    const part = await withTenant(req.tenant, async (tx) => {
      const v = await tx.video.findFirst({ where, select: { title: true, sizeBytes: true } });
      if (!v) return null;
      const size = v.sizeBytes;
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.get('range') ?? '');
      let from = 0, to = size - 1;
      if (range && (range[1] || range[2])) {
        from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        to = Math.min(size - 1, range[1] && range[2] ? Number(range[2]) : range[1] ? from + PART - 1 : size - 1);
        if (from > to) return { ...v, invalid: true };
      }
      const [row] = await tx.$queryRaw`SELECT substring(content from ${from + 1}::int for ${to - from + 1}::int) AS bytes FROM video_files WHERE video_id = ${videoId}::uuid AND business_id = ${req.tenant.businessId}::uuid`;
      return { ...v, from, to, partial: Boolean(range), bytes: Buffer.from(row.bytes) };
    }, { ...opts, timeout: 30_000 });
    if (!part) throw notFound('Video file');
    res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-cache' });
    if (part.invalid) return res.status(416).set('Content-Range', `bytes */${part.sizeBytes}`).end();
    if (req.query.download !== undefined) res.attachment(`${part.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'video'}.mp4`);
    if (part.partial) res.status(206).set('Content-Range', `bytes ${part.from}-${part.to}/${part.sizeBytes}`);
    return res.type('video/mp4').send(part.bytes);
  });

  return r;
}
