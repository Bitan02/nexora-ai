import express, { Router } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { CATEGORIES, FileError, MAX_BYTES, addDocument, createMemory, detectType, reindexDocument, updateMemory } from '@nexora/knowledge';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const memorySchema = z.strictObject({ category: z.enum(CATEGORIES), content: text(2000), isPrivate: z.boolean().default(false) });
const memoryUpdate = memorySchema.extend({ isPrivate: z.boolean(), version: z.number().int().min(1) });
const searchSchema = z.strictObject({ query: text(500), includePrivate: z.boolean().default(false) });
const documentFields = { id: true, title: true, type: true, sizeBytes: true, isPrivate: true, status: true, error: true, note: true, createdAt: true };

/** The name travels in a header, so it never appears in the request log. Only its last part is kept. */
function fileName(req) {
  let name = '';
  try { name = decodeURIComponent(req.get('x-file-name') ?? ''); } catch { /* reported below */ }
  // eslint-disable-next-line no-control-regex
  name = name.split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!name || name.length > 200) throw new AppError('validation_error', 'The file needs a name of at most 200 characters');
  return name;
}

/**
 * Documents and notes of one business, and searching them. "Private" limits which AI may read something, not which
 * members of the workspace: everyone with access to the business can see it here.
 */
export function knowledgeRoutes({ prisma, embedder, search }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };
  const id = (req) => parse(idParam('id'), { id: req.params.id }).id;
  const log = (tx, req, action, targetType, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType, targetId, metadata });

  r.get('/documents', requirePermission('knowledge.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const { businessId } = req.tenant;
    const { page, pieces } = await withTenant(req.tenant, async (tx) => {
      const rows = await tx.knowledgeDocument.findMany({ where: { businessId }, select: documentFields, ...pageArgs(q) });
      return { page: toPage(rows, q.limit), pieces: await tx.knowledgeChunk.groupBy({ by: ['documentId'], where: { businessId, documentId: { in: rows.map((d) => d.id) } }, _count: { _all: true, embeddingModel: true } }) };
    }, opts);
    const count = new Map(pieces.map((p) => [p.documentId, p._count]));
    res.json({ ...page, data: page.data.map((d) => ({ ...d, pieces: count.get(d.id)?._all ?? 0, embedded: count.get(d.id)?.embeddingModel ?? 0 })), embeddings: Boolean(embedder) });
  });

  r.post('/documents', requirePermission('knowledge.write'), express.raw({ type: 'application/octet-stream', limit: MAX_BYTES }), async (req, res) => {
    const title = fileName(req);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError('validation_error', 'The file is empty');
    let type;
    try { type = detectType(title, req.body); } catch (err) {
      if (err instanceof FileError) throw new AppError('validation_error', err.message);
      throw err;
    }
    const doc = await withTenant(req.tenant, async (tx) => {
      const d = await addDocument(tx, req.tenant, { title, type, bytes: req.body, isPrivate: req.get('x-private') === 'true' });
      await log(tx, req, 'knowledge.document_added', 'document', d.id, { type, sizeBytes: d.sizeBytes, isPrivate: d.isPrivate });
      return d;
    }, { ...opts, timeout: 30_000 });
    res.status(202).json({ data: Object.fromEntries(Object.keys(documentFields).map((k) => [k, doc[k]])) });
  });

  r.get('/documents/:id', requirePermission('knowledge.read'), async (req, res) => {
    const doc = await withTenant(req.tenant, (tx) => tx.knowledgeDocument.findFirst({ where: { id: id(req), businessId: req.tenant.businessId },
      select: { ...documentFields, chunks: { orderBy: { ordinal: 'asc' }, take: 50, select: { page: true, content: true } }, _count: { select: { chunks: true } } } }), opts);
    if (!doc) throw notFound('Document');
    const { _count, ...rest } = doc;
    res.json({ data: { ...rest, pieces: _count.chunks } });
  });

  /** Always a download, never shown by the browser: an uploaded file must not run as a page of this site. */
  r.get('/documents/:id/file', requirePermission('knowledge.read'), async (req, res) => {
    const doc = await withTenant(req.tenant, (tx) => tx.knowledgeDocument.findFirst({ where: { id: id(req), businessId: req.tenant.businessId }, include: { file: true } }), opts);
    if (!doc) throw notFound('Document');
    res.attachment(doc.title).type('application/octet-stream').set('Cache-Control', 'no-store').send(Buffer.from(doc.file.content));
  });

  r.post('/documents/:id/reindex', requirePermission('knowledge.write'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      await reindexDocument(tx, req.tenant, id(req));
      await log(tx, req, 'knowledge.document_reindexed', 'document', id(req));
    }, opts);
    res.status(202).json({ data: { id: id(req), status: 'processing' } });
  });

  /** Removes the original, its text and its embeddings. */
  r.delete('/documents/:id', requirePermission('knowledge.delete'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      const { count } = await tx.knowledgeDocument.deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound('Document');
      await log(tx, req, 'knowledge.document_deleted', 'document', id(req));
    }, opts);
    res.status(204).end();
  });

  r.get('/memories', requirePermission('knowledge.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.businessMemory.findMany({ where: { businessId: req.tenant.businessId },
      select: { id: true, category: true, content: true, origin: true, isPrivate: true, version: true, createdAt: true, updatedAt: true }, ...pageArgs(q) }), opts);
    res.json(toPage(rows, q.limit));
  });

  r.post('/memories', requirePermission('knowledge.write'), async (req, res) => {
    const body = parse(memorySchema, req.body);
    const m = await withTenant(req.tenant, async (tx) => {
      const row = await createMemory(tx, req.tenant, { ...body, origin: 'user' });
      await log(tx, req, 'knowledge.memory_added', 'memory', row.id, { category: row.category });
      return row;
    }, opts);
    res.status(201).json({ data: m });
  });

  r.put('/memories/:id', requirePermission('knowledge.write'), async (req, res) => {
    const body = parse(memoryUpdate, req.body);
    const m = await withTenant(req.tenant, async (tx) => {
      const row = await updateMemory(tx, req.tenant, id(req), body);
      await log(tx, req, 'knowledge.memory_changed', 'memory', row.id, { version: row.version });
      return row;
    }, opts);
    res.json({ data: m });
  });

  r.get('/memories/:id/versions', requirePermission('knowledge.read'), async (req, res) => {
    const rows = await withTenant(req.tenant, (tx) => tx.businessMemoryVersion.findMany({ where: { memoryId: id(req), businessId: req.tenant.businessId },
      orderBy: { version: 'desc' }, take: 50, select: { version: true, category: true, content: true, origin: true, createdAt: true } }), opts);
    if (!rows.length) throw notFound('Note');
    res.json({ data: rows });
  });

  r.delete('/memories/:id', requirePermission('knowledge.delete'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      const { count } = await tx.businessMemory.deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound('Note');
      await log(tx, req, 'knowledge.memory_deleted', 'memory', id(req));
    }, opts);
    res.status(204).end();
  });

  /** POST, so that what someone searches for stays out of addresses and logs. */
  r.post('/search', requirePermission('knowledge.read'), async (req, res) => {
    const body = parse(searchSchema, req.body);
    res.json({ data: await search({ tenant: { workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId }, limit: 8, ...body }) });
  });

  return r;
}
