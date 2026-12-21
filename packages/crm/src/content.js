import { z } from 'zod';
import { conflict, notFound } from '@nexora/shared';
import { claimsIn, knownClaims } from '@nexora/video';

export const CHANNELS = /** @type {const} */ (['email', 'linkedin', 'instagram', 'facebook', 'x', 'blog', 'ad', 'video', 'other']);
export const CONTENT_LIMITS = { campaigns: 200, items: 2000, perCampaign: 12 };
const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });

export const contentFields = {
  channel: z.enum(CHANNELS), title: z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]*$/u, 'No line breaks').describe('For an email this is the subject'),
  body: z.string().trim().min(1).max(8000), plannedFor: z.iso.date().nullable().default(null).describe('YYYY-MM-DD, or null'),
};
export const campaignFields = { name: z.string().trim().min(1).max(150), goal: z.string().trim().max(1000).default(''), audience: z.string().trim().max(1000).default('') };

export async function findCampaign(tx, tenant, id) {
  const c = await tx.campaign.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!c) throw notFound('Campaign');
  return c;
}
export async function findContent(tx, tenant, id) {
  const c = await tx.contentItem.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!c) throw notFound('Text');
  return c;
}
const day = (d) => (d ? new Date(`${d}T00:00:00Z`) : null);
const open = (item, known) => [...claimsIn(`${item.title}\n${item.body}`)].filter((c) => !known.has(c)).slice(0, 50);

/**
 * Saves texts. Numbers, addresses and big words that an AI wrote and nobody gave it are marked.
 * @param {{ origin: 'ai'|'claude'|'person', campaignId?: string|null, given?: string }} o  given: the request, whose numbers count as known
 */
export async function addContent(tx, tenant, items, { origin, campaignId = null, given = '' }) {
  if (await tx.contentItem.count({ where: { businessId: tenant.businessId } }) + items.length > CONTENT_LIMITS.items) throw conflict(`A business can have ${CONTENT_LIMITS.items} texts. Delete some first.`);
  if (campaignId) await findCampaign(tx, tenant, campaignId);
  const known = origin === 'person' ? null : new Set([...await knownClaims(tx, tenant), ...claimsIn(given)]);
  const rows = [];
  for (const i of items) rows.push(await tx.contentItem.create({ data: { ...tenantOf(tenant), ...i, plannedFor: day(i.plannedFor), campaignId, origin, unverified: known ? open(i, known) : [] } }));
  return rows;
}

export async function createCampaign(tx, tenant, { items = [], ...fields }, { origin, given }) {
  if (await tx.campaign.count({ where: { businessId: tenant.businessId } }) >= CONTENT_LIMITS.campaigns) throw conflict(`A business can have ${CONTENT_LIMITS.campaigns} campaigns. Delete one first.`);
  const c = await tx.campaign.create({ data: { ...tenantOf(tenant), ...fields, origin } });
  await addContent(tx, tenant, items, { origin, campaignId: c.id, given });
  return c;
}

/** `version` is the one the writer was looking at. What an AI made up stays marked until it is gone; what a person types is theirs. */
export async function updateContent(tx, tenant, id, { version, ...patch }, { origin }) {
  const before = await findContent(tx, tenant, id);
  const next = { ...before, ...patch };
  let unverified = before.unverified;
  if (patch.title !== undefined || patch.body !== undefined) {
    const marked = new Set(before.unverified);
    unverified = origin === 'claude' ? open(next, await knownClaims(tx, tenant)) : open(next, new Set()).filter((c) => marked.has(c));
  }
  if (next.status !== 'draft' && unverified.length) throw conflict(`First correct or confirm the marked claims: ${unverified.slice(0, 5).join(', ')}`);
  const { count } = await tx.contentItem.updateMany({ where: { id, businessId: tenant.businessId, version }, data: { ...patch, ...(patch.plannedFor === undefined ? {} : { plannedFor: day(patch.plannedFor) }), unverified, version: version + 1 } });
  if (!count) throw conflict('This text was changed in the meantime. Reload and try again.');
  return findContent(tx, tenant, id);
}

/** The owner says that the marked claims are true. */
export async function confirmContent(tx, tenant, id, version) {
  const c = await findContent(tx, tenant, id);
  const { count } = await tx.contentItem.updateMany({ where: { id, version }, data: { unverified: [], version: version + 1 } });
  if (!count) throw conflict('This text was changed in the meantime. Reload and try again.');
  return c.unverified;
}
