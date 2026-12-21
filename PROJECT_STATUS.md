# NEXORA AI — Project Status

_Last updated: 2026-12-21_

## Current phase

**Phase 4 (CEO orchestration): complete.** The AI CEO turns a goal into tasks, hands them to the agents,
checks the results and writes one report.
Next: **Phase 5 (Intelligence agents).** Its Researcher needs a web search provider, which the owner has to choose.

## Environment (verified)

Windows 11, Node 24.9, npm 11.21, Docker 29.10 / Compose 5.8. pnpm, Terraform and a
local psql are not installed. Host port 5432 is held by a local Postgres and 5433
by another project's container (`nexusai-postgres-1`), so NEXORA uses **5442**
(Postgres) and **6380** (Redis). Git repository on `main`.

## Current operating mode: hybrid, cheapest setup

Chosen by the owner on 2026-12-21. No paid Claude API for now.

| Job | AI |
|---|---|
| Planning with the owner | Claude Code on their Claude Pro plan, through `apps/mcp` |
| Background agents (Phase 3+) | Groq and Gemini free tiers |
| Data marked `private` | Ollama `qwen3:4b` on the owner's PC |

* Groq and Gemini verified live, including structured output on both Groq models.
* Ollama `qwen3:4b` verified live with private routing (only 127.0.0.1 contacted): sorting and a
  structured plan were valid. About 72% fits on the GPU; the first call after loading took over a minute,
  later ones 10–25 s. Its plan assigned some steps to the wrong agent, so don't rely on it for planning.
* Live workflow on 2026-12-21 (sample business, Gemini and Groq): 4 tasks and a report in 6 minutes, including a worker
  killed mid-task that recovered in about a minute. Gemini calls took 20-70 s with some server errors; Groq 3 s.
* Live agent runs on 2026-12-21 (sample business): Strategist on Gemini 71 s incl. a real approval; Marketing on
  Groq 1.8 s; private Sales run on Ollama 57 s. The local model claimed details in the request were missing: review its work.
* The connector was tested end to end over stdio against the real API and test database.
* Whether the Gemini key is on Google's free tier can't be seen from here. Costs shown are always
  estimated at paid prices, and the $5 monthly limit applies to that estimate.
* The installed `qwen2.5:3b` has a research licence: don't use it for business work.
* The earlier "xAI key" was a Groq key; it is now in `GROQ_API_KEY`.
* Video creation the cheapest way is planned in DEVELOPMENT_ROADMAP Phase 7 (not built).
* An agent run ticked as private uses only Ollama, takes no actions, and its saved plan stays private
  (hidden from cloud agents and the Claude connector). The user has to tick it; nothing detects private data.

## Cost priority

The owner wants the cheapest workable hosting and has $200 of AWS credits. Plan: one
small server (docs/AWS_ARCHITECTURE.md §0), cheapest-first model routing, low default
AI budget ($5/business/month). Don't deploy before the MVP works locally.

## What works (built and tested)

| Area | Status | Evidence |
|---|---|---|
| Monorepo (npm workspaces) | ✅ | `apps/{api,web,worker}`, `packages/{shared,database,security,llm-gateway,agents,orchestration}` |
| Docker Compose infra | ✅ | pgvector/pg16 + Redis 7 healthy; api/worker/web images build. Full `docker compose --profile app up` stack not yet run end to end |
| Prisma schema + migrations | ✅ | Phase 1 tables + `ai_usage`, `ai_budgets` |
| Row-Level Security | ✅ | Forced RLS on all tenant tables incl. AI tables; runtime role `nexora_app` (no BYPASSRLS) |
| Auth, CSRF, RBAC, workspaces, businesses, objectives, audit, idempotency, health | ✅ | Phase 1 |
| Worker | ✅ | Moves jobs from the `job_outbox` table to BullMQ; queues `agent-runs` (2 at once), `workflows`, `system`; heartbeat, graceful drain |
| **AI CEO workflows** | ✅ | `packages/orchestration` (LangGraph): plan checked in code (cycles, unknown agents), parallel tasks, one round of corrections, one question round, pause, resume, cancel, retry, budget per workflow. State is only in Postgres, so any worker can continue |
| Live updates | ✅ | One SSE stream per page (`GET .../events`) that only says "changed"; data is re-read through the authorized API |
| **Agents** | ✅ | `packages/agents`: Analyzer, Strategist, Planner, Marketing, Sales; step, token and cost limits; validated message trail; "facts" without a real source are relabelled as assumptions |
| **Approvals** | ✅ | Policy is plain code. Changes wait for an owner/admin, are bound to a hash of the exact action, run once in the same transaction as the decision, and expire after 7 days. The app's database role cannot edit a request's content |
| AI CEO, Workflows, Tasks, Agents and Approvals screens | ✅ | Real data only, updated live |
| **LLM gateway** | ✅ (mock-tested) | `packages/llm-gateway`: Gemini, xAI, Mistral adapters (plain `fetch`); capability routing; error classification; bounded retry with jittered backoff; fallback; per-provider circuit breaker shared via Redis; auth failures disable a key until it changes; Zod structured output with one repair; cost estimation; monthly business budget + per-workflow budget checked **before** every call; every attempt recorded in `ai_usage` |
| AI API | ✅ | `GET /workspaces/:wid/ai/providers`, `GET .../businesses/:bid/ai/usage`, `PUT .../businesses/:bid/ai/budget` |
| Web app | ✅ | Phase 1 screens + AI usage card (real data only), budget setting, provider status; checked in a browser |
| Lint | ✅ | ESLint 10 flat config, clean |
| Smoke check | ✅ (no keys yet) | `npm run llm:smoke` lists models per configured provider and flags registry ids that don't exist; `--call` sends one tiny prompt each |

### Test results (actually run): 131 passed

* `@nexora/security` 7, `@nexora/shared` 2
* `@nexora/mcp` 4; `@nexora/llm-gateway` 39 (mocked HTTP; 17 cover Ollama, hybrid and private routing): error classification per class, adapter parsing,
  fallback on quota, retry on rate limit, no fallback on invalid request / content filter,
  **acceptance 11** (bad keys tried once each, then no calls at all), circuit breaker,
  key redaction, **acceptance 12** (budget refuses before any HTTP call; workflow budget stops a run),
  schema repair then fallback.
* `@nexora/api` 72 (real Postgres + Redis): Phase 1 suite + usage recording under RLS,
  cross-tenant usage blocked, usage append-only, budgets (default, per business, hard),
  gateway refuses calls once the DB-recorded budget is spent, provider status hides keys.
* `@nexora/agents` 7: policy at every autonomy level, unknown tools, message validation, fact check.
* 18 of the API tests cover workflows with a scripted model and the real database, outbox, scheduler and runner:
  parallel tasks, corrections, skipped tasks, a worker dying mid-task, lost queue jobs, duplicate deliveries,
  pause, cancel, budget stop and retry, private workflows on local AI only, tenant isolation, live updates.
* 11 of the API tests cover agents with a scripted model and the real runner and database: **acceptance 7**
  (a change waits, then runs once even with two simultaneous approvals), **8** (rejected and expired never run),
  **9** (changed content is refused), private runs, cancel, interrupted worker, limits, tenant isolation.
* `next build` passes.

## Live provider check (2026-12-20, `npm run llm:smoke`)

| Provider | Key | Model ids | Live call |
|---|---|---|---|
| Gemini | ✅ | ✅ all 3 exist | ✅ plain call (flash-lite) and structured JSON reasoning call (3.6-flash, ~870 output tokens incl. thinking, ≈$0.007) |
| Mistral | ✅ valid (models listed) | ✅ fixed to `mistral-small-2603`, `mistral-medium-2604` (no "large" model offered) | ❌ "You need a subscription to access this API" (`billing_no_api_budget_configured`). Owner must activate a plan in the Mistral console. Gateway classified it as `quota` correctly |
| Groq | ✅ | ✅ `openai/gpt-oss-20b`, `openai/gpt-oss-120b` | ✅ plain and structured calls (2026-12-21) |
| xAI | none configured | not checked | not run |

Observed: xAI reports a bad key as HTTP 400 `invalid-argument` (not 401); the classifier maps it to `auth` correctly.

## Not verified

* xAI adapter (Responses API request/response shape) — needs a valid key.
* Mistral chat completion response parsing against the live API — needs an active plan.
* **Prices** in `packages/llm-gateway/src/models.js` are estimates from mixed sources
  (higher figure used where they disagree). All costs shown are estimates.

## Not built yet (nothing is simulated)

Phases 5–12: the Researcher (needs a web search provider), memory/pgvector and
embeddings (moved to Phase 6), Creator sandbox, integrations, analytics, billing,
Terraform, CI/CD. The UI labels each with its phase.

## Known issues / decisions to revisit

1. `npm audit`: 4 high findings, all in the Prisma CLI dev dependency. Fix requires
   Prisma 7+ (ARCHITECTURE D2). Revisit in Phase 12.
2. `npm install --workspace` sometimes doesn't record dependencies on the first run into a
   newly created workspace; re-run and check `package.json`.
3. On Windows, `prisma generate` fails while a dev server holds the engine file. The
   postinstall now warns instead of failing; stop servers and run `npm run db:generate`.
4. Members must already have an account to be added (invitations: Phase 11).
5. Rate limiter fails open if Redis is down.
6. Budget checks are estimates, not reservations: parallel calls can overshoot by their combined
   estimates (at most two agents work at once by default).
7. Provider keys are platform-wide env vars. Per-workspace keys (BYOK) are deferred.
8. The web layout needs responsive work below ~900px width (Phase 11).
9. If Redis loses its data, lost jobs are picked up by a safety check about 15 minutes later.
   After a worker crash, its task restarts within about a minute.
10. Agents have no tool that reaches outside NEXORA, and no payment tool exists by design.
11. xAI requests don't set a data-retention flag; check xAI's storage defaults before production.

12. A workflow does not wait for approvals: requested changes run when approved, and later tasks may not see them.

## Exact next steps (Phase 5: Intelligence agents)

1. Owner decision: web search provider for the Researcher (needs a key; compare free tiers first).
2. Search and page-fetch tools (`read` kind) with size limits, blocked private addresses, and URLs as fact sources.
   Private runs must not get them: a search query can leak data.
3. Researcher agent; let the CEO plan research tasks and drop its "nobody can browse the web" rule when it is on.
4. Evaluation set (AGENT_DESIGN §6): sample goals with expected agents and properties, scored on recorded
   replies in tests and optionally live.
5. Tune the prompts of Analyzer, Strategist and Planner using those scores.
