# NEXORA AI — System Architecture

Status: Phase 0 design, authoritative for Phase 1+. Update when a decision changes.

## 1. What the system is

A multi-tenant SaaS where a user states a business objective to a **CEO agent**.
The CEO plans, delegates to specialist agents, supervises their execution as a
**durable workflow**, gates sensitive actions behind **human approval**, and
produces a consolidated report. Everything the agents do is a persisted record
(workflow run, task, task execution, agent message, approval, artifact, AI usage).

## 2. Tenancy model

```
User ──< WorkspaceMember >── Workspace (tenant, billing unit)
                                 └──< Business (isolated business context)
                                         ├── BusinessProfile / Objectives / Preferences
                                         ├── Memory, Knowledge, Workflows, Tasks, Projects ...
                                         └── Integrations, Budgets, AIUsage
```

* **Workspace** is the tenant. The prompt's "Account" concept (one login managing
  several businesses) is a Workspace; we do not add a separate `Account` table.
* **Business** is the isolation unit for memory, workflows and data. Every
  business-scoped row carries both `workspace_id` and `business_id`.
* Isolation is enforced in four layers (see SECURITY_DESIGN.md §2):
  1. API middleware resolves the membership and business from the URL, never from the body.
  2. Services take a `TenantContext` and always filter by it.
  3. PostgreSQL Row-Level Security keyed on `app.workspace_id` / `app.business_id`
     session settings, applied by a non-superuser app role.
  4. Retrieval (pgvector) queries run inside the same RLS-scoped transaction.

## 3. Runtime components

| Component | Tech | Responsibility |
|---|---|---|
| `apps/web` | Next.js 16, React 19, Tailwind 4, shadcn-style components | UI only. Talks to the API over REST + SSE. No business logic. |
| `apps/api` | Express 5, Zod | Auth, REST `/api/v1`, validation, authorization, enqueueing, SSE event stream. Never runs agent work inline. |
| `apps/worker` | BullMQ, LangGraph.js | Executes workflow steps and agent tasks; checkpoints state to Postgres. Horizontally scalable. |
| Creator sandbox (Phase 7) | Separate container runtime (local: Docker; AWS: separate ECS cluster/account) | Runs generated code with no secrets, limited CPU/mem/time/network. |
| PostgreSQL 16 + pgvector | Prisma 6 | System of record, RLS, embeddings. |
| Redis 7 | ioredis, BullMQ | Queues, rate limiting, pub/sub for live events, caching. |
| Object storage | S3 (prod) / MinIO or local FS adapter (dev) | Documents, artifacts, project files. |

```
Browser ──HTTPS──> CloudFront/WAF ──> ALB ──> web (Next.js)
                                        └──> api (Express) ──> Postgres (RLS)
                                                   │  ▲            ▲
                                       enqueue job │  │ SSE        │ checkpoints, records
                                                   ▼  │            │
                                                 Redis (BullMQ, pub/sub)
                                                   │
                                                   ▼
                                               worker(s) ──> LLM gateway ──> Gemini / Grok / Mistral
                                                   │
                                                   └──> sandbox runner (isolated) ──> S3 artifacts
```

## 4. Monorepo layout

npm workspaces (pnpm is not installed on the dev machine; npm 11 workspaces suffice).

```
apps/
  web/        Next.js frontend
  api/        Express REST API + SSE
  worker/     BullMQ consumers, orchestration runtime
packages/
  shared/         config loading, errors, logger, ids, Zod helpers, JSDoc types
  database/       Prisma schema, migrations, RLS SQL, tenant-scoped client helper
  security/       password hashing, session tokens, RBAC permission matrix
  events/         event catalogue, Zod event schemas, outbox publisher
  llm-gateway/    provider adapters, model registry, routing, fallback, usage/cost (Phase 2)
  agents/         agent registry, tools, approval policy, runner (Phase 3; more agents in 5, 7-9)
  orchestration/  LangGraph CEO graph, checkpointer, scheduler (Phase 4)
  memory/         memory + knowledge retrieval, chunking, embeddings (Phase 6)
  integrations/   integration registry, OAuth, adapters (Phase 8+)
infrastructure/
  docker/         Dockerfiles
  terraform/      modules/ + environments/{dev,staging,production}
docs/             design documents
tests/            cross-package integration, e2e, agent evaluations
scripts/          dev and ops scripts
```

Packages are added when their phase starts; empty placeholder packages are not
created ahead of time.

The prompt's per-agent package list (`packages/agents/ceo`, `.../researcher` ...)
is kept as **directories inside `packages/agents`**, not separate npm packages:
agents share one contract and registry, and ten tiny packages add install and
versioning overhead without isolation benefit.

## 5. Language and code conventions

* JavaScript (ES modules, Node 24), JSDoc for types, Zod at every boundary
  (HTTP input, queue payloads, agent messages, LLM structured output, env config).
* TypeScript is not used in application code. Terraform is HCL.
* No business logic in React components or Express route handlers: handlers
  validate → call a service → serialize.
* Provider-specific code lives only in `llm-gateway/providers/*`.
* Orchestration logic lives only in `orchestration`; agents are pure-ish units:
  `(input, context, tools) → structured output`.

## 6. Request and workflow lifecycle

1. `POST /api/v1/businesses/:bid/workflows` validates, writes a `Workflow` +
   `WorkflowRun(status=queued)` + outbox event in one transaction, returns `202`.
2. Outbox relay publishes the BullMQ job `workflow.run` (job id = run id → dedupe).
3. Worker loads the run, restores the LangGraph checkpoint (Postgres), executes
   the next node(s). Each node completion writes a checkpoint.
4. CEO node plans → creates `Task` rows + `TaskDependency` edges. Ready tasks are
   enqueued as `agent.task` jobs (parallel where dependencies allow).
5. Sensitive tool calls create an `Approval` bound to a SHA-256 hash of the exact
   canonical action payload; the run transitions to `waiting_approval` and the
   graph interrupts.
6. API decision on the approval enqueues `workflow.resume`; the executor re-verifies
   the approval, hash and actor permission **at execution time** before acting.
7. Events are persisted (`Event` table) and fanned out via Redis pub/sub to SSE.

A queue submission is never reported as success; only the run's terminal state is.

## 7. Durability and recovery

* Source of truth for workflow state: Postgres (`WorkflowRun`, `WorkflowCheckpoint`,
  `Task`, `TaskExecution`). Redis holds only transient queue state.
* Jobs are idempotent: keyed on `(run_id, node_id, attempt)` / `task_execution_id`.
  External side effects use an idempotency key stored before the call.
* Worker crash: BullMQ stalled-job detection re-delivers; the worker resumes from the
  last checkpoint. A reaper re-enqueues runs stuck in `running` with no live lock.
* Hard limits per run: max iterations, max tool calls, token budget, cost budget,
  wall-clock deadline. Exceeding any → run fails with a typed reason.

## 8. LLM gateway (summary — full design in Phase 2)

All model calls go through `llm-gateway.complete({ task, messages, schema, ctx })`.
Routing picks a model by **capability tag** (`reasoning`, `fast`, `code`,
`summarize`, `classify`, `embed`) and per-agent policy, then provider priority and
health. Errors are classified (`auth`, `quota`, `rate_limit`, `timeout`,
`server`, `invalid_request`, `content_filter`); only `quota`, `rate_limit`,
`timeout`, `server` are eligible for fallback; `auth` marks the provider
credential unhealthy and is never retried. Every call writes an `AIUsage` row
and is checked against business/workflow budgets **before** the call.

## 9. Key technical risks

| Risk | Mitigation |
|---|---|
| Prisma + RLS: Prisma pools connections, so session variables can leak between requests. | Set variables with `set_config(..., true)` (transaction-local) inside an interactive transaction per tenant operation. Integration test asserts no leakage. |
| LangGraph.js checkpointer maturity for Postgres + our tenancy. | Wrap with our own `WorkflowCheckpoint` table (thin custom checkpointer) so state is tenant-scoped and RLS-protected. |
| LLM structured output differs across providers. | Gateway enforces a Zod schema on every response, with one repair retry, then a typed failure. |
| Agent loops / runaway cost. | Deterministic limits in the orchestrator, budget pre-checks in the gateway. |
| Running generated code. | Never in api/worker containers. Separate sandbox runtime, no secrets, no host mounts, network egress deny-by-default. |
| Prompt injection via retrieved content. | Untrusted content wrapped and labelled; tool permissions and approvals are enforced in code, never by the model. |
| Scope: the full vision is very large. | Phased delivery (DEVELOPMENT_ROADMAP.md); each phase ships working, tested slices; placeholders are labelled. |
| Windows dev host. | Everything stateful runs in Docker Compose; scripts are Node, not bash. |

## 10. Decisions log

| # | Decision | Reason |
|---|---|---|
| D1 | npm workspaces | pnpm/yarn not installed; npm 11 is sufficient. |
| D2 | Prisma 6.19 (not 7/8) | Prisma 7+ requires the TS-emitting `prisma-client` generator and driver adapters; 6.x keeps a plain-JS client. Revisit in Phase 12. |
| D3 | Session auth (opaque token, hashed in DB, httpOnly cookie) instead of JWT | Revocable, simple, no key rotation burden. Bearer header also accepted for API clients. |
| D4 | Workspace = tenant; no separate Account table | Avoids a redundant layer. |
| D5 | RLS keyed by transaction-local settings via a non-superuser `nexora_app` role | Defence in depth beneath service-layer checks. |
| D6 | Agents as directories in one `agents` package | One contract/registry; less packaging overhead. |
| D7 | Transactional outbox for events → BullMQ | Avoids "row written but job lost" and vice versa. |
| D8 | Express 5 + SSE (not WebSocket) for live updates | One-directional updates; SSE works through ALB/CloudFront with less infra. |
| D9 | LLM adapters use plain `fetch`, not provider SDKs | Full control of error classification and timeouts; no SDK churn; three small files. |
| D10 | Model registry + routing table in code (`llm-gateway/src/models.js`), not DB tables | Reviewable in git, testable; admin-editable config can come later. Replaces the planned `AIProvider`/`AIModel` tables. |
| D11 | xAI via the Responses API | xAI documents it as the primary text interface; Chat Completions status unclear. |
| D12 | Cheapest-first routing, $5/month default business budget | Owner's cost priority (see AWS_ARCHITECTURE §0). |
| D13 | Provider health shared through Redis | API status and all workers see the same circuit state. |
| D14 | `LLM_MODE=local` runs all AI on Ollama; cloud adapters don't receive their keys | Owner runs free on their own PC first. Withholding keys makes "nothing leaves this computer" structural. Agents request capabilities, so switching to `cloud` needs no agent changes. |
| D15 | One local model (`qwen3:4b`, Apache 2.0, 2.5 GB) for every capability | The owner's GPU has 4 GB; loading several models would swap constantly. |
| D16 | Videos are assembled locally with FFmpeg + local voice, not AI-generated footage | $0 per video; 4 GB of video memory is too little for useful local footage generation. |
| D17 | `LLM_MODE=hybrid`: free cloud tiers for normal work, Ollama for `sensitivity: 'private'` | Lowest cost with usable quality. Private requests are filtered to local providers after any policy, so they fail rather than reach a cloud. Callers must mark private data; the gateway doesn't detect it. |
| D18 | Claude is used through an MCP connector (`apps/mcp`), not as a gateway provider | The owner's Claude Pro plan covers Claude Code but not API calls, and Anthropic doesn't allow apps to run on plan logins. The connector is a client of the API, so roles, isolation and audit apply. |
| D19 | Tools and approvals live in `packages/agents` instead of separate `tools` and `approvals` packages | They only make sense together, and one small package is easier to review. |
| D20 | Approving runs the action in the same database transaction | It runs once or not at all. Future tools that reach outside need an outbox, because a sent email can't be rolled back. |
| D21 | One decision per approval, stored on the `approvals` row | Single approver for now. Column-level grants stop the app from editing what was requested. |
| D22 | Agent actions are part of the validated reply, not provider tool-calling | Works the same on Groq, Gemini and Ollama, and nothing runs until the whole reply is valid. |
