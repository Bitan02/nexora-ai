import { notFound } from '@nexora/shared';
import { withTenant, isUniqueViolation } from '@nexora/database';
import { loadAccessMap } from '@nexora/security';
import { audit } from '../../lib/audit.js';
import { slugify, randomSuffix } from '../../lib/slug.js';
import { pageArgs, toPage } from '../../lib/pagination.js';

const include = { profile: true };

/** @param {{ prisma: import('@prisma/client').PrismaClient }} deps */
export function createBusinessService({ prisma }) {
  const opts = { prisma };

  return {
    /** @param {import('@nexora/database').TenantContext} t @param {{limit:number, cursor?:string}} q */
    async list(t, q) {
      const rows = await withTenant(t, async (tx) => {
        const access = await loadAccessMap(tx, t);
        const list = await tx.business.findMany({ where: { workspaceId: t.workspaceId, deletedAt: null, ...access.where }, include, ...pageArgs(q) });
        return list.map((b) => ({ ...b, access: access.of(b.id) }));
      }, opts);
      return toPage(rows, q.limit);
    },

    async create(t, input, meta) {
      const attempt = (slug) => withTenant(t, async (tx) => {
        const b = await tx.business.create({
          data: {
            workspaceId: t.workspaceId, name: input.name, slug, industry: input.industry,
            description: input.description,
            profile: { create: { ...input.profile } }, // workspaceId comes from the composite relation
          },
          include,
        });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, businessId: b.id, action: 'business.created',
          targetType: 'business', targetId: b.id, metadata: { name: b.name, industry: b.industry } });
        return b;
      }, opts);
      const base = slugify(input.name);
      try {
        return await attempt(base);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        return attempt(`${base}-${randomSuffix()}`);
      }
    },

    /** t must carry businessId (set by requireBusiness). */
    async get(t) {
      const b = await withTenant(t, (tx) =>
        tx.business.findFirst({ where: { id: t.businessId, workspaceId: t.workspaceId, deletedAt: null }, include }), opts);
      if (!b) throw notFound('Business');
      return b;
    },

    update(t, input, meta) {
      return withTenant(t, async (tx) => {
        const { profile, ...fields } = input;
        const before = profile?.autonomyLevel && await tx.businessProfile.findUnique({ where: { businessId: t.businessId }, select: { autonomyLevel: true } });
        const b = await tx.business.update({
          where: { id: t.businessId, workspaceId: t.workspaceId },
          data: {
            ...fields,
            ...(profile ? { profile: { upsert: { create: profile, update: profile } } } : {}),
          },
          include,
        });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, businessId: b.id, action: 'business.updated',
          targetType: 'business', targetId: b.id, metadata: { fields: Object.keys(fields), profile: Object.keys(profile ?? {}) } });
        if (before && before.autonomyLevel !== profile.autonomyLevel) {
          await audit(tx, { ...meta, workspaceId: t.workspaceId, businessId: b.id, action: 'autonomy.level_changed',
            targetType: 'business', targetId: b.id, metadata: { from: before.autonomyLevel, to: profile.autonomyLevel } });
        }
        return b;
      }, opts);
    },

    /** Soft delete; the slug is released so it can be reused. */
    remove(t, meta) {
      return withTenant(t, async (tx) => {
        const b = await tx.business.update({
          where: { id: t.businessId, workspaceId: t.workspaceId },
          data: { deletedAt: new Date(), status: 'archived', slug: `deleted-${t.businessId}` },
        });
        await audit(tx, { ...meta, workspaceId: t.workspaceId, businessId: b.id, action: 'business.deleted',
          targetType: 'business', targetId: b.id, metadata: { name: b.name } });
      }, opts);
    },
  };
}
