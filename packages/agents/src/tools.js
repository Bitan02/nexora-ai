import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { CATEGORIES, createMemory } from '@nexora/knowledge';
import { campaignFields, CHANNELS, checkContacts, checkEmails, contentFields, CONTENT_LIMITS, addContent, createCampaign, emailArgs, hubspotArgs, pipeline, queueOutbound } from '@nexora/crm';
import { PROCEDURE_LIMITS, checkReply, createProcedure, procedureFields, replyArgs } from '@nexora/operations';
import { FOLDER, KINDS, createProject, publishable, queuePublication, startJob } from '@nexora/projects';
import { checkPost, postArgs, queuePost } from '@nexora/video';

/**
 * Everything an agent can do. There is no other path from model output to an effect.
 *  read:     returns data. With `network: true` it comes from the internet (packages/research), inside the limits of steps.js
 *  draft:    stores something clearly marked as a proposal
 *  change:   alters what the business relies on → always needs a person's approval
 *  external: reaches outside NEXORA (email, publishing…) → approval too. With `byPerson: true` only a person can ask for it.
 * No payment tool exists, by design.
 *
 * For the person who decides, every tool that needs approval also says:
 *  target(args): where it goes · effect: what happens and whether it can be undone · area: who may see it (packages/security/src/access.js)
 *  automatable: an admin may let it run without asking at autonomy level 4. Only for what stays inside NEXORA, is harmless and can be undone there.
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
        where: { id: a.planId, businessId: ctx.businessId, isPrivate: false, area: null }, select: { id: true, title: true, content: true } });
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
  'pipeline.read': {
    kind: 'read', risk: 'none',
    description: 'Read how many leads are in each sales stage and their expected value. Only numbers: you never see who the leads are.',
    args: z.strictObject({}),
    execute: (tx, ctx) => pipeline(tx, ctx),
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
  'project.create': {
    kind: 'draft', risk: 'low',
    description: 'Start a small static website or a small Node.js program. A builder then writes the files and checks them in a sandbox; the user finds it under Projects. Nothing goes online.',
    args: z.strictObject({ name: text(100), kind: z.enum(KINDS), brief: text(4000).describe('Everything the builder needs: purpose, audience, pages or functions, content, facts to use, style') }),
    describe: (a) => `Start the ${a.kind} "${a.name}"`,
    async execute(tx, ctx, a) {
      const p = await createProject(tx, ctx, a);
      await startJob(tx, ctx, p.id, 'writing', a.brief);
      return { projectId: p.id };
    },
  },
  'campaign.create': {
    kind: 'draft', risk: 'low',
    description: 'Save a marketing campaign with its finished texts as a draft, so the owner finds it under Marketing. Nothing is published.',
    args: z.strictObject({ ...campaignFields, items: z.array(z.strictObject({ ...contentFields, channel: z.enum(CHANNELS), body: text(4000) })).min(1).max(CONTENT_LIMITS.perCampaign) }),
    describe: (a) => `Save the campaign "${a.name}" with ${a.items.length} texts`,
    async execute(tx, ctx, a) {
      return { campaignId: (await createCampaign(tx, ctx, a, { origin: 'ai', given: ctx.instruction })).id };
    },
  },
  'email.draft': {
    kind: 'draft', risk: 'low',
    description: 'Save one email text for leads as a draft under Sales. Write {{first_name}}, {{name}} or {{company}} where the lead belongs: the app fills them in. End with a greeting but without a signature, which is added. Nothing is sent.',
    args: z.strictObject({ subject: contentFields.title, body: text(4000) }),
    describe: (a) => `Save the email "${a.subject}"`,
    async execute(tx, ctx, a) {
      const [item] = await addContent(tx, ctx, [{ channel: 'email', title: a.subject, body: a.body }], { origin: 'ai', given: ctx.instruction });
      return { contentId: item.id };
    },
  },
  'email.send': {
    kind: 'external', risk: 'high', byPerson: true,
    description: 'Send emails to leads from the connected Gmail address.',
    args: emailArgs, area: 'sales',
    target: (a) => `${a.messages.length} ${a.messages.length === 1 ? 'person' : 'people'} outside your business, by email from ${a.from}`,
    effect: 'The emails are sent within moments and can not be called back.',
    describe: (a) => `Send ${a.messages.length === 1 ? `an email to ${a.messages[0].to}` : `${a.messages.length} emails`} from ${a.from}: "${a.messages[0].subject}"`,
    inspect: (tx, ctx, a) => checkEmails(tx, ctx, a),
    async execute(tx, ctx, a) {
      await checkEmails(tx, ctx, a);
      return queueOutbound(tx, ctx, 'email', a.messages.map((m) => ({ ...m, from: a.from })));
    },
  },
  'support.reply': {
    kind: 'external', risk: 'high', byPerson: true,
    description: 'Send the answer to a customer from the connected Gmail address.',
    args: replyArgs, area: 'support',
    target: (a) => `${a.to}, by email from ${a.from}`,
    effect: 'The answer is sent within moments and can not be called back.',
    describe: (a) => `Answer ${a.to} from ${a.from}: "${a.subject}"`,
    inspect: (tx, ctx, a) => checkReply(tx, ctx, a),
    async execute(tx, ctx, a) {
      await checkReply(tx, ctx, a);
      return queueOutbound(tx, ctx, 'reply', [{ ticketId: a.ticketId, from: a.from, to: a.to, subject: a.subject, body: a.body }]);
    },
  },
  'procedure.create': {
    kind: 'draft', risk: 'low',
    description: `Save how something is done, step by step, as a draft under Operations. At most ${PROCEDURE_LIMITS.text} characters in total. The owner decides whether it is put into use.`,
    args: z.strictObject(procedureFields),
    describe: (a) => `Save the procedure "${a.title}"`,
    async execute(tx, ctx, a) {
      return { procedureId: (await createProcedure(tx, ctx, a, 'ai')).id };
    },
  },
  'hubspot.save_contacts': {
    kind: 'external', risk: 'medium', byPerson: true,
    description: 'Add leads to HubSpot as contacts, or update the contacts with the same email address.',
    args: hubspotArgs, area: 'sales',
    target: (a) => `HubSpot, account ${a.account}`,
    effect: 'Names, email addresses, companies and phone numbers are copied to HubSpot. Contacts with the same email address are overwritten there. Undo it in HubSpot.',
    describe: (a) => `Save ${a.contacts.length} ${a.contacts.length === 1 ? 'lead' : 'leads'} as contacts in HubSpot (${a.account})`,
    inspect: (tx, ctx, a) => checkContacts(tx, ctx, a),
    async execute(tx, ctx, a) {
      await checkContacts(tx, ctx, a);
      return queueOutbound(tx, ctx, 'hubspot', a.contacts);
    },
  },
  'github.pull_request': {
    kind: 'external', risk: 'medium', byPerson: true,
    description: 'Send one checked version of a project to GitHub as a pull request.',
    args: z.strictObject({ projectId: z.uuid(), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/), repo: text(150), folder: z.string().regex(FOLDER), title: text(100) }),
    target: (a) => `GitHub, repository ${a.repo}`,
    effect: 'A new branch and a pull request are created. Everyone who can see the repository can read the files. Nothing is merged: you do that on GitHub, or close it there.',
    describe: (a, seen) => `Send version ${a.version} of "${seen.name}" (${seen.files} files) to GitHub as a pull request in ${a.repo}${a.folder ? `, folder ${a.folder}` : ''}`,
    async inspect(tx, ctx, a) {
      const { project, version } = await publishable(tx, ctx, a);
      return { name: project.name, files: version.files.length };
    },
    execute: (tx, ctx, a) => queuePublication(tx, ctx, a),
  },
  'instagram.post': {
    kind: 'external', risk: 'high', byPerson: true,
    description: 'Post one finished video as a Reel on the connected Instagram account.',
    args: postArgs,
    target: (a) => `Instagram, account ${a.account}, visible to everyone`,
    effect: 'The video and the text become public within a few minutes. NEXORA can not take them back: delete the Reel in the Instagram app.',
    describe: (a, seen) => `Post the video "${seen.title}" on Instagram as ${a.account}${seen.before ? ' (it was already posted there before)' : ''}`,
    inspect: (tx, ctx, a) => checkPost(tx, ctx, a),
    execute: (tx, ctx, a) => queuePost(tx, ctx, a),
  },
  'objective.activate': {
    kind: 'change', risk: 'low', automatable: true,
    description: 'Make a proposed objective active.',
    target: () => 'The objectives of this business',
    effect: 'All agents work toward this objective from now on. You can change its status again on the overview.',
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
    kind: 'change', risk: 'low', automatable: true,
    target: () => 'The notes in the Knowledge Base',
    effect: 'All agents read this note from now on. You can edit or delete it in the Knowledge Base.',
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
    target: (a) => `The business profile: ${PROFILE_FIELDS[a.field]}`,
    effect: 'The old text is replaced and not kept. All agents use the new text from now on.',
    args: z.strictObject({ field: z.enum(Object.keys(PROFILE_FIELDS)), value: text(2000) }),
    describe: (a) => `Change the ${PROFILE_FIELDS[a.field]} to: "${a.value}"`,
    async execute(tx, ctx, a) {
      const { count } = await tx.businessProfile.updateMany({ where: { businessId: ctx.businessId }, data: { [a.field]: a.value } });
      if (!count) throw notFound('Business profile');
      return { field: a.field };
    },
  },
};
