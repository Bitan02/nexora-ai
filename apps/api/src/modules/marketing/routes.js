import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { CHANNELS, CONTENT_LIMITS, addContent, campaignFields, confirmContent, contentFields, createCampaign, findCampaign, findContent, updateContent } from '@nexora/crm';
import { parse } from '../../lib/validate.js';
import { paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const source = z.enum(['person', 'claude']).default('person'); // who wrote the text: what an AI claims is checked
const version = z.number().int().min(1);
const createSchema = z.strictObject({ ...campaignFields, items: z.array(z.strictObject(contentFields)).max(CONTENT_LIMITS.perCampaign).default([]), source });
const campaignPatch = z.strictObject({ name: campaignFields.name, goal: z.string().trim().max(1000), audience: z.string().trim().max(1000), status: z.enum(['draft', 'active', 'done']) }).partial();
const contentCreate = z.strictObject({ ...contentFields, campaignId: uuid.nullable().default(null), source });
const contentPatch = z.strictObject({ title: contentFields.title.optional(), body: contentFields.body.optional(), plannedFor: z.iso.date().nullable().optional(), status: z.enum(['draft', 'ready', 'published']).optional(), version, source });
const contentQuery = paginationQuery.extend({ channel: z.enum(CHANNELS).optional() });

/** Campaigns and their texts. Nothing here publishes: "published" is what the owner says about a text. */
export function marketingRoutes({ prisma }) {
  const campaigns = Router({ mergeParams: true });
  const content = Router({ mergeParams: true });
  const db = (req, fn) => withTenant(req.tenant, fn, { prisma });
  const id = (req) => parse(uuid, req.params.id);
  const log = (tx, req, action, targetId, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: action.split('.')[0], targetId, metadata });
  const remove = (model, kind) => async (req, res) => {
    await db(req, async (tx) => {
      const { count } = await tx[model].deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound(kind === 'campaign' ? 'Campaign' : 'Text');
      await log(tx, req, `${kind}.deleted`, req.params.id);
    });
    res.status(204).end();
  };

  campaigns.get('/', requirePermission('campaign.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await db(req, (tx) => tx.campaign.findMany({ where: { businessId: req.tenant.businessId }, include: { content: { select: { status: true, unverified: true } } }, ...pageArgs(q) }));
    res.json(toPage(rows, q.limit));
  });
  campaigns.post('/', requirePermission('campaign.write'), async (req, res) => {
    const { source: origin, ...body } = parse(createSchema, req.body);
    const c = await db(req, async (tx) => { const x = await createCampaign(tx, req.tenant, body, { origin }); await log(tx, req, 'campaign.created', x.id, { source: origin }); return x; });
    res.status(201).json({ data: c });
  });
  campaigns.get('/:id', requirePermission('campaign.read'), async (req, res) => {
    const data = await db(req, async (tx) => ({
      ...await findCampaign(tx, req.tenant, id(req)),
      content: await tx.contentItem.findMany({ where: { campaignId: req.params.id }, orderBy: [{ plannedFor: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }] }),
    }));
    res.json({ data });
  });
  campaigns.patch('/:id', requirePermission('campaign.write'), async (req, res) => {
    const body = parse(campaignPatch, req.body);
    const c = await db(req, async (tx) => {
      await findCampaign(tx, req.tenant, id(req));
      await log(tx, req, 'campaign.changed', req.params.id, { fields: Object.keys(body) });
      return tx.campaign.update({ where: { id: req.params.id }, data: body });
    });
    res.json({ data: c });
  });
  campaigns.delete('/:id', requirePermission('campaign.delete'), remove('campaign', 'campaign'));

  content.get('/', requirePermission('campaign.read'), async (req, res) => {
    const q = parse(contentQuery, req.query);
    const rows = await db(req, (tx) => tx.contentItem.findMany({ where: { businessId: req.tenant.businessId, channel: q.channel }, ...pageArgs(q) }));
    res.json(toPage(rows, q.limit));
  });
  content.post('/', requirePermission('campaign.write'), async (req, res) => {
    const { source: origin, campaignId, ...item } = parse(contentCreate, req.body);
    const c = await db(req, async (tx) => { const [x] = await addContent(tx, req.tenant, [item], { origin, campaignId }); await log(tx, req, 'content.created', x.id, { channel: x.channel, source: origin }); return x; });
    res.status(201).json({ data: c });
  });
  content.patch('/:id', requirePermission('campaign.write'), async (req, res) => {
    const { source: origin, ...body } = parse(contentPatch, req.body);
    const c = await db(req, async (tx) => { const x = await updateContent(tx, req.tenant, id(req), body, { origin }); await log(tx, req, 'content.changed', x.id, { status: x.status, source: origin }); return x; });
    res.json({ data: c });
  });
  content.post('/:id/confirm-claims', requirePermission('campaign.write'), async (req, res) => {
    const body = parse(z.strictObject({ version }), req.body);
    const c = await db(req, async (tx) => {
      const claims = await confirmContent(tx, req.tenant, id(req), body.version);
      await log(tx, req, 'content.claims_confirmed', req.params.id, { claims });
      return findContent(tx, req.tenant, req.params.id);
    });
    res.json({ data: c });
  });
  content.delete('/:id', requirePermission('campaign.write'), remove('contentItem', 'content'));
  return { campaigns, content };
}
