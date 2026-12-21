import { ROUTES, MODELS, findModel } from './models.js';

/**
 * Ordered candidate models for a request.
 * Private requests can only go to providers running on this computer, whatever the policy says.
 * @param {{ capability: string, sensitivity?: 'standard'|'private', policy?: { models?: string[], providers?: string[] },
 *           providers: Record<string, {configured: boolean}>, routes?: Record<string,string[]>, models?: any[] }} o
 */
export function selectCandidates({ capability, policy = {}, sensitivity = 'standard', providers, routes = ROUTES, models = MODELS }) {
  // Models a provider brings itself (Ollama) follow the static route.
  const own = Object.values(providers).flatMap((p) => p.models ?? [])
    .filter((m) => m.capabilities.includes(capability)).map((m) => `${m.provider}:${m.id}`);
  const refs = policy.models?.length ? policy.models : [...(routes[capability] ?? []), ...own];
  return refs
    .map((ref) => findModel(ref, models))
    .filter(Boolean)
    .filter((m) => !policy.providers?.length || policy.providers.includes(m.provider))
    .filter((m) => providers[m.provider]?.configured)
    .filter((m) => sensitivity !== 'private' || providers[m.provider].local === true);
}
