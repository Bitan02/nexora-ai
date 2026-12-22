# NEXORA AI — Project Status

_Last updated: 2026-12-21_

## Current phase

**All 12 planned phases are built. Nothing is deployed, and nothing was created at AWS or GitHub.** Phase 12 brought a security review, a hardened production stack,
tested backups, a load test, automated checks and the files for one small AWS server.
No real Gmail, Instagram, HubSpot or GitHub account is connected yet, so sending (also answers to customers) and posting are tested only against stand-ins.
Added after the phases (2026-12-21): posting finished videos on Instagram, always after an approval.
Every number on the overview and in Analytics is counted from recorded work; only AI costs are estimates, and they are labelled so.
Finance records and explains money but can't move it. Customer messages are read only by the AI on this PC. Procedures reach the agents once a person puts them into use.
An email or a HubSpot contact leaves only after an approval that shows exactly what goes out.
An admin decides per person and business who sees finances, customer tickets and leads; for members and viewers they are closed at first.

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
| Finding passages in documents | Ollama `embeddinggemma` (622 MB) on the owner's PC, for all documents |

* Groq and Gemini verified live, including structured output on both Groq models.
* Ollama `qwen3:4b` verified live with private routing (only 127.0.0.1 contacted): sorting and a
  structured plan were valid. About 72% fits on the GPU; the first call after loading took over a minute,
  later ones 10–25 s. Its plan assigned some steps to the wrong agent, so don't rely on it for planning.
* Live workflow on 2026-12-21 (sample business, Gemini and Groq): 4 tasks and a report in 6 minutes, including a worker
  killed mid-task that recovered in about a minute. Gemini calls took 20-70 s with some server errors; Groq 3 s.
* Live research on 2026-12-21: the Researcher read a Wikipedia page through the app and answered in 50 s with sourced facts.
* Live memory on 2026-12-21 (sample files, since deleted): PDF, Markdown and text were searchable within seconds; searches took 0.1-0.4 s.
  A cloud agent quoted and cited the PDF and did not know what a private file said; a private run on `qwen3:4b` found it in 35 s.
* Live evaluation on 2026-12-21 after Phase 6: 56 of 56 checks passed in the last run of each of 11 cases (Groq; Gemini's free quota was used up). Five cases first
  stopped at Groq's limit of 8,000 tokens a minute, so run cases one by one. One planning check was too strict (it missed indirect dependencies) and was corrected.
* Earlier live evaluation: 48 of 48 checks passed in the last run of each case, after fixing two weak prompts and two flawed checks. The Gemini free quota ran out during it, so later cases ran on
  Groq `gpt-oss-120b` (3-5 s per call; its free plan allows 8,000 tokens a minute, so parallel tasks can wait a minute).
  These checks test basic properties, not business quality.
* Live agent runs on 2026-12-21 (sample business): Strategist on Gemini 71 s incl. a real approval; Marketing on
  Groq 1.8 s; private Sales run on Ollama 57 s. The local model claimed details in the request were missing: review its work.
* The connector was tested end to end over stdio against the real API and test database.
* Whether the Gemini key is on Google's free tier can't be seen from here. Costs shown are always
  estimated at paid prices, and the $5 monthly limit applies to that estimate.
* The installed `qwen2.5:3b` has a research licence: don't use it for business work.
* The earlier "xAI key" was a Groq key; it is now in `GROQ_API_KEY`.
* Live videos on 2026-12-21 (sample business, since deleted): a script from Groq in a few seconds, then a 15-second 9:16 video in about
  17 s (0.8 MB), with stop, retry, seeking and download checked in the browser. The other two shapes were rendered and looked at.
* Live connector test on 2026-12-21 (temporary account, since deleted): a script written through the connector became an 8-second 1:1 video in 16 s;
  an invented "250 brokers" was marked; an MP4 made elsewhere was imported.
* A private script on `qwen3:4b` took about 70 s and **invented a phone number, a website and "thousands of brokers"**. The check now marks
  numbers, phone numbers, addresses and such words that are not in the owner's information, but it can't find every invented claim.
* Live projects on 2026-12-21 (sample business, since deleted; Groq, because the free quotas of Gemini and Mistral were used up): a two-page website in about 10 s, a change to it in
  4 s, and a small program whose 6 tests passed in the sandbox. The Creator agent wrote a brief and started a website itself. The website contained an **invented email address and delivery times**; all were marked.
  In a browser, a hostile page in the preview could not reach the sign-in, NEXORA, the internet or the surrounding page.
* Live Phase 8 check on 2026-12-21 (sample business, since deleted): the Marketing agent saved a campaign with 3 texts and the Sales agent an email within seconds.
  The AI **invented "60% of buyers" and "30% more views"**; both were marked. Preview and approval were clicked through with a placeholder connection; nothing could be sent.
* Live Phase 9 check on 2026-12-21 (sample business, since deleted): 12 rows imported from a CSV file and an unreadable one reported. The Operations agent (Groq) saved a procedure in about 4 s.
  A private Finance run on `qwen3:4b` took 67 s with correct figures, but it called the unfinished month a "drop". After the running month was given to it separately, a repeat compared only full months. It still misread one detail (days passed), so check what it writes.
  A ticket with a planted instruction got a draft from `qwen3:4b` that confirmed nothing. It **invented "by tomorrow"**, which was not marked; promised times are marked now. A second draft followed the procedure that had been put into use. The approval screen was checked with a placeholder connection; nothing could be sent.
  With both local jobs at once the draft took about 2 minutes, and its document search fell back to words only, because the embedding model did not answer in time.
* Live Phase 10 check on 2026-12-21 (sample business, test data since deleted): approval screens, rules, access panel and audit filters were used in a browser.
  Groq's `gpt-oss-120b` **said "both decisions have been recorded" although it had recorded nothing**: it named the actions first and dropped them in its last answer.
  Such internal changes now reach the owner as a request with a warning, never by a rule; other dropped actions are shown as not done. Repeated with the real AI: both notes arrived as requests.
  An action carried out by a rule was seen only in tests with a scripted AI, not yet with a real one.
* An agent run ticked as private uses only Ollama, takes no actions, and its saved plan stays private
  (hidden from cloud agents and the Claude connector). The user has to tick it; nothing detects private data.

## Cost priority

The owner wants the cheapest workable hosting and has $200 of AWS credits. Plan: one
small server (docs/AWS_ARCHITECTURE.md §0), cheapest-first model routing, low default
AI budget ($5/business/month). Don't deploy before the MVP works locally.

## What works (built and tested)

| Area | Status | Evidence |
|---|---|---|
| Monorepo (npm workspaces) | ✅ | `apps/{api,web,worker}`, `packages/{shared,database,security,llm-gateway,agents,orchestration,research,knowledge,video,projects,integrations,crm}` |
| Docker Compose infra | ✅ | pgvector/pg16 + Redis 7 healthy; listen on this PC only |
| **Production stack** | ✅ on this PC | `docker-compose.prod.yml`: Caddy (HTTPS), web, API, worker, migrations, Postgres, Redis. Started from nothing, used from outside, stopped, removed and restored |
| **Backups** | ✅ | `npm run db:backup`: each one is restored into a temporary database at once. Drill on this PC: stack and database deleted, everything back in 33 seconds (small database) |
| **Automated checks** | ⚠️ never run on GitHub | `.github/workflows`: tests, packages, keys in commits, images, Terraform. The files pass actionlint, and the same tools ran on this PC |
| **AWS server** | ⚠️ never applied | Terraform for one server (valid), release with return to the previous version (tested with stand-ins for AWS), nightly backup to S3 |
| **Load test** | ✅ | 120 people at once on this PC: no errors, 95 % of API answers within 150 ms |
| Prisma schema + migrations | ✅ | Phase 1 tables + `ai_usage`, `ai_budgets` |
| Row-Level Security | ✅ | Forced RLS on all tenant tables incl. AI tables; runtime role `nexora_app` (no BYPASSRLS) |
| Auth, CSRF, RBAC, workspaces, businesses, objectives, audit, idempotency, health | ✅ | Phase 1 |
| Worker | ✅ | Moves jobs from the `job_outbox` table to BullMQ; queues `agent-runs` (2 at once), `workflows`, `documents`, `videos`, `projects` and `outbound` (1 at a time), `system`; heartbeat, graceful drain |
| **AI CEO workflows** | ✅ | `packages/orchestration` (LangGraph): plan checked in code (cycles, unknown agents), parallel tasks, one round of corrections, one question round, pause, resume, cancel, retry, budget per workflow. State is only in Postgres, so any worker can continue |
| Live updates | ✅ | One SSE stream per page (`GET .../events`) that only says "changed"; data is re-read through the authorized API |
| **Agents** | ✅ | `packages/agents`: Researcher, Analyzer, Strategist, Planner, Marketing, Sales, Creator; step, token and cost limits; validated message trail; "facts" without a real source are relabelled as assumptions |
| **Web research** | ✅ live search and reading checked; no whole research goal run yet | `packages/research`: Tavily search; page reader that refuses private addresses at connection time, on every redirect; size, time and type limits. Only the Researcher has it, and it has no tool that saves or changes anything. It opens only addresses from search results or the user. Never used for private work |
| **Knowledge Base** | ✅ | `packages/knowledge` + screen: PDF, Word, text, Markdown and CSV up to 10 MB; notes with every earlier wording; search by meaning and by words together, by words only while Ollama is off. Files are read in a separate process without keys or file access, with memory and time limits. Agents get fitting passages before their first AI call and can search for more; a fact may cite a document only if the agent was shown it. Agents can propose notes, a person approves them |
| **Creator Studio: videos** | ✅ outside Docker | `packages/video` + screen: AI or hand-written script, editable scenes, own photos, lists and bar charts, 4 English voices (Kokoro, local), captions, 9:16, 1:1 and 16:9 MP4 with FFmpeg; progress, stop, 15-minute limit, download |
| **Videos through Claude** | ✅ | `apps/mcp`: Claude writes the script itself (no other AI is used), adds photos, starts the video and follows it, or imports a finished MP4 made with a video skill. Claims that are in no profile or document are returned to it as "check with the user". Private videos are hidden from it |
| **Projects** | ✅ outside Docker | `packages/projects` + screen: the AI writes a static website or a small Node.js program, the checks run, and the AI repairs what they find (at most 4 calls). Last 20 versions with "go back", file editor, preview, ZIP. Invented numbers and contact details are marked until corrected or confirmed. The Creator agent (also in CEO workflows) can start a project from autonomy level 2 |
| **Sandbox** | ✅ | One throw-away Docker container per check from `node:24-alpine`: no network, no mounts, no keys, no root, read-only, 256 MB, 1 CPU, 128 processes, 45 s. Attacked in tests with real containers. Never downloads an image; without Docker a project is shown as "Not checked" |
| **Projects through Claude** | ✅ mock-tested | `apps/mcp`: list, read, create and change projects. Claude writes the files itself. Private projects are hidden from it |
| **GitHub** | ⚠️ not tried live | A person asks, an owner or admin approves, then the worker opens a pull request in a repository listed in this business's connection. Needs autonomy level 3, passed checks and no open claims. Agents can never ask for it. Never merges or deletes |
| **Connections** | ⚠️ only the refusal of a wrong GitHub token was tried live | `packages/integrations` + Integrations screen: Gmail (sign-in at Google, permission to send only), HubSpot and GitHub (key, tried out before it is saved). One per service and business. Keys are encrypted with `NEXORA_MASTER_KEY` and never shown again |
| **Sales** | ✅ | `packages/crm` + screen: leads with stages, value, history and "do not contact", CSV import, HubSpot import. Agents see only numbers about leads, never who they are |
| **Emails to leads** | ⚠️ sending not tried live | One text with `{{first_name}}`, `{{name}}`, `{{company}}`, filled in on this PC. At most 20 per approval and 40 in 24 hours. Agents write drafts but can never ask to send. An email whose fate is unclear is never sent again |
| **Marketing** | ✅ | Campaigns with finished texts and dates, written by the Marketing agent, Claude or the owner. Invented numbers are marked and block "ready" and sending. Texts are copied by hand: nothing here is published |
| **Posting on Instagram** | ⚠️ never tried with a real account | Creator Studio → text → approval that shows the video and the text → the worker uploads the file from this PC and posts it as a Reel. Tied to the exact file, at most once, 10 in 24 hours, needs autonomy level 3. Agents can never ask for it. The connection goes through Facebook and needs the owner's own free app at Meta |
| **Agent evaluations** | ✅ | `packages/agents/evals`: 11 cases with the real prompts and checks; real replies are recorded and replayed in the tests |
| **Approvals** | ✅ | Policy is plain code. Changes wait for an owner/admin, are bound to a hash of the exact action, run once in the same transaction as the decision, and expire after 7 days. The app's database role cannot edit a request's content |
| **Approval center** | ✅ | Per business and for all businesses together: where it goes, what happens, who asked, who decided, what became of it. The person's access is checked again in the same transaction as the decision |
| **Access per business** | ✅ | Role per business (none, viewer, member, admin) and three areas (finance, tickets, leads), checked on the server; no access looks like "not found". Agents get no figures for work of a person without Finance |
| **Autonomy level 4** | ✅ tested with a scripted AI | An admin can let one agent do one action without asking: at most 20 times in 24 hours, for at most 90 days. Only saving a note and activating a goal can be covered. Every use is in the approvals and the audit log |
| **Audit review** | ✅ | For admins, per workspace and business: filters for subject, person or agent, business and dates, with names. The app can't change or delete entries |
| **Overview and Analytics** | ✅ | Work done, agents, failures, AI use and business figures for 7, 30 or 90 days, compared with the days before. Counted in the database, nothing invented; areas a person may not see are left out. Every chart also has a table |
| **Notifications** | ✅ | Bell and page: approvals, questions, failed and finished work. Worked out from the data and the person's access each time, so nothing is shown twice or kept after access ends. Only inside the app |
| **Invitations** | ✅ | A one-time link for one email address, valid 7 days, never as owner. Checked in the browser from the link to the new member. NEXORA sends no email: the admin passes the link on |
| **Own account** | ✅ | Name, password (ends the other sessions), list of sessions, sign out everywhere else |
| **Workflow graph, agent performance** | ✅ | Which task waits for which; runs, success, time and cost per agent, with filters |
| **Page security (CSP)** | ✅ | A new random number per page; other scripts can't run. Checked with the production build. Previews of projects run in an empty frame without network, cookies or access |
| **Phone layout** | ✅ | The business and settings pages were measured at 375 px without sideways scrolling; menu as a drawer |
| AI CEO, Workflows, Tasks, Agents and Approvals screens | ✅ | Real data only, updated live |
| **LLM gateway** | ✅ (mock-tested) | `packages/llm-gateway`: Gemini, xAI, Mistral adapters (plain `fetch`); capability routing; error classification; bounded retry with jittered backoff; fallback; per-provider circuit breaker shared via Redis; auth failures disable a key until it changes; Zod structured output with one repair; cost estimation; monthly business budget + per-workflow budget checked **before** every call; every attempt recorded in `ai_usage` |
| AI API | ✅ | `GET /workspaces/:wid/ai/providers`, `GET .../businesses/:bid/ai/usage`, `PUT .../businesses/:bid/ai/budget` |
| Web app | ✅ | Phase 1 screens + AI usage card (real data only), budget setting, provider status; checked in a browser |
| Lint | ✅ | ESLint 10 flat config, clean |
| Smoke check | ✅ (no keys yet) | `npm run llm:smoke` lists models per configured provider and flags registry ids that don't exist; `--call` sends one tiny prompt each |

### Test results (actually run): 383 passed

* `@nexora/security` 11 (with encryption of keys and access per business), `@nexora/shared` 2
* `@nexora/mcp` 11; `@nexora/llm-gateway` 43 (mocked HTTP; 17 cover Ollama, hybrid and private routing): error classification per class, adapter parsing,
  fallback on quota, retry on rate limit, no fallback on invalid request / content filter,
  **acceptance 11** (bad keys tried once each, then no calls at all), circuit breaker,
  key redaction, **acceptance 12** (budget refuses before any HTTP call; workflow budget stops a run),
  schema repair then fallback.
* `@nexora/api` 213 (real Postgres + Redis): Phase 1 suite + usage recording under RLS,
  cross-tenant usage blocked, usage append-only, budgets (default, per business, hard),
  gateway refuses calls once the DB-recorded budget is spent, provider status hides keys.
* `@nexora/agents` 23: policy at every autonomy level, unknown tools, message validation, fact check, 11 replayed evaluations.
* `@nexora/research` 8: private and disguised addresses, redirects, limits, page text, Tavily errors without key leaks.
* `@nexora/knowledge` 7: real PDF, Word and text files, damaged files, a zip bomb, time limit, blocked file and program access, splitting text.
* `@nexora/video` 14: script checks, invented claims, captions, photos without location data, real MP4s with FFmpeg, stop and cleanup, the real voice.
  The FFmpeg and voice tests are skipped on a PC without them.
* `@nexora/projects` 20: file rules, secrets, broken links, invented claims, closed preview, replies of the AI, GitHub steps (stand-in), and 7 tests that attack the
  sandbox with real containers (skipped on a PC without Docker or the image).
* 16 of the API tests cover projects with a scripted AI and sandbox: repair, cut-off answers, stop and restart, versions, roles, isolation, approval before GitHub.
* 9 of the API tests cover Instagram with a stand-in for Meta: key of one page only, choice of account, approval, exact file and account, no repeats after a lost answer or a stop, roles, isolation.
* `@nexora/integrations` 15: Instagram sign-in, upload and refusals, hidden recipients, Google sign-in, unclear and refused sends, HubSpot paging and saving (stand-ins).
* `@nexora/crm` 7: CSV files, lead fields, filling in emails.
* 19 of the API tests cover Phase 8: encrypted keys, sign-in state used once, roles, isolation, exact emails after approval, no repeats after a crash or lost answer,
  "do not contact" up to the last moment, daily limit, invented claims.
* `@nexora/finance` 7: sums, outlook, bank files, unclear dates. `@nexora/operations` 2: marked claims, ticket fields.
* 14 of the API tests cover Phase 9: figures stay on this PC unless allowed, single entries never leave, roles, isolation, drafts only on local AI, exact answer after approval,
  no repeats, changed tickets and addresses, procedures in use, numbers without names.
* 20 of the API tests cover Phase 10: closed areas, roles per business, money figures in results, rules and their limits (also with two runs at once), approval center,
  audit filters, and that every address of the API names the permission it needs.
* 12 of the API tests cover Phase 12: unsafe settings refused, registration by invitation, first account from the terminal, limits per address and without Redis,
  broken requests, removal of expired rows.
* 14 of the API tests cover Phase 11: figures and time zones, closed areas in figures and notifications, invitations (once, expired, other address, no owner, inviter
  without rights), password and sessions.
* 11 of the API tests cover videos with a scripted AI and renderer: isolation, roles, versions, stop, private scripts, repeated jobs, playing parts of a file.
* 15 of the API tests cover documents and notes with the real database and a scripted embedding model: isolation, roles,
  duplicates, deletion, model off, private content, invented sources, approval of notes.
* 8 of the API tests cover research: sources, invented addresses, limits, search quota, private work, use in workflows.
* 18 of the API tests cover workflows with a scripted model and the real database, outbox, scheduler and runner:
  parallel tasks, corrections, skipped tasks, a worker dying mid-task, lost queue jobs, duplicate deliveries,
  pause, cancel, budget stop and retry, private workflows on local AI only, tenant isolation, live updates.
* 14 of the API tests cover agents with a scripted model and the real runner and database: **acceptance 7**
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

Billing and everything else that strangers would need (SECURITY_DESIGN §13), and Terraform for the large AWS topology.

## Known issues / decisions to revisit

1. `npm audit`: no findings. Two packages of the Prisma command line are forced to fixed versions (`overrides`, ARCHITECTURE D64).
2. `npm install --workspace` sometimes doesn't record dependencies on the first run into a
   newly created workspace; re-run and check `package.json`.
3. On Windows, `prisma generate` fails while a dev server holds the engine file. The
   postinstall now warns instead of failing; stop servers and run `npm run db:generate`.
4. Invitation links are passed on by hand, and email addresses are not verified: whoever has the link can register with the invited address.
   An invited person also gets a workspace of their own.
5. While Redis is down, each API process counts requests for itself. Somebody who keeps trying a wrong password can lock that address out for up to 15 minutes.
6. Budget checks are estimates, not reservations: parallel calls can overshoot by their combined
   estimates (at most two agents work at once by default).
7. Provider keys are platform-wide env vars. Per-workspace keys (BYOK) are deferred.
8. Notifications are only inside the app: no email, no push. The bell looks for news about once a minute, not at once.
9. If Redis loses its data, lost jobs are picked up by a safety check about 15 minutes later.
   After a worker crash, its task restarts within about a minute.
10. Agents can read public web pages, but have no tool that sends, publishes or pays, by design. Search words
    go to Tavily, so business details an agent puts in a query leave the PC; the prompt forbids customer details.
11. xAI requests don't set a data-retention flag; check xAI's storage defaults before production.

12. A workflow does not wait for approvals: requested changes run when approved, and later tasks may not see them.

13. Pages that need JavaScript, PDFs and sites that block bots can't be read. `robots.txt` is not checked.
14. A "fact" from the web means "this page says so"; nothing checks that the page is right or that it contains the claim.
15. Free AI limits are small. When Gemini and Groq are both used up, goals stop and can be retried later.

16. Scanned PDFs and pictures have no readable text (no OCR). Old `.doc` files, Excel and PowerPoint are not supported.
17. Files are stored in Postgres (at most 200 per business, 10 MB each), so one database backup covers everything. Move them to S3
    if they outgrow that.
18. "Private" limits which AI may read something, not which people: every member of the business sees it in the Knowledge Base.
    The user has to tick it; nothing detects private data. Its text is stored unencrypted on this PC.
19. Deleting a document does not remove what agents already quoted from it in finished work.
20. Word search uses English word forms; search by meaning also works across languages.
21. The process that reads files gets no keys and can't open other files, but Node 24 can't block its network access (checked).

22. Making videos works only with the worker started by `npm run dev:worker`, not in the Docker image: Alpine has no FFmpeg, fonts or
    support for the voice engine. The voice is English only.
23. Videos use photos, text and charts. The owner's own film clips, music and logos are not supported yet.
24. The check for invented claims compares numbers, addresses and words like "thousands". Numbers written as words and other claims need the
    owner's eye. Photos are chosen by file name; no AI looks at them.
25. The voice engine's pronunciation part is believed to contain GPL code (espeak-ng). That matters only if this software is
    given to others; check it before distributing.
26. Two packages of the voice engine had known weaknesses; newer versions are forced in the root `package.json` (`overrides`).
27. Videos are stored in Postgres (at most 50 per business, 60 MB each), so they make database backups larger.
28. Videos imported by Claude are stored as they are: their claims are not checked, and they can't be edited in Creator Studio.
29. Projects are static websites and Node.js programs without packages: nothing can be installed, because the sandbox has no network. No React, databases or
    login systems. Pictures can only be SVG drawings; photos can't be added yet.
30. "Checks passed" means: no broken links, valid JavaScript, and for programs that their own tests pass. It doesn't mean that the content is right or looks good.
31. The worker needs Docker for the sandbox, so checks work only with `npm run dev:worker`. The Docker worker has no access to Docker, on purpose.
32. A container is not a perfect wall: a flaw in Docker or Linux could still be used. Before this runs for other people, use a separate machine (SECURITY_DESIGN §6).
33. A sandboxed preview can still move its own frame to another address. It holds nothing but the page itself, so nothing private can leak that way.
34. If `NEXORA_MASTER_KEY` is lost or changed, saved connections can't be opened and must be made again. It is only in `.env`: keep a copy.
35. While the app at Google is in "Testing", Google ends the connection after 7 days. NEXORA then shows "Connect again".
36. Emails are plain text without attachments. Replies arrive in Gmail; NEXORA can't read them, so "do not contact" is ticked by hand.
37. Deleting a lead removes its history and sent emails here, but an approval request keeps the address and text it was about, and backups keep everything.
38. The placeholders protect leads only if nobody types real names into a request to an agent. Text typed there goes to the AI like any other request.
39. Leads and notes are stored unencrypted on this PC. Rules for cold emails differ by country; the owner has to know the ones that apply.
40. Not built: publishing to social networks other than Instagram, posts with pictures, planned posting times, likes and views of posts, spending on ads, calendar, Google Drive, Shopify, Stripe and Salesforce.
41. Tickets are typed or pasted by hand: NEXORA can't read a mailbox, and there is no automatic answer.
42. Members and viewers who were added before Phase 10 no longer see finances, tickets and leads until an admin opens these for them (Workspace & members → Access).
43. The privacy of tickets covers the ticket itself. Text pasted from one into a request to an agent goes to the AI like any other request.
44. Finance has one currency per business, no taxes, invoices, bank connection or bookkeeping rules. The outlook is a plain average, not a forecast. It is no replacement for an accountant.
45. Marked promises ("tomorrow", "guaranteed") are recognised in English only.
46. An admin can approve a request that they made themselves. A second person is not required.
47. A rule does not apply in a workflow that read web pages. But if the owner saves such a result as a plan, another agent can read it later, and a rule could then apply to what it does.
48. An agent's text can still say that something was done when it was not. The list of actions under the result is what really happened.
49. For old time zone names that PostgreSQL doesn't know, Analytics uses today's offset. Days before a change to or from summer time can then be off by an hour.
50. Browsers that block sandboxed frames (Claude's built-in browser does) show an empty project preview. Checked and working in Microsoft Edge.
51. On a server, people you invite can also create businesses in their own workspace. Each has its own AI limit, and all of them use your AI keys.
52. There is no "forgot password". On this PC or the server, somebody with access to the database has to help.
53. The first release on AWS will probably show something that could not be tested here. Plan an hour for it and don't promise a date to customers before.
54. The free AI plans are small: Gemini has a daily limit, Groq takes about 8,000 tokens a minute, and Mistral needs a paid plan. When Gemini is used up, agents get shortened texts
    and wait for Groq's limit, so a goal takes several minutes and the results are weaker.

55. Instagram was built from Meta's documents, which contradict each other in places (which key posts, whether posts of an app in development mode are public, whether the owner's own account
    needs a review). The first real post will show it. Only Reels; the text is typed by the owner and its claims are not checked.
56. Disconnecting Instagram does not withdraw the access at Facebook, because one sign-in there can serve several businesses. The owner removes it in the Facebook settings.

## Exact next steps

Video skills in the owner's Claude Code (`~/.claude/skills`, installed 2026-12-21 with their OK; not part of this repository):
HyperFrames 0.10.58 (heygen-com, Apache 2.0: `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`) and ffmpeg-skill 4.40.43 (kajisho5, MIT).
* Tested: an 8-second film rendered in 44 s without an account, was reshaped to 1:1, and both files were imported through the connector.
* HyperFrames' usage reporting is off, and its saved rule is: free local tools only, no sign-in or credits without asking. Its texts otherwise prefer paid quality.
* Its paid skills `reverse-any-video` and `style-sampling` were removed. `hyperframes skills update` would bring them back and copy everything into other AI tools' folders.

Still to try from Phase 5: one whole goal that needs web research, through the AI CEO.

Still to try with real accounts (each needs the owner, steps in the README): Instagram with one video, Gmail with one email to the owner's own address, HubSpot, and one GitHub pull request.

Also still to try: one action carried out by a rule at level 4, with a real AI.

The planned phases are finished. What comes next is the owner's choice:
* Use NEXORA for the real business on this PC, and run `npm run db:backup` regularly.
* Put the project on GitHub (private), so that the automated checks run.
* Go online: infrastructure/deploy/README.md. Needs a domain, an AWS account and explicit approval, because it costs money.
* Before offering it to strangers: SECURITY_DESIGN §13.
