import { conflict, notFound } from '@nexora/shared';
import { PROVIDERS } from './registry.js';

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
const context = (t, provider) => `${t.workspaceId}:${t.businessId}:${provider}`;

/** Never includes the key. */
export const findIntegration = (tx, tenant, provider) => tx.integration.findFirst({ where: { businessId: tenant.businessId, provider } });

/** For work that is about to leave NEXORA. */
export async function requireIntegration(tx, tenant, provider) {
  const i = await findIntegration(tx, tenant, provider);
  if (!i) throw conflict(`${PROVIDERS[provider].name} is not connected. Connect it under Integrations.`);
  if (i.status !== 'connected') throw conflict(`${PROVIDERS[provider].name} needs to be connected again under Integrations.`);
  return i;
}

export async function saveIntegration(tx, tenant, vault, { provider, account, scopes = [], settings, secret }) {
  const data = { status: 'connected', account, scopes, error: null, connectedById: tenant.userId ?? null, ...(settings ? { settings } : {}) };
  const row = await tx.integration.upsert({ where: { businessId_provider: { businessId: tenant.businessId, provider } }, create: { ...tenantOf(tenant), provider, ...data }, update: data });
  const sealed = vault.seal(secret, context(tenant, provider));
  await tx.integrationCredential.upsert({ where: { integrationId: row.id }, create: { ...tenantOf(tenant), integrationId: row.id, sealed }, update: { sealed } });
  return row;
}

/** The only place where a saved key is opened. */
export async function openIntegration(tx, tenant, vault, provider) {
  const integration = await requireIntegration(tx, tenant, provider);
  const c = await tx.integrationCredential.findFirst({ where: { integrationId: integration.id } });
  if (!c) throw conflict(`${PROVIDERS[provider].name} needs to be connected again under Integrations.`);
  return { integration, secret: vault.open(c.sealed, context(tenant, provider)) };
}

/** The service refused the key: nothing more is sent until someone connects it again. */
export const markBroken = (tx, tenant, provider, error) => tx.integration.updateMany({ where: { businessId: tenant.businessId, provider }, data: { status: 'problem', error } });

export async function updateSettings(tx, tenant, provider, patch) {
  const i = await findIntegration(tx, tenant, provider);
  if (!i) throw notFound('Connection');
  return tx.integration.update({ where: { id: i.id }, data: { settings: { ...i.settings, ...patch } } });
}

export async function removeIntegration(tx, tenant, provider) {
  const { count } = await tx.integration.deleteMany({ where: { businessId: tenant.businessId, provider } });
  if (!count) throw notFound('Connection');
}
