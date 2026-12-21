import { describe, it, expect, vi } from 'vitest';
import { createGateway, providersFromEnv, createMemoryUsageStore, classifyHttpError } from '../src/index.js';

const ENV = { LLM_MODE: 'hybrid', GROQ_API_KEY: 'gsk_secret-key-123456', GEMINI_API_KEY: 'gem-secret-key-123456' };
const ctx = { workspaceId: '00000000-0000-4000-8000-000000000001', businessId: '00000000-0000-4000-8000-000000000002' };
const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });
const where = (url) => (url.includes('groq.com') ? 'groq' : url.includes('googleapis') ? 'gemini' : url.includes('11434') ? 'ollama' : 'other');
const good = {
  groq: () => json(200, { choices: [{ message: { content: 'groq' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 3 } }),
  gemini: () => json(200, { candidates: [{ content: { parts: [{ text: 'gemini' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3 } }),
  ollama: (url) => (url.endsWith('/api/tags') ? json(200, { models: [{ name: 'qwen3:4b' }] })
    : json(200, { message: { content: 'ollama' }, done_reason: 'stop', prompt_eval_count: 9, eval_count: 3 })),
};
function setup(over = {}, env = ENV) {
  const handlers = { ...good, ...over };
  const fetch = vi.fn(async (url, init) => handlers[where(url)](url, init));
  const gateway = createGateway({ providers: providersFromEnv(env, fetch), usageStore: createMemoryUsageStore({ monthlyLimitUsd: 5 }), sleep: async () => {} });
  return { gateway, fetch, hosts: () => fetch.mock.calls.map(([u]) => where(u)) };
}
const ask = (over = {}) => ({ ctx, capability: 'fast', messages: [{ role: 'user', content: 'hello' }], ...over });

describe('hybrid mode', () => {
  it('uses Groq for quick work and Gemini for reasoning', async () => {
    const { gateway, fetch } = setup();
    expect(await gateway.complete(ask())).toMatchObject({ provider: 'groq', model: 'openai/gpt-oss-20b', text: 'groq' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ max_completion_tokens: 2048, reasoning_effort: 'low', include_reasoning: false });
    expect((await gateway.complete(ask({ capability: 'reasoning' }))).provider).toBe('gemini');
  });

  it('sends private data only to this computer, even against an explicit policy', async () => {
    const { gateway, hosts } = setup();
    expect((await gateway.complete(ask({ sensitivity: 'private' }))).provider).toBe('ollama');
    await expect(gateway.complete(ask({ sensitivity: 'private', policy: { models: ['groq:openai/gpt-oss-20b'] } }))).rejects.toMatchObject({ kind: 'no_provider' });
    expect(new Set(hosts())).toEqual(new Set(['ollama']));
  });

  it('fails private requests instead of using the cloud when Ollama is stopped or off', async () => {
    const down = setup({ ollama: () => { throw new Error('down'); } });
    await expect(down.gateway.complete(ask({ sensitivity: 'private' }))).rejects.toThrow();
    expect(new Set(down.hosts())).toEqual(new Set(['ollama']));
    const cloud = setup({}, { ...ENV, LLM_MODE: 'cloud' });
    await expect(cloud.gateway.complete(ask({ sensitivity: 'private' }))).rejects.toMatchObject({ kind: 'no_provider' });
    expect(cloud.fetch).not.toHaveBeenCalled();
  });

  it('falls back when a free limit is hit, ending at Ollama', async () => {
    const daily = () => json(429, { error: { message: 'Rate limit reached on requests per day (RPD): Limit 100', code: 'rate_limit_exceeded' } });
    const { gateway, hosts } = setup({ groq: daily, gemini: daily });
    expect((await gateway.complete(ask())).provider).toBe('ollama');
    expect(hosts().filter((h) => h === 'groq')).toHaveLength(1); // a daily limit is not retried
  });

  it('keeps the cloud error when Ollama is not running', async () => {
    const daily = () => json(429, { error: { message: 'Limit on tokens per day' } });
    const { gateway } = setup({ groq: daily, gemini: daily, ollama: () => { throw new Error('down'); } });
    await expect(gateway.complete(ask())).rejects.toMatchObject({ kind: 'quota' });
  });

  it('moves a prompt that is too big for Groq to the next model', async () => {
    const { gateway } = setup({ groq: () => json(413, { error: { message: 'Request too large on tokens per minute (TPM): Limit 8000', code: 'rate_limit_exceeded' } }) });
    expect((await gateway.complete(ask())).provider).toBe('gemini');
    expect(classifyHttpError({ status: 400, body: { error: { message: 'Failed to generate JSON', code: 'json_validate_failed' } } }).kind).toBe('schema_validation');
    expect(classifyHttpError({ status: 400, body: { error: { message: 'Tool choice is none, but model called a tool', code: 'tool_use_failed' } } }).kind).toBe('schema_validation');
  });
});
