import { ServiceError, callService } from './http.js';

/**
 * Instagram through a sign-in at Facebook. Only this way takes a video straight from this PC (rupload.facebook.com);
 * the sign-in at Instagram itself needs the video at a public web address.
 */
const VERSION = 'v27.0';
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'];
const AGAIN = 'Facebook no longer accepts this connection. Connect Instagram again under Integrations.';
const MAX_CHECKS = 7;

/** The app registration at Meta that every business uses to ask for access. */
export function metaFromEnv(env = process.env) {
  const appId = env.META_APP_ID?.trim(); const appSecret = env.META_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
}

/** Meta's numbers in our words. */
function explain(_, body) {
  const e = body?.error;
  if (!e || typeof e !== 'object') return {};
  const { code, error_subcode: sub } = e;
  if (code === 190) return { message: AGAIN, auth: true };
  if (sub === 2207042) return { message: 'Instagram takes no more posts from this account today. Try again tomorrow.' };
  if (sub === 2207051) return { message: 'Instagram held this back because it looked like spam. Wait a day before you try again.' };
  if (sub === 2207050) return { message: 'Instagram has restricted this account. Open the Instagram app to see why.' };
  if ([4, 17, 32, 613].includes(code)) return { message: 'Instagram asks to slow down. Try again in an hour.' };
  if (code === 10 || (code >= 200 && code < 300)) return { message: 'Facebook did not allow this. Connect Instagram again under Integrations and allow everything that is asked.' };
  return { transient: e.is_transient === true };
}

const query = (o) => new URLSearchParams(o).toString();

/** The sign-in. @param {{ appId: string, appSecret: string }} app */
export function createInstagramLogin(app, { fetch } = {}) {
  const get = (path, o = {}) => callService(`${GRAPH}${path}`, { name: 'Facebook', fetch, explain, ...o });
  const token = (params) => get(`/oauth/access_token?${query({ client_id: app.appId, client_secret: app.appSecret, ...params })}`);
  return {
    authUrl: ({ redirectUri, state }) => `https://www.facebook.com/${VERSION}/dialog/oauth?${query({ client_id: app.appId, redirect_uri: redirectUri, state, response_type: 'code', scope: SCOPES.join(',') })}`,
    /** Trade the one-time code for lasting access. @returns every Instagram account that was allowed, each with its own key */
    async connect({ code, redirectUri }) {
      const short = await token({ redirect_uri: redirectUri, code });
      const { access_token: person } = await token({ grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
      if (!person) throw new ServiceError('Facebook gave no lasting access. Try again.');
      const given = (await get('/me/permissions', { token: person })).data?.filter((p) => p.status === 'granted').map((p) => p.permission) ?? [];
      if (SCOPES.some((s) => !given.includes(s))) throw new ServiceError('Not every permission was given', { code: 'missing_scope' });
      // The key of a Page reaches only that Page and its Instagram account. The key of the person is not kept.
      const pages = (await get(`/me/accounts?${query({ fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100' })}`, { token: person })).data ?? [];
      const accounts = pages.filter((p) => p.access_token && /^\d+$/.test(p.instagram_business_account?.id) && p.instagram_business_account.username)
        .map((p) => ({ id: p.instagram_business_account.id, username: p.instagram_business_account.username, page: String(p.name), token: p.access_token }));
      if (!accounts.length) throw new ServiceError('No Instagram account is linked to these Facebook Pages', { code: 'no_account' });
      return { accounts, scopes: SCOPES };
    },
  };
}

/** Posting for one connected account. @param {{ token: string, wait?: (ms: number) => Promise<any> }} o */
export function createInstagram({ token, fetch, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const call = (path, o = {}) => callService(`${GRAPH}${path}`, { name: 'Instagram', fetch, token, explain, ...o });
  const state = async (containerId) => (await call(`/${containerId}?fields=status_code`)).status_code;
  return {
    state,
    /** Uploads the video and waits until Instagram has prepared it. Nobody can see it yet, and it disappears after a day. */
    async prepare({ accountId, caption, aiLabel, content }) {
      const { id } = await call(`/${accountId}/media`, { method: 'POST', json: { media_type: 'REELS', upload_type: 'resumable', caption, ...(aiLabel ? { is_ai_generated: true } : {}) } });
      if (!/^\d+$/.test(id)) throw new ServiceError('Instagram gave an unexpected answer');
      // Built here instead of taken from the answer, so that the key only ever goes to this address.
      const sent = await callService(`https://rupload.facebook.com/ig-api-upload/${VERSION}/${id}`, { name: 'Instagram', fetch, explain, method: 'POST', body: content, timeoutMs: 600_000,
        headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(content.length) } });
      if (sent?.success !== true) throw new ServiceError('Instagram did not take the video');
      for (let i = 0; i < MAX_CHECKS; i += 1) {
        await wait(i < 3 ? 15_000 : 60_000);
        const s = await state(id);
        if (s === 'FINISHED') return id;
        if (s !== 'IN_PROGRESS') throw new ServiceError('Instagram could not use this video. It needs to be an MP4 with H.264 and AAC sound, between 3 seconds and 15 minutes long.');
      }
      throw new ServiceError('Instagram took too long to prepare the video, so nothing was posted. Try again later.');
    },
    /** Makes it public. Not repeatable: an unclear answer is looked up with state() instead. */
    async publish({ accountId, containerId }) {
      const { id } = await call(`/${accountId}/media_publish`, { method: 'POST', json: { creation_id: containerId }, repeatable: false }) ?? {};
      if (!id) throw new ServiceError('Instagram gave an unexpected answer', { uncertain: true });
      return String(id);
    },
    async link(mediaId) {
      const { permalink } = await call(`/${mediaId}?fields=permalink`);
      return /^https:\/\/www\.instagram\.com\//.test(permalink) ? permalink : null;
    },
  };
}
