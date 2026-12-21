import request from 'supertest';
import { Redis } from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { getConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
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
/** Records jobs instead of using a real queue; tests run them with the real runner. */
export const agentQueue = {
  jobs: [], fail: false,
  async add(job) { if (this.fail) throw new Error('redis down'); this.jobs.push(job); },
  async workerOnline() { return true; },
};
export const app = createApp({ prisma: appDb, redis, config, llmProviders, agentQueue });

export async function resetDb() {
  await ownerDb.$executeRawUnsafe(`TRUNCATE TABLE
    approvals, agent_messages, agent_runs, agent_configurations, business_plans, ai_usage, ai_budgets, audit_logs, idempotency_keys, business_objectives, business_profiles, businesses,
    workspace_members, workspaces, sessions, users CASCADE`);
  await redis.flushdb();
}

export async function closeAll() {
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
