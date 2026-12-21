import { Router } from 'express';
import { z } from 'zod';
import { AppError, conflict, notFound } from '@nexora/shared';
import { withTenant, withUser } from '@nexora/database';
import { can, generateToken, hashToken } from '@nexora/security';
import { PROVIDERS, ServiceError, createGoogle, createHubSpot, openIntegration, removeIntegration, saveIntegration, updateSettings } from '@nexora/integrations';
import { createGitHub, isRepo } from '@nexora/projects';
import { parse } from '../../lib/validate.js';
import { text } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/tenant.js';

const STATE_SECONDS = 600;
const token = z.string().trim().min(10).max(500).regex(/^[\x21-\x7e]+$/);
const connectSchemas = {
  hubspot: z.strictObject({ token }),
  github: z.strictObject({ token, repos: z.array(z.string().trim().refine(isRepo, 'Use owner/name')).min(1).max(20) }),
};
const settingsSchemas = { google: z.strictObject({ signature: text(1000, 20) }) };

/** A problem at the service is something the user can act on, not a server error. */
export const viaService = (p) => p.catch((err) => { throw err instanceof ServiceError ? new AppError(err.retry ? 'unavailable' : 'conflict', err.message) : err; });

/** @param {{ prisma: any, redis: any, vault: any, google: { clientId: string, clientSecret: string }|null, webOrigin: string, fetch?: typeof fetch, logger: any }} deps */
export function integrationRoutes({ prisma, redis, vault, google, webOrigin, fetch, logger }) {
  const opts = { prisma };
  const redirectUri = `${webOrigin}/api/v1/oauth/google/callback`;
  const log = (tx, tenant, meta, action, provider, metadata = {}) => audit(tx, { ...meta, workspaceId: tenant.workspaceId, businessId: tenant.businessId, action, targetType: 'integration', targetId: provider, metadata });
  const providerOf = (req) => { if (!Object.hasOwn(PROVIDERS, req.params.provider)) throw notFound('Service'); return req.params.provider; };
  const store = (tenant, meta, provider, data) => withTenant(tenant, async (tx) => {
    const row = await saveIntegration(tx, tenant, vault, { provider, ...data });
    await log(tx, tenant, meta, 'integration.connected', provider, { account: data.account });
    return row;
  }, opts);

  const business = Router({ mergeParams: true });
  business.get('/', requirePermission('integration.read'), async (req, res) => {
    const rows = await withTenant(req.tenant, (tx) => tx.integration.findMany({ where: { businessId: req.tenant.businessId } }), opts);
    res.json({ data: { encryptionReady: vault.ready, redirectUri, services: Object.entries(PROVIDERS).map(([key, p]) => {
      const i = rows.find((r) => r.provider === key);
      return { key, ...p, configured: key !== 'google' || Boolean(google),
        connection: i ? { status: i.status, account: i.account, settings: i.settings, error: i.error, connectedAt: i.updatedAt } : null };
    }) } });
  });

  business.post('/google/start', requirePermission('integration.manage'), async (req, res) => {
    if (!google) throw conflict('Gmail needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env. The steps are in the README.');
    vault.check();
    const state = generateToken();
    const { userId, workspaceId, businessId } = req.tenant;
    await redis.set(`oauth:${hashToken(state)}`, JSON.stringify({ userId, workspaceId, businessId }), 'EX', STATE_SECONDS);
    res.json({ data: { url: createGoogle(google).authUrl({ redirectUri, state }) } });
  });

  /** Services with a key the owner made there. The key is tried out first, then stored encrypted and never shown again. */
  business.post('/:provider', requirePermission('integration.manage'), async (req, res) => {
    const provider = providerOf(req);
    if (!connectSchemas[provider]) throw conflict('This service is connected by signing in there');
    const body = parse(connectSchemas[provider], req.body);
    vault.check();
    let account; let settings;
    if (provider === 'hubspot') ({ account } = await viaService(createHubSpot(body, { fetch }).check()));
    else {
      const repos = [...new Set(body.repos)];
      await viaService(createGitHub({ token: body.token, fetch }).check(repos));
      account = [...new Set(repos.map((r) => r.split('/')[0]))].join(', '); settings = { repos };
    }
    await store(req.tenant, reqMeta(req), provider, { account, settings, secret: { token: body.token } });
    res.status(201).json({ data: { provider, account } });
  });

  business.put('/:provider/settings', requirePermission('integration.manage'), async (req, res) => {
    const provider = providerOf(req);
    if (!settingsSchemas[provider]) throw notFound('Settings');
    const body = parse(settingsSchemas[provider], req.body);
    await withTenant(req.tenant, async (tx) => { await updateSettings(tx, req.tenant, provider, body); await log(tx, req.tenant, reqMeta(req), 'integration.settings_changed', provider); }, opts);
    res.json({ data: { provider } });
  });

  business.delete('/:provider', requirePermission('integration.manage'), async (req, res) => {
    const provider = providerOf(req);
    let revoked = false;
    if (provider === 'google' && google) {
      try {
        const { secret } = await withTenant(req.tenant, (tx) => openIntegration(tx, req.tenant, vault, provider), opts);
        await createGoogle(google, { fetch }).revoke(secret);
        revoked = true;
      } catch (err) { logger.warn({ err: err.message }, 'could not withdraw access at Google; removing it here only'); }
    }
    await withTenant(req.tenant, async (tx) => { await removeIntegration(tx, req.tenant, provider); await log(tx, req.tenant, reqMeta(req), 'integration.disconnected', provider, { revoked }); }, opts);
    res.json({ data: { provider, revoked } });
  });

  /** Google sends the browser back here. The state proves that this person started it for this business; it works once. */
  const callback = Router();
  callback.get('/google/callback', async (req, res) => {
    const q = z.object({ state: z.string().max(200).default(''), code: z.string().max(2000).optional() }).safeParse(req.query);
    const saved = q.success && q.data.state ? await redis.getdel(`oauth:${hashToken(q.data.state)}`) : null;
    const s = saved ? JSON.parse(saved) : null;
    if (!s || !req.auth || req.auth.userId !== s.userId) return res.redirect(303, webOrigin);
    const back = (result) => res.redirect(303, `${webOrigin}/w/${s.workspaceId}/b/${s.businessId}/integrations?google=${result}`);
    if (!q.data.code || !google) return back('cancelled');
    // The role may have changed since the sign-in was started.
    const member = await withUser(s.userId, (tx) => tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: s.workspaceId, userId: s.userId } }, select: { role: true } }), opts);
    const exists = member && await withTenant(s, (tx) => tx.business.findFirst({ where: { id: s.businessId, deletedAt: null }, select: { id: true } }), opts);
    if (!exists || !can(member.role, 'integration.manage')) return back('failed');
    try {
      await store(s, reqMeta(req), 'google', await createGoogle(google, { fetch }).connect({ code: q.data.code, redirectUri }));
      return back('connected');
    } catch (err) {
      logger.error({ err: err.message }, 'could not connect Gmail');
      return back(err.code === 'missing_scope' ? 'missing_permission' : 'failed');
    }
  });

  return { business, callback };
}
