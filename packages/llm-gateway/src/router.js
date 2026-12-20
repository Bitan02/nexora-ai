import { ROUTES, MODELS, findModel } from './models.js';

/**
 * Ordered candidate models for a request.
 * @param {{ capability: string, policy?: { models?: string[], providers?: string[] },
 *           providers: Record<string, {configured: boolean}>, routes?: Record<string,string[]>, models?: any[] }} o
 */
export function selectCandidates({ capability, policy = {}, providers, routes = ROUTES, models = MODELS }) {
  const refs = policy.models?.length ? policy.models : routes[capability];
  if (!refs) return [];
  return refs
    .map((ref) => findModel(ref, models))
    .filter(Boolean)
    .filter((m) => !policy.providers?.length || policy.providers.includes(m.provider))
    .filter((m) => providers[m.provider]?.configured);
}
