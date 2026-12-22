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
  llm-gateway/    provider adapters, model registry, routing, fallback, usage/cost (Phase 2)
  agents/         agent registry, tools, approval policy, runner (Phase 3; more agents in 5, 7-9)
  orchestration/  LangGraph CEO graph, workflow commands (Phase 4)
  research/       web search and safe page reading (Phase 5)
  knowledge/      documents and notes: reading files, splitting, search (Phase 6)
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

1. `POST .../businesses/:bid/workflows` writes a `workflows` row and a `workflow.tick` job in `job_outbox` in
   one transaction, and returns `202`.
2. The worker moves outbox jobs to BullMQ. A job may arrive twice; every handler tolerates that.
3. A tick locks the workflow row, runs the LangGraph graph (sync → plan / dispatch / review) on the current
   rows, and commits. It never calls an AI: it only creates `agent_runs` with their own outbox jobs.
4. Planning and reviewing are agent runs of the CEO. Tasks are agent runs of the specialists, in parallel
   where dependencies allow.
5. A finished run stores its result, carries out its actions and adds the next tick in one transaction.
6. Changes that need approval become `approvals` rows. The workflow goes on; the change runs when approved (D20).
7. After each change, the business id is published on Redis and open pages re-read their data (SSE).

A queue submission is never reported as success; only the run's terminal state is.

## 7. Durability and recovery

* Source of truth for workflow state: Postgres (`workflows`, `tasks`, `agent_runs`, `job_outbox`). Redis holds
  only queue state.
* Worker crash: BullMQ delivers the run again, it is closed as `interrupted` (nothing was carried out), and the
  next tick starts a new one.
* Lost queue data: every run also has an `agent.recheck` job in the outbox, due 15 minutes later.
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
| D23 | LangGraph without its checkpointer; the graph runs inside one short transaction per step | The rows already say what is done, so a second copy of the state could only disagree with them. Replaces the planned `WorkflowRun` and `WorkflowCheckpoint` tables. LangSmith tracing is switched off in code. |
| D24 | `job_outbox` has no RLS | The relay needs every tenant's jobs. It holds ids only, and handlers read everything else under RLS. |
| D25 | One review call checks all tasks and writes the report; one correction round | Far fewer AI calls than reviewing each task, which matters on free tiers. |
| D26 | Tavily for web search, behind one small adapter | 1,000 free searches a month without a card (checked 2026-12-21). Exa also needs no card, Brave does, and Gemini 3 search is not on the free API tier. |
| D27 | The agent that reads the web cannot save or change anything, and opens only addresses from search results or the user | A hostile page can influence what the model writes. This way it can't trigger an action or make the model send data out in an address. |
| D28 | Prompts and reply checks live in `packages/agents/src/steps.js`, without a database | The evaluations run exactly what production runs. |
| D29 | One local embedding model (Ollama `embeddinggemma`, 768 numbers) for all documents | Free, works for private text, and one model means one index. Without Ollama, search falls back to words. |
| D30 | Uploaded files live in Postgres, not in a folder | Deleting is one transaction, tenant isolation and backups already cover them, and API and worker need no shared disk. Limits keep it small. |
| D31 | Search joins meaning and words; exact vector scan, no HNSW index | Prices and names need exact words, questions need meaning. One business has few pieces, and an approximate index filtered by tenant can miss matches. The similarity limit of 0.25 was measured on 9 sample questions; revisit with real documents. |
| D32 | Files are parsed in a child process with no environment, read-only access to our code, 512 MB and 60 s | Parsers of untrusted files are a common way in. A hostile file can end only that process. |
| D33 | Passages are looked up before the first AI call | Costs no AI call on small free plans, and also works for the local model, which gets no tools. |
| D34 | Video frames are drawn with sharp and joined by FFmpeg, not by a browser-based renderer | No browser to download and keep running, no company licence to check, about real-time speed on this PC. |
| D35 | Local voice: Kokoro (Apache 2.0), pinned version with checked file hashes, spoken sentence by sentence | $0, allowed for business use. The model cuts long text off silently, and sentence timing gives exact captions without speech recognition. |
| D36 | The AI writes only a script; a person can edit it and starts the video | Wrong claims are cheap to fix before rendering. What the AI wrote is compared with the owner's information in code. |
| D37 | Stopping a video is a database change that the worker watches | Works across processes and after a crash; a late result of a stopped job is thrown away. |
| D38 | Video skills run in the owner's Claude Code, and only the finished MP4 enters NEXORA | Third-party skills are code. This way they never run in our API or worker or see our keys, and any skill can be used or dropped. |
| D39 | Every project version holds all its files as one row | Saving, going back, approving and exporting all work on exactly one state. Projects are small (≤ 500 KB), so the copies cost little. |
| D40 | Generated code runs in a new Docker container per check, with files passed through stdin | No folder of the PC is shared, nothing is left behind, and the image is one we already use. |
| D41 | No package installs in projects | It would need network access and would run strangers' install scripts. Websites and small programs don't need it. |
| D42 | The AI returns files as text between markers, not as JSON | Groq refused whole websites inside JSON. Plain text needs no escaping, costs fewer tokens and an answer that was cut off can be continued. |
| D43 | The preview is data inside JSON, shown in a sandboxed frame with a closed content policy | Served as a page of our own address, AI-written code would run with the rights of the signed-in person. |
| D44 | Only a person can ask to send a project to GitHub, and the worker sends a copy made at approval | Later changes can't slip in, and a text that tricks an agent can't start it. |
| D45 | Agents never see who the leads are, only counts; emails use placeholders filled in on this PC | Free cloud AI can then write emails without any customer data leaving the PC. |
| D46 | Connections belong to one business, and each key has its own data key wrapped by a master key | Matches how businesses are kept apart, and AWS KMS can later replace the local master key without changing the format's idea. |
| D47 | An approval contains every finished email, not the template | The owner approves what people will really read; later edits can't change it. |
| D48 | An email is attempted once when its fate is unclear | Gmail can't recognise a repeat. Writing to someone twice is worse than asking the owner to look in "Sent". |
| D49 | Gmail gets only the permission to send | Reading mail is a restricted permission at Google and would bring strangers' text and private data into NEXORA. |
| D50 | Money figures are calculated by code; the AI only explains them, and they stay on the PC unless the owner allows totals out | Language models miscalculate, and finances are private data. Fixed categories keep customer names out of the totals. |
| D51 | Customer messages are read by one job on the local AI that has no tools; the Support agent gets only numbers | Strangers write these texts. Without tools and without cloud AI, neither a trick nor a leak has anywhere to go. |
| D52 | A procedure is a draft until a person puts it into use; then its text becomes a knowledge note | All agents already read notes, so nothing new is needed, and an AI can't change how the business works by itself. |
| D53 | Access per business is an entry that overrides the workspace role; finance, tickets and leads are closed until opened | One rule to understand. A forgotten setting hides something instead of leaking it. |
| D54 | A level 4 rule names one agent and one action, has a daily limit and an end, and can cover only two internal actions that can be undone | An AI's judgement is no authorization. What a rule can break has to stay small and visible. |
| D55 | An action the AI left out of its final answer never runs by itself; an internal change becomes a request | The AI may have changed its mind, or only forgotten it. A person can tell the difference. |
| D56 | Notifications are worked out from the data at each request, not stored | They always fit what the person may see now, and nothing has to be kept in step. The price is a few queries per look |
| D57 | An invitation is a link that the admin passes on; NEXORA sends no email | Works without a mail service. Sending for the platform itself can come with deployment |
| D58 | A nonce-based CSP, so every page is rendered per request | Pages show private data and are never cached anyway. A list of allowed scripts would be weaker |
| D59 | Charts are small SVG components of our own | Three simple chart types don't need a library, and they work under the strict CSP |
| D60 | Terraform only for one small server; the large topology of AWS_ARCHITECTURE §1 stays a design | The owner wants the lowest cost, and files that nobody has run would only look finished |
| D61 | x86 server (t3a.small) instead of the slightly cheaper ARM one | The images are built and tested on an x86 PC. What was tested is what runs |
| D62 | No SSH, no stored cloud keys: Session Manager, Run Command and short-lived GitHub sign-ins | Nothing to steal or to forget |
| D63 | A backup counts only after it was restored into a temporary database | Backups that were never restored tend to fail when they are needed |
| D64 | Prisma stays at 6.19 with two of its packages forced to fixed versions | Removes the known weaknesses without the large change to version 7 |
| D65 | Instagram is connected through Facebook Login, not Instagram Login | Only this way uploads a file directly. The other one needs the video at a public web address, which a PC at home doesn't have |
| D66 | A post is tied to the SHA-256 of the file and made public at most once; an unclear answer is looked up at Instagram, never repeated | A re-made video can't slip in, and nothing appears twice |
