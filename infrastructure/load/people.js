// Load test: people who click through NEXORA, on the production stack of this PC. Never against a live site.
// docs/RUNBOOK.md says how to run it. Needs an account whose address and password are in LOAD_EMAIL and LOAD_PASSWORD.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'https://localhost';
const API = `${BASE}/api/v1`;
const PEOPLE = Number(__ENV.PEOPLE || 25);
const HEADERS = { 'X-Requested-With': 'nexora', 'Content-Type': 'application/json' };

export const options = {
  insecureSkipTLSVerify: true, // the certificate of the local test is self-made
  stages: [{ duration: '10s', target: PEOPLE }, { duration: '35s', target: PEOPLE }, { duration: '5s', target: 0 }],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:api}': ['p(95)<500'],
    'http_req_duration{kind:page}': ['p(95)<800'],
  },
};

const json = (r, what) => { if (r.status >= 300) fail(`${what}: ${r.status} ${String(r.body).slice(0, 200)}`); return r.json('data'); };

/** Gives the pages something to count: a business with 1,000 leads and 30 tickets. */
export function setup() {
  const { token } = json(http.post(`${API}/auth/login`, JSON.stringify({ email: __ENV.LOAD_EMAIL, password: __ENV.LOAD_PASSWORD }), { headers: HEADERS }), 'login');
  const headers = { ...HEADERS, Authorization: `Bearer ${token}` };
  const post = (path, body) => json(http.post(`${API}${path}`, JSON.stringify(body), { headers }), path);
  const workspaceId = json(http.get(`${API}/auth/me`, { headers }), 'me').memberships[0].workspace.id;
  const business = post(`/workspaces/${workspaceId}/businesses`, { name: `[LOAD TEST] ${Date.now()}`, industry: 'Test' });
  const root = `/workspaces/${workspaceId}/businesses/${business.id}`;
  const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
  for (let part = 0; part < 2; part += 1) post(`${root}/sales/leads/import`, { csv: `name,email,company\n${rows(500, (i) => `Person ${part}-${i},p${part}-${i}@example.test,Company ${i}`)}` });
  for (let i = 0; i < 30; i += 1) post(`${root}/tickets`, { subject: `Question ${i}`, customerName: `Person ${i}`, message: 'When do you open?' });
  return { token, workspaceId, root };
}

export default function ({ token, workspaceId, root }) {
  const headers = { ...HEADERS, Authorization: `Bearer ${token}`, Cookie: `nexora_session=${token}` };
  const look = (page, paths) => {
    const answers = http.batch([
      ['GET', `${BASE}/w/${workspaceId}/b/${root.split('/').pop()}${page}`, null, { headers, tags: { kind: 'page', name: `page ${page || '/'}` } }],
      ...paths.map((p) => ['GET', `${API}${p.startsWith('/workspaces') ? p : root + p}`, null, { headers, tags: { kind: 'api', name: p.replace(/[0-9a-f-]{36}/g, ':id') } }]),
    ]);
    check(answers, { 'everything arrived': (all) => all.every((a) => a.status === 200) });
    sleep(2 + Math.random() * 4);
  };
  look('', [`/workspaces/${workspaceId}/businesses`, `/workspaces/${workspaceId}/notifications`, '/analytics/overview', '/workflows', '/approvals']);
  look('/sales', ['/sales/leads', '/sales/pipeline']);
  look('/analytics', ['/analytics?days=90&tz=UTC']);
  look('/support', ['/tickets']);
  look('/finance', ['/finance/report', '/finance/entries']);
}
