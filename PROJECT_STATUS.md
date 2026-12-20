# NEXORA AI — Project Status

_Last updated: 2026-12-20_

## Current phase

**Phase 1 (Foundation): complete.** Next: **Phase 2 (LLM gateway).**

## Environment (verified)

Windows 11, Node 24.9, npm 11.21, Docker 29.10 / Compose 5.8. pnpm, Terraform and a
local psql are not installed. Host port 5432 is held by a local Postgres and 5433
by another project's container (`nexusai-postgres-1`), so NEXORA uses **5442**
(Postgres) and **6380** (Redis).

## What works (built and tested)

| Area | Status | Evidence |
|---|---|---|
| Monorepo (npm workspaces) | ✅ | `apps/{api,web,worker}`, `packages/{shared,database,security}` |
| Docker Compose infra | ✅ | pgvector/pg16 + Redis 7 healthy; api/worker/web images build. Full `docker compose --profile app up` stack not yet run end to end |
| Prisma schema + migration | ✅ | users, sessions, workspaces, members, businesses, profiles, objectives, audit_logs, idempotency_keys |
| Row-Level Security | ✅ | Forced RLS on all tenant tables; runtime role `nexora_app` (no BYPASSRLS); transaction-local tenant settings |
| Auth | ✅ | Register/login/logout/me; argon2id; hashed opaque session tokens; httpOnly cookie or Bearer; rate limited |
| CSRF | ✅ | `X-Requested-With: nexora` required for cookie/anonymous writes |
| Workspaces + members + RBAC | ✅ | owner/admin/member/viewer; no privilege escalation; last-owner protection |
| Businesses + profiles + objectives | ✅ | CRUD, soft delete, autonomy level stored (enforced from Phase 3) |
| Audit log | ✅ | Append-only for the app role (UPDATE/DELETE denied by grants) |
| Idempotency-Key | ✅ | Replay, body-mismatch 409, in-progress 409 |
| Health | ✅ | `/api/v1/health/live`, `/api/v1/health/ready` (DB + Redis) |
| Worker skeleton | ✅ | BullMQ `system` queue, `ping` job, heartbeat, graceful drain; `npm run worker:ping` verified |
| Web app | ✅ | Login/register, workspace + business switchers, business create/edit/delete, objectives, members; verified in a browser against the real API |

### Test results (actually run, 2026-12-20)

* `@nexora/security` unit: **7 passed**
* `@nexora/shared` unit: **2 passed**
* `@nexora/api` integration (real Postgres + Redis): **31 passed**, including:
  * acceptance 1: one account, multiple businesses
  * acceptance 2 (Phase 1 scope): business A's objectives not visible from business B, at API and DB level
  * acceptance 13: other tenants' resources → 404 via API; RLS blocks reads/writes/updates directly as `nexora_app`
  * no tenant-context leakage across pooled connections
  * regression: user-membership policy must not widen tenant queries (a real bug found and fixed during Phase 1)
* `next build`: passes.

## Not built yet (nothing is simulated)

Everything in Phases 2–12: LLM gateway, agents, CEO orchestration, workflows,
approvals, memory/pgvector, Creator sandbox, integrations, analytics, billing,
Terraform, CI/CD. The UI shows these as disabled nav items labelled with their
phase, and dashboard cards show honest "not built yet" empty states.

## Known issues / decisions to revisit

1. `npm audit`: 4 high findings, all in the **Prisma CLI** dev dependency
   (`@prisma/config` → `effect`, `deepmerge-ts`). Not in the runtime client. Fix requires
   Prisma 7+ (decision D2 in ARCHITECTURE.md). Revisit in Phase 12.
2. `npm install --workspace` sometimes doesn't record dependencies on the first run
   into a newly created workspace package; re-running fixes it. Check `package.json`
   after adding deps.
3. Members can only be added if they already have an account. Email invitations
   arrive with notifications (Phase 11).
4. Rate limiter fails open if Redis is down (readiness reports Redis health).
5. No ESLint config yet (root `lint` script exists). Add in Phase 2.
6. Not a git repository yet.

## Exact next steps (Phase 2: LLM gateway)

1. `packages/llm-gateway`: provider adapter interface (`complete`, `embed`), error
   classifier (`auth | quota | rate_limit | timeout | server | invalid_request | content_filter`).
2. Adapters: Gemini (`@google/genai`), xAI Grok (OpenAI-compatible endpoint), Mistral
   (`@mistralai/mistralai`). Verify each SDK's current API before coding.
3. Migration: `ai_providers`, `ai_models` (capabilities, prices), `ai_usage`, `budgets`
   with RLS + grants.
4. Router: capability tag → candidate models by priority and health; bounded
   retries (exponential backoff + jitter); fallback only on eligible errors; a
   circuit breaker per provider; `auth` errors mark the credential unhealthy, no retry.
5. Budget pre-check (per business and per workflow) before each call; usage + cost
   row after each call (success or failure).
6. Zod-validated structured output with one repair attempt.
7. Tests with mocked HTTP for each error class; acceptance 11 (invalid credentials
   don't loop) and 12 (budget stop) at the gateway level.
8. `scripts/llm-smoke.js`: live call per configured provider, run only when keys exist.
9. Show provider status (configured / unconfigured / unhealthy) in the UI.
