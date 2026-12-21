import { ROUTES, MODELS, findModel } from './models.js';

/**
 * Ordered candidate models for a request.
 * @param {{ capability: string, policy?: { models?: string[], providers?: string[] },
 *           providers: Record<string, {configured: boolean}>, routes?: Record<string,string[]>, models?: any[] }} o
 */
export function selectCandidates({ capability, policy = {}, providers, routes = ROUTES, models = MODELS }) {
  // Models a provider brings itself (Ollama) follow the static route.
  const own = Object.values(providers).flatMap((p) => p.models ?? [])
    .filter((m) => m.capabilities.includes(capability)).map((m) => `${m.provider}:${m.id}`);
  const refs = policy.models?.length ? policy.models : [...(routes[capability] ?? []), ...own];
  return refs
    .map((ref) => findModel(ref, models))
    .filter(Boolean)
    .filter((m) => !policy.providers?.length || policy.providers.includes(m.provider))
    .filter((m) => providers[m.provider]?.configured);
}
