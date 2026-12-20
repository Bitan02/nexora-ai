/**
 * Cursor pagination over (createdAt desc, id desc). The cursor is the last row's id.
 * @param {{ limit: number, cursor?: string }} q
 */
export function pageArgs(q) {
  return {
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  };
}

/** @template T @param {T[]} rows @param {number} limit */
export function toPage(rows, limit) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return { data, nextCursor: hasMore ? /** @type {any} */ (data.at(-1)).id : null };
}
