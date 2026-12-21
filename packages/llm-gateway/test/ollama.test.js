import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { createGateway, providersFromEnv, createMemoryUsageStore, findModel, MODELS } from '../src/index.js';

const LOCAL = { LLM_MODE: 'local', GEMINI_API_KEY: 'gem-secret-key-123456', XAI_API_KEY: 'xai-secret-key-123456', MISTRAL_API_KEY: 'mis-secret-key-123456' };
const ctx = { workspaceId: '00000000-0000-4000-8000-000000000001', businessId: '00000000-0000-4000-8000-000000000002' };
const ask = (over = {}) => ({ ctx, capability: 'reasoning', messages: [{ role: 'user', content: 'Plan my launch' }], ...over });
const json = (status, body) => new Response(JSON.stringify(body), { status });
const reply = (content, over = {}) => json(200, { message: { role: 'assistant', content }, done_reason: 'stop', prompt_eval_count: 50, eval_count: 10, ...over });

function setup(respond, env = LOCAL, monthlyLimitUsd = 5) {
  const fetch = vi.fn(async (url, init) => respond(url, init));
  const usageStore = createMemoryUsageStore({ monthlyLimitUsd });
  const gateway = createGateway({ providers: providersFromEnv(env, fetch), usageStore, sleep: async () => {} });
  const bodies = () => fetch.mock.calls.map(([, i]) => JSON.parse(i.body));
  return { gateway, fetch, usageStore, bodies };
}

describe('local-only mode (Ollama)', () => {
  it('serves every capability from this computer and records zero cost', async () => {
    const { gateway, fetch, usageStore } = setup(() => reply('hi'));
    for (const capability of ['reasoning', 'code', 'summarize', 'classify', 'fast']) {
      expect(await gateway.complete(ask({ capability }))).toMatchObject({ provider: 'ollama', model: 'qwen3:4b', text: 'hi' });
    }
    expect(fetch.mock.calls.every(([url]) => url.startsWith('http://127.0.0.1:11434/api/'))).toBe(true);
    expect(usageStore.rows).toHaveLength(5);
    expect(usageStore.rows[0]).toMatchObject({ costUsd: 0, inputTokens: 50, outputTokens: 10 });
  });

  it('never contacts a cloud provider when Ollama is down, even with all keys set', async () => {
    const { gateway, fetch } = setup(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'server' });
    await expect(gateway.complete(ask({ policy: { models: ['gemini:gemini-3.6-flash'] } }))).rejects.toMatchObject({ kind: 'no_provider' });
    expect(fetch.mock.calls.every(([url]) => url.startsWith('http://127.0.0.1:11434/'))).toBe(true);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('secret-key');
  });

  it('is not blocked by a zero money budget', async () => {
    const { gateway } = setup(() => reply('ok'), LOCAL, 0);
    expect((await gateway.complete(ask())).text).toBe('ok');
  });

  it('makes Ollama enforce the JSON schema and turns thinking off', async () => {
    const { gateway, bodies } = setup(() => reply('{"steps":["research"]}'));
    const r = await gateway.complete(ask(), { schema: z.object({ steps: z.array(z.string()).min(1) }) });
    expect(r.data).toEqual({ steps: ['research'] });
    expect(bodies()[0]).toMatchObject({ think: false, stream: false, format: { type: 'object', required: ['steps'] }, options: { num_ctx: 8192, num_predict: 2048 } });
  });

  it('keeps the reasoning of thinking models out of the answer', async () => {
    const { gateway, fetch } = setup((url) => (url.endsWith('/api/show') ? json(200, { capabilities: ['completion', 'thinking'] })
      : json(200, { message: { content: 'ready', thinking: 'The user wants one word' }, done_reason: 'stop' })));
    expect((await gateway.complete(ask())).text).toBe('ready');
    await gateway.complete(ask());
    const chats = fetch.mock.calls.filter(([u]) => u.endsWith('/api/chat')).map(([, i]) => JSON.parse(i.body));
    expect(chats[0]).toMatchObject({ think: true, options: { num_predict: 2048 + 1024 } });
    expect(fetch).toHaveBeenCalledTimes(3); // the model is only asked about once
  });

  it('refuses prompts that would be silently cut off, before calling Ollama', async () => {
    const { gateway, fetch } = setup(() => reply('x'));
    await expect(gateway.complete(ask({ messages: [{ role: 'user', content: 'a'.repeat(40_000) }] }))).rejects.toMatchObject({ kind: 'too_large' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports truncated output and a missing model', async () => {
    expect((await setup(() => reply('par', { done_reason: 'length' })).gateway.complete(ask())).truncated).toBe(true);
    await expect(setup(() => json(404, { error: "model 'qwen3:4b' not found" })).gateway.complete(ask())).rejects.toMatchObject({ kind: 'model_unavailable' });
  });

  it('reports live status: running, model missing, not running, cloud off', async () => {
    const status = async (respond) => Object.fromEntries((await setup(respond).gateway.status()).map((p) => [p.provider, p]));
    const up = await status(() => json(200, { models: [{ name: 'qwen3:4b' }] }));
    expect(up.ollama).toMatchObject({ available: true, reason: null });
    expect(up.gemini).toMatchObject({ configured: false, available: false, reason: 'local_only' });
    expect((await status(() => json(200, { models: [] }))).ollama).toMatchObject({ available: false, reason: 'model_not_installed' });
    expect((await status(() => { throw new Error('down'); })).ollama).toMatchObject({ available: false, reason: 'not_running' });
  });
});

describe('mode selection', () => {
  it('keeps Ollama off in cloud mode, the default', () => {
    const p = providersFromEnv({ GEMINI_API_KEY: 'gem-secret-key-123456' });
    expect([p.ollama.configured, p.gemini.configured]).toEqual([false, true]);
  });
  it('rejects bad settings and Ollama cloud-hosted models', () => {
    expect(() => providersFromEnv({ LLM_MODE: 'locl' })).toThrow('LLM_MODE');
    expect(() => providersFromEnv({ LLM_MODE: 'local', OLLAMA_MODEL: 'gpt-oss:120b-cloud' })).toThrow('cloud');
    expect(() => providersFromEnv({ LLM_MODE: 'local', OLLAMA_CONTEXT_TOKENS: 'big' })).toThrow('OLLAMA_CONTEXT_TOKENS');
  });
  it('finds model ids that contain a colon', () => {
    const m = { provider: 'ollama', id: 'qwen3:4b' };
    expect(findModel('ollama:qwen3:4b', [...MODELS, m])).toBe(m);
  });
});
