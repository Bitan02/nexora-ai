import { z } from 'zod';
import { LLMError } from './errors.js';
import { selectCandidates } from './router.js';
import { costUsd, estimateMaxCost } from './cost.js';
import { createHealthTracker } from './health.js';
import { CAPABILITIES, MODELS } from './models.js';

export const completeRequestSchema = z.object({
  ctx: z.object({
    workspaceId: z.string().uuid(),
    businessId: z.string().uuid(),
    workflowRunId: z.string().uuid().optional(),
    taskId: z.string().uuid().optional(),
    agentKey: z.string().max(64).optional(),
    /** Optional cap for this workflow run, enforced across all its calls. */
    workflowBudgetUsd: z.number().positive().optional(),
    requestId: z.string().max(128).optional(),
  }),
  capability: z.enum(CAPABILITIES),
  /** 'private' (customer data, contracts, finances…) never leaves this computer: local models only, or it fails. */
  sensitivity: z.enum(['standard', 'private']).default('standard'),
  system: z.string().max(200_000).optional(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(1_000_000) })).min(1),
  maxOutputTokens: z.number().int().min(1).max(65_536).default(2048),
  temperature: z.number().min(0).max(2).optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
  policy: z.object({ models: z.array(z.string()).optional(), providers: z.array(z.string()).optional() }).default({}),
});

const DEFAULTS = { maxAttemptsPerProvider: 2, backoffBaseMs: 500, backoffMaxMs: 8000, totalDeadlineMs: 180_000 };

/** Strip code fences and parse JSON from model text. */
export function parseJsonText(text) {
  const t = String(text).trim();
  const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced ? fenced[1] : t);
}

/**
 * The only path to an LLM in NEXORA. Agents call `complete`; nothing imports a provider directly.
 *
 * @param {{
 *   providers: Record<string, ReturnType<typeof import('./providers/gemini.js').createGeminiProvider>>,
 *   usageStore: { record(entry: any): Promise<void>, checkBudget(ctx: any, estimateUsd: number): Promise<{ok: boolean, reason?: string, limitUsd?: number, spentUsd?: number}> },
 *   health?: ReturnType<typeof createHealthTracker>,
 *   logger?: any, routes?: any, models?: any[],
 *   sleep?: (ms: number) => Promise<void>, random?: () => number, now?: () => number,
 *   options?: Partial<typeof DEFAULTS>
 * }} deps
 */
export function createGateway(deps) {
  const {
    providers, usageStore, logger, routes,
    health = createHealthTracker(),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    random = Math.random,
    now = Date.now,
  } = deps;
  const models = [...(deps.models ?? MODELS), ...Object.values(providers).flatMap((p) => p.models ?? [])];
  const opts = { ...DEFAULTS, ...deps.options };
  const backoff = (attempt) => Math.floor(random() * Math.min(opts.backoffMaxMs, opts.backoffBaseMs * 2 ** attempt)); // full jitter

  async function record(req, model, outcome, extra) {
    try {
      await usageStore.record({
        workspaceId: req.ctx.workspaceId, businessId: req.ctx.businessId,
        workflowRunId: req.ctx.workflowRunId, taskId: req.ctx.taskId, agentKey: req.ctx.agentKey,
        requestId: req.ctx.requestId, capability: req.capability,
        provider: model.provider, model: model.id, outcome, ...extra,
      });
    } catch (err) {
      // Usage recording must not be silently lost: surface it loudly but don't fail a paid call.
      logger?.error({ err: err.message, provider: model.provider }, 'failed to record AI usage');
    }
  }

  /** One provider call (+ optional schema validation/repair). Throws LLMError. */
  async function callModel(req, model, schema) {
    const provider = providers[model.provider];
    const jsonSchema = schema ? z.toJSONSchema(schema) : undefined;
    const jsonHint = schema
      ? `\n\nRespond with a single JSON object only, no prose, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`
      : '';
    let messages = req.messages;
    for (let repair = 0; repair <= 1; repair++) {
      const started = now();
      let res;
      try {
        res = await provider.complete({
          model: model.id, system: (req.system ?? '') + jsonHint || undefined, messages,
          maxOutputTokens: req.maxOutputTokens, temperature: req.temperature, json: !!schema, jsonSchema, timeoutMs: req.timeoutMs,
        });
      } catch (err) {
        const e = err instanceof LLMError ? err : new LLMError('unknown', err.message, { provider: model.provider, model: model.id });
        await record(req, model, 'error', { errorKind: e.kind, latencyMs: now() - started, inputTokens: 0, outputTokens: 0, costUsd: 0 });
        throw e;
      }
      const cost = costUsd(model, res.usage);
      const base = { latencyMs: now() - started, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, costUsd: cost };
      if (!schema) {
        await record(req, model, 'success', base);
        return { text: res.text, usage: { ...res.usage, costUsd: cost }, truncated: res.truncated };
      }
      let issue;
      try {
        const parsed = schema.safeParse(parseJsonText(res.text));
        if (parsed.success) {
          await record(req, model, 'success', base);
          return { text: res.text, data: parsed.data, usage: { ...res.usage, costUsd: cost }, truncated: res.truncated };
        }
        issue = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
      } catch {
        issue = res.truncated ? 'output was truncated before the JSON was complete' : 'output was not valid JSON';
      }
      await record(req, model, 'error', { ...base, errorKind: 'schema_validation' });
      messages = [...req.messages, { role: 'assistant', content: res.text.slice(0, 20_000) },
        { role: 'user', content: `Your previous reply did not match the required JSON schema (${issue}). Reply again with only the corrected JSON object.` }];
    }
    throw new LLMError('schema_validation', 'Model output did not match the required schema', { provider: model.provider, model: model.id });
  }

  return {
    /**
     * @param {z.input<typeof completeRequestSchema>} input
     * @param {{ schema?: z.ZodType }} [options]
     */
    async complete(input, { schema } = {}) {
      const req = completeRequestSchema.parse(input);
      const deadline = now() + opts.totalDeadlineMs;
      const candidates = selectCandidates({ capability: req.capability, sensitivity: req.sensitivity, policy: req.policy, providers, routes, models });
      if (!candidates.length && req.sensitivity === 'private') {
        throw new LLMError('no_provider', 'Private data can only be processed by Ollama on this computer. Set LLM_MODE to hybrid or local.');
      }
      if (!candidates.length) {
        throw new LLMError('no_provider', `No configured provider offers capability "${req.capability}". Add an API key for one of its providers, or set LLM_MODE=local to use Ollama.`);
      }
      const attempts = [];
      let lastError;
      let passing; // a problem that waiting fixes

      for (const model of candidates) {
        const provider = providers[model.provider];
        const h = await health.check(model.provider, provider.keyFingerprint);
        if (!h.ok) { attempts.push({ provider: model.provider, model: model.id, skipped: h.reason }); continue; }
        // A stopped local model shouldn't hide the reason the cloud providers failed.
        if (attempts.length && provider.probe) {
          const live = await provider.probe();
          if (!live.ok) { attempts.push({ provider: model.provider, model: model.id, skipped: live.reason }); continue; }
        }

        // Budget is checked against this model's worst-case cost before every call.
        const estimate = estimateMaxCost(model, req) * (schema ? 2 : 1);
        // Free local models are never blocked by a money budget.
        const budget = estimate > 0 ? await usageStore.checkBudget(req.ctx, estimate) : { ok: true };
        if (!budget.ok) {
          throw new LLMError('budget_exceeded', budget.reason ?? 'AI budget exceeded', { attempts });
        }

        for (let attempt = 0; attempt < opts.maxAttemptsPerProvider; attempt++) {
          if (now() > deadline) throw new LLMError('timeout', 'Gateway deadline exceeded', { attempts });
          try {
            const result = await callModel(req, model, schema);
            await health.success(model.provider);
            const fallbackUsed = attempts.some((a) => a.provider !== model.provider || a.error);
            if (fallbackUsed) logger?.warn({ provider: model.provider, model: model.id, attempts }, 'llm fallback used');
            return { ...result, provider: model.provider, model: model.id, attempts: [...attempts, { provider: model.provider, model: model.id, ok: true }], fallbackUsed };
          } catch (err) {
            const e = err instanceof LLMError ? err : new LLMError('unknown', err.message);
            lastError = e;
            if (['rate_limit', 'timeout', 'server'].includes(e.kind)) passing = e;
            attempts.push({ provider: model.provider, model: model.id, error: e.kind });
            await health.failure(model.provider, e.kind, provider.keyFingerprint);
            logger?.warn({ provider: model.provider, model: model.id, kind: e.kind, attempt }, 'llm call failed');
            if (!e.fallbackEligible) { e.attempts = attempts; throw e; }
            if (!e.retryable || attempt + 1 >= opts.maxAttemptsPerProvider) break;
            const wait = e.retryAfterMs ?? backoff(attempt);
            if (wait > opts.backoffMaxMs) break; // long throttle: try another provider instead of waiting
            await sleep(wait);
          }
        }
      }
      // Report the problem most likely to pass, so that callers try again instead of giving up over another provider's quota.
      const reported = passing ?? lastError;
      const e = new LLMError(reported ? reported.kind : 'no_provider',
        reported ? `All candidate models failed: ${reported.message}` : 'All candidate providers are currently unavailable', { attempts, ...(reported?.retryAfterMs ? { retryAfterMs: reported.retryAfterMs } : {}) });
      throw e;
    },

    /** Provider configuration + health, safe to expose (no keys). */
    async status() {
      return Promise.all(Object.entries(providers).map(async ([id, p]) => {
        let h = p.configured ? await health.check(id, p.keyFingerprint) : { ok: false, reason: p.disabledReason ?? 'unconfigured' };
        // A live probe says more than past failures: Ollama may have just been started or stopped.
        if (p.configured && p.probe) h = await p.probe();
        const snap = await health.snapshot(id);
        return {
          provider: id, configured: p.configured, available: h.ok, reason: h.reason ?? null,
          lastError: snap.lastError, lastErrorAt: snap.lastErrorAt,
          models: models.filter((m) => m.provider === id),
        };
      }));
    },
  };
}
