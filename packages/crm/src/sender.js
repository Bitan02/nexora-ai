import { withTenant } from '@nexora/database';
import { AppError } from '@nexora/shared';
import { ServiceError, createGoogle, createHubSpot, googleFromEnv, markBroken, openIntegration } from '@nexora/integrations';
import { note } from './leads.js';
import { OUTREACH } from './outreach.js';

const UNKNOWN = 'It is not clear whether this email was sent. Look in the "Sent" folder of Gmail before you try again.';

/**
 * Carries out approved emails, answers to customers and HubSpot contacts, each at most once. An email is never repeated when its fate is unclear.
 * Throws only when nothing happened and trying again later can help.
 */
export function createSender({ prisma, vault, google = googleFromEnv(), fetch, notify = () => {}, logger, audit = async () => {}, now = Date.now }) {
  async function deliver(action, tenant) {
    const provider = action.kind === 'hubspot' ? 'hubspot' : 'google';
    const { integration, secret } = await withTenant(tenant, (tx) => openIntegration(tx, tenant, vault, provider), { prisma });
    if (action.kind === 'hubspot') return createHubSpot(secret, { fetch }).save(action.payload);
    if (integration.account !== action.payload.from) throw new ServiceError('Gmail is now connected to a different address');
    if (!google) throw new ServiceError('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing in .env');
    const gmail = createGoogle(google, { fetch });
    return gmail.send(await gmail.accessToken(secret), action.payload);
  }

  return {
    async run(job, { lastTry = true } = {}) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const db = (fn) => withTenant(tenant, fn, { prisma });
      const action = await db((tx) => tx.outboundAction.findFirst({ where: { id: job.refId, status: { in: ['waiting', 'sending'] } }, include: { lead: { select: { email: true, doNotContact: true } }, ticket: { select: { email: true, firstAnsweredAt: true } } } }));
      if (!action) return;
      const isEmail = action.kind !== 'hubspot'; // to a lead or to a customer
      const target = action.ticketId ? { targetType: 'ticket', targetId: action.ticketId } : { targetType: 'lead', targetId: action.leadId };
      const settle = async (status, extra = {}) => {
        await db(async (tx) => {
          const { count } = await tx.outboundAction.updateMany({ where: { id: action.id, status: { in: ['waiting', 'sending'] } }, data: { status, error: null, ...extra } });
          if (!count || status === 'waiting') return;
          if (status === 'done' && action.ticketId) {
            await tx.ticketMessage.createMany({ data: [{ ...tenant, ticketId: action.ticketId, kind: 'out', text: action.payload.body }] });
            await tx.ticket.updateMany({ where: { id: action.ticketId }, data: { status: 'answered', draft: '', unverified: [], stage: 'idle', version: { increment: 1 }, firstAnsweredAt: action.ticket.firstAnsweredAt ?? new Date(now()) } });
          } else if (status === 'done') {
            await note(tx, tenant, action.leadId, action.kind, isEmail ? `Email sent: ${action.payload.subject}` : 'Saved in HubSpot');
            if (isEmail) await tx.lead.updateMany({ where: { id: action.leadId, stage: 'new' }, data: { stage: 'contacted' } });
            else await tx.lead.updateMany({ where: { id: action.leadId }, data: { hubspotId: extra.externalId } });
          }
          await audit(tx, { ...tenant, actorType: 'system', actorId: 'worker', action: `${action.kind}.${status}`, ...target, metadata: { outboundId: action.id } });
        });
        notify(job.businessId);
      };
      // Another try found it half-way: the worker stopped while the email was on its way.
      if (isEmail && action.status === 'sending') return settle('unknown', { error: UNKNOWN });
      if (now() - action.createdAt.getTime() > OUTREACH.maxAgeMs) return settle('failed', { error: 'This waited for more than a day, so it was not sent. Ask for approval again.' });
      if (action.ticketId && action.ticket.email !== action.payload.to) return settle('failed', { error: 'The address of this customer was changed after the approval, so nothing was sent.' });
      if (action.kind === 'email' && (action.lead.doNotContact || action.lead.email !== action.payload.to)) return settle('failed', { error: 'This lead was changed after the approval, so nothing was sent.' });
      if (action.status === 'waiting') {
        const { count } = await db((tx) => tx.outboundAction.updateMany({ where: { id: action.id, status: 'waiting' }, data: { status: 'sending' } }));
        if (!count) return undefined;
      }
      try {
        const externalId = await deliver(action, tenant);
        await settle('done', { externalId });
      } catch (err) {
        const known = err instanceof ServiceError || err instanceof AppError;
        logger?.error({ outboundId: action.id, err: known ? err.message : err.name }, 'could not carry out an approved action');
        if (err.auth) await db((tx) => markBroken(tx, tenant, isEmail ? 'google' : 'hubspot', err.message));
        if (err.retry && !lastTry) { await settle('waiting'); throw err; }
        const unclear = isEmail && (err.uncertain || !known);
        await settle(unclear ? 'unknown' : 'failed', { error: unclear ? UNKNOWN : known ? err.message : 'Something went wrong' });
      }
      return undefined;
    },
  };
}
