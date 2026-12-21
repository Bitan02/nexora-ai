import { conflict, notFound } from '@nexora/shared';
import { knownClaims } from '@nexora/video';
import { LIMITS, cleanFiles, filesHash } from './files.js';
import { siteClaims } from './site.js';

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
const enqueue = (tx, t, kind, refId) => tx.jobOutbox.createMany({ data: [{ ...tenantOf(t), kind, refId }] });
const busy = () => conflict('The project is being worked on. Wait or stop it first.');

export async function findProject(tx, tenant, id) {
  const p = await tx.project.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!p) throw notFound('Project');
  return p;
}
export async function findVersion(tx, tenant, projectId, number) {
  const v = await tx.projectVersion.findFirst({ where: { projectId, number, businessId: tenant.businessId } });
  if (!v) throw notFound('Version');
  return v;
}

/** @param {{ workspaceId: string, businessId: string, userId?: string, createdById?: string }} tenant  an agent run also works */
export async function createProject(tx, tenant, { name, kind, brief, isPrivate = false }) {
  if (await tx.project.count({ where: { businessId: tenant.businessId } }) >= LIMITS.projects) throw conflict(`A business can have ${LIMITS.projects} projects. Delete one first.`);
  return tx.project.create({ data: { ...tenantOf(tenant), name, kind, brief, isPrivate, createdById: tenant.userId ?? tenant.createdById ?? null } });
}

/** Ask the worker to write files (`request` says what the AI should do) or to check the newest version. */
export async function startJob(tx, tenant, id, stage, request) {
  const p = await findProject(tx, tenant, id);
  if (stage === 'checking' && !p.version) throw conflict('There is nothing to check yet');
  const { count } = await tx.project.updateMany({ where: { id, stage: 'idle' }, data: { stage, job: { increment: 1 }, error: null, ...(request === undefined ? {} : { request }) } });
  if (!count) throw busy();
  await enqueue(tx, tenant, stage === 'writing' ? 'project.write' : 'project.check', id);
}

export async function stopJob(tx, tenant, id) {
  await findProject(tx, tenant, id);
  const { count } = await tx.project.updateMany({ where: { id, stage: { not: 'idle' } }, data: { stage: 'idle' } });
  if (!count) throw conflict('Nothing is running');
}

/** Adds a version. Older ones stay as they are; only the last few are kept. */
export async function addVersion(tx, tenant, project, { files, summary, origin, unverified, check }) {
  const number = project.version + 1;
  await tx.projectVersion.createMany({ data: [{ ...tenantOf(tenant), projectId: project.id, number, files, contentHash: filesHash(files), summary, origin, unverified, ...(check ? { check } : {}) }] });
  await tx.projectVersion.deleteMany({ where: { projectId: project.id, number: { lte: number - LIMITS.versions } } });
  return number;
}

/**
 * Save files written by a person or by Claude as a new version and check it. `version` is the one the writer was looking at.
 * @param {{ version: number, files: any[], summary: string, origin: 'person'|'claude' }} change
 */
export async function saveFiles(tx, tenant, id, { version, files, summary, origin }) {
  const p = await findProject(tx, tenant, id);
  if (p.stage !== 'idle') throw busy();
  const clean = cleanFiles(files);
  const before = p.version ? await findVersion(tx, tenant, id, p.version) : null;
  if (before?.contentHash === filesHash(clean)) throw conflict('Nothing was changed');
  let unverified = [];
  if (p.kind === 'website') {
    if (origin === 'claude') {
      unverified = siteClaims(clean, await knownClaims(tx, tenant));
    } else { // what an AI made up stays marked until it is gone; what a person types is theirs
      const open = new Set(before?.unverified);
      unverified = siteClaims(clean, new Set()).filter((c) => open.has(c));
    }
  }
  const { count } = await tx.project.updateMany({ where: { id, version, stage: 'idle' }, data: { version: version + 1 } });
  if (!count) throw conflict('This project was changed in the meantime. Reload and try again.');
  const number = await addVersion(tx, tenant, { ...p, version }, { files: clean, summary, origin, unverified });
  await startJob(tx, tenant, id, 'checking');
  return number;
}

/** The owner says that the marked claims are true. */
export async function confirmClaims(tx, tenant, id, number) {
  const p = await findProject(tx, tenant, id);
  if (p.version !== number) throw conflict('This project was changed in the meantime. Reload and try again.');
  const v = await findVersion(tx, tenant, id, number);
  await tx.projectVersion.updateMany({ where: { id: v.id }, data: { unverified: [] } });
  return v.unverified;
}

/** Makes an older version the newest one again, as a new version. */
export async function restoreVersion(tx, tenant, id, number) {
  const p = await findProject(tx, tenant, id);
  if (p.stage !== 'idle') throw busy();
  const old = await findVersion(tx, tenant, id, number);
  if (number === p.version) throw conflict('This is already the newest version');
  const { count } = await tx.project.updateMany({ where: { id, version: p.version, stage: 'idle' }, data: { version: p.version + 1, error: null } });
  if (!count) throw busy();
  return addVersion(tx, tenant, p, { files: old.files, summary: `Version ${number} again`, origin: old.origin, unverified: old.unverified, check: old.check });
}
