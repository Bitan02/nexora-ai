# NEXORA AI

A multi-tenant, agentic AI business operating system: one AI CEO plans and
coordinates specialist agents for each of your businesses, with human approval
for anything sensitive.

> **Status:** runs on your own PC. All 12 planned phases are built; nothing is deployed. It has: businesses, AI gateway, agents with approvals, AI CEO
> workflows, web research, knowledge base, videos, projects, marketing, sales, finance, support, operations, access per person,
> analytics, notifications and invitations. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for what is missing.

![Overview of a business: goal box for the AI CEO, workflows and requests waiting for approval](docs/screenshots/overview.png)

## Screenshots

| The AI CEO splits a goal into tasks | Changes wait for a person |
|---|---|
| ![Finished workflow with report and task graph](docs/screenshots/workflow.png) | ![Approval requests from three agents](docs/screenshots/approvals.png) |

![Analytics: agent runs per day, failures and estimated cost per agent](docs/screenshots/analytics.png)

The screenshots show the real app with made-up sample data. The businesses, reports and figures in them were not produced by real AI runs.

## Documentation

| Doc | Contents |
|---|---|
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | What works, what doesn't, next steps |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, components, decisions log, risks |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | Schema, tenancy, Row-Level Security |
| [docs/AGENT_DESIGN.md](docs/AGENT_DESIGN.md) | Agent contract, message protocol, CEO graph, autonomy levels |
| [docs/API_DESIGN.md](docs/API_DESIGN.md) | REST conventions and endpoints |
| [docs/SECURITY_DESIGN.md](docs/SECURITY_DESIGN.md) | Threat model and controls |
| [docs/AWS_ARCHITECTURE.md](docs/AWS_ARCHITECTURE.md) | AWS design and cost estimate (nothing deployed) |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Backups, restoring, problems, load test |
| [infrastructure/deploy/README.md](infrastructure/deploy/README.md) | How to put NEXORA on one AWS server |
| [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) | Phase checklist |

## Repository layout

```
apps/api        Express 5 REST API (/api/v1)
apps/web        Next.js 16 frontend
apps/worker     BullMQ worker; runs the agents
packages/shared     config, errors, logger
packages/database   Prisma schema, migrations (incl. RLS), tenant transaction helpers
packages/agents     agent registry, tools, approval policy, runner, evaluations
packages/orchestration   AI CEO workflows
packages/llm-gateway     AI providers, routing, budgets
packages/research   web search and safe page reading
packages/knowledge  documents, notes and search
packages/video  scripts, voice, captions and rendering of short videos
packages/projects  small websites and programs: files, checks, sandbox, preview, GitHub
packages/integrations  Gmail, Instagram, HubSpot and saved connections
packages/crm       leads, campaigns, emails to leads
packages/finance   income, expenses, budgets and reports
packages/operations  customer tickets, procedures and workload
apps/mcp        Claude Code connector
packages/security   argon2id, session tokens, RBAC, canonical payload hashing
infrastructure/docker   Dockerfiles, Caddy (HTTPS), database setup and backup
infrastructure/deploy   release and server scripts
infrastructure/terraform/single-server   the AWS server (never applied yet)
infrastructure/load     load test
.github/workflows       checks for every change; release by hand
docs/           design documents
scripts/        env loading, Prisma wrapper, worker ping
```

## Local development

Requirements: Node.js ≥ 22 (developed on 24), npm ≥ 10, Docker Desktop.
No AWS credentials are needed.

```powershell
npm install --ignore-scripts
npm run db:generate
Copy-Item .env.example .env        # skip if .env already exists
npm run dev:infra                  # Postgres (port 5442) + Redis (port 6380)
npm run db:migrate                 # applies schema + RLS to the dev database
npm run db:test:prepare            # applies the same to the test database
```

Then in separate terminals:

```powershell
npm run dev:api      # http://localhost:4000/api/v1/health/ready
npm run dev:web      # http://localhost:3000
npm run dev:worker   # runs the agents; check it with: npm run worker:ping
```

Open http://localhost:3000, create an account, then create businesses.

Optional sample data: set `SEED_DEMO_EMAIL` and `SEED_DEMO_PASSWORD` in `.env`,
then `npm run db:seed`. Seeded records are labelled `[DEV SAMPLE]`.

The database, Redis, the API and the web app listen on this PC only. Other devices in your network can't reach them,
because the development passwords are public.

Host ports 5442 and 6380 are used so this stack doesn't collide with other local
Postgres/Redis instances; change them in `docker-compose.yml` and `.env` together.

### Everything in Docker

```powershell
docker compose --profile app up --build
```

Runs migrations, then API, worker and web containers.

## Backups

```powershell
npm run db:backup    # writes backups/nexora-<time>.dump and proves that it can be restored
```

Nothing does this by itself on your PC. The backup does not contain `.env`: keep a copy of that file too. More in [docs/RUNBOOK.md](docs/RUNBOOK.md).

## AI providers

`LLM_MODE` in `.env` decides where AI runs. Restart the API after changing it.

| Mode | Normal work | Data marked private |
|---|---|---|
| `hybrid` (current) | Groq and Gemini, then Ollama as last fallback | Ollama only |
| `local` | Ollama only; cloud keys are ignored | Ollama only |
| `cloud` | Groq, Gemini, xAI, Mistral (those with keys) | refused |

Groq (groq.com, keys start with `gsk_`) is not Grok (xAI, keys start with `xai-`).
For Ollama, install it from https://ollama.com/download, then:

```powershell
ollama pull qwen3:4b           # about 2.5 GB, once
ollama pull embeddinggemma     # 622 MB, once: finds passages in your documents
npm run llm:smoke -- --call    # checks every provider with one tiny prompt
```

Free cloud tiers have daily limits, and Google may use free-tier content to improve its products.

## Web search

The Researcher can read any public page whose address you give it. To let it search, create a free key at
https://tavily.com (1,000 searches a month, no card), put it in `.env` as `TAVILY_API_KEY`, and restart the API and worker.

```powershell
node scripts/web-smoke.js --search    # checks page reading and does one search
```

## Projects

Describe a website or a small program under Projects. The AI writes it, and its code is checked in a closed Docker container without internet.
Docker Desktop must run, and the image `node:24-alpine` must be there (`docker pull node:24-alpine`, once). Keep the worker running with `npm run dev:worker`.

Sending a project to GitHub is optional:
1. On GitHub, create a fine-grained token for only the repositories you want, with "Contents" and "Pull requests" set to read and write.
2. In NEXORA, open Integrations and connect GitHub with the token and the repositories (see "Connections" below).
3. Set the business to autonomy level 3. "Ask for approval" on a project then creates a request under Approvals. Approving it opens a pull request; you merge it yourself.

## Connections, leads and emails

Run `npm run setup:key` once. It adds `NEXORA_MASTER_KEY` to `.env`, which encrypts the keys of connected services. Keep a copy of `.env` in a safe place.
Then restart the API and the worker, and open **Integrations** in the business.

* **HubSpot:** create a service key with `crm.objects.contacts.read` and `crm.objects.contacts.write`, and paste it.
* **Gmail:** NEXORA needs its own free registration at Google first:
  1. In the Google Cloud console, create a project and turn on the **Gmail API**.
  2. Set up the consent screen for external users, and add your own address as a test user.
  3. Create an OAuth client of the type "Web application" with the redirect address `http://localhost:3000/api/v1/oauth/google/callback`.
  4. Put its id and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and restart the API and the worker.
  5. Under Integrations, sign in with Google, tick the box for sending emails, and save your signature.

  While the registration is in "Testing", Google ends the connection after 7 days; then sign in again.
* **Instagram** (posting finished videos as Reels, free): it goes through Facebook, because only that way takes the video straight from this PC.
  1. In the Instagram app, switch to a professional account (business or creator). Create a Facebook Page and link the two.
  2. On developers.facebook.com, create an app with your own Facebook account and add the Instagram API **with Facebook login**. The names of the buttons change now and then.
  3. In its Facebook Login settings, enter the redirect address `http://localhost:3000/api/v1/oauth/instagram/callback`.
  4. Put the app ID and the app secret in `.env` as `META_APP_ID` and `META_APP_SECRET`, and restart the API and the worker.
  5. Under Integrations, sign in with Facebook. Tick the Page and the Instagram account, and allow everything that is asked.
  6. Then switch the app to "Live" at Meta: what an app in development mode posts may be visible only to you. Meta may ask for the address of a privacy policy.

  To post: open a finished video in Creator Studio, write the text, ask for approval, and approve it under Approvals. This needs autonomy level 3. Your own account should need no review by Meta.

To write to leads: add or import them under Sales, let the Sales agent write a text, choose leads, look at the finished emails and ask for approval. Sending needs autonomy level 3.
Try it with your own address first.

## Finance, support and operations

* **Finance**: type entries in or import a CSV file from your bank (first line like `date, description, amount`). NEXORA can't pay or move money.
  Figures stay on this PC; under Finance an owner or admin can allow monthly totals for cloud AI and Claude. No replacement for an accountant.
* **Customer Support**: paste what a customer wrote. The AI on this PC (Ollama) drafts an answer. Check it, copy it, or send it through a connected Gmail after an approval (autonomy level 3).
* **Operations**: shows what is stuck and holds your procedures. Press "Put into use" so that all agents know one.

## Who may do what

* **People**: under *Workspace & members*, press "Access" next to a person. Choose which businesses they can open, their role there, and whether they see finance, customer tickets and leads.
  These three are closed for members and viewers until you open them. Owners and admins see everything.
* **Agents**: the autonomy level is in the settings of each business. 1 = advice only, 2 = drafts, and changes inside NEXORA after your approval, 3 = also emails, Instagram, HubSpot and GitHub after your approval,
  4 = like 3, but your rules can let an agent do small internal things without asking.
* **Rules** for level 4 are under *Approvals → Autonomy*. They end by themselves, and you can end them at any time. Emails and other actions outside NEXORA always need a person.
* **All approvals** collects the requests of all your businesses. The **Audit log** shows admins who did what, and when.

## Videos

Creator Studio makes short videos on this PC for free. It needs FFmpeg (`winget install Gyan.FFmpeg`, once) and the local voice:

```powershell
npm run video:setup    # downloads the English voice, about 92 MB, once
```

Keep the worker running with `npm run dev:worker`; the Docker worker can't make videos yet.

## Claude Code connector

Lets your own Claude Code (on your Claude plan, no API key) read your businesses, save plans
and objectives, make videos, write small websites and programs, and save marketing texts and procedures. It cannot send, publish, delete or pay for anything.

1. Start NEXORA: `npm run dev:infra`, then `npm run dev:api`.
2. Sign in once with your **NEXORA** account (lasts 14 days):

   ```powershell
   npm run mcp:login
   ```
3. Open Claude Code in this folder and approve the `nexora` server from `.mcp.json` when asked.
4. Ask, for example: "List my NEXORA businesses", or "Write a 30-day plan for X and save it to NEXORA",
   or "Make a 30-second video about our offer for X". For videos the worker must run too: `npm run dev:worker`.
   With a video skill in Claude Code: "Make a launch video for X with that skill and import it into NEXORA".

Video skills that work with this: HyperFrames (motion graphics) and ffmpeg-skill (editing your own clips). They run in your Claude Code, not in NEXORA.

The session token is stored in `~/.nexora/mcp-session.json`, never in the repository.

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
npm run eval:live -w @nexora/agents   # scores the agents with real AI (uses free-tier quota)
npm run test:integration # API against the nexora_test database (needs dev:infra)
```

Integration tests refuse to run unless `DATABASE_URL` points at `nexora_test`.

## Database roles

* `nexora`: owner; used only for migrations and seeding (`MIGRATION_DATABASE_URL`).
* `nexora_app`: runtime role; **no superuser, no BYPASSRLS**. API and worker use it
  (`DATABASE_URL`), so Row-Level Security applies to every query.
