import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import {
  createGateway, providersFromEnv, createMemoryUsageStore, createHealthTracker,
  classifyHttpError, costUsd, LLMError, MODELS, findModel,
} from '../src/index.js';

const KEYS = { GEMINI_API_KEY: 'gem-secret-key-123456', XAI_API_KEY: 'xai-secret-key-123456', MISTRAL_API_KEY: 'mis-secret-key-123456' };
const ctx = { workspaceId: '00000000-0000-4000-8000-000000000001', businessId: '00000000-0000-4000-8000-000000000002' };
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const ok = {
  gemini: (text = 'hello from gemini') => json(200, {
    candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
  }),
  mistral: (text = 'hello from mistral') => json(200, {
    choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 },
  }),
  xai: (text = 'hello from grok') => json(200, {
    status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { input_tokens: 100, output_tokens: 20 },
  }),
};

/** Fake fetch: handlers[provider] is a list of responses (or functions) consumed in order. */
function fakeFetch(handlers) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    const provider = url.includes('googleapis') ? 'gemini' : url.includes('mistral') ? 'mistral' : 'xai';
    calls.push({ provider, url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const queue = handlers[provider] ?? [];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (!next) throw new Error(`no handler for ${provider}`);
    return typeof next === 'function' ? next() : next.clone();
  });
  fn.calls = calls;
  fn.count = (p) => calls.filter((c) => c.provider === p).length;
  return fn;
}

function setup({ handlers, env = KEYS, budget, healthOpts, options } = {}) {
  const fetch = fakeFetch(handlers);
  const usageStore = createMemoryUsageStore({ monthlyLimitUsd: budget });
  const sleep = vi.fn(async () => {});
  const gateway = createGateway({
    providers: providersFromEnv(env, fetch), usageStore, sleep, random: () => 0.5,
    health: createHealthTracker(healthOpts), options,
  });
  return { gateway, fetch, usageStore, sleep };
}

const ask = (over = {}) => ({ ctx, capability: 'reasoning', messages: [{ role: 'user', content: 'Plan my launch' }], ...over });

describe('error classification', () => {
  const c = (status, body, headers) => classifyHttpError({ status, body, headers: new Headers(headers ?? {}) }).kind;
  it('separates auth, quota, rate limits, model and server errors', () => {
    expect(c(401, { error: { message: 'Incorrect API key provided' } })).toBe('auth');
    expect(c(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } })).toBe('auth');
    expect(c(429, { error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 15 per minute', status: 'RESOURCE_EXHAUSTED' } })).toBe('rate_limit');
    expect(c(429, { error: { message: 'Quota exceeded for metric: generate_requests_per_day, limit: 1500 per day', status: 'RESOURCE_EXHAUSTED' } })).toBe('quota');
    expect(c(429, { error: 'Your team has exhausted your monthly spending limit / credits' })).toBe('quota');
    expect(c(429, { message: 'Too many requests' }, { 'retry-after': '2' })).toBe('rate_limit');
    expect(c(402, { message: 'Payment required' })).toBe('quota');
    expect(c(404, { message: 'Model not found' })).toBe('model_unavailable');
    expect(c(400, { message: 'Invalid model: mistral-old' })).toBe('model_unavailable');
    expect(c(503, { message: 'overloaded' })).toBe('server');
    expect(c(504, {})).toBe('timeout');
    expect(c(400, { message: 'max_tokens must be positive' })).toBe('invalid_request');
  });
  it('reads Retry-After and redacts secrets from messages', () => {
    const e = classifyHttpError({ status: 429, body: { message: 'slow down' }, headers: new Headers({ 'retry-after': '3' }) });
    expect(e.retryAfterMs).toBe(3000);
    const leak = classifyHttpError({ status: 401, body: { message: 'bad key gem-secret-key-123456' }, secrets: [KEYS.GEMINI_API_KEY] });
    expect(leak.message).not.toContain('gem-secret-key-123456');
  });
});

describe('provider adapters', () => {
  it('Gemini: key in header (not URL), system instruction, thinking tokens billed as output', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [ok.gemini()] } });
    const r = await gateway.complete(ask({ system: 'You are the CEO', policy: { models: ['gemini:gemini-3.6-flash'] } }));
    expect(r.text).toBe('hello from gemini');
    expect(r.usage).toMatchObject({ inputTokens: 100, outputTokens: 25 });
    const call = fetch.calls[0];
    expect(call.url).not.toContain(KEYS.GEMINI_API_KEY);
    expect(call.init.headers['x-goog-api-key']).toBe(KEYS.GEMINI_API_KEY);
    expect(call.body.systemInstruction.parts[0].text).toBe('You are the CEO');
    expect(call.body.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Plan my launch' }] });
  });
  it('Gemini: safety blocks are content_filter and are not retried elsewhere', async () => {
    const { gateway, fetch } = setup({ handlers: {
      gemini: [json(200, { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] })], mistral: [ok.mistral()], xai: [ok.xai()] } });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'content_filter' });
    expect(fetch.count('mistral') + fetch.count('xai')).toBe(0);
  });
  it('Mistral and xAI responses are parsed into the common shape', async () => {
    const { gateway } = setup({ handlers: { mistral: [ok.mistral()], xai: [ok.xai()] } });
    const m = await gateway.complete(ask({ capability: 'classify', policy: { providers: ['mistral'] } }));
    expect(m).toMatchObject({ provider: 'mistral', text: 'hello from mistral', usage: { inputTokens: 100, outputTokens: 20 } });
    const x = await gateway.complete(ask({ policy: { providers: ['xai'] } }));
    expect(x).toMatchObject({ provider: 'xai', text: 'hello from grok' });
  });
});

describe('routing and fallback', () => {
  it('uses the first configured candidate for the capability', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [ok.gemini()], xai: [ok.xai()], mistral: [ok.mistral()] } });
    const r = await gateway.complete(ask({ capability: 'classify' }));
    expect(r.provider).toBe('mistral'); // cheapest classifier first
    expect(fetch.calls).toHaveLength(1);
    expect(r.fallbackUsed).toBe(false);
  });

  it('skips unconfigured providers', async () => {
    const { gateway } = setup({ env: { XAI_API_KEY: KEYS.XAI_API_KEY }, handlers: { xai: [ok.xai()] } });
    expect((await gateway.complete(ask())).provider).toBe('xai');
  });

  it('reports a problem that passes, not a later provider\'s missing quota, so callers try again', async () => {
    const noQuota = json(402, { message: 'Payment required' });
    const { gateway } = setup({ handlers: { gemini: [json(429, { error: { message: 'limit: 15 per minute' } }, { 'retry-after': '60' })], xai: [noQuota], mistral: [noQuota] } });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'rate_limit' });
    const all = setup({ handlers: { gemini: [noQuota], xai: [noQuota], mistral: [noQuota] } });
    await expect(all.gateway.complete(ask())).rejects.toMatchObject({ kind: 'quota' });
  });

  it('falls back to another provider on exhausted quota, without retrying the exhausted one', async () => {
    const { gateway, fetch, usageStore } = setup({ handlers: {
      gemini: [json(429, { error: { message: 'You exceeded your current quota, check your plan and billing details. per day' } })],
      xai: [ok.xai()] } });
    const r = await gateway.complete(ask());
    expect(r.provider).toBe('xai');
    expect(r.fallbackUsed).toBe(true);
    expect(fetch.count('gemini')).toBe(1);
    expect(usageStore.rows.map((u) => [u.provider, u.outcome, u.errorKind ?? null])).toEqual([
      ['gemini', 'error', 'quota'], ['xai', 'success', null]]);
  });

  it('retries a rate-limited provider with bounded backoff before falling back', async () => {
    const { gateway, fetch, sleep } = setup({ handlers: {
      gemini: [json(429, { error: { message: 'Too many requests, 10 per minute' } }), ok.gemini()] } });
    const r = await gateway.complete(ask());
    expect(r.provider).toBe('gemini');
    expect(fetch.count('gemini')).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0][0]).toBeLessThanOrEqual(500);
  });

  it('moves on instead of waiting when Retry-After is long', async () => {
    const { gateway, sleep } = setup({ handlers: {
      gemini: [json(429, { message: 'Too many requests' }, { 'retry-after': '60' })], xai: [ok.xai()] } });
    expect((await gateway.complete(ask())).provider).toBe('xai');
    expect(sleep).not.toHaveBeenCalled();
  });

  it('does not fall back on invalid requests', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [json(400, { message: 'maxOutputTokens out of range' })], xai: [ok.xai()] } });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(fetch.count('xai')).toBe(0);
  });

  it('acceptance 11: invalid credentials are not retried and cannot loop', async () => {
    const authFail = json(401, { error: { message: 'Invalid API key' } });
    const { gateway, fetch } = setup({ handlers: { gemini: [authFail], xai: [authFail], mistral: [authFail] } });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'auth' });
    // Each provider tried exactly once.
    expect([fetch.count('gemini'), fetch.count('xai'), fetch.count('mistral')]).toEqual([1, 1, 1]);
    // Next request: all three are known-bad for these keys, so no HTTP calls at all.
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'no_provider' });
    expect(fetch.calls).toHaveLength(3);
  });

  it('re-enables a provider when its key changes', async () => {
    const health = createHealthTracker();
    await health.failure('gemini', 'auth', 'old-fingerprint');
    expect((await health.check('gemini', 'old-fingerprint')).ok).toBe(false);
    expect((await health.check('gemini', 'new-fingerprint')).ok).toBe(true);
  });

  it('opens a circuit after repeated server errors', async () => {
    const down = json(503, { message: 'unavailable' });
    const { gateway, fetch } = setup({ healthOpts: { failureThreshold: 2 }, handlers: { gemini: [down], xai: [ok.xai()] } });
    await gateway.complete(ask()); // gemini fails twice (retry) → circuit opens → xai
    const before = fetch.count('gemini');
    expect(before).toBe(2);
    await gateway.complete(ask());
    expect(fetch.count('gemini')).toBe(before); // skipped while open
  });

  it('fails clearly when no provider is configured', async () => {
    const { gateway } = setup({ env: {}, handlers: {} });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'no_provider' });
  });

  it('never puts API keys in error messages', async () => {
    const { gateway } = setup({ handlers: {
      gemini: [json(401, { error: { message: `key ${KEYS.GEMINI_API_KEY} rejected` } })],
      xai: [json(401, { error: { message: `Bearer ${KEYS.XAI_API_KEY}` } })],
      mistral: [json(401, { message: 'nope' })] } });
    const err = await gateway.complete(ask()).catch((e) => e);
    expect(JSON.stringify({ m: err.message, a: err.attempts })).not.toMatch(/secret-key/);
  });
});

describe('budgets (acceptance 12 at the gateway)', () => {
  it('refuses a call that could exceed the monthly budget, before any HTTP request', async () => {
    const { gateway, fetch } = setup({ budget: 0.0001, handlers: { gemini: [ok.gemini()] } });
    await expect(gateway.complete(ask({ maxOutputTokens: 4000 }))).rejects.toMatchObject({ kind: 'budget_exceeded' });
    expect(fetch.calls).toHaveLength(0);
  });

  it('stops a workflow once its own budget is spent', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [ok.gemini()] } });
    const wf = { ...ctx, workflowRunId: '00000000-0000-4000-8000-0000000000aa', workflowBudgetUsd: 0.01 };
    await gateway.complete(ask({ ctx: wf, maxOutputTokens: 500 }));
    await gateway.complete(ask({ ctx: wf, maxOutputTokens: 500 }));
    // Each call costs ~0.00034 USD actual; estimates are higher. Keep calling until refused.
    let refused = false;
    for (let i = 0; i < 60 && !refused; i++) {
      refused = await gateway.complete(ask({ ctx: wf, maxOutputTokens: 500 })).then(() => false, (e) => e.kind === 'budget_exceeded');
    }
    expect(refused).toBe(true);
    const callsAtRefusal = fetch.calls.length;
    await expect(gateway.complete(ask({ ctx: wf, maxOutputTokens: 500 }))).rejects.toMatchObject({ kind: 'budget_exceeded' });
    expect(fetch.calls.length).toBe(callsAtRefusal);
  });

  it('computes cost from registry prices', () => {
    const m = findModel('gemini:gemini-3.6-flash');
    expect(costUsd(m, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(m.inputPer1M);
    expect(costUsd(m, { inputTokens: 100, outputTokens: 25 })).toBeCloseTo((100 * m.inputPer1M + 25 * m.outputPer1M) / 1e6, 10);
    expect(MODELS.every((x) => x.inputPer1M > 0 && x.outputPer1M > 0)).toBe(true);
  });
});

describe('structured output', () => {
  const Plan = z.object({ steps: z.array(z.string()).min(1) });

  it('validates JSON output against the schema and asks the provider for JSON', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [ok.gemini('```json\n{"steps":["research","plan"]}\n```')] } });
    const r = await gateway.complete(ask(), { schema: Plan });
    expect(r.data).toEqual({ steps: ['research', 'plan'] });
    expect(fetch.calls[0].body.generationConfig.responseMimeType).toBe('application/json');
    expect(fetch.calls[0].body.systemInstruction.parts[0].text).toContain('JSON Schema');
  });

  it('makes one repair attempt, then falls back to another model', async () => {
    const { gateway, fetch, usageStore } = setup({ handlers: {
      gemini: [ok.gemini('not json'), ok.gemini('{"steps": []}')], xai: [ok.xai('{"steps":["ok"]}')] } });
    const r = await gateway.complete(ask(), { schema: Plan });
    expect(r.provider).toBe('xai');
    expect(fetch.count('gemini')).toBe(2); // original + one repair
    expect(fetch.calls[1].body.contents.at(-1).parts[0].text).toContain('did not match the required JSON schema');
    expect(usageStore.rows.filter((u) => u.errorKind === 'schema_validation')).toHaveLength(2);
  });
});

describe('request validation', () => {
  it('rejects malformed requests before any provider call', async () => {
    const { gateway, fetch } = setup({ handlers: { gemini: [ok.gemini()] } });
    await expect(gateway.complete({ ...ask(), capability: 'telepathy' })).rejects.toThrow();
    await expect(gateway.complete({ ...ask(), messages: [] })).rejects.toThrow();
    expect(fetch.calls).toHaveLength(0);
    expect(new LLMError('quota', 'x').fallbackEligible).toBe(true);
  });
});
