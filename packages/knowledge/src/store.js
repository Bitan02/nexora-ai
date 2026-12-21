import { createHash } from 'node:crypto';
import { conflict, notFound } from '@nexora/shared';

export const CATEGORIES = ['company', 'customers', 'products', 'prices', 'brand', 'process', 'decision', 'other'];
export const MAX_DOCUMENTS = 200;
export const MAX_MEMORIES = 500;

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
/** In the same transaction as the change, like every background job. */
const requestIndex = (tx, t, kind, refId) => tx.jobOutbox.createMany({ data: [{ ...tenantOf(t), kind, refId }] });

/** Store an uploaded file; the worker reads it later. */
export async function addDocument(tx, tenant, { title, type, bytes, isPrivate }) {
  const { businessId } = tenant;
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const same = await tx.knowledgeDocument.findUnique({ where: { businessId_checksum: { businessId, checksum } } });
  if (same) throw conflict(`This file is already here as "${same.title}"`);
  if (await tx.knowledgeDocument.count({ where: { businessId } }) >= MAX_DOCUMENTS) throw conflict(`A business can have ${MAX_DOCUMENTS} documents. Delete one first.`);
  const doc = await tx.knowledgeDocument.create({ data: { ...tenantOf(tenant), title, type, isPrivate, checksum, sizeBytes: bytes.length, createdById: tenant.userId } });
  await tx.knowledgeFile.createMany({ data: [{ ...tenantOf(tenant), documentId: doc.id, content: bytes }] });
  await requestIndex(tx, tenant, 'document.index', doc.id);
  return doc;
}

/** Read a document again from the stored original. */
export async function reindexDocument(tx, tenant, id) {
  const { count } = await tx.knowledgeDocument.updateMany({ where: { id, businessId: tenant.businessId }, data: { status: 'processing', error: null, note: null, indexAttempts: 0 } });
  if (!count) throw notFound('Document');
  await tx.knowledgeChunk.deleteMany({ where: { documentId: id } });
  await requestIndex(tx, tenant, 'document.index', id);
}

/** Record the current wording as a version and make it searchable at once by words; meaning follows in the worker. */
async function publish(tx, tenant, m) {
  await tx.businessMemoryVersion.createMany({ data: [{ ...tenantOf(tenant), memoryId: m.id, version: m.version, category: m.category, content: m.content, origin: m.origin, createdById: tenant.userId }] });
  await tx.knowledgeChunk.deleteMany({ where: { memoryId: m.id } });
  await tx.knowledgeChunk.createMany({ data: [{ ...tenantOf(tenant), memoryId: m.id, ordinal: 0, content: m.content, isPrivate: m.isPrivate }] });
  await requestIndex(tx, tenant, 'memory.index', m.id);
  return m;
}

/** @param {{ category: string, content: string, isPrivate?: boolean, origin: 'user'|'agent' }} m */
export async function createMemory(tx, tenant, { category, content, isPrivate = false, origin }) {
  if (await tx.businessMemory.count({ where: { businessId: tenant.businessId } }) >= MAX_MEMORIES) throw conflict(`A business can have ${MAX_MEMORIES} notes. Delete one first.`);
  return publish(tx, tenant, await tx.businessMemory.create({ data: { ...tenantOf(tenant), category, content, isPrivate, origin } }));
}

/** `version` is the one the user was looking at, so two people can't overwrite each other unseen. */
export async function updateMemory(tx, tenant, id, { version, category, content, isPrivate }) {
  const where = { id, businessId: tenant.businessId };
  const { count } = await tx.businessMemory.updateMany({ where: { ...where, version }, data: { category, content, isPrivate, origin: 'user', version: version + 1, indexAttempts: 0 } });
  const m = await tx.businessMemory.findFirst({ where });
  if (!m) throw notFound('Note');
  if (!count) throw conflict('This note was changed in the meantime. Reload and try again.');
  return publish(tx, tenant, m);
}
