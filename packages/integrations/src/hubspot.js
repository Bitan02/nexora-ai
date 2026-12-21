import { ServiceError, callService } from './http.js';

const BASE = 'https://api.hubapi.com';
const FIELDS = ['email', 'firstname', 'lastname', 'company', 'phone'];
const reasons = {
  401: 'HubSpot refused the key. It may be wrong or expired.',
  403: 'The HubSpot key may not do this. It needs the scopes crm.objects.contacts.read and crm.objects.contacts.write.',
};

export function createHubSpot({ token }, { fetch } = {}) {
  const call = (path, o = {}) => callService(`${BASE}${path}`, { name: 'HubSpot', fetch, token, reasons, ...o });
  const page = (limit, after) => call(`/crm/v3/objects/contacts?${new URLSearchParams({ limit: String(limit), properties: FIELDS.join(','), ...(after ? { after } : {}) })}`);
  const orNull = (p, status) => p.catch((err) => { if (err.status === status) return null; throw err; });
  return {
    /** Proves that the key works for contacts and finds out which account it belongs to. */
    async check() {
      await page(1);
      const info = await orNull(call('/account-info/v3/details'), 403);
      return { account: info?.portalId ? `Account ${info.portalId}` : 'HubSpot account' };
    },
    async contacts(max) {
      const found = []; let after;
      do {
        const r = await page(100, after);
        for (const c of r.results) found.push({ hubspotId: String(c.id), ...Object.fromEntries(FIELDS.map((f) => [f, c.properties?.[f] ?? ''])) });
        after = r.paging?.next?.after;
      } while (after && found.length < max);
      return { contacts: found.slice(0, max), more: Boolean(after) || found.length > max };
    },
    /** Safe to repeat: the email address decides whether a contact is updated or added. */
    async save({ email, ...rest }) {
      const properties = Object.fromEntries(Object.entries(rest).filter(([, v]) => v)); // never empties a field in HubSpot
      const update = () => call(`/crm/v3/objects/contacts/${encodeURIComponent(email)}?idProperty=email`, { method: 'PATCH', json: { properties } });
      const saved = await orNull(update(), 404) ?? await orNull(call('/crm/v3/objects/contacts', { method: 'POST', json: { properties: { ...properties, email } } }), 409) ?? await update();
      if (!saved?.id) throw new ServiceError('HubSpot gave an unexpected answer');
      return String(saved.id);
    },
  };
}
