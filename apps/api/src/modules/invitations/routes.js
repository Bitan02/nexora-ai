import { Router } from 'express';
import { z } from 'zod';
import { AppError, conflict, forbidden, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { ROLES, can, canManageRole, generateToken, hashToken } from '@nexora/security';
import { parse } from '../../lib/validate.js';
import { idParam } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { namesOf } from '../../lib/names.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/tenant.js';

const VALID_MS = 7 * 86_400_000;
const MAX_OPEN = 50;
/** Never the owner role: addresses are not verified, so whoever holds the link can use it. */
const body = z.strictObject({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(ROLES).exclude(['owner']).default('member'), allBusinesses: z.boolean().default(true) });
/** The workspace in front tells where to look; only the random part behind the dot is secret. */
const token = z.strictObject({ token: z.string().max(200).regex(/^[0-9a-f-]{36}\.[\w-]{20,}$/) });
const shown = { id: true, email: true, role: true, allBusinesses: true, invitedById: true, expiresAt: true, createdAt: true };
const gone = () => notFound('Invitation');

/**
 * Invitations by link. NEXORA sends nothing itself: whoever invites passes the link on, and it is shown only once.
 * @param {{ prisma: any, authLimiter: any }} deps
 */
export function invitationRoutes({ prisma, authLimiter }) {
  const opts = { prisma };

  const scoped = Router({ mergeParams: true });
  scoped.get('/', requirePermission('member.add'), async (req, res) => {
    res.json({ data: await withTenant(req.tenant, async (tx) => {
      const rows = await tx.workspaceInvitation.findMany({ where: { workspaceId: req.tenant.workspaceId, expiresAt: { gt: new Date() } }, select: shown, orderBy: { createdAt: 'desc' } });
      const names = await namesOf(tx, rows.map((i) => i.invitedById));
      return rows.map(({ invitedById, ...i }) => ({ ...i, invitedBy: names.get(invitedById) ?? null }));
    }, opts) });
  });
  scoped.post('/', requirePermission('member.add'), async (req, res) => {
    const input = parse(body, req.body);
    const { workspaceId, userId, role } = req.tenant;
    if (!canManageRole(role, input.role)) throw forbidden('You cannot grant a role at or above your own');
    const secret = `${workspaceId}.${generateToken()}`;
    const invitation = await withTenant(req.tenant, async (tx) => {
      if (await tx.workspaceMember.findFirst({ where: { workspaceId, user: { email: input.email } }, select: { id: true } })) throw conflict('User is already a member');
      // A new link replaces the old one, which then stops working.
      await tx.workspaceInvitation.deleteMany({ where: { workspaceId, OR: [{ email: input.email }, { expiresAt: { lte: new Date() } }] } });
      if (await tx.workspaceInvitation.count({ where: { workspaceId } }) >= MAX_OPEN) throw conflict(`There are already ${MAX_OPEN} open invitations. Withdraw some first.`);
      const i = await tx.workspaceInvitation.create({ data: { workspaceId, ...input, tokenHash: hashToken(secret), invitedById: userId, expiresAt: new Date(Date.now() + VALID_MS) }, select: shown });
      await audit(tx, { ...reqMeta(req), workspaceId, action: 'member.invited', targetType: 'invitation', targetId: i.id, metadata: input });
      return i;
    }, opts);
    res.status(201).json({ data: { ...invitation, token: secret } });
  });
  scoped.delete('/:invitationId', requirePermission('member.add'), async (req, res) => {
    const { invitationId: id } = parse(idParam('invitationId'), { invitationId: req.params.invitationId });
    const { workspaceId, role } = req.tenant;
    await withTenant(req.tenant, async (tx) => {
      const i = await tx.workspaceInvitation.findFirst({ where: { id, workspaceId } });
      if (!i) throw gone();
      if (!canManageRole(role, i.role)) throw forbidden('You cannot withdraw an invitation at or above your role');
      await tx.workspaceInvitation.delete({ where: { id } });
      await audit(tx, { ...reqMeta(req), workspaceId, action: 'member.invitation_withdrawn', targetType: 'invitation', targetId: id, metadata: { email: i.email } });
    }, opts);
    res.status(204).end();
  });

  /** A valid invitation whose sender may still invite. Someone who was removed must not let people in afterwards. */
  async function open(tx, workspaceId, secret) {
    const i = await tx.workspaceInvitation.findFirst({ where: { workspaceId, tokenHash: hashToken(secret), expiresAt: { gt: new Date() } }, include: { workspace: { select: { name: true } } } });
    const sender = i && await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: i.invitedById } }, select: { role: true } });
    if (!sender || !can(sender.role, 'member.add') || !canManageRole(sender.role, i.role)) throw new AppError('not_found', 'This invitation is no longer valid. Ask for a new link.');
    return i;
  }

  const links = Router();
  links.use(authLimiter);
  links.post('/preview', async (req, res) => {
    const { token: secret } = parse(token, req.body);
    const workspaceId = secret.split('.')[0];
    res.json({ data: await withTenant({ workspaceId }, async (tx) => {
      const i = await open(tx, workspaceId, secret);
      return { workspaceName: i.workspace.name, email: i.email, role: i.role, invitedBy: (await namesOf(tx, [i.invitedById])).get(i.invitedById) ?? null };
    }, opts) });
  });
  links.post('/accept', requireAuth, async (req, res) => {
    const { token: secret } = parse(token, req.body);
    const workspaceId = secret.split('.')[0];
    const { userId, user } = req.auth;
    await withTenant({ workspaceId, userId }, async (tx) => {
      const i = await open(tx, workspaceId, secret);
      if (i.email !== user.email) throw forbidden(`This invitation is for ${i.email}. You are signed in as ${user.email}.`);
      // Of two simultaneous clicks only one deletes the row.
      if (!(await tx.workspaceInvitation.deleteMany({ where: { id: i.id } })).count) throw gone();
      if (await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { id: true } })) return;
      await tx.workspaceMember.create({ data: { workspaceId, userId, role: i.role, allBusinesses: i.allBusinesses } });
      await audit(tx, { ...reqMeta(req), workspaceId, action: 'member.joined', targetType: 'user', targetId: userId, metadata: { role: i.role, allBusinesses: i.allBusinesses, invitedBy: i.invitedById } });
    }, opts);
    res.json({ data: { workspaceId } });
  });
  /** The address a valid link was made for, or null. For registration on a server that is open only to invited people. */
  async function invitedEmail(secret) {
    if (!token.safeParse({ token: secret }).success) return null;
    const workspaceId = secret.split('.')[0];
    return withTenant({ workspaceId }, (tx) => open(tx, workspaceId, secret), opts).then((i) => i.email, (err) => {
      if (err instanceof AppError) return null;
      throw err;
    });
  }
  return { scoped, links, invitedEmail };
}
