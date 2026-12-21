# NEXORA AI

A multi-tenant, agentic AI business operating system: one AI CEO plans and
coordinates specialist agents for each of your businesses, with human approval
for anything sensitive.

> **Status:** Phase 1 (foundation) is complete. The AI agents, LLM gateway and
> workflows are **not built yet**. See [PROJECT_STATUS.md](PROJECT_STATUS.md).

## Documentation

| Doc | Contents |
|---|---|
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | What works, what doesn't, next steps |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, components, decisions log, risks |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | Schema, tenancy, Row-Level Security |
| [docs/AGENT_DESIGN.md](docs/AGENT_DESIGN.md) | Agent contract, message protocol, CEO graph, autonomy levels |
| [docs/API_DESIGN.md](docs/API_DESIGN.md) | REST conventions and endpoints |
| [docs/SECURITY_DESIGN.md](docs/SECURITY_DESIGN.md) | Threat model and controls |
| [docs/AWS_ARCHITECTURE.md](docs/AWS_ARCHITECTURE.md) | AWS target design and cost estimate (nothing deployed) |
| [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) | Phase checklist |

## Repository layout

```
apps/api        Express 5 REST API (/api/v1)
apps/web        Next.js 16 frontend
apps/worker     BullMQ worker (skeleton; real processors in Phase 4)
packages/shared     config, errors, logger
packages/database   Prisma schema, migrations (incl. RLS), tenant transaction helpers
packages/security   argon2id, session tokens, RBAC, canonical payload hashing
infrastructure/docker   Dockerfiles + Postgres init script
docs/           design documents
scripts/        env loading, Prisma wrapper, worker ping
```

## Local development

Requirements: Node.js ≥ 22 (developed on 24), npm ≥ 10, Docker Desktop.
No AWS credentials are needed.

```powershell
npm install
Copy-Item .env.example .env        # skip if .env already exists
npm run dev:infra                  # Postgres (port 5442) + Redis (port 6380)
npm run db:migrate                 # applies schema + RLS to the dev database
npm run db:test:prepare            # applies the same to the test database
```

Then in separate terminals:

```powershell
npm run dev:api      # http://localhost:4000/api/v1/health/ready
npm run dev:web      # http://localhost:3000
npm run dev:worker   # optional in Phase 1; check it with: npm run worker:ping
```

Open http://localhost:3000, create an account, then create businesses.

Optional sample data: set `SEED_DEMO_EMAIL` and `SEED_DEMO_PASSWORD` in `.env`,
then `npm run db:seed`. Seeded records are labelled `[DEV SAMPLE]`.

Host ports 5442 and 6380 are used so this stack doesn't collide with other local
Postgres/Redis instances; change them in `docker-compose.yml` and `.env` together.

### Everything in Docker

```powershell
docker compose --profile app up --build
```

Runs migrations, then API, worker and web containers.

## AI providers

`LLM_MODE` in `.env` decides where AI runs. Restart the API after changing it.

**`local`** (free): every call goes to Ollama on this computer; cloud keys are ignored.
Install [Ollama](https://ollama.com/download), then:

```powershell
ollama pull qwen3:4b           # about 2.5 GB, once
npm run llm:smoke -- --call    # checks Ollama and sends one test prompt
```

**`cloud`**: uses the providers below.

Add any of `GEMINI_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY` to `.env` (missing keys
show as "Not configured"; the gateway routes around them). Then:

```powershell
npm run llm:smoke              # free: checks keys and that registry model ids exist
npm run llm:smoke -- --call    # sends one tiny prompt per provider (fractions of a cent)
```

Models, prices and routing live in `packages/llm-gateway/src/models.js`. Each business
has a monthly AI budget (default `LLM_DEFAULT_MONTHLY_BUDGET_USD`, $5); calls that could
exceed a hard limit are refused before they are sent.

## Tests

```powershell
npm test                 # all workspaces
npm run test:unit        # shared + security (no infra needed)
npm run test:integration # API against the nexora_test database (needs dev:infra)
```

Integration tests refuse to run unless `DATABASE_URL` points at `nexora_test`.

## Database roles

* `nexora`: owner; used only for migrations and seeding (`MIGRATION_DATABASE_URL`).
* `nexora_app`: runtime role; **no superuser, no BYPASSRLS**. API and worker use it
  (`DATABASE_URL`), so Row-Level Security applies to every query.
