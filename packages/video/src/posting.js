import { createHash } from 'node:crypto';
import { z } from 'zod';
import { withTenant } from '@nexora/database';
import { AppError, conflict, notFound } from '@nexora/shared';
import { ServiceError, createInstagram, findIntegration, markBroken, openIntegration, requireIntegration } from '@nexora/integrations';

const DAY = 24 * 3600 * 1000;
export const POST_LIMITS = { perDay: 10, caption: 2200, hashtags: 30, mentions: 20, seconds: [3, 900] };
const UNKNOWN = 'It is not clear whether this was posted. Look at your Instagram profile before you try again.';
const CHANGED = 'The video was changed after the approval, so nothing was posted. Ask for approval again.';
const several = (sign, max) => (t) => (t.match(new RegExp(`${sign}[\\p{L}\\p{N}_]`, 'gu')) ?? []).length <= max;

export const captionField = z.string().trim().max(POST_LIMITS.caption)
  .refine(several('#', POST_LIMITS.hashtags), `At most ${POST_LIMITS.hashtags} hashtags`).refine(several('@', POST_LIMITS.mentions), `At most ${POST_LIMITS.mentions} @names`);
export const postArgs = z.strictObject({
  videoId: z.uuid(), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  accountId: z.string().regex(/^\d{1,30}$/), account: z.string().min(2).max(100), caption: captionField, aiLabel: z.boolean(),
});

/** Computed in the database, so the file itself isn't loaded. */
async function fileHash(tx, tenant, videoId) {
  const [row] = await tx.$queryRaw`SELECT encode(sha256(content), 'hex') AS hash FROM video_files WHERE video_id = ${videoId}::uuid AND business_id = ${tenant.businessId}::uuid`;
  return row?.hash ?? null;
}

/** The account a video would go to, for the screen. */
export async function instagramAccount(tx, tenant) {
  const i = await findIntegration(tx, tenant, 'instagram');
  return i?.status === 'connected' ? i.account : null;
}

/** Everything that is approved: this file, this text, this account. */
export async function composePost(tx, tenant, videoId, { version, caption, aiLabel }) {
  const instagram = await requireIntegration(tx, tenant, 'instagram');
  const contentHash = await fileHash(tx, tenant, videoId);
  if (!contentHash) throw conflict('Make the video first');
  return { videoId, version, contentHash, accountId: instagram.settings.accountId, account: instagram.account, caption, aiLabel };
}

/** Checked when the approval is requested and again when it is given. */
export async function checkPost(tx, tenant, a, now = Date.now()) {
  const instagram = await requireIntegration(tx, tenant, 'instagram');
  if (instagram.settings.accountId !== a.accountId) throw conflict('Instagram is now connected to a different account. Ask for approval again.');
  const video = await tx.video.findFirst({ where: { id: a.videoId, businessId: tenant.businessId } });
  if (!video) throw notFound('Video');
  if (video.isPrivate) throw conflict('A private video never leaves this PC');
  if (video.stage !== 'idle') throw conflict('The video is being worked on. Wait or stop it first.');
  // The marked claims belong to the newest script, so the file has to show exactly that one.
  if (video.version !== a.version || video.renderedVersion !== a.version) throw conflict('The file does not show the newest script. Make the video again first.');
  if (video.unverified.length) throw conflict(`First correct or remove the marked claims: ${video.unverified.slice(0, 5).join(', ')}`);
  const [min, max] = POST_LIMITS.seconds;
  if (video.durationMs < min * 1000 || video.durationMs > max * 1000) throw conflict(`Instagram takes videos between ${min} seconds and ${max / 60} minutes`);
  if (await fileHash(tx, tenant, a.videoId) !== a.contentHash) throw conflict(CHANGED);
  const mine = { businessId: tenant.businessId };
  if (await tx.videoPost.findFirst({ where: { ...mine, videoId: a.videoId, status: { in: ['waiting', 'sending'] } }, select: { id: true } })) throw conflict('This video is already on its way to Instagram');
  const today = await tx.videoPost.count({ where: { ...mine, status: { not: 'failed' }, createdAt: { gt: new Date(now - DAY) } } });
  if (today >= POST_LIMITS.perDay) throw conflict(`At most ${POST_LIMITS.perDay} videos can be posted in 24 hours`);
  const before = await tx.videoPost.count({ where: { ...mine, videoId: a.videoId, accountId: a.accountId, status: { in: ['done', 'unknown'] } } });
  return { title: video.title, before };
}

/** Called in the transaction of the approval. The worker does the rest. */
export async function queuePost(tx, tenant, a) {
  await checkPost(tx, tenant, a);
  const ref = { workspaceId: tenant.workspaceId, businessId: tenant.businessId };
  const post = await tx.videoPost.create({ data: { ...ref, channel: 'instagram', ...a } });
  await tx.jobOutbox.createMany({ data: [{ ...ref, kind: 'video.post', refId: post.id }] });
  return { postId: post.id };
}

/**
 * Carries out approved posts, each at most once. Uploading can be repeated, because nobody sees an upload. Making it public can't.
 * Throws only when nothing was posted and trying again later can help.
 */
export function createPoster({ prisma, vault, fetch, wait, notify = () => {}, logger, audit = async () => {}, now = Date.now }) {
  return {
    async run(job, { lastTry = true } = {}) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const db = (fn) => withTenant(tenant, fn, { prisma, timeout: 60_000 });
      const post = await db((tx) => tx.videoPost.findFirst({ where: { id: job.refId, status: { in: ['waiting', 'sending'] } } }));
      if (!post) return;
      const settle = async (status, extra = {}) => {
        await db(async (tx) => {
          const { count } = await tx.videoPost.updateMany({ where: { id: post.id, status: { in: ['waiting', 'sending'] } }, data: { status, error: null, ...extra } });
          if (count) await audit(tx, { ...tenant, actorType: 'system', actorId: 'worker', action: `video.post_${status}`, targetType: 'video', targetId: post.videoId, metadata: { postId: post.id, account: post.account, ...(extra.url ? { url: extra.url } : {}) } });
        });
        notify(job.businessId);
      };
      let instagram = null; let containerId = post.containerId; let sending = post.status === 'sending';
      /** Asks Instagram what became of it. Only a clear "published" counts. */
      const lookUp = async () => {
        const s = instagram && containerId ? await instagram.state(containerId).catch(() => null) : null;
        return s === 'PUBLISHED' ? settle('done') : settle('unknown', { error: UNKNOWN });
      };
      try {
        const { integration, secret } = await db((tx) => openIntegration(tx, tenant, vault, 'instagram'));
        if (integration.settings.accountId !== post.accountId) throw new ServiceError('Instagram is now connected to a different account');
        instagram = createInstagram({ token: secret.token, fetch, wait });
        // Another try found it half-way: the worker stopped while it was being made public.
        if (sending) return await lookUp();
        if (now() - post.createdAt.getTime() > DAY) throw new ServiceError('This waited for more than a day, so it was not posted. Ask for approval again.');
        const file = await db((tx) => tx.videoFile.findFirst({ where: { videoId: post.videoId, businessId: post.businessId }, select: { content: true } }));
        const content = file && Buffer.from(file.content);
        if (!content || createHash('sha256').update(content).digest('hex') !== post.contentHash) throw new ServiceError(CHANGED);
        containerId = await instagram.prepare({ accountId: post.accountId, caption: post.caption, aiLabel: post.aiLabel, content });
        const { count } = await db((tx) => tx.videoPost.updateMany({ where: { id: post.id, status: 'waiting' }, data: { status: 'sending', containerId } }));
        if (!count) return undefined; // deleted in the meantime
        sending = true;
        const externalId = await instagram.publish({ accountId: post.accountId, containerId });
        const url = await instagram.link(externalId).catch(() => null);
        await settle('done', { externalId, url });
      } catch (err) {
        const known = err instanceof ServiceError || err instanceof AppError;
        logger?.error({ postId: post.id, err: known ? err.message : err.name }, 'could not post a video');
        if (err.auth) await db((tx) => markBroken(tx, tenant, 'instagram', err.message));
        if (sending && (err.uncertain || !known || post.status === 'sending')) return lookUp();
        if (err.retry && !sending && !lastTry) throw err;
        await settle('failed', { error: known ? err.message : 'Something went wrong' });
      }
      return undefined;
    },
  };
}
