import { Prisma, withTenant } from '@nexora/database';

/** Below this similarity a piece is about something else. Measured with embeddinggemma on 2026-12-21:
 * real matches scored 0.23 to 0.53, unrelated text at most 0.21. */
const MIN_SIMILARITY = 0.25;
const POOL = 20;
const RRF = 60; // usual constant for merging two rankings

/** Letters and digits only, so nothing in a question can change the search expression. */
const termsOf = (q) => [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 40);

/**
 * Finds the pieces of documents and notes that fit a question, by meaning and by words together.
 * @param {{ prisma: any, embedder?: { model: string, embed: Function } | null, logger?: any }} deps
 */
export function createSearch({ prisma, embedder, logger }) {
  /**
   * @param {{ tenant: { workspaceId: string, businessId: string }, query: string, includePrivate?: boolean, limit?: number }} o
   * @returns {Promise<{ byMeaning: boolean, results: Array<{ source: string, title: string, page: number | null, text: string, isPrivate: boolean }> }>}
   */
  return async function search({ tenant, query, includePrivate = false, limit = 6 }) {
    const terms = termsOf(query);
    if (!terms.length) return { byMeaning: false, results: [] };
    const scope = Prisma.sql`c.business_id = ${tenant.businessId}::uuid AND (${includePrivate} OR NOT c.is_private)`;
    const any = await withTenant(tenant, (tx) => tx.$queryRaw`SELECT 1 FROM knowledge_chunks c WHERE ${scope} LIMIT 1`, { prisma });
    if (!any.length) return { byMeaning: false, results: [] };

    let vector = null;
    try {
      if (embedder) [vector] = await embedder.embed([query.slice(0, 2000)], { kind: 'query', timeoutMs: 60_000 });
    } catch (err) { logger?.warn({ err: err.message }, 'the local embedding model is not available; searching by words only'); }

    const similarity = vector ? Prisma.sql`CASE WHEN c.embedding_model = ${embedder.model} THEN 1 - (c.embedding <=> ${JSON.stringify(vector)}::vector) END` : Prisma.sql`NULL::float8`;
    const columns = Prisma.sql`c.id, c.document_id AS "documentId", c.memory_id AS "memoryId", c.page, c.content, c.is_private AS "isPrivate",
      COALESCE(d.title, m.category) AS title, ${similarity} AS similarity`;
    const from = Prisma.sql`FROM knowledge_chunks c LEFT JOIN knowledge_documents d ON d.id = c.document_id LEFT JOIN business_memories m ON m.id = c.memory_id`;
    const words = terms.map((t) => `'${t}'`).join(' | ');
    const [near, matching] = await withTenant(tenant, async (tx) => [
      vector ? await tx.$queryRaw`SELECT ${columns} ${from} WHERE ${scope} AND c.embedding_model = ${embedder.model}
        ORDER BY c.embedding <=> ${JSON.stringify(vector)}::vector LIMIT ${POOL}` : [],
      await tx.$queryRaw`SELECT ${columns}, (SELECT count(*)::int FROM unnest(${terms}::text[]) t WHERE c.words @@ plainto_tsquery('english', t)) AS hits
        ${from} WHERE ${scope} AND c.words @@ to_tsquery('english', ${words})
        ORDER BY ts_rank(c.words, to_tsquery('english', ${words})) DESC, c.id LIMIT ${POOL}`,
    ], { prisma });

    const found = new Map();
    const add = (rows) => rows.forEach((r, i) => {
      const e = found.get(r.id) ?? { ...r, score: 0 };
      e.score += 1 / (RRF + i);
      found.set(r.id, e);
    });
    add(near.filter((r) => r.similarity >= MIN_SIMILARITY));
    // Shared words support a similar piece. On their own, for text without an embedding, one common word is not enough.
    add(matching.filter((r) => (r.similarity === null ? r.hits >= Math.min(2, terms.length) : r.similarity >= MIN_SIMILARITY - 0.05)));
    const results = [...found.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((r) => ({
      source: r.documentId ? `doc:${r.documentId}` : `memory:${r.memoryId}`,
      title: r.documentId ? r.title : `Note (${r.title})`, page: r.page, text: r.content, isPrivate: r.isPrivate,
    }));
    return { byMeaning: Boolean(vector), results };
  };
}
