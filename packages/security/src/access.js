import { can } from './rbac.js';

/** Parts of a business with private data about money or people. Below admin, nobody sees them until an admin opens them. */
export const AREAS = /** @type {const} */ (['finance', 'support', 'sales']);
const AREA_OF = { finance: 'finance', ticket: 'support', lead: 'sales' };
/** @param {string} action e.g. "ticket.read" */
export const areaOf = (action) => AREA_OF[action.split('.')[0]] ?? null;

const isAdmin = (role) => role === 'admin' || role === 'owner';

/**
 * What one person may do in one business. Owners and admins of the workspace always have everything.
 * @param {{ role: string, allBusinesses: boolean } | null} member
 * @param {{ role: string, areas: string[] } | null | undefined} row  the entry for this business, which counts more than the workspace role
 * @returns {{ role: string, areas: string[] } | null} null means that the business stays invisible
 */
export function resolveAccess(member, row) {
  if (!member) return null;
  if (isAdmin(member.role)) return { role: member.role, areas: [...AREAS] };
  if (row ? row.role === 'none' : !member.allBusinesses) return null;
  const role = row?.role ?? member.role;
  return { role, areas: isAdmin(role) ? [...AREAS] : AREAS.filter((a) => row?.areas.includes(a)) };
}

/** @param {{ role: string, areas?: string[] } | null | undefined} access @param {import('./rbac.js').Action} action */
export function allowed(access, action) {
  if (!access || !can(access.role, action)) return false;
  const area = areaOf(action);
  return !area || Boolean(access.areas?.includes(area));
}

const memberOf = (tx, { workspaceId, userId }) => tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true, allBusinesses: true } });

/** Read inside a tenant transaction, so a decision and the check of the person making it belong together. */
export async function loadAccess(tx, { workspaceId, businessId, userId }) {
  if (!userId) return null;
  const member = await memberOf(tx, { workspaceId, userId });
  const row = member && await tx.businessAccess.findUnique({ where: { businessId_userId: { businessId, userId } }, select: { role: true, areas: true } });
  return resolveAccess(member, row);
}

/** The same for every business of a workspace: a function that answers for one, and a filter for queries on businesses. */
export async function loadAccessMap(tx, { workspaceId, userId }) {
  const member = await memberOf(tx, { workspaceId, userId });
  const rows = new Map((await tx.businessAccess.findMany({ where: { workspaceId, userId } })).map((r) => [r.businessId, r]));
  const ids = (match) => [...rows.values()].filter(match).map((r) => r.businessId);
  return {
    of: (businessId) => resolveAccess(member, rows.get(businessId)),
    where: member && isAdmin(member.role) ? {} : member?.allBusinesses ? { id: { notIn: ids((r) => r.role === 'none') } } : { id: { in: member ? ids((r) => r.role !== 'none') : [] } },
  };
}
