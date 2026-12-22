import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { withTenant } from '@nexora/database';
import { createSender } from '@nexora/crm';
import { TOOLS } from '@nexora/agents';
import { appDb, ownerDb, redis, resetDb, closeAll, registerUser, createBusiness, services, vault, google } from './helpers.js';

let alice, bob, mallory, biz, root, tenant;
const SIGNATURE = 'Alice, 1 Main Street, Austin. Reply "stop" and I will not write again.';
const audit = (tx, e) => tx.auditLog.createMany({ data: [e] });
const level = (n) => ownerDb.businessProfile.updateMany({ where: { businessId: biz.id }, data: { autonomyLevel: n } });
const idToken = (email) => `a.${Buffer.from(JSON.stringify({ aud: google.clientId, email, email_verified: true })).toString('base64url')}.c`;

/** Behaves like Google; `send` decides what happens to an email. */
function fakeGoogle({ email = 'alice@gmail.test', send = () => Response.json({ id: 'm1' }), token } = {}) {
  const sent = [];
  services.fetch = async (url, o) => {
    if (url.endsWith('/token')) {
      const form = Object.fromEntries(o.body);
      if (token) return token(form);
      return Response.json(form.grant_type === 'refresh_token' ? { access_token: 'access-1' }
        : { access_token: 'access-0', refresh_token: 'refresh-secret', scope: 'openid email https://www.googleapis.com/auth/gmail.send', id_token: idToken(email) });
    }
    if (url.endsWith('/revoke')) return Response.json({});
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(o.headers.Authorization).toBe('Bearer access-1');
    sent.push(Buffer.from(JSON.parse(o.body).raw, 'base64url').toString());
    return send();
  };
  return sent;
}
const start = async (who = alice) => new URL((await who.http.post(`${root}/integrations/google/start`).expect(200)).body.data.url).searchParams.get('state');
const comeBack = (state, who = alice, q = '&code=c1') => who.http.get(`/oauth/google/callback?state=${state}${q}`);
async function connectGmail(email) {
  const sent = fakeGoogle({ email });
  await comeBack(await start()).expect(303);
  await alice.http.put(`${root}/integrations/google/settings`).send({ signature: SIGNATURE }).expect(200);
  return sent;
}
const lead = async (over = {}) => (await alice.http.post(`${root}/sales/leads`).send({ name: 'Ann Lee', company: 'Acme', email: `ann${Math.random()}@b.test`, ...over }).expect(201)).body.data;
const email = async (over = {}) => (await alice.http.post(`${root}/content`).send({ channel: 'email', title: 'Hello {{first_name}}', body: 'A video for {{company}}?', ...over }).expect(201)).body.data;
const ask = (item, leads) => alice.http.post(`${root}/sales/emails`).send({ contentId: item.id, version: item.version, leadIds: leads.map((l) => l.id) });
const decide = async (approvalId, who = alice) => {
  const a = (await alice.http.get(`${root}/approvals`)).body.data.find((x) => x.id === approvalId);
  return who.http.post(`${root}/approvals/${a.id}/decision`).send({ decision: 'approve', payloadHash: a.payloadHash });
};
/** The real sender with the jobs from the database. */
const work = async (o, deps = {}) => {
  const jobs = await ownerDb.jobOutbox.findMany({ where: { kind: 'outbound.send' }, orderBy: { id: 'asc' } });
  const sender = createSender({ prisma: appDb, vault, google, fetch: services.fetch, audit, ...deps });
  for (const j of jobs) await sender.run(j, o);
  return jobs.length;
};
const outbound = async (l) => (await alice.http.get(`${root}/sales/leads/${l.id}`)).body.data.outbound;

beforeAll(async () => {
  await resetDb();
  alice = await registerUser(); bob = await registerUser(); mallory = await registerUser();
  await alice.http.post(`/workspaces/${alice.workspaceId}/members`).send({ email: bob.email, role: 'member' }).expect(201);
});
beforeEach(async () => {
  biz = await createBusiness(alice.http, alice.workspaceId, { description: 'Listing videos for $385' });
  root = `/workspaces/${alice.workspaceId}/businesses/${biz.id}`;
  tenant = { workspaceId: alice.workspaceId, businessId: biz.id };
});
afterEach(async () => { services.fetch = null; await ownerDb.jobOutbox.deleteMany(); });
afterAll(closeAll);

describe('connections', () => {
  it('connects Gmail, keeps the key encrypted and never shows it', async () => {
    fakeGoogle();
    const back = await comeBack(await start()).expect(303);
    expect(back.headers.location).toMatch(new RegExp(`/b/${biz.id}/integrations\\?google=connected$`));
    const res = await alice.http.get(`${root}/integrations`).expect(200);
    expect(res.body.data.services.find((s) => s.key === 'google')).toMatchObject({ configured: true, connection: { status: 'connected', account: 'alice@gmail.test' } });
    const row = await ownerDb.integrationCredential.findFirst({ where: { businessId: biz.id } });
    for (const text of [row.sealed, JSON.stringify(res.body), JSON.stringify(await ownerDb.auditLog.findMany({ where: { businessId: biz.id } }))]) expect(text).not.toMatch(/refresh-secret|access-/);
    expect(vault.open(row.sealed, `${tenant.workspaceId}:${biz.id}:google`)).toEqual({ refreshToken: 'refresh-secret' });
    expect((await alice.http.delete(`${root}/integrations/google`).expect(200)).body.data.revoked).toBe(true);
    expect(await ownerDb.integrationCredential.count({ where: { businessId: biz.id } })).toBe(0);
  });

  it('accepts the return from Google only once, only from the person who started it', async () => {
    fakeGoogle();
    const state = await start();
    expect((await comeBack(state, mallory).expect(303)).headers.location).not.toContain('integrations');
    expect((await comeBack(state).expect(303)).headers.location).not.toContain('integrations'); // already used up
    expect((await comeBack('made-up')).headers.location).not.toContain('integrations');
    expect((await comeBack(await start(), alice, '&error=access_denied')).headers.location).toContain('google=cancelled');
    expect(await ownerDb.integration.count({ where: { businessId: biz.id } })).toBe(0);
    expect(await redis.keys('oauth:*')).toEqual([]);
  });

  it('checks the role again on return, and only admins may connect', async () => {
    fakeGoogle();
    await bob.http.post(`${root}/integrations/google/start`).expect(403);
    await bob.http.post(`${root}/integrations/hubspot`).send({ token: 'pat-na1-something' }).expect(403);
    await ownerDb.workspaceMember.updateMany({ where: { userId: bob.user.id, workspaceId: alice.workspaceId }, data: { role: 'admin' } });
    const state = await start(bob);
    await ownerDb.workspaceMember.updateMany({ where: { userId: bob.user.id, workspaceId: alice.workspaceId }, data: { role: 'member' } });
    expect((await comeBack(state, bob)).headers.location).toContain('google=failed');
    expect(await ownerDb.integration.count({ where: { businessId: biz.id } })).toBe(0);
  });

  it('stores a HubSpot or GitHub key only after it worked', async () => {
    services.fetch = async () => Response.json({}, { status: 401 });
    expect((await alice.http.post(`${root}/integrations/hubspot`).send({ token: 'pat-na1-wrong' }).expect(409)).body.error.message).toMatch(/refused the key/);
    services.fetch = async (url) => Response.json(url.includes('account-info') ? { portalId: 42 } : { results: [] });
    await alice.http.post(`${root}/integrations/hubspot`).send({ token: 'pat-na1-right' }).expect(201);
    services.fetch = async (url) => Response.json({ permissions: { push: url.endsWith('/o/site') } });
    expect((await alice.http.post(`${root}/integrations/github`).send({ token: 'github-token-1', repos: ['o/site', 'o/read'] }).expect(409)).body.error.message).toMatch(/may only read o\/read/);
    await alice.http.post(`${root}/integrations/github`).send({ token: 'github-token-1', repos: ['../x'] }).expect(400);
    await alice.http.post(`${root}/integrations/github`).send({ token: 'github-token-1', repos: ['o/site'] }).expect(201);
    const list = (await alice.http.get(`${root}/integrations`)).body.data.services;
    expect(list.map((s) => s.connection?.account)).toEqual([undefined, undefined, 'Account 42', 'o']);
  });

  it('a key copied to another business can not be opened there', async () => {
    await connectGmail();
    const { sealed } = await ownerDb.integrationCredential.findFirst({ where: { businessId: biz.id } });
    expect(() => vault.open(sealed, `${tenant.workspaceId}:other:google`)).toThrow(/Connect this service again/);
  });
});

describe('leads', () => {
  it('can be added, found, changed and deleted, with a history', async () => {
    const l = await lead({ email: 'Ann@B.test', value: 1500 });
    expect(l).toMatchObject({ email: 'ann@b.test', value: 1500 });
    await alice.http.post(`${root}/sales/leads`).send({ name: 'Other', email: 'ann@b.test' }).expect(409);
    await alice.http.patch(`${root}/sales/leads/${l.id}`).send({ stage: 'qualified' }).expect(200);
    await alice.http.post(`${root}/sales/leads/${l.id}/notes`).send({ text: 'Called' }).expect(201);
    expect((await alice.http.get(`${root}/sales/leads/${l.id}`)).body.data).toMatchObject({ value: 1500, activities: [{ text: 'Called' }, { text: 'new → qualified' }] });
    expect((await alice.http.get(`${root}/sales/leads?q=ACME&stage=qualified`)).body.data).toHaveLength(1);
    expect((await alice.http.get(`${root}/sales/pipeline`)).body.data).toMatchObject({ total: 1, withEmailAndAllowed: 1 });
    await bob.http.delete(`${root}/sales/leads/${l.id}`).expect(403);
    await alice.http.delete(`${root}/sales/leads/${l.id}`).expect(204);
    expect(await ownerDb.leadActivity.count({ where: { leadId: l.id } })).toBe(0);
    expect(JSON.stringify(await ownerDb.auditLog.findMany({ where: { businessId: biz.id } }))).not.toMatch(/ann@b|Ann Lee/);
  });

  it('imports a CSV and says what was left out', async () => {
    await lead({ email: 'old@b.test' });
    const csv = 'name,email\nNew,new@b.test\nOld,OLD@b.test\nTwice,new@b.test\nBad,not-an-address\nNo Mail,';
    const { data } = (await alice.http.post(`${root}/sales/leads/import`).send({ csv }).expect(201)).body;
    expect(data).toMatchObject({ added: 2, skippedCount: 3, skipped: [{ row: 3, reason: 'Already there' }, { row: 4 }, { row: 5, reason: 'Check: email' }] });
  });

  it('are invisible to other businesses and other people', async () => {
    const l = await lead();
    const other = await createBusiness(alice.http, alice.workspaceId);
    await alice.http.get(`/workspaces/${alice.workspaceId}/businesses/${other.id}/sales/leads/${l.id}`).expect(404);
    await mallory.http.get(`${root}/sales/leads`).expect(404);
    const elsewhere = { workspaceId: mallory.workspaceId, businessId: other.id };
    for (const model of ['lead', 'integration', 'integrationCredential', 'campaign', 'contentItem', 'outboundAction', 'leadActivity']) expect(await withTenant(elsewhere, (tx) => tx[model].count(), { prisma: appDb })).toBe(0);
    await expect(withTenant(elsewhere, (tx) => tx.lead.createMany({ data: [{ ...tenant, name: 'x' }] }), { prisma: appDb })).rejects.toThrow();
  });
});

describe('emails only after approval', () => {
  it('sends exactly the approved emails once, each filled in for its lead', async () => {
    const sent = await connectGmail();
    const [a, b] = [await lead({ email: 'ann@b.test' }), await lead({ name: 'Ben Ray', company: 'Bolt', email: 'ben@b.test' })];
    const item = await email();
    expect((await ask(item, [a]).expect(409)).body.error.message).toMatch(/autonomy level 3/);
    await level(3);
    const preview = (await alice.http.post(`${root}/sales/emails/preview`).send({ contentId: item.id, leadIds: [a.id, b.id] }).expect(200)).body.data;
    expect(preview.messages[1]).toMatchObject({ to: 'ben@b.test', subject: 'Hello Ben', body: `A video for Bolt?\n\n-- \n${SIGNATURE}` });
    const { approvalId } = (await ask(item, [a, b]).expect(201)).body.data;
    await ask(item, [a, b]).expect(409); // already waiting
    expect(await work()).toBe(0);
    expect(sent).toEqual([]);
    await decide(approvalId, bob).then((r) => expect(r.status).toBe(403));
    // A change after the request must not slip in.
    await alice.http.patch(`${root}/content/${item.id}`).send({ version: 1, body: 'Something else' }).expect(200);
    await decide(approvalId).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(200));
    expect(await work()).toBe(2);
    await work(); // delivered a second time by the queue
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('To: ann@b.test');
    expect(Buffer.from(sent[0].split('\r\n\r\n')[1], 'base64').toString()).toContain('A video for Acme?');
    expect((await alice.http.get(`${root}/sales/leads/${a.id}`)).body.data).toMatchObject({ stage: 'contacted', outbound: [{ status: 'done' }], activities: [{ kind: 'email', text: 'Email sent: Hello Ann' }] });
  });

  it('never repeats an email when it is unclear whether it was sent', async () => {
    await connectGmail(); await level(3);
    const l = await lead();
    await decide((await ask(await email(), [l]).expect(201)).body.data.approvalId);
    const sent = fakeGoogle({ send: () => { throw new TypeError('connection lost'); } });
    await work({ lastTry: false });
    await work();
    expect(sent).toHaveLength(1);
    expect(await outbound(l)).toMatchObject([{ status: 'unknown', error: expect.stringContaining('"Sent" folder') }]);

    // The worker died in the middle of sending.
    const m = await lead();
    await decide((await ask(await email({ title: 'Second' }), [m]).expect(201)).body.data.approvalId);
    await ownerDb.outboundAction.updateMany({ where: { leadId: m.id }, data: { status: 'sending' } });
    const again = fakeGoogle();
    await work();
    expect(again).toEqual([]);
    expect(await outbound(m)).toMatchObject([{ status: 'unknown' }]);
  });

  it('tries again when Gmail was busy, and stops when the permission ended', async () => {
    await connectGmail(); await level(3);
    const l = await lead();
    await decide((await ask(await email(), [l]).expect(201)).body.data.approvalId);
    fakeGoogle({ send: () => Response.json({}, { status: 429 }) });
    await expect(work({ lastTry: false })).rejects.toThrow(/slow down/);
    expect(await outbound(l)).toMatchObject([{ status: 'waiting' }]);
    fakeGoogle({ token: () => Response.json({ error: 'invalid_grant' }, { status: 400 }) });
    await work();
    expect(await outbound(l)).toMatchObject([{ status: 'failed', error: expect.stringContaining('Connect Gmail again') }]);
    expect((await alice.http.get(`${root}/integrations`)).body.data.services[0].connection.status).toBe('problem');
    await ask(await email(), [l]).expect(409);
  });

  it('respects "do not contact", changed addresses, a changed account and old approvals up to the last moment', async () => {
    await connectGmail(); await level(3);
    const item = await email();
    const no = await lead({ doNotContact: true });
    expect((await ask(item, [no]).expect(409)).body.error.message).toMatch(/must not be contacted/);
    await ask(item, [await lead({ email: '' })]).expect(409);

    const l = await lead();
    const { approvalId } = (await ask(item, [l]).expect(201)).body.data;
    await alice.http.patch(`${root}/sales/leads/${l.id}`).send({ doNotContact: true });
    expect((await decide(approvalId)).status).toBe(409);
    await alice.http.patch(`${root}/sales/leads/${l.id}`).send({ doNotContact: false });
    await decide(approvalId).then((r) => expect(r.status).toBe(200));
    await alice.http.patch(`${root}/sales/leads/${l.id}`).send({ doNotContact: true });
    const sent = fakeGoogle();
    await work();
    expect(await outbound(l)).toMatchObject([{ status: 'failed' }]);

    const m = await lead();
    await decide((await ask(item, [m]).expect(201)).body.data.approvalId);
    await work({}, { now: () => Date.now() + 25 * 3600 * 1000 });
    expect(await outbound(m)).toMatchObject([{ status: 'failed', error: expect.stringContaining('more than a day') }]);

    const n = await lead();
    const waiting = (await ask(item, [n]).expect(201)).body.data.approvalId;
    await connectGmail('someone@gmail.test');
    expect((await decide(waiting)).body.error.message).toMatch(/different address/);
    expect(sent).toEqual([]);
  });

  it('limits emails per day', async () => {
    await connectGmail(); await level(3);
    const l = await lead();
    await ownerDb.outboundAction.createMany({ data: Array.from({ length: 40 }, () => ({ ...tenant, leadId: l.id, kind: 'email', payload: {}, status: 'done' })) });
    expect((await ask(await email(), [l]).expect(409)).body.error.message).toMatch(/At most 40 emails/);
  });

  it('what was approved can not be changed in the database', async () => {
    const l = await lead();
    await ownerDb.outboundAction.create({ data: { ...tenant, leadId: l.id, kind: 'email', payload: {} } });
    await expect(withTenant(tenant, (tx) => tx.$executeRaw`UPDATE outbound_actions SET payload = '{"to":"x"}'`, { prisma: appDb })).rejects.toThrow(/permission denied/);
  });
});

describe('HubSpot', () => {
  const connect = async () => {
    services.fetch = async (url) => Response.json(url.includes('account-info') ? { portalId: 42 } : { results: [] });
    await alice.http.post(`${root}/integrations/hubspot`).send({ token: 'pat-na1-right' }).expect(201);
  };
  it('imports contacts, and saves approved leads', async () => {
    await alice.http.post(`${root}/sales/leads/import-hubspot`).expect(409);
    await connect(); await level(3);
    services.fetch = async () => Response.json({ results: [{ id: '1', properties: { email: 'x@y.test', firstname: 'Xi', lastname: 'Yu' } }, { id: '2', properties: { email: null, firstname: 'No', lastname: 'Mail' } }, { id: '3', properties: {} }] });
    expect((await alice.http.post(`${root}/sales/leads/import-hubspot`).expect(201)).body.data).toMatchObject({ added: 2, skippedCount: 1, more: false });
    expect((await alice.http.post(`${root}/sales/leads/import-hubspot`).expect(201)).body.data.added).toBe(0);

    const l = await lead({ email: 'new@y.test', phone: '123' });
    const { approvalId } = (await alice.http.post(`${root}/sales/hubspot`).send({ leadIds: [l.id] }).expect(201)).body.data;
    const calls = [];
    services.fetch = async (url, o) => { calls.push([o.method, JSON.parse(o.body).properties]); return Response.json({ id: '77' }, { status: o.method === 'PATCH' ? 404 : 201 }); };
    expect(await work()).toBe(0);
    await decide(approvalId).then((r) => expect(r.status).toBe(200));
    await work();
    expect(calls.at(-1)).toEqual(['POST', { firstname: 'Ann', lastname: 'Lee', company: 'Acme', phone: '123', email: 'new@y.test' }]);
    expect((await alice.http.get(`${root}/sales/leads/${l.id}`)).body.data).toMatchObject({ hubspotId: '77', stage: 'new' });
  });
});

describe('campaigns', () => {
  const run = (tool, args, instruction = '') => withTenant(tenant, (tx) => TOOLS[tool].execute(tx, { ...tenant, instruction }, TOOLS[tool].args.parse(args)), { prisma: appDb });
  const text = { channel: 'linkedin', title: 'Post', body: 'Videos for $385. Loved by 412 brokers. Until 24 May.' };

  it('agents save drafts, and invented claims must be settled first', async () => {
    const { campaignId } = await run('campaign.create', { name: 'Spring', items: [{ ...text, plannedFor: '2027-03-01' }] }, 'Offer ends 24 May');
    const c = (await alice.http.get(`${root}/campaigns/${campaignId}`).expect(200)).body.data;
    expect(c).toMatchObject({ origin: 'ai', status: 'draft', content: [{ unverified: ['412'], plannedFor: '2027-03-01T00:00:00.000Z' }] });
    const [item] = c.content;
    const patch = (body) => alice.http.patch(`${root}/content/${item.id}`).send(body);
    expect((await patch({ version: 1, status: 'ready' }).expect(409)).body.error.message).toMatch(/marked claims: 412/);
    await patch({ version: 1, body: 'Loved by 412 brokers since 1999' }).expect(200); // 1999 was typed by a person
    await patch({ version: 1, body: 'old' }).expect(409);
    expect((await alice.http.post(`${root}/content/${item.id}/confirm-claims`).send({ version: 2 }).expect(200)).body.data.unverified).toEqual([]);
    await patch({ version: 3, status: 'ready' }).expect(200);
    expect((await patch({ version: 4, body: 'Now 500 brokers', source: 'claude' }).expect(409)).body.error.message).toMatch(/500/);
  });

  it('an email with invented claims can not be sent', async () => {
    await connectGmail(); await level(3);
    const { contentId } = await run('email.draft', { subject: 'Hi {{first_name}}', body: 'We made 900 videos' });
    expect((await ask({ id: contentId, version: 1 }, [await lead()]).expect(409)).body.error.message).toMatch(/900/);
  });

  it('agents see only numbers about leads', async () => {
    await lead({ value: 100 });
    const seen = JSON.stringify(await run('pipeline.read', {}));
    expect(seen).toContain('"expectedValue":100');
    expect(seen).not.toMatch(/Ann|Acme|@/);
  });

  it('follow roles', async () => {
    const c = (await bob.http.post(`${root}/campaigns`).send({ name: 'Mine' }).expect(201)).body.data;
    await bob.http.delete(`${root}/campaigns/${c.id}`).expect(403);
    await alice.http.delete(`${root}/campaigns/${c.id}`).expect(204);
    await mallory.http.get(`${root}/campaigns`).expect(404);
  });
});
