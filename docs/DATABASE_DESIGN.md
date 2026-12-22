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
| WorkspaceMember | 1 | workspace | (workspace_id, user_id) unique, role: owner/admin/member/viewer; all_businesses |
| BusinessAccess (`business_access`) | 10 ✅ | business | member, role: none/viewer/member/admin, areas: finance/support/sales. Deleted with the membership |
| Business | 1 | workspace | name, slug unique per workspace, industry, description, status, soft delete |
| BusinessProfile | 1 | business | 1:1; target market, products/services, brand voice, region, currency, autonomy_level (1–4) |
| BusinessObjective | 1 | business | title, description, status, priority, target_date |
| BusinessPreference | 4 | business | key/value JSON, e.g. tone, report format |
| AuditLog | 1 | workspace | actor (user/agent/system), action, target, metadata, ip; append-only (no UPDATE/DELETE grant) |
| IdempotencyKey | 1 | user | (user_id, key) unique + route + request hash → stored response, TTL |
| JobOutbox (`job_outbox`) | 4 ✅ | none | kind, workspace, business and reference ids, available_at. Ids only, no RLS (ARCHITECTURE D24) |
| ~~AIProvider, AIModel~~ | — | — | Replaced by the in-code registry (ARCHITECTURE D10) |
| ProviderCredential | later | workspace | per-workspace keys (BYOK); platform keys are env/Secrets Manager for now |
| AiUsage (`ai_usage`) | 2 ✅ | business | one row per provider call: provider, model, capability, agent, outcome, error_kind, tokens, cost_usd numeric(14,8), latency, workflow_run_id, task_id. Append-only |
| AiBudget (`ai_budgets`) | 2 ✅ | business | monthly_limit_usd, hard_limit. Per-workflow limits are passed per run |
| BusinessPlan (`business_plans`) | 2 ✅ | business | title, content (markdown), source (user / claude), created_by_id |
| Agent, AgentVersion, AgentPermission | 3 ✅ | code | defined in `packages/agents/src/registry.js`, not tables; the version is stored on each run |
| AgentConfiguration (`agent_configurations`) | 3 ✅ | business | agent on/off; no row means on |
| AgentRun (`agent_runs`) | 3 ✅ | business | agent, version, instruction, is_private, status, output, error, tokens, cost |
| AgentMessage (`agent_messages`) | 3 ✅ | business | validated messages of a run; append-only |
| Workflow (`workflows`) | 4 ✅ | business | goal, status, budget, assumptions, questions and answer, final output, error |
| Task (`tasks`) | 4 ✅ | business | workflow, position, depends_on, agent, instruction, acceptance, status, revision, feedback. Attempts are `agent_runs` rows |
| TaskDependency | 4 | business | (task_id, depends_on_task_id) unique, acyclic enforced in code |
| TaskExecution | 4 | business | attempt, started/ended, status, error, tokens, cost |
| Approval (`approvals`) | 3 ✅ | business | tool, args, payload_hash, summary, risk, status, expires_at, decision and result. The app may update only the decision columns. rule_id when a rule stood in for a person |
| AutonomyRule (`autonomy_rules`) | 10 ✅ | business | agent, tool, per_day (1–20), expires_at (≤ 90 days), created_by_id, ended_at. One in force per agent and tool; only ending it can be written |
| BusinessMemory (`business_memories`) | 6 ✅ | business | category (8), content, origin (user / agent), is_private, version |
| BusinessMemoryVersion | 6 ✅ | business | every wording; append-only, deleted with the memory |
| KnowledgeDocument (`knowledge_documents`) | 6 ✅ | business | title, type, size, checksum (unique per business), is_private, status, error, note |
| KnowledgeFile (`knowledge_files`) | 6 ✅ | business | the original bytes, apart so lists never load them |
| KnowledgeChunk (`knowledge_chunks`) | 6 ✅ | business | document_id or memory_id (exactly one), ordinal, page, content, is_private, embedding vector(768), embedding_model, words (tsvector, generated) |
| Video (`videos`) | 7 ✅ | business | title, brief, is_private, format, voice, accent, scenes (JSON, checked with Zod), unverified claims, version, stage, progress, error, rendered_version |
| VideoPhoto (`video_photos`) | 7 ✅ | business | a photo of one video, re-encoded; rows can't be changed |
| VideoPost (`video_posts`) | 13 ✅ | business | one approved post on Instagram: account, caption, AI label, version and SHA-256 of the file (the app can't change these), status, address |
| VideoFile (`video_files`) | 7 ✅ | business | the MP4, stored uncompressed so parts can be read quickly |
| Project (`projects`) | 7 ✅ | business | name, kind (website, tool), brief, is_private, version, stage, job, error |
| ProjectVersion (`project_versions`) | 7 ✅ | business | all files as JSON, content hash, summary, origin (ai, claude, person), unverified claims, check result. The app may change only the last two |
| ProjectPublication (`project_publications`) | 7 ✅ | business | a copy of the approved files on its way to GitHub: repo, folder, status, address of the pull request |
| Integration (`integrations`) | 8 ✅ | business | provider, status, account, scopes, settings, error, connected_by. What each can do is code: packages/integrations/src/registry.js |
| IntegrationCredential (`integration_credentials`) | 8 ✅ | business | the encrypted key, separate so that normal reads never touch it |
| Lead (`leads`), LeadActivity (`lead_activities`) | 8 ✅ | business | contact, stage, value, do_not_contact; the history can only be added to |
| Campaign (`campaigns`), ContentItem (`content_items`) | 8 ✅ | business | texts with channel, date, status, unverified claims, version |
| OutboundAction (`outbound_actions`) | 8 ✅ | business | one approved email, answer to a customer or HubSpot contact and what became of it; the app can't change its content |
| ~~Notification~~ | 11 ✅ | — | not stored: worked out from the data (ARCHITECTURE D56). `workspace_members.notifications_seen_at` keeps when a person last looked |
| WorkspaceInvitation (`workspace_invitations`) | 11 ✅ | workspace | token_hash, email, role, all_businesses, invited_by_id, expires_at. Deleted when used; the app can't change it |
| Subscription | 12 | workspace | plan, status, provider ids |
| FinanceEntry (`finance_entries`), FinanceBudget (`finance_budgets`) | 9 ✅ | business | date, kind, category from a fixed list, amount; a limit per category and month. `business_profiles.finance_shared` allows totals to leave the PC |
| Ticket (`tickets`), TicketMessage (`ticket_messages`) | 9 ✅ | business | customer, status, draft, unverified claims, version; messages can only be added |
| Procedure (`procedures`) | 9 ✅ | business | steps, draft or active, link to the knowledge note that agents read |

Embeddings have 768 numbers (`embeddinggemma`). Each row records its `embedding_model`; search compares only rows of
the current model, and "Read again" embeds a document anew after a change of model.

## 3. Indexes and constraints (principles)

* Every business-scoped table: index `(business_id, created_at desc)`; plus
  `(workspace_id)` for policy evaluation.
* Uniques scoped by tenant: `businesses(workspace_id, slug)`.
* Status columns are Postgres enums managed by Prisma.
* No vector index yet: searches cover one business, where an exact scan is fast and complete (D31). GIN index on `words`.
* Soft delete (`deleted_at`) on Business and Project. Documents and memories are really deleted, with file, pieces and versions.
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
