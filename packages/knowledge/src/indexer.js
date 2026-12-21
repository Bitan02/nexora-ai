import { withTenant } from '@nexora/database';
import { FileError, readFileText } from './read.js';
import { chunkPages } from './chunk.js';

const BATCH = 32;
const MAX_ATTEMPTS = 6;
const RETRY_MS = 10 * 60_000;

/**
 * Makes documents and notes searchable. Safe to repeat: text is only extracted when there is none yet, and only
 * pieces without a current embedding are embedded.
 * @param {{ prisma: any, embedder?: { model: string, embed: Function } | null, notify?: (businessId: string) => any, logger?: any, read?: typeof readFileText }} deps
 */
export function createIndexer({ prisma, embedder, notify = () => {}, logger, read = readFileText }) {
  async function extract(tenant, id) {
    const doc = await withTenant(tenant, (tx) => tx.knowledgeDocument.findFirst({ where: { id }, include: { file: true, _count: { select: { chunks: true } } } }), { prisma });
    if (!doc) return false; // deleted before the worker got to it
    if (doc._count.chunks) return true;
    let result;
    try {
      const { pages, shortened } = await read(doc.type, Buffer.from(doc.file.content));
      const cut = chunkPages(pages);
      if (!cut.chunks.length) throw new FileError('No text was found. Scanned pages and pictures can\'t be read yet.');
      result = { chunks: cut.chunks, data: { status: 'ready', error: null, note: shortened || cut.shortened ? 'The file is very long, so only the first part was read.' : null } };
    } catch (err) {
      if (!(err instanceof FileError)) logger?.error({ documentId: id, err: err.message }, 'reading a document failed');
      result = { chunks: [], data: { status: 'failed', error: err instanceof FileError ? err.message : 'Something went wrong while reading this file' } };
    }
    return withTenant(tenant, async (tx) => {
      // This update also locks the document, so two deliveries of the same job can't both add the text.
      const { count } = await tx.knowledgeDocument.updateMany({ where: { id }, data: result.data });
      if (!count) return false;
      await tx.knowledgeChunk.deleteMany({ where: { documentId: id } });
      await tx.knowledgeChunk.createMany({ data: result.chunks.map((c, ordinal) => ({ workspaceId: doc.workspaceId, businessId: doc.businessId, documentId: id, ordinal, page: c.page, content: c.content, isPrivate: doc.isPrivate })) });
      return result.chunks.length > 0;
    }, { prisma, timeout: 30_000 });
  }

  async function embedAll(tenant, { documentId = null, memoryId = null }) {
    for (;;) {
      const rows = await withTenant(tenant, (tx) => tx.$queryRaw`
        SELECT c.id, c.content, d.title FROM knowledge_chunks c LEFT JOIN knowledge_documents d ON d.id = c.document_id
        WHERE (c.document_id = ${documentId}::uuid OR c.memory_id = ${memoryId}::uuid) AND c.embedding_model IS DISTINCT FROM ${embedder.model}
        ORDER BY c.ordinal LIMIT ${BATCH}`, { prisma });
      if (!rows.length) return;
      const vectors = await embedder.embed(rows.map((r) => r.content), { kind: 'document', title: rows[0].title });
      await withTenant(tenant, (tx) => tx.$executeRaw`
        UPDATE knowledge_chunks c SET embedding = v.e::vector, embedding_model = ${embedder.model}
        FROM unnest(${rows.map((r) => r.id)}::uuid[], ${vectors.map((v) => JSON.stringify(v))}::text[]) AS v(id, e) WHERE c.id = v.id`, { prisma });
    }
  }

  /** The local model may be off for a while: try again a few times, then wait for "Read again". */
  async function retryLater(tenant, job) {
    await withTenant(tenant, async (tx) => {
      const table = job.kind === 'document.index' ? tx.knowledgeDocument : tx.businessMemory;
      const { count } = await table.updateMany({ where: { id: job.refId, indexAttempts: { lt: MAX_ATTEMPTS } }, data: { indexAttempts: { increment: 1 } } });
      if (count) await tx.jobOutbox.createMany({ data: [{ ...tenant, kind: job.kind, refId: job.refId, availableAt: new Date(Date.now() + RETRY_MS) }] });
    }, { prisma });
  }

  return {
    /** @param {{ kind: 'document.index'|'memory.index', workspaceId: string, businessId: string, refId: string }} job */
    async run(job) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const isDocument = job.kind === 'document.index';
      if (isDocument) {
        const readable = await extract(tenant, job.refId);
        notify(job.businessId);
        if (!readable) return;
      }
      if (!embedder) return; // word search only
      try {
        await embedAll(tenant, isDocument ? { documentId: job.refId } : { memoryId: job.refId });
      } catch (err) {
        logger?.warn({ kind: job.kind, refId: job.refId, err: err.message }, 'the local embedding model is not available; word search still works');
        await retryLater(tenant, job);
      }
      notify(job.businessId);
    },
  };
}
