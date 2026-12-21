import { ServiceError, callService } from './http.js';

const SEND = 'https://www.googleapis.com/auth/gmail.send';
const SCOPES = ['openid', 'email', SEND];
const AGAIN = 'Google no longer accepts this connection. Connect Gmail again under Integrations.';

/** The app registration at Google that every business uses to ask for access. */
export function googleFromEnv(env = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim(); const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : (s.match(/.{1,15}/gsu) ?? []).map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n '));
/** A plain text email. Line breaks in an address or subject could add hidden recipients, so they are refused. */
export function buildEmail({ from, to, subject, body }) {
  // eslint-disable-next-line no-control-regex
  for (const v of [from, to, subject]) if (/[\u0000-\u001f\u007f]/.test(v)) throw new ServiceError('The address or subject contains characters that are not allowed');
  if (/[\s,;<>"]/.test(from + to)) throw new ServiceError('This is not one plain email address');
  const text = Buffer.from(body.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  return [`From: ${from}`, `To: ${to}`, `Subject: ${word(subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', text].join('\r\n');
}

/** @param {{ clientId: string, clientSecret: string }} app */
export function createGoogle(app, { fetch } = {}) {
  const token = (form) => callService('https://oauth2.googleapis.com/token', { name: 'Google', fetch, method: 'POST', form: { client_id: app.clientId, client_secret: app.clientSecret, ...form } });
  return {
    authUrl({ redirectUri, state }) {
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state });
      return u.href;
    },
    /** Trade the one-time code for lasting access. */
    async connect({ code, redirectUri }) {
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      const scopes = String(t.scope ?? '').split(' ');
      if (!scopes.includes(SEND)) throw new ServiceError('Permission to send emails was not given', { code: 'missing_scope' });
      if (!t.refresh_token) throw new ServiceError('Google gave no lasting access. Try again.');
      // Received directly from Google over an encrypted connection, so its signature needs no extra check.
      const who = JSON.parse(Buffer.from(String(t.id_token).split('.')[1] ?? '', 'base64url').toString() || '{}');
      if (who.aud !== app.clientId || !who.email || who.email_verified !== true) throw new ServiceError('Google did not say which account this is');
      return { account: who.email.toLowerCase(), scopes, secret: { refreshToken: t.refresh_token } };
    },
    async accessToken({ refreshToken }) {
      try { return (await token({ grant_type: 'refresh_token', refresh_token: refreshToken })).access_token; } catch (err) {
        if (err.code === 'invalid_grant') throw new ServiceError(AGAIN, { auth: true });
        throw err;
      }
    },
    /** Not repeatable: Gmail can't tell that an email was already sent, so an unclear answer is never tried again. */
    async send(accessToken, email) {
      const m = await callService('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        name: 'Gmail', fetch, method: 'POST', token: accessToken, repeatable: false, json: { raw: Buffer.from(buildEmail(email)).toString('base64url') },
        reasons: { 400: 'Gmail refused this email', 401: AGAIN, 403: 'Gmail does not allow sending. Check that the Gmail API is turned on, or whether your daily limit is reached.' } });
      return String(m?.id ?? '');
    },
    revoke: ({ refreshToken }) => callService('https://oauth2.googleapis.com/revoke', { name: 'Google', fetch, method: 'POST', form: { token: refreshToken } }),
  };
}
