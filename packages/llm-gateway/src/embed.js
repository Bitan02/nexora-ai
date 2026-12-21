import { LLMError } from './errors.js';
import { llmMode } from './providers/index.js';
import { requestJson } from './providers/http.js';

export const EMBEDDING_SIZE = 768; // fixed by the database column

/** Formats from the EmbeddingGemma model card (read 2026-12-21). Other models get the plain text. */
const FORMATS = {
  embeddinggemma: { query: (t) => `task: search result | query: ${t}`, document: (t, title) => `title: ${title || 'none'} | text: ${t}` },
};

/**
 * Turns text into vectors with Ollama on this computer. Never uses a cloud service, so private text is fine.
 * @param {{ model?: string, baseUrl?: string, fetch?: typeof fetch }} [cfg]
 */
export function createEmbedder({ model = 'embeddinggemma', baseUrl = 'http://127.0.0.1:11434', fetch = globalThis.fetch } = {}) {
  if (/(^|[-:])cloud$/i.test(model)) throw new Error(`OLLAMA_EMBED_MODEL "${model}" does not run on this computer`);
  const format = FORMATS[model.split(':')[0]];
  return {
    model,
    /** @param {string[]} texts @param {{ kind: 'query'|'document', title?: string, timeoutMs?: number }} o @returns {Promise<number[][]>} */
    async embed(texts, { kind, title, timeoutMs = 120_000 }) {
      const json = await requestJson({ fetch, headers: {}, provider: 'ollama', model, secrets: [], timeoutMs, url: `${baseUrl.replace(/\/+$/, '')}/api/embed`,
        body: { model, input: texts.map((t) => (format ? format[kind](t, title) : t)), truncate: true } });
      const v = json?.embeddings;
      if (v?.length !== texts.length || v.some((x) => x.length !== EMBEDDING_SIZE)) {
        throw new LLMError('invalid_request', `The embedding model "${model}" must return ${EMBEDDING_SIZE} numbers per text`, { provider: 'ollama', model });
      }
      return v;
    },
  };
}

/** Null in cloud mode: then documents are searched by words only. */
export function embedderFromEnv(env = process.env, fetch = globalThis.fetch) {
  if (llmMode(env) === 'cloud') return null;
  return createEmbedder({ model: env.OLLAMA_EMBED_MODEL?.trim() || undefined, baseUrl: env.OLLAMA_BASE_URL?.trim() || undefined, fetch });
}
