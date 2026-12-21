import { checkApiUrl } from './session.js';

/**
 * Client for the NEXORA API. The connector has no database access: every call goes through the
 * API, so the user's role, tenant isolation, rate limits and audit log apply as in the web app.
 * @param {{ getSession: () => ({ apiUrl: string, token: string } | null), fetch?: typeof fetch }} deps
 */
export function createApi({ getSession, fetch = globalThis.fetch }) {
  async function request(path, { method = 'GET', body, fileName } = {}) {
    const session = getSession(); // read on every call, so a new login needs no restart
    if (!session?.token) throw new Error('Not signed in to NEXORA. Ask the user to run "npm run mcp:login" in the project folder.');
    let res;
    try {
      res = await fetch(`${checkApiUrl(session.apiUrl)}/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${session.token}`, 'X-Requested-With': 'nexora', ...(fileName ? { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(fileName) } : { 'Content-Type': 'application/json' }) },
        body: body === undefined || fileName ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(fileName ? 90_000 : 20_000),
        redirect: 'error',
      });
    } catch {
      throw new Error('NEXORA is not reachable. Docker Desktop and the API must be running ("npm run dev:infra", then "npm run dev:api").');
    }
    const json = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('The NEXORA sign-in has expired. Ask the user to run "npm run mcp:login" again.');
    if (!res.ok) throw new Error(json?.error?.message ?? `NEXORA returned HTTP ${res.status}`);
    return json?.data;
  }

  const upload = (path, fileName, body) => request(path, { method: 'POST', body, fileName });

  /** Every business the user can open, with its workspace and the user's role there. */
  async function listBusinesses() {
    const { memberships } = await request('/auth/me');
    const lists = await Promise.all(memberships.map(async ({ role, workspace }) => {
      const rows = await request(`/workspaces/${workspace.id}/businesses?limit=100`);
      return rows.map((b) => ({ id: b.id, name: b.name, industry: b.industry, description: b.description, workspace: workspace.name, workspaceId: workspace.id, yourRole: b.access?.role ?? role }));
    }));
    return lists.flat();
  }

  async function businessPath(businessId) {
    const b = (await listBusinesses()).find((x) => x.id === businessId);
    if (!b) throw new Error('Business not found. Use list_businesses to get valid ids.');
    return `/workspaces/${b.workspaceId}/businesses/${b.id}`;
  }

  return { request, upload, listBusinesses, businessPath };
}
