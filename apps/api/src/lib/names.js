/** Names of the people behind ids, for lists that say who did something. */
export async function namesOf(tx, ids) {
  const wanted = [...new Set(ids.filter((id) => /^[0-9a-f-]{36}$/.test(id ?? '')))];
  if (!wanted.length) return new Map();
  return new Map((await tx.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}
