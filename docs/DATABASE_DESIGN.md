# NEXORA AI — Database Design

PostgreSQL 16 + pgvector, accessed through Prisma 6. Tables are added in the phase
that first needs them (column "Phase"). Names: Prisma models in PascalCase, tables
and columns in snake_case via `@@map` / `@map`. Primary keys are UUIDs
(`gen_random_uuid()`); timestamps are `timestamptz`.

## 1. Tenancy columns and RLS

* Workspace-scoped tables carry `workspace_id`.
* Business-scoped tables carry `workspace_id` **and** `business_id`, with a composite
  FK `(business_id, workspace_id) → businesses(id, workspace_id)` so a row can never
  point at a business in another workspace.
* RLS is enabled and **forced** on every tenant table. Policy (business-scoped):

```sql
USING (
  workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND (
    nullif(current_setting('app.business_id', true), '') IS NULL
    OR business_id = nullif(current_setting('app.business_id', true), '')::uuid
  )
)
```

  If `app.workspace_id` is unset, `workspace_id = NULL` is never true → zero rows.
* Two DB roles: `nexora` (owner, runs migrations) and `nexora_app` (runtime;
  `NOSUPERUSER NOBYPASSRLS`). The API and worker connect as `nexora_app`.
* `users`, `sessions` and `idempotency_keys` are global (keyed by user, not tenant
  data) and are accessed only through the auth/idempotency services.
* A third setting, `app.user_id`, lets a user read **their own** membership rows and
  the workspaces they belong to before a workspace is selected (extra `FOR SELECT`
  policies on `workspace_members` and `workspaces`). All writes still require
  `app.workspace_id`.
* Helper SQL functions `app_workspace_id()`, `app_business_id()`, `app_user_id()`
  read these settings; policies use them.
* Writes to a new workspace: the API generates the workspace UUID first and sets
  `app.workspace_id` to it inside the creating transaction, so the `WITH CHECK`
  clause holds.

## 2. Model catalogue

| Model | Phase | Scope | Notes |
|---|---|---|---|
| User | 1 | global | email (citext unique), password_hash (argon2id), name, status |
| Session | 1 | global | token_hash (sha256, unique), user_id, expires_at, revoked_at, ip, user_agent |
| Workspace | 1 | tenant root | name, slug (unique), plan |
| WorkspaceMember | 1 | workspace | (workspace_id, user_id) unique, role: owner/admin/member/viewer |
| Business | 1 | workspace | name, slug unique per workspace, industry, description, status, soft delete |
| BusinessProfile | 1 | business | 1:1; target market, products/services, brand voice, region, currency, autonomy_level (1–4) |
| BusinessObjective | 1 | business | title, description, status, priority, target_date |
| BusinessPreference | 4 | business | key/value JSON, e.g. tone, report format |
| AuditLog | 1 | workspace | actor (user/agent/system), action, target, metadata, ip; append-only (no UPDATE/DELETE grant) |
| IdempotencyKey | 1 | user | (user_id, key) unique + route + request hash → stored response, TTL |
| Event (outbox) | 4 | business | type, payload, correlation_id, published_at — transactional outbox; relay uses a dedicated BYPASSRLS role |
| ~~AIProvider, AIModel~~ | — | — | Replaced by the in-code registry (ARCHITECTURE D10) |
| ProviderCredential | later | workspace | per-workspace keys (BYOK); platform keys are env/Secrets Manager for now |
| AiUsage (`ai_usage`) | 2 ✅ | business | one row per provider call: provider, model, capability, agent, outcome, error_kind, tokens, cost_usd numeric(14,8), latency, workflow_run_id, task_id. Append-only |
| AiBudget (`ai_budgets`) | 2 ✅ | business | monthly_limit_usd, hard_limit. Per-workflow limits are passed per run |
| BusinessPlan (`business_plans`) | 2 ✅ | business | title, content (markdown), source (user / claude), created_by_id |
| Agent | 3 | global | key (ceo, researcher…), name, role description |
| AgentVersion | 3 | global | agent_id, version, input/output schema JSON, default model policy |
| AgentConfiguration | 3 | business | agent enabled, version pin, model policy override, limits |
| AgentPermission | 3 | business | agent × tool × mode (read / draft / execute_with_approval / auto) |
| AgentMessage | 3 | business | the validated message contract (ARCHITECTURE §6, AGENT_DESIGN §3) |
| Workflow | 4 | business | objective text, title, created_by, status |
| WorkflowRun | 4 | business | status, limits JSON, consumed tokens/cost, started/ended, failure_reason, lock owner+heartbeat |
| WorkflowCheckpoint | 4 | business | run_id, checkpoint_id, parent_id, state JSONB, created_at |
| Task | 4 | business | run_id, agent_key, title, input JSON, status, output JSON, attempt count |
| TaskDependency | 4 | business | (task_id, depends_on_task_id) unique, acyclic enforced in code |
| TaskExecution | 4 | business | attempt, started/ended, status, error, tokens, cost |
| Approval | 3/10 | business | action type, destination, payload JSONB, payload_hash, risk, status, expires_at, requested_by_task |
| ApprovalDecision | 3/10 | business | approval_id, user_id, decision, reason; executed_at, execution_result |
| BusinessMemory | 6 | business | category (12 categories), content, provenance: verified / user_provided / ai_assumption / recommendation / approved_decision, version, supersedes_id, embedding vector(768), deleted_at |
| KnowledgeDocument | 6 | business | title, mime, storage key, status, checksum |
| KnowledgeChunk | 6 | business | document_id, ordinal, content, token_count, embedding vector(768), metadata |
| Project | 7 | business | Creator project: name, kind, repo link |
| ProjectFile | 7 | business | path, content hash, storage key, size |
| Artifact | 7 | business | type, storage key, produced_by_task, checksum |
| Integration | 8 | business | provider key, status, scopes, connected_by |
| IntegrationCredential | 8 | business | encrypted token blob ref, expires_at, refresh state |
| IntegrationCapability | 8 | global | provider × capability × action kind (read/create/update/execute) |
| Notification | 11 | workspace | user_id, type, payload, read_at |
| Subscription | 12 | workspace | plan, status, provider ids |
| Customer, Lead, Campaign, SalesActivity, SupportTicket | 8–9 | business | domain records |

Embedding dimension 768 matches Gemini `text-embedding-004`-class models; the
column dimension is fixed per deployment and recorded with each row's
`embedding_model` so re-embedding can be done in place.

## 3. Indexes and constraints (principles)

* Every business-scoped table: index `(business_id, created_at desc)`; plus
  `(workspace_id)` for policy evaluation.
* Uniques scoped by tenant: `businesses(workspace_id, slug)`.
* Status columns are Postgres enums managed by Prisma.
* HNSW index on embedding columns (`vector_cosine_ops`), always queried with a
  `business_id` predicate.
* Soft delete (`deleted_at`) on Business, BusinessMemory, KnowledgeDocument, Project.
  Audit log and AI usage are never deleted by the app.

## 4. Transactions

* Tenant operations run in `withTenant(ctx, fn)`: an interactive Prisma transaction
  that first calls `set_config('app.workspace_id', …, true)` and optionally
  `app.business_id`. Settings vanish at commit, so pooled connections cannot leak
  tenant context.
* Write + outbox event happen in the same transaction.

## 5. Migrations

* Prisma Migrate owns the schema. RLS policies, roles, grants and extensions are
  written as raw SQL inside migration files (Prisma passes them through).
* Seed script creates a demo user/workspace/business **only in development** and
  labels them `[DEV SAMPLE]`.
