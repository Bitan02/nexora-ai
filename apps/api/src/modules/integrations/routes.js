import { Router } from 'express';
import { z } from 'zod';
import { AppError, conflict, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { allowed, generateToken, hashToken, loadAccess } from '@nexora/security';
import { PROVIDERS, ServiceError, createGoogle, createHubSpot, createInstagramLogin, openIntegration, removeIntegration, saveIntegration, updateSettings } from '@nexora/integrations';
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

/** @param {{ prisma: any, redis: any, vault: any, google: { clientId: string, clientSecret: string }|null, meta: { appId: string, appSecret: string }|null, webOrigin: string, fetch?: typeof fetch, logger: any }} deps */
export function integrationRoutes({ prisma, redis, vault, google, meta, webOrigin, fetch, logger }) {
  const opts = { prisma };
  const redirectUri = (provider) => `${webOrigin}/api/v1/oauth/${provider}/callback`;
  /** Services where the owner signs in. Null while the app is not registered there. */
  const signIn = { google: google && createGoogle(google, { fetch }), instagram: meta && createInstagramLogin(meta, { fetch }) };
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
    res.json({ data: { encryptionReady: vault.ready, services: Object.entries(PROVIDERS).map(([key, p]) => {
      const i = rows.find((r) => r.provider === key);
      return { key, ...p, configured: p.auth !== 'oauth' || Boolean(signIn[key]), ...(p.auth === 'oauth' ? { redirectUri: redirectUri(key) } : {}),
        connection: i ? { status: i.status, account: i.account, settings: i.settings, error: i.error, connectedAt: i.updatedAt } : null };
    }) } });
  });

  business.post('/:provider/start', requirePermission('integration.manage'), async (req, res) => {
    const provider = providerOf(req);
    if (PROVIDERS[provider].auth !== 'oauth') throw notFound('Sign-in');
    if (!signIn[provider]) throw conflict(`${PROVIDERS[provider].name} needs ${PROVIDERS[provider].keys} in .env. The steps are in the README.`);
    vault.check();
    const state = generateToken();
    const { userId, workspaceId, businessId } = req.tenant;
    await redis.set(`oauth:${hashToken(state)}`, JSON.stringify({ provider, userId, workspaceId, businessId }), 'EX', STATE_SECONDS);
    res.json({ data: { url: signIn[provider].authUrl({ redirectUri: redirectUri(provider), state }) } });
  });

  /** Several Instagram accounts were allowed at once: the person picks the one for this business. The others are forgotten. */
  const choiceKey = (t) => `oauth-choice:${t.businessId}:${t.userId}`;
  const choiceContext = (t) => `${t.workspaceId}:${t.businessId}:instagram-choice`;
  const choices = async (t) => { const c = await redis.get(choiceKey(t)); return c ? vault.open(c, choiceContext(t)) : null; };
  const storeInstagram = (tenant, meta_, { id, username, page, token: key }, scopes) => store(tenant, meta_, 'instagram', { account: `@${username}`, scopes, settings: { accountId: id, page }, secret: { token: key } });
  business.get('/instagram/choices', requirePermission('integration.manage'), async (req, res) => {
    res.json({ data: ((await choices(req.tenant))?.accounts ?? []).map(({ id, username, page }) => ({ id, username, page })) });
  });
  business.post('/instagram/choose', requirePermission('integration.manage'), async (req, res) => {
    const { id } = parse(z.strictObject({ id: z.string().max(50) }), req.body);
    const saved = await choices(req.tenant);
    const account = saved?.accounts.find((a) => a.id === id);
    if (!account) throw conflict('This choice has run out. Connect Instagram again.');
    await storeInstagram(req.tenant, reqMeta(req), account, saved.scopes);
    await redis.del(choiceKey(req.tenant));
    res.status(201).json({ data: { provider: 'instagram', account: `@${account.username}` } });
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
        await signIn.google.revoke(secret);
        revoked = true;
      } catch (err) { logger.warn({ err: err.message }, 'could not withdraw access at Google; removing it here only'); }
    }
    await withTenant(req.tenant, async (tx) => { await removeIntegration(tx, req.tenant, provider); await log(tx, req.tenant, reqMeta(req), 'integration.disconnected', provider, { revoked }); }, opts);
    res.json({ data: { provider, revoked } });
  });

  /** The service sends the browser back here. The state proves that this person started it for this business; it works once. */
  const callback = Router();
  callback.get('/:provider/callback', async (req, res) => {
    const { provider } = req.params;
    const q = z.object({ state: z.string().max(200).default(''), code: z.string().max(2000).optional() }).safeParse(req.query);
    const saved = q.success && q.data.state ? await redis.getdel(`oauth:${hashToken(q.data.state)}`) : null;
    const s = saved ? JSON.parse(saved) : null;
    if (!s || s.provider !== provider || !req.auth || req.auth.userId !== s.userId) return res.redirect(303, webOrigin);
    const back = (result) => res.redirect(303, `${webOrigin}/w/${s.workspaceId}/b/${s.businessId}/integrations?${provider}=${result}`);
    if (!q.data.code || !signIn[provider]) return back('cancelled');
    // The role may have changed since the sign-in was started.
    const access = await withTenant(s, async (tx) => await tx.business.findFirst({ where: { id: s.businessId, deletedAt: null }, select: { id: true } }) && loadAccess(tx, s), opts);
    if (!allowed(access, 'integration.manage')) return back('failed');
    try {
      const got = await signIn[provider].connect({ code: q.data.code, redirectUri: redirectUri(provider) });
      if (provider === 'google') await store(s, reqMeta(req), 'google', got);
      else if (got.accounts.length === 1) await storeInstagram(s, reqMeta(req), got.accounts[0], got.scopes);
      else { await redis.set(choiceKey(s), vault.seal(got, choiceContext(s)), 'EX', STATE_SECONDS); return back('choose'); }
      return back('connected');
    } catch (err) {
      logger.error({ err: err.message }, `could not connect ${PROVIDERS[provider].name}`);
      return back({ missing_scope: 'missing_permission', no_account: 'no_account' }[err.code] ?? 'failed');
    }
  });

  return { business, callback };
}
