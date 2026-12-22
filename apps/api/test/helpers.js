import request from 'supertest';
import { Redis } from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { getConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createEvents } from '../src/lib/events.js';
import { createVault } from '@nexora/security';
import { providersFromEnv } from '@nexora/llm-gateway';

/** Owner connection, bypasses RLS. Only for test cleanup and direct assertions. */
export const ownerDb = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });
/** Runtime connection as nexora_app, subject to RLS — same role the API uses. */
export const appDb = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

const redisUrl = new URL(process.env.REDIS_URL);
redisUrl.pathname = '/15'; // isolated Redis DB for tests
export const redis = new Redis(redisUrl.toString(), { maxRetriesPerRequest: 1 });

export const config = getConfig({
  ...process.env,
  RATE_LIMIT_AUTH_PER_MIN: '1000',
  RATE_LIMIT_API_PER_MIN: '10000',
});
/** Fixed provider config for tests: only Gemini "configured", and no network access. */
export const llmProviders = providersFromEnv({ GEMINI_API_KEY: 'test-gemini-key-abcdef' }, async () => { throw new Error('network disabled in tests'); });
export const events = createEvents({ redis });
/** Stands in for the local embedding model: texts are close when they share one of these topics. */
const TOPICS = [['price', 'cost', 'charge', '$'], ['refund', 'money back', 'cancel'], ['tone', 'voice', 'style']];
export const fakeEmbedder = {
  model: 'fake', down: false, seen: [],
  async embed(texts) {
    if (this.down) throw new Error('not running');
    this.seen.push(...texts);
    return texts.map((t) => {
      const v = Array(768).fill(0);
      TOPICS.forEach((words, i) => { if (words.some((w) => t.toLowerCase().includes(w))) v[i] = 1; });
      if (!v.includes(1)) v[700] = 1;
      const size = Math.hypot(...v);
      return v.map((x) => x / size);
    });
  },
};
export const vault = createVault(Buffer.alloc(32, 7).toString('base64'));
/** Stands in for services on the internet. A test sets `services.fetch`; without it there is no network. */
export const services = { fetch: null };
export const google = { clientId: 'test-client', clientSecret: 'test-secret' };
export const meta = { appId: 'test-app', appSecret: 'test-meta-secret' };
export const app = createApp({ prisma: appDb, redis, config, llmProviders, events, webSearch: false, embedder: fakeEmbedder, vault, google, meta,
  fetch: async (...a) => { if (!services.fetch) throw new Error('network disabled in tests'); return services.fetch(...a); } });

export async function resetDb() {
  await ownerDb.$executeRawUnsafe(`TRUNCATE TABLE workspace_invitations, business_access, autonomy_rules,
    finance_entries, finance_budgets, ticket_messages, tickets, procedures, outbound_actions, content_items, campaigns, lead_activities, leads, integration_credentials, integrations, project_publications, project_versions, projects, video_posts, video_files, video_photos, videos, knowledge_chunks, knowledge_files, knowledge_documents, business_memory_versions, business_memories, job_outbox, approvals, agent_messages, agent_runs, tasks, workflows, agent_configurations, business_plans, ai_usage, ai_budgets, audit_logs, idempotency_keys, business_objectives, business_profiles, businesses,
    workspace_members, workspaces, sessions, users CASCADE`);
  await redis.flushdb();
}

export async function closeAll() {
  await events.close();
  await Promise.allSettled([ownerDb.$disconnect(), appDb.$disconnect(), redis.quit()]);
}

let n = 0;
/**
 * Register a fresh user and return a client that sends their cookie and the CSRF header.
 * @returns {Promise<{ user: any, workspaceId: string, token: string, http: ReturnType<typeof client> }>}
 */
export async function registerUser(overrides = {}) {
  n += 1;
  const body = { email: `user${n}-${Date.now()}@example.test`, name: `User ${n}`, password: 'a-long-test-password', ...overrides };
  const res = await request(app).post('/api/v1/auth/register').set('X-Requested-With', 'nexora').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body.data, email: body.email, password: body.password, http: client(res.body.data.token) };
}

/** Bearer-token client (cookie behaviour is covered separately in auth tests). */
export function client(token) {
  const wrap = (method) => (url) => {
    const r = request(app)[method](`/api/v1${url}`).set('X-Requested-With', 'nexora');
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
}

export async function createBusiness(http, workspaceId, body = {}) {
  const res = await http.post(`/workspaces/${workspaceId}/businesses`)
    .send({ name: 'Test Biz', industry: 'Software', ...body });
  if (res.status !== 201) throw new Error(`createBusiness failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}
