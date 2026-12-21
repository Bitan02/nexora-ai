import { conflict, notFound } from '@nexora/shared';
import { LIMITS, unverifiedClaims } from './script.js';

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
const enqueue = (tx, t, kind, refId) => tx.jobOutbox.createMany({ data: [{ ...tenantOf(t), kind, refId }] });
const KIND = { writing: 'video.write', rendering: 'video.render' };

async function find(tx, tenant, id) {
  const v = await tx.video.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!v) throw notFound('Video');
  return v;
}
/** A file made elsewhere has no script, so there is nothing to write or make. */
const refuseImported = (v) => { if (v.renderedVersion && !v.scenes) throw conflict('This video was made outside NEXORA, so it has no script to change.'); };
const busy = () => conflict('The video is being worked on. Wait or stop it first.');

export async function createVideo(tx, tenant, data) {
  if (await tx.video.count({ where: { businessId: tenant.businessId } }) >= LIMITS.videos) throw conflict(`A business can have ${LIMITS.videos} videos. Delete one first.`);
  return tx.video.create({ data: { ...tenantOf(tenant), ...data, title: data.brief.split('\n')[0].slice(0, 100), createdById: tenant.userId } });
}

/** Ask the worker to write the script or make the video. Only one thing at a time per video. */
export async function startStage(tx, tenant, id, stage) {
  const v = await find(tx, tenant, id);
  refuseImported(v);
  if (stage === 'rendering' && !v.scenes) throw conflict('Write the script first');
  const { count } = await tx.video.updateMany({ where: { id, stage: 'idle' }, data: { stage, progress: 0, error: null } });
  if (!count) throw busy();
  await enqueue(tx, tenant, KIND[stage], id);
}

/** The worker notices within seconds and stops its programs. */
export async function stopStage(tx, tenant, id) {
  await find(tx, tenant, id);
  const { count } = await tx.video.updateMany({ where: { id, stage: { not: 'idle' } }, data: { stage: 'idle', progress: 0 } });
  if (!count) throw conflict('Nothing is running');
}

/**
 * Save an edited script. `version` is the one the writer was looking at.
 * `known` is set when an AI wrote it: then every claim that is not in there is marked.
 */
export async function saveScenes(tx, tenant, id, { version, title, scenes, ...look }, known = null) {
  const v = await find(tx, tenant, id);
  refuseImported(v);
  if (v.stage !== 'idle') throw busy();
  const used = [...new Set(scenes.map((s) => s.photoId).filter(Boolean))];
  if (await tx.videoPhoto.count({ where: { id: { in: used }, videoId: id } }) !== used.length) throw notFound('Photo');
  // What the AI made up stays marked until it is gone. What a person types is theirs.
  const open = new Set(v.unverified);
  const unverified = known ? unverifiedClaims(scenes, known) : unverifiedClaims(scenes, new Set()).filter((c) => open.has(c));
  const { count } = await tx.video.updateMany({ where: { id, version, stage: 'idle' }, data: { ...look, title, scenes, unverified, version: version + 1, error: null } });
  if (!count) throw conflict('This video was changed in the meantime. Reload and try again.');
  return find(tx, tenant, id);
}

export async function addPhoto(tx, tenant, id, { name, content, width, height }) {
  const v = await find(tx, tenant, id);
  if (v.stage !== 'idle') throw busy();
  if (await tx.videoPhoto.count({ where: { videoId: id } }) >= LIMITS.photos) throw conflict(`A video can have ${LIMITS.photos} photos`);
  return tx.videoPhoto.create({ data: { ...tenantOf(tenant), videoId: id, name, content, width, height }, select: { id: true, name: true, width: true, height: true } });
}

export async function removePhoto(tx, tenant, id, photoId) {
  const v = await find(tx, tenant, id);
  if (v.stage !== 'idle') throw busy();
  if (v.scenes?.some((s) => s.photoId === photoId)) throw conflict('A scene uses this photo. Choose another picture there and save first.');
  const { count } = await tx.videoPhoto.deleteMany({ where: { id: photoId, videoId: id } });
  if (!count) throw notFound('Photo');
}
