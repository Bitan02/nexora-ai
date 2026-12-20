# NEXORA AI — Development Roadmap

Each phase ends only when its tests have actually run and pass, docs are updated,
and PROJECT_STATUS.md records what works and what doesn't.

## Phase 0 — Architecture ✅
- [x] Inspect environment
- [x] ARCHITECTURE, DATABASE_DESIGN, AGENT_DESIGN, API_DESIGN, SECURITY_DESIGN, AWS_ARCHITECTURE, this roadmap

## Phase 1 — Foundation ✅
- [x] npm-workspaces monorepo, Prettier config (ESLint pending, Phase 2), `.env.example`, `.gitignore`
- [x] Docker Compose: Postgres 16 + pgvector, Redis 7
- [x] `packages/database`: Prisma schema (User, Session, Workspace, WorkspaceMember, Business, BusinessProfile, BusinessObjective, AuditLog, IdempotencyKey)
- [x] Migration with roles, grants, RLS policies
- [x] `withTenant` scoped transaction helper
- [x] `packages/security`: argon2id, session tokens, RBAC matrix
- [x] `apps/api`: Express 5, config, logging, errors, auth, workspaces, businesses, objectives, audit, health, rate limit, CSRF header, idempotency middleware
- [x] `apps/web`: Next.js app — login/register, workspace + business switcher, business CRUD, dashboard shell with honest empty states
- [x] Tests: unit (security, rbac, validation) + integration (auth, CRUD, **tenant isolation via API and via RLS directly**)
- [x] Dockerfiles for api/web/worker; worker stub with BullMQ health

## Phase 2 — LLM gateway ✅ (live provider check pending keys)
- [x] Provider adapters: Gemini, xAI Grok (Responses API), Mistral; plain `fetch`
- [x] Model registry + per-capability routing table (cheapest-first)
- [x] Error classification; bounded retries with jitter; fallback; circuit breaker (Redis-shared)
- [x] `ai_usage` + `ai_budgets` with RLS; cost estimation; budget pre-check (business + workflow)
- [x] Zod structured output with one repair attempt
- [x] API: provider status, usage, budget; UI: usage card, budget, provider status
- [x] Mocked-HTTP tests incl. acceptance 11 and 12; ESLint added
- [ ] Live smoke test with real keys (`npm run llm:smoke`)
- Embeddings moved to Phase 6 (needed there; API details unconfirmed now)

## Phase 3 — Agent framework
Registry, base contract, message schema + persistence, tool registry with
permission enforcement, approval policy engine (payload hash binding), agent
logging, evaluation harness.

## Phase 4 — CEO orchestration
LangGraph graph, Postgres checkpointer, transactional outbox → BullMQ, task DAG
scheduling with parallel dispatch, limits, pause/resume/cancel, stuck-run reaper,
SSE event stream. Acceptance: resume after worker kill; cancel stops dispatch;
budget stop.

## Phase 5 — Intelligence agents
Researcher (web search adapter — provider TBD, needs key), Analyzer, Strategist,
Planner with structured outputs and evaluations.

## Phase 6 — Memory
pgvector, document upload (local FS / S3 adapter), chunking, embeddings via
gateway, retrieval with provenance, memory edit/delete/versioning.

## Phase 7 — Creator
Projects/files, sandbox runner (Docker locally), build/test execution,
artifact storage, preview, GitHub integration (branch + PR behind approval).

## Phase 8 — Marketing & Sales
Agents + first integrations (Gmail draft/send with approval, HubSpot), leads,
campaigns.

## Phase 9 — Finance, Support, Operations
Read-only finance analysis, support ticket flow, ops SOPs.

## Phase 10 — Approval & governance
Full approval center, autonomy levels per business, business-level member
permissions, Level-4 allow rules, audit review.

## Phase 11 — Product experience
Dashboard, agent control centre, workflow graph, Creator Studio, integrations
centre, analytics, notifications, settings, dark/light polish.

## Phase 12 — Production readiness
Security review, load test, Docker hardening, Terraform modules complete,
GitHub Actions CI/CD, backups/DR docs, cost estimate refresh, staging plan.
**No deploy without explicit approval.**

## MVP definition
Phases 1–7 plus the approval center and basic analytics from 10–11.
