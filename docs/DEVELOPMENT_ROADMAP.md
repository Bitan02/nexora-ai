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
- [x] Local-only mode through Ollama (`LLM_MODE=local`), $0 per call
- [x] Groq provider; hybrid mode with local-only routing for private data
- [x] Claude Code connector (MCP) and saved plans
- Embeddings moved to Phase 6 (needed there; API details unconfirmed now)

## Phase 3 — Agent framework ✅
Analyzer, Strategist, Planner, Marketing and Sales work as single agents. Quality evaluation so far is
the deterministic fact check; scored evaluations move to Phase 5.

Registry, base contract, message schema + persistence, tool registry with
permission enforcement, approval policy engine (payload hash binding), agent
logging, evaluation harness.

## Phase 4 — CEO orchestration ✅
LangGraph graph, Postgres checkpointer, transactional outbox → BullMQ, task DAG
scheduling with parallel dispatch, limits, pause/resume/cancel, stuck-run reaper,
SSE event stream. Acceptance: resume after worker kill; cancel stops dispatch;
budget stop.

## Phase 5 — Intelligence agents ✅
- [x] Researcher with Tavily search and a safe page reader; web addresses as fact sources
- [x] CEO plans research only when search is on and the goal is not private
- [x] Scored evaluations of CEO planning, Analyzer, Strategist, Planner and Researcher; prompts tuned with them
- [x] One live search with a real key

## Phase 6 — Memory ✅
- [x] Upload, safe reading and splitting of PDF, Word, text, Markdown and CSV
- [x] Local embeddings; search by meaning and words; pgvector under forced RLS
- [x] Notes with versions; agents can propose notes behind approval
- [x] Agents cite documents; private ones only in private runs on the local AI
- [ ] OCR for scans, Excel and PowerPoint, S3 storage (when needed)

## Phase 7 — Creator
Projects/files, sandbox runner (Docker locally), build/test execution,
preview, ZIP, GitHub integration (branch + PR behind approval). Built; the first real pull request is still to do.

### Video (owner requirement: cheapest way) — built, except the owner's own film clips
Everything runs on the owner's PC at $0 per video. No generated footage of people or places.
1. **Script**: gateway returns a Zod-validated scene list (narration, on-screen text, visual, duration).
2. **Visuals**: the user's own photos/clips, plus text, charts and brand templates rendered to images.
3. **Voice**: local text-to-speech. Confirm the licence of both engine and voice allows commercial use.
4. **Captions**: timed from the voice audio of each scene.
5. **Assembly**: FFmpeg in a BullMQ job: 9:16, 1:1 and 16:9 MP4, with progress, time limit and cancel.
6. **Review**: preview in Creator Studio; publishing always needs approval.
- Rendering uses the CPU/GPU, so it must not run at the same time as a local AI call.
- Later option, off by default: a paid AI-footage provider, priced and approved per clip.
- Done when: a real MP4 with voice and captions is produced from a business's own data with no paid call.

## Phase 8 — Marketing & Sales
Agents + first integrations (Gmail send with approval, HubSpot, GitHub), leads,
campaigns. Built; still to be tried with real accounts.

## Phase 9 — Finance, Support, Operations
Read-only finance analysis, support ticket flow, ops SOPs. Built; sending
answers still to be tried with a real Gmail account.

## Phase 10 — Approval & governance
Full approval center, autonomy levels per business, business-level member
permissions, Level-4 allow rules, audit review. Built.

## Phase 11 — Product experience
Dashboard, agent control centre, workflow graph, Creator Studio, integrations
centre, analytics, notifications, settings, dark/light polish, invitations by
link, phone layout, CSP with nonces. Built.

## Phase 12 — Production readiness
Security review, load test, Docker hardening, Terraform modules complete,
GitHub Actions CI/CD, backups/DR docs, cost estimate refresh, staging plan.
Built for one small server (the owner's choice). Terraform covers that server, not the
large topology of AWS_ARCHITECTURE §1. Nothing was created at AWS or GitHub.
**No deploy without explicit approval.**

## MVP definition
Phases 1–7 plus the approval center and basic analytics from 10–11.
