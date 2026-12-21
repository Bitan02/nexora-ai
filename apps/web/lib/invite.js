// An invitation link looks like /invite#<token>. The part behind # is never sent to a server on its own, so the token
// stays out of logs. It is kept for this tab only, because joining may go through sign-in or a new account first.
const KEY = 'nexora-invite';

export const inviteLink = (token) => `${window.location.origin}/invite#${token}`;
export function readInvite() { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } }
export function keepInvite(invite) { try { sessionStorage.setItem(KEY, JSON.stringify(invite)); } catch { /* storage is off: the link can be opened again */ } }
export function dropInvite() { try { sessionStorage.removeItem(KEY); } catch { /* see above */ } }
