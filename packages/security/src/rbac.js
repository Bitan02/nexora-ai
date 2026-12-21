/**
 * Single source of truth for workspace role → permission mapping.
 * Routes ask `can(role, action)`; they never compare role strings themselves.
 */
export const ROLES = /** @type {const} */ (['viewer', 'member', 'admin', 'owner']);

/** @typedef {typeof ROLES[number]} Role */

/** Minimum role required for each action. */
export const PERMISSIONS = /** @type {const} */ ({
  'workspace.read': 'viewer',
  'workspace.update': 'admin',
  'workspace.delete': 'owner',
  'member.read': 'viewer',
  'member.add': 'admin',
  'member.remove': 'admin',
  'member.change_role': 'owner',
  'member.set_access': 'admin',
  'notification.read': 'viewer',
  'business.read': 'viewer',
  'business.create': 'admin',
  'business.update': 'admin',
  'business.delete': 'owner',
  'objective.read': 'viewer',
  'objective.write': 'member',
  'plan.read': 'viewer',
  'plan.write': 'member',
  'plan.delete': 'admin',
  'knowledge.read': 'viewer',
  'knowledge.write': 'member',
  'knowledge.delete': 'admin',
  'video.read': 'viewer',
  'video.write': 'member',
  'video.delete': 'admin',
  'project.read': 'viewer',
  'project.write': 'member',
  'project.delete': 'admin',
  'lead.read': 'viewer',
  'lead.write': 'member',
  'lead.delete': 'admin',
  'campaign.read': 'viewer',
  'campaign.write': 'member',
  'campaign.delete': 'admin',
  'finance.read': 'viewer',
  'finance.write': 'member',
  'finance.share': 'admin',
  'ticket.read': 'viewer',
  'ticket.write': 'member',
  'ticket.delete': 'admin',
  'procedure.read': 'viewer',
  'procedure.write': 'member',
  'procedure.delete': 'admin',
  'integration.read': 'viewer',
  'integration.manage': 'admin',
  'agent.read': 'viewer',
  'agent.run': 'member',
  'agent.configure': 'admin',
  'workflow.read': 'viewer',
  'workflow.run': 'member',
  'approval.read': 'viewer',
  'approval.decide': 'admin',
  'autonomy.manage': 'admin',
  'audit.read': 'admin',
  'analytics.read': 'viewer',
  'ai.read': 'viewer',
  'ai.budget.update': 'admin',
});

/** @typedef {keyof typeof PERMISSIONS} Action */

/** @param {Role} role */
export function roleRank(role) {
  const i = ROLES.indexOf(role);
  if (i === -1) throw new Error(`Unknown role: ${role}`);
  return i;
}

/** @param {Role} role @param {Action} action */
export function can(role, action) {
  const min = PERMISSIONS[action];
  if (!min) return false; // unknown actions are denied
  return roleRank(role) >= roleRank(min);
}

/**
 * Admins may manage members below their own rank only; nobody can grant above their own role.
 * @param {Role} actorRole @param {Role} targetRole
 */
export function canManageRole(actorRole, targetRole) {
  if (actorRole === 'owner') return true;
  return roleRank(actorRole) > roleRank(targetRole);
}
