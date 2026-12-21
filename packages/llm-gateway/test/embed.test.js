import { describe, it, expect, vi } from 'vitest';
import { createEmbedder, embedderFromEnv } from '../src/index.js';

const vectors = (n, size = 768) => new Response(JSON.stringify({ embeddings: Array(n).fill(Array(size).fill(0.1)) }));

describe('local embeddings', () => {
  it('asks Ollama on this computer, with the format the model expects', async () => {
    const fetch = vi.fn(async () => vectors(1));
    const e = createEmbedder({ fetch });
    await e.embed(['What do we charge?'], { kind: 'query' });
    await e.embed(['$350'], { kind: 'document', title: 'Prices' });
    expect(fetch.mock.calls.every(([url]) => url === 'http://127.0.0.1:11434/api/embed')).toBe(true);
    expect(fetch.mock.calls.map(([, i]) => JSON.parse(i.body).input)).toEqual([['task: search result | query: What do we charge?'], ['title: Prices | text: $350']]);
  });
  it('rejects a model with another vector size, missing vectors and cloud models', async () => {
    await expect(createEmbedder({ fetch: async () => vectors(1, 384) }).embed(['a'], { kind: 'query' })).rejects.toThrow('768');
    await expect(createEmbedder({ fetch: async () => vectors(1) }).embed(['a', 'b'], { kind: 'query' })).rejects.toThrow('768');
    expect(() => createEmbedder({ model: 'some-embed:cloud' })).toThrow('does not run on this computer');
  });
  it('is off in cloud mode', () => {
    expect(embedderFromEnv({ LLM_MODE: 'cloud' })).toBeNull();
    expect(embedderFromEnv({ LLM_MODE: 'local' }).model).toBe('embeddinggemma');
  });
});
