import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { CATEGORIES, createMemory } from '@nexora/knowledge';

/**
 * Everything an agent can do. There is no other path from model output to an effect.
 *  read:     returns data. With `network: true` it comes from the internet (packages/research), inside the limits of steps.js
 *  draft:    stores something clearly marked as a proposal
 *  change:   alters what the business relies on → always needs a person's approval
 *  external: reaches outside NEXORA (email, publishing…) → approval too. None exist yet.
 * No payment tool exists, by design.
 *
 * @typedef {{ workspaceId: string, businessId: string }} ToolCtx
 */
const text = (max) => z.string().trim().min(1).max(max);
const PROFILE_FIELDS = { targetMarket: 'target market', productsServices: 'products and services', brandVoice: 'brand voice' };

export const TOOLS = {
  'plan.read': {
    kind: 'read', risk: 'none',
    description: 'Read a saved plan in full.',
    args: z.strictObject({ planId: z.uuid() }),
    async execute(tx, ctx, a) {
      const p = await tx.businessPlan.findFirst({
        where: { id: a.planId, businessId: ctx.businessId, isPrivate: false }, select: { id: true, title: true, content: true } });
      if (!p) throw notFound('Plan');
      return { ...p, content: p.content.slice(0, 12_000) };
    },
  },
  'knowledge.search': {
    kind: 'read', risk: 'none', // carried out by packages/knowledge, see runner.js
    description: 'Search the documents and notes of the business for more than the passages already given.',
    args: z.strictObject({ query: text(500) }),
  },
  'web.search': {
    kind: 'read', risk: 'low', network: true,
    description: 'Search the web. Returns titles, addresses and short extracts. Never put names of customers or other private details in a query.',
    args: z.strictObject({ query: text(300) }),
  },
  'web.fetch': {
    kind: 'read', risk: 'low', network: true,
    description: 'Read a web page in full. Only addresses from your search results or from the user.',
    args: z.strictObject({ url: z.url().max(500) }),
  },
  'objective.propose': {
    kind: 'draft', risk: 'low',
    description: 'Add an objective with status "proposed".',
    args: z.strictObject({ title: text(200), description: z.string().trim().max(2000).default(''), priority: z.number().int().min(1).max(5).default(3) }),
    describe: (a) => `Propose objective: "${a.title}"`,
    async execute(tx, ctx, a) {
      const o = await tx.businessObjective.create({ data: { ...a, status: 'proposed', workspaceId: ctx.workspaceId, businessId: ctx.businessId } });
      return { objectiveId: o.id };
    },
  },
  'objective.activate': {
    kind: 'change', risk: 'medium',
    description: 'Make a proposed objective active.',
    args: z.strictObject({ objectiveId: z.uuid() }),
    describe: (a, seen) => `Activate objective: "${seen?.title ?? a.objectiveId}"`,
    /** Runs when the approval is requested, so a request about nothing never reaches the user. */
    async inspect(tx, ctx, a) {
      const o = await tx.businessObjective.findFirst({ where: { id: a.objectiveId, businessId: ctx.businessId, status: 'proposed' } });
      if (!o) throw notFound('Proposed objective');
      return { title: o.title };
    },
    async execute(tx, ctx, a) {
      const { count } = await tx.businessObjective.updateMany({
        where: { id: a.objectiveId, businessId: ctx.businessId, status: 'proposed' }, data: { status: 'active' } });
      if (!count) throw new AppError('conflict', 'This objective no longer exists or is not proposed any more');
      return { objectiveId: a.objectiveId, status: 'active' };
    },
  },
  'memory.save': {
    kind: 'change', risk: 'low',
    description: 'Remember a lasting fact or decision for all agents. Only when the user asks to remember something.',
    args: z.strictObject({ category: z.enum(CATEGORIES), content: text(2000) }),
    describe: (a) => `Remember (${a.category}): "${a.content}"`,
    async execute(tx, ctx, a) {
      return { memoryId: (await createMemory(tx, ctx, { ...a, origin: 'agent' })).id };
    },
  },
  'business.update_profile': {
    kind: 'change', risk: 'medium',
    description: 'Change one field of the business profile that every agent relies on.',
    args: z.strictObject({ field: z.enum(Object.keys(PROFILE_FIELDS)), value: text(2000) }),
    describe: (a) => `Change the ${PROFILE_FIELDS[a.field]} to: "${a.value}"`,
    async execute(tx, ctx, a) {
      const { count } = await tx.businessProfile.updateMany({ where: { businessId: ctx.businessId }, data: { [a.field]: a.value } });
      if (!count) throw notFound('Business profile');
      return { field: a.field };
    },
  },
};
