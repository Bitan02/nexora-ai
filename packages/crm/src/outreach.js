import { z } from 'zod';
import { AppError, conflict } from '@nexora/shared';
import { requireIntegration } from '@nexora/integrations';
import { emailField } from './leads.js';

export const OUTREACH = { perRequest: 20, perDay: 40, maxAgeMs: 24 * 3600 * 1000 };
const DAY = 24 * 3600 * 1000;
const bad = (m) => new AppError('validation_error', m);

/** What the AI and the owner can write into an email. The app fills it in, so no AI ever sees who the leads are. */
const FILL = {
  first_name: (l) => (l.name.includes('@') ? '' : l.name.split(/\s+/)[0]), name: (l) => (l.name.includes('@') ? '' : l.name), company: (l) => l.company,
};
export const PLACEHOLDERS = Object.keys(FILL);

export function fillIn(text, lead) {
  const out = text.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, key) => {
    if (!Object.hasOwn(FILL, key)) throw bad(`{{${key.slice(0, 40)}}} is unknown. You can use ${PLACEHOLDERS.map((p) => `{{${p}}}`).join(', ')}.`);
    const v = FILL[key](lead);
    if (!v) throw conflict(`${lead.name} has no ${key.replace('_', ' ')}, which this email needs`);
    return v;
  });
  if (/\{\{|\}\}/.test(out)) throw bad('A {{placeholder}} in this email is not complete');
  return out;
}

export const emailArgs = z.strictObject({
  from: emailField,
  messages: z.array(z.strictObject({ leadId: z.uuid(), to: emailField, subject: z.string().min(1).max(300), body: z.string().min(1).max(12_000) })).min(1).max(OUTREACH.perRequest),
});
export const hubspotArgs = z.strictObject({
  account: z.string().max(200),
  contacts: z.array(z.strictObject({ leadId: z.uuid(), email: emailField, firstname: z.string().max(200), lastname: z.string().max(200), company: z.string().max(200), phone: z.string().max(50) })).min(1).max(OUTREACH.perRequest),
});

async function chosen(tx, tenant, ids) {
  if (new Set(ids).size !== ids.length) throw bad('A lead is there twice');
  const leads = await tx.lead.findMany({ where: { businessId: tenant.businessId, id: { in: ids } } });
  if (leads.length !== ids.length) throw conflict('One of these leads no longer exists');
  return ids.map((id) => leads.find((l) => l.id === id));
}
function mayWrite(lead) {
  if (!lead.email) throw conflict(`${lead.name} has no email address`);
  if (lead.doNotContact) throw conflict(`${lead.name} must not be contacted`);
}

/** The finished emails, one per lead, exactly as they would be sent. */
export async function composeEmails(tx, tenant, item, leadIds) {
  if (item.channel !== 'email') throw conflict('Only a text for the channel "email" can be sent');
  if (item.unverified.length) throw conflict(`First correct or confirm the marked claims: ${item.unverified.slice(0, 5).join(', ')}`);
  const gmail = await requireIntegration(tx, tenant, 'google');
  if (!gmail.settings.signature) throw conflict('First add your signature under Integrations: your name, business address, and how to say no to further emails.');
  const messages = (await chosen(tx, tenant, leadIds)).map((lead) => {
    mayWrite(lead);
    return { leadId: lead.id, to: lead.email, subject: fillIn(item.title, lead), body: `${fillIn(item.body, lead)}\n\n-- \n${gmail.settings.signature}` };
  });
  return { from: gmail.account, messages };
}

/** Emails to leads and answers to customers count together, because Gmail counts them together. */
export async function checkEmailLimit(tx, tenant, more, now = Date.now()) {
  const sent = await tx.outboundAction.count({ where: { businessId: tenant.businessId, kind: { in: ['email', 'reply'] }, status: { not: 'failed' }, createdAt: { gt: new Date(now - DAY) } } });
  if (sent + more > OUTREACH.perDay) throw conflict(`At most ${OUTREACH.perDay} emails can be sent in 24 hours, and ${sent} were already sent or are waiting`);
}

/** Checked when the approval is requested and again when it is given. */
export async function checkEmails(tx, tenant, { from, messages }, now = Date.now()) {
  const gmail = await requireIntegration(tx, tenant, 'google');
  if (gmail.account !== from) throw conflict('Gmail is now connected to a different address. Ask for approval again.');
  const leads = await chosen(tx, tenant, messages.map((m) => m.leadId));
  leads.forEach((lead, i) => { mayWrite(lead); if (lead.email !== messages[i].to) throw conflict(`The email address of ${lead.name} was changed. Ask for approval again.`); });
  await checkEmailLimit(tx, tenant, messages.length, now);
}

export async function composeContacts(tx, tenant, leadIds) {
  const hubspot = await requireIntegration(tx, tenant, 'hubspot');
  const contacts = (await chosen(tx, tenant, leadIds)).map((l) => {
    if (!l.email) throw conflict(`${l.name} has no email address, which HubSpot needs to find the contact`);
    const [first = '', ...rest] = l.name.includes('@') ? [] : l.name.split(/\s+/);
    return { leadId: l.id, email: l.email, firstname: first, lastname: rest.join(' '), company: l.company, phone: l.phone };
  });
  return { account: hubspot.account, contacts };
}
export async function checkContacts(tx, tenant, { account, contacts }) {
  if ((await requireIntegration(tx, tenant, 'hubspot')).account !== account) throw conflict('HubSpot is now connected to a different account. Ask for approval again.');
  await chosen(tx, tenant, contacts.map((c) => c.leadId));
}

/** Called in the transaction of the approval. The worker does the rest, one at a time. */
export async function queueOutbound(tx, tenant, kind, items) {
  const ref = { workspaceId: tenant.workspaceId, businessId: tenant.businessId };
  const outboundIds = [];
  for (const { leadId = null, ticketId = null, ...payload } of items) {
    const a = await tx.outboundAction.create({ data: { ...ref, leadId, ticketId, kind, payload } });
    await tx.jobOutbox.createMany({ data: [{ ...ref, kind: 'outbound.send', refId: a.id }] });
    outboundIds.push(a.id);
  }
  return { queued: items.length, outboundIds };
}
