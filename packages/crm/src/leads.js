import { z } from 'zod';
import { AppError, conflict, notFound } from '@nexora/shared';

export const STAGES = /** @type {const} */ (['new', 'contacted', 'qualified', 'proposal', 'won', 'lost']);
export const LEAD_LIMITS = { total: 5000, import: 1000 };
const line = (max) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u, 'No line breaks');
export const emailField = z.string().trim().toLowerCase().max(200).pipe(z.email());

export const leadFields = z.strictObject({
  name: line(200).min(1), company: line(200).default(''), email: z.union([z.literal('').transform(() => null), emailField]).nullable().default(null), phone: line(50).default(''),
  source: line(100).default(''), stage: z.enum(STAGES).default('new'), value: z.number().min(0).max(9_999_999_999).nullable().default(null),
  notes: z.string().trim().max(4000).default(''), doNotContact: z.boolean().default(false),
});
/** No defaults here: a field that is not sent stays as it is. */
export const leadPatch = z.strictObject(Object.fromEntries(Object.entries(leadFields.shape).map(([k, v]) => [k, v.unwrap?.() && k !== 'name' ? v.unwrap().optional() : v.optional()])));

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
export const note = (tx, tenant, leadId, kind, text) => tx.leadActivity.createMany({ data: [{ ...tenantOf(tenant), leadId, kind, text, actorId: tenant.userId ?? null }] });

export async function findLead(tx, tenant, id) {
  const l = await tx.lead.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!l) throw notFound('Lead');
  return l;
}
const taken = (tx, tenant, email, except) => email && tx.lead.findFirst({ where: { businessId: tenant.businessId, email, ...(except ? { id: { not: except } } : {}) }, select: { id: true } });

export async function createLead(tx, tenant, data) {
  if (await tx.lead.count({ where: { businessId: tenant.businessId } }) >= LEAD_LIMITS.total) throw conflict(`A business can have ${LEAD_LIMITS.total} leads`);
  if (await taken(tx, tenant, data.email)) throw conflict('There is already a lead with this email address');
  return tx.lead.create({ data: { ...tenantOf(tenant), ...data, createdById: tenant.userId ?? null } });
}

export async function updateLead(tx, tenant, id, patch) {
  const before = await findLead(tx, tenant, id);
  if (await taken(tx, tenant, patch.email, id)) throw conflict('There is already a lead with this email address');
  const after = await tx.lead.update({ where: { id }, data: patch });
  if (after.stage !== before.stage) await note(tx, tenant, id, 'stage', `${before.stage} → ${after.stage}`);
  return after;
}

/**
 * Adds many leads. Rows with a problem and addresses that exist already are left out and listed; existing leads are never changed.
 * @param {Array<Record<string, any>>} rows
 */
export async function importLeads(tx, tenant, rows, source) {
  if (rows.length > LEAD_LIMITS.import) throw new AppError('validation_error', `At most ${LEAD_LIMITS.import} rows at once`);
  const existing = await tx.lead.findMany({ where: { businessId: tenant.businessId }, select: { email: true, hubspotId: true } });
  const emails = new Set(existing.map((l) => l.email).filter(Boolean));
  const hubspotIds = new Set(existing.map((l) => l.hubspotId).filter(Boolean));
  const skipped = []; const data = [];
  rows.forEach(({ row = null, hubspotId = null, ...r }) => {
    const parsed = leadFields.safeParse({ ...r, source: r.source || source });
    const skip = (reason) => skipped.push({ row, reason });
    if (!parsed.success) return skip(`Check: ${[...new Set(parsed.error.issues.map((i) => i.path[0]))].join(', ')}`);
    const lead = parsed.data;
    if ((lead.email && emails.has(lead.email)) || (hubspotId && hubspotIds.has(hubspotId))) return skip('Already there');
    if (lead.email) emails.add(lead.email);
    if (hubspotId) hubspotIds.add(hubspotId);
    return data.push({ ...tenantOf(tenant), ...lead, hubspotId, createdById: tenant.userId ?? null });
  });
  if (existing.length + data.length > LEAD_LIMITS.total) throw conflict(`A business can have ${LEAD_LIMITS.total} leads`);
  await tx.lead.createMany({ data });
  return { added: data.length, skipped };
}

/** Only numbers: this is what agents may see of the leads. */
export async function pipeline(tx, tenant) {
  const [groups, contactable, business] = await Promise.all([
    tx.lead.groupBy({ by: ['stage'], where: { businessId: tenant.businessId }, _count: true, _sum: { value: true } }),
    tx.lead.count({ where: { businessId: tenant.businessId, email: { not: null }, doNotContact: false } }),
    tx.businessProfile.findUnique({ where: { businessId: tenant.businessId }, select: { currency: true } }),
  ]);
  const of = new Map(groups.map((g) => [g.stage, g]));
  return {
    currency: business?.currency ?? 'USD', total: groups.reduce((n, g) => n + g._count, 0), withEmailAndAllowed: contactable,
    stages: STAGES.map((stage) => ({ stage, leads: of.get(stage)?._count ?? 0, expectedValue: Number(of.get(stage)?._sum.value ?? 0) })),
  };
}
