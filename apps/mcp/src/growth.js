import { z } from 'zod';

const item = {
  channel: z.enum(['email', 'linkedin', 'instagram', 'facebook', 'x', 'blog', 'ad', 'video', 'other']), title: z.string().min(1).max(200).describe('For an email this is the subject'),
  body: z.string().min(1).max(8000).describe('The finished text. In an email write {{first_name}}, {{name}} or {{company}} where the lead belongs, and no signature'),
  plannedFor: z.iso.date().nullable().default(null).describe('YYYY-MM-DD, or null'),
};
const NOTE = 'These claims are not in the business profile or its documents. Ask the user whether they are true, or remove them.';

/** Marketing texts, and numbers about the sales pipeline. Who the leads are is never shown here, and nothing is sent or published. */
export function growthTools({ tool, api, businessId, READ, ADD }) {
  const at = async (id, path) => `${await api.businessPath(id)}/${path}`;
  const text = (c) => ({ id: c.id, version: c.version, channel: c.channel, title: c.title, body: c.body, plannedFor: c.plannedFor?.slice(0, 10) ?? null, status: c.status, ...(c.unverified.length ? { checkWithUser: c.unverified, note: NOTE } : {}) });
  const read = async (b, id) => {
    const { content, ...c } = await api.request(await at(b, `campaigns/${id}`));
    return { id: c.id, name: c.name, goal: c.goal, audience: c.audience, status: c.status, texts: content.map(text) };
  };

  tool('get_pipeline', 'How many leads a business has in each sales stage and their expected value. Only numbers: names and addresses stay in NEXORA.', { businessId }, READ,
    async (a) => api.request(await at(a.businessId, 'sales/pipeline')));
  tool('list_campaigns', 'List the marketing campaigns of a business.', { businessId }, READ,
    async (a) => (await api.request(await at(a.businessId, 'campaigns?limit=100'))).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, texts: c.content.length })));
  tool('get_campaign', 'Read one campaign with all its texts.', { businessId, campaignId: z.string().uuid().describe('Campaign id from list_campaigns') }, READ, (a) => read(a.businessId, a.campaignId));
  tool('create_campaign', 'Save a marketing campaign with the finished texts you wrote, as a draft. Nothing is published.', {
    businessId, name: z.string().min(1).max(150), goal: z.string().max(1000).default(''), audience: z.string().max(1000).default(''), items: z.array(z.object(item)).max(12).default([]),
  }, ADD, async ({ businessId: b, ...body }) => read(b, (await api.request(await at(b, 'campaigns'), { method: 'POST', body: { ...body, source: 'claude' } })).id));
  tool('add_text', 'Save one more marketing text or email draft, in a campaign or on its own. Email drafts also appear under Sales, where the user picks leads and asks for approval.', { businessId, campaignId: z.string().uuid().nullable().default(null), ...item }, ADD,
    async ({ businessId: b, ...body }) => text(await api.request(await at(b, 'content'), { method: 'POST', body: { ...body, source: 'claude' } })));
  tool('update_text', 'Replace the title, text or planned date of a marketing text. Send the version you read.', {
    businessId, textId: z.string().uuid(), version: z.number().int().min(1), title: item.title.optional(), body: item.body.optional(), plannedFor: z.iso.date().nullable().optional(),
  }, ADD, async ({ businessId: b, textId, ...body }) => text(await api.request(await at(b, `content/${textId}`), { method: 'PATCH', body: { ...body, source: 'claude' } })));
}
