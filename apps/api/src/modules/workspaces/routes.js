import { Router } from 'express';
import { z } from 'zod';
import { ROLES, can } from '@nexora/security';
import { forbidden } from '@nexora/shared';
import { parse } from '../../lib/validate.js';
import { text, idParam } from '../../lib/schemas.js';
import { reqMeta } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/tenant.js';

const nameSchema = z.object({ name: text(100) });
const role = z.enum(ROLES);
const addMemberSchema = z.object({ email: z.string().trim().email().max(254), role: role.default('member') });

/**
 * Routes under /workspaces. `scoped` is the router mounted at /workspaces/:workspaceId
 * after requireWorkspace has run.
 */
export function workspaceRoutes({ workspaceService, idempotency }) {
  const root = Router();
  root.get('/', async (req, res) => {
    res.json({ data: await workspaceService.listForUser(req.auth.userId) });
  });
  root.post('/', idempotency, async (req, res) => {
    const body = parse(nameSchema, req.body);
    res.status(201).json({ data: await workspaceService.create(req.auth.userId, body, reqMeta(req)) });
  });

  const scoped = Router({ mergeParams: true });
  scoped.get('/', requirePermission('workspace.read'), async (req, res) => {
    res.json({ data: await workspaceService.get(req.tenant) });
  });
  scoped.patch('/', requirePermission('workspace.update'), async (req, res) => {
    const body = parse(nameSchema, req.body);
    res.json({ data: await workspaceService.update(req.tenant, body, reqMeta(req)) });
  });
  scoped.get('/members', requirePermission('member.read'), async (req, res) => {
    res.json({ data: await workspaceService.listMembers(req.tenant) });
  });
  scoped.post('/members', requirePermission('member.add'), async (req, res) => {
    const body = parse(addMemberSchema, req.body);
    res.status(201).json({ data: await workspaceService.addMember(req.tenant, body, reqMeta(req)) });
  });
  scoped.patch('/members/:userId', requirePermission('member.change_role'), async (req, res) => {
    const { userId } = parse(idParam('userId'), { userId: req.params.userId });
    const body = parse(z.object({ role }), req.body);
    res.json({ data: await workspaceService.changeRole(req.tenant, userId, body.role, reqMeta(req)) });
  });
  // Any member may remove themself (leave); removing others needs member.remove.
  scoped.delete('/members/:userId', async (req, res) => {
    const { userId } = parse(idParam('userId'), { userId: req.params.userId });
    if (userId !== req.tenant.userId && !can(req.tenant.role, 'member.remove')) throw forbidden();
    await workspaceService.removeMember(req.tenant, userId, reqMeta(req));
    res.status(204).end();
  });

  return { root, scoped };
}
