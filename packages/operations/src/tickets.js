import { z } from 'zod';
import { AppError, conflict, notFound } from '@nexora/shared';
import { claimsIn } from '@nexora/video';
import { checkEmailLimit, emailField } from '@nexora/crm';
import { requireIntegration } from '@nexora/integrations';

export const TICKET_CATEGORIES = /** @type {const} */ (['question', 'problem', 'billing', 'refund', 'complaint', 'other']);
export const PRIORITIES = /** @type {const} */ (['low', 'normal', 'high', 'urgent']);
export const TICKET_STATUS = /** @type {const} */ (['open', 'answered', 'closed']);
export const TICKET_LIMITS = { total: 10_000, messages: 200, text: 8000 };

const line = (max) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u, 'No line breaks');
const optionalEmail = z.union([z.literal('').transform(() => null), emailField]).nullable();
export const messageText = z.string().trim().min(1).max(TICKET_LIMITS.text);
export const ticketFields = z.strictObject({ subject: line(200).min(1), customerName: line(200).default(''), email: optionalEmail.default(null), message: messageText });
export const ticketPatch = z.strictObject({
  subject: line(200).min(1), customerName: line(200), email: optionalEmail, status: z.enum(TICKET_STATUS), category: z.enum(TICKET_CATEGORIES), priority: z.enum(PRIORITIES), draft: z.string().trim().max(TICKET_LIMITS.text),
}).partial().extend({ version: z.number().int().min(1) });

const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
const changed = () => conflict('This ticket was changed in the meantime. Reload and try again.');
// Times and guarantees a customer would rely on (English only, like the other word checks).
const PROMISES = /\b(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:this|next) (?:week|month)|within (?:an?|one|two|three|four|five|a few) \w+|right away|immediately|guarante\w*)\b/gi;
/** Numbers, addresses, big words and promised times in a draft that nobody gave the AI. */
export const openClaims = (draft, known) => [...new Set([...claimsIn(draft), ...(draft.match(PROMISES) ?? []).map((w) => w.toLowerCase())])].filter((c) => !known.has(c)).slice(0, 50);

export async function findTicket(tx, tenant, id) {
  const t = await tx.ticket.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!t) throw notFound('Ticket');
  return t;
}
const say = (tx, tenant, ticketId, kind, text) => tx.ticketMessage.createMany({ data: [{ ...tenantOf(tenant), ticketId, kind, text, actorId: tenant.userId ?? null }] });

export async function createTicket(tx, tenant, { message, ...fields }) {
  if (await tx.ticket.count({ where: { businessId: tenant.businessId } }) >= TICKET_LIMITS.total) throw conflict(`A business can have ${TICKET_LIMITS.total} tickets. Delete old ones first.`);
  const t = await tx.ticket.create({ data: { ...tenantOf(tenant), ...fields, createdById: tenant.userId ?? null } });
  await say(tx, tenant, t.id, 'in', message);
  return t;
}

/** `version` is the one the person was looking at. */
export async function updateTicket(tx, tenant, id, { version, ...patch }) {
  const before = await findTicket(tx, tenant, id);
  const marked = new Set(before.unverified);
  const data = { ...patch, version: version + 1, ...(patch.draft === undefined ? {} : { stage: 'idle', error: null, unverified: openClaims(patch.draft, new Set()).filter((c) => marked.has(c)) }) };
  const { count } = await tx.ticket.updateMany({ where: { id, businessId: tenant.businessId, version }, data });
  if (!count) throw changed();
  return findTicket(tx, tenant, id);
}

/** Adds what the customer wrote, what was answered elsewhere, or a note. A new message makes an old draft worthless as it is, so its writing stops. */
export async function addMessage(tx, tenant, id, { kind, text }) {
  const t = await findTicket(tx, tenant, id);
  if (await tx.ticketMessage.count({ where: { ticketId: id } }) >= TICKET_LIMITS.messages) throw conflict(`A ticket can have ${TICKET_LIMITS.messages} messages`);
  await say(tx, tenant, id, kind, text);
  if (kind === 'note') return;
  await tx.ticket.updateMany({ where: { id }, data: {
    version: { increment: 1 }, stage: 'idle', error: null,
    ...(kind === 'in' ? { status: 'open' } : { status: 'answered', draft: '', unverified: [], firstAnsweredAt: t.firstAnsweredAt ?? new Date() }) } });
}

/** The owner says that the marked claims are true. */
export async function confirmTicket(tx, tenant, id, version) {
  const t = await findTicket(tx, tenant, id);
  const { count } = await tx.ticket.updateMany({ where: { id, version }, data: { unverified: [], version: version + 1 } });
  if (!count) throw changed();
  return t.unverified;
}

export async function startAnswer(tx, tenant, id) {
  const { count } = await tx.ticket.updateMany({ where: { id, businessId: tenant.businessId, stage: 'idle' }, data: { stage: 'answering', error: null } });
  if (!count) { await findTicket(tx, tenant, id); throw conflict('An answer is already being written'); }
  await tx.jobOutbox.createMany({ data: [{ ...tenantOf(tenant), kind: 'ticket.answer', refId: id }] });
}
export const stopAnswer = (tx, tenant, id) => tx.ticket.updateMany({ where: { id, businessId: tenant.businessId, stage: 'answering' }, data: { stage: 'idle' } });

export const replyArgs = z.strictObject({ ticketId: z.uuid(), version: z.number().int().min(1), from: emailField, to: emailField, subject: z.string().min(1).max(300), body: z.string().min(1).max(12_000) });

/** The finished answer, exactly as it would be sent. */
export async function composeReply(tx, tenant, id, version) {
  const t = await findTicket(tx, tenant, id);
  if (t.version !== version) throw changed();
  if (!t.email) throw conflict('This ticket has no email address');
  if (!t.draft) throw conflict('Write an answer first');
  if (t.unverified.length) throw conflict(`First correct or confirm the marked claims: ${t.unverified.slice(0, 5).join(', ')}`);
  const gmail = await requireIntegration(tx, tenant, 'google');
  const { signature } = gmail.settings;
  return { ticketId: id, version, from: gmail.account, to: t.email, subject: /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, body: signature ? `${t.draft}\n\n-- \n${signature}` : t.draft };
}

/** Checked when the approval is requested and again when it is given. */
export async function checkReply(tx, tenant, a, now = Date.now()) {
  if ((await requireIntegration(tx, tenant, 'google')).account !== a.from) throw conflict('Gmail is now connected to a different address. Ask for approval again.');
  const t = await findTicket(tx, tenant, a.ticketId);
  if (t.version !== a.version || t.email !== a.to) throw conflict('This ticket was changed after the answer was written. Look at it again.');
  if (await tx.outboundAction.findFirst({ where: { ticketId: t.id, status: { in: ['waiting', 'sending'] } }, select: { id: true } })) throw new AppError('conflict', 'An answer to this ticket is already on its way');
  await checkEmailLimit(tx, tenant, 1, now);
}
