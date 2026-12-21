import { withTenant } from '@nexora/database';
import { VideoError, renderVideo } from './render.js';
import { writeScript } from './script.js';

const MAX_RENDER_MS = 15 * 60_000;
const CHECK_MS = 1500;

/**
 * Does the slow work for videos in the worker.
 * @param {{ prisma: any, gateway: { complete: Function }, searchKnowledge?: Function, notify?: (businessId: string) => any, logger?: any, render?: typeof renderVideo, checkMs?: number }} deps
 */
export function createVideoMaker({ prisma, gateway, searchKnowledge, notify = () => {}, logger, render = renderVideo, checkMs = CHECK_MS }) {
  async function write(tenant, video) {
    const { business, photos } = await withTenant(tenant, async (tx) => ({
      business: await tx.business.findFirst({ where: { id: tenant.businessId, deletedAt: null }, include: { profile: true } }),
      photos: await tx.videoPhoto.findMany({ where: { videoId: video.id }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } }),
    }), { prisma });
    if (!business) throw new VideoError('The business no longer exists');
    const p = business.profile;
    const found = searchKnowledge ? (await searchKnowledge({ tenant, query: video.brief, includePrivate: video.isPrivate, limit: video.isPrivate ? 3 : 5 })).results : [];
    const script = await writeScript({
      video, photos, today: new Date().toISOString().slice(0, 10),
      data: {
        business: { name: business.name, industry: business.industry, description: business.description, targetMarket: p?.targetMarket, productsServices: p?.productsServices, brandVoice: p?.brandVoice, region: p?.region, website: p?.website },
        ...(found.length ? { knowledge: found.map((r) => ({ title: r.title, text: r.text.slice(0, video.isPrivate ? 800 : 1200) })) } : {}),
      },
      ask: ({ system, messages, schema }) => gateway.complete({
        ctx: { ...tenant, workflowRunId: video.id, agentKey: 'video', workflowBudgetUsd: 0.25 },
        capability: 'reasoning', sensitivity: video.isPrivate ? 'private' : 'standard', system, messages, maxOutputTokens: video.isPrivate ? 2000 : 5000, timeoutMs: 120_000,
      }, { schema }),
    });
    // Only if nobody stopped it meanwhile.
    await withTenant(tenant, (tx) => tx.video.updateMany({ where: { id: video.id, stage: 'writing' }, data: { ...script, version: { increment: 1 }, stage: 'idle', error: null } }), { prisma });
  }

  async function make(tenant, video) {
    const { business, photos } = await withTenant(tenant, async (tx) => ({
      business: await tx.business.findFirst({ where: { id: tenant.businessId }, select: { name: true } }),
      photos: await tx.videoPhoto.findMany({ where: { videoId: video.id, id: { in: video.scenes.map((s) => s.photoId).filter(Boolean) } } }),
    }), { prisma });
    const stop = new AbortController();
    const mine = { id: video.id, stage: 'rendering', version: video.version };
    let progress = 0, saved = 0;
    const watch = setInterval(async () => {
      try {
        const { count } = await withTenant(tenant, (tx) => tx.video.updateMany({ where: mine, data: { progress } }), { prisma });
        if (!count) return stop.abort(); // stopped, changed or deleted
        if (progress !== saved) { saved = progress; notify(tenant.businessId); }
      } catch (err) { logger?.warn({ videoId: video.id, err: err.message }, 'could not save the progress of a video'); }
    }, checkMs);
    try {
      const { content, durationMs } = await render({ scenes: video.scenes, format: video.format, voice: video.voice, accent: video.accent, businessName: business.name,
        photos: new Map(photos.map((p) => [p.id, Buffer.from(p.content)])), signal: AbortSignal.any([stop.signal, AbortSignal.timeout(MAX_RENDER_MS)]), onProgress: (n) => { progress = n; } });
      await withTenant(tenant, async (tx) => {
        const { count } = await tx.video.updateMany({ where: mine, data: { stage: 'idle', progress: 100, error: null, renderedVersion: video.version, durationMs, sizeBytes: content.length } });
        if (!count) return;
        await tx.videoFile.deleteMany({ where: { videoId: video.id } });
        await tx.videoFile.createMany({ data: [{ workspaceId: tenant.workspaceId, businessId: tenant.businessId, videoId: video.id, content }] });
      }, { prisma, timeout: 60_000 });
    } catch (err) {
      if (stop.signal.aborted) return;
      throw err.name === 'TimeoutError' || err.cause?.name === 'TimeoutError' ? new VideoError('Making the video took too long') : err;
    } finally { clearInterval(watch); }
  }

  return {
    /** Safe to repeat: a job whose work was finished or stopped does nothing. */
    async run(job) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const stage = job.kind === 'video.write' ? 'writing' : 'rendering';
      const video = await withTenant(tenant, (tx) => tx.video.findFirst({ where: { id: job.refId, stage } }), { prisma });
      if (!video) return;
      try {
        await (stage === 'writing' ? write(tenant, video) : make(tenant, video));
      } catch (err) {
        const known = err instanceof VideoError || err?.name === 'LLMError';
        logger?.error({ videoId: video.id, stage, err: err.message, detail: err.detail }, 'video job failed');
        await withTenant(tenant, (tx) => tx.video.updateMany({ where: { id: video.id, stage }, data: { stage: 'idle', progress: 0, error: known ? err.message.slice(0, 500) : `Something went wrong while ${stage === 'writing' ? 'writing the script' : 'making the video'}` } }), { prisma });
      }
      notify(job.businessId);
    },
  };
}
