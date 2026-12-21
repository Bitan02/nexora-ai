import { createHash } from 'node:crypto';

/** Short, non-reversible id of a key, used to tell when a credential has changed. */
export const fingerprint = (key) => (key ? createHash('sha256').update(key).digest('hex').slice(0, 12) : null);

/** Removes a trailing slash. */
export const trimUrl = (u) => u.replace(/\/+$/, '');

/**
 * @typedef {Object} CompleteArgs
 * @property {string} model
 * @property {string} [system]
 * @property {{role:'user'|'assistant', content:string}[]} messages
 * @property {number} maxOutputTokens
 * @property {number} [temperature]
 * @property {boolean} json   ask the provider for a JSON object response
 * @property {object} [jsonSchema]  JSON Schema of the expected object, for providers that can enforce it
 * @property {number} timeoutMs
 *
 * @typedef {Object} CompleteResult
 * @property {string} text
 * @property {{inputTokens:number, outputTokens:number}} usage
 * @property {boolean} truncated  output hit the token limit
 */
