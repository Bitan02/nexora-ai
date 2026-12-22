# NEXORA AI — API Design

Base path `/api/v1`. JSON only. All input validated with Zod; unknown keys stripped.

## Conventions

* **Auth**: `nexora_session` httpOnly, Secure (prod), SameSite=Lax cookie, or
  `Authorization: Bearer <token>`. Tokens are 32 random bytes, base64url; only
  their SHA-256 is stored.
* **CSRF**: cookie-authenticated unsafe methods require header
  `X-Requested-With: nexora` (forces a CORS preflight; CORS allows only the web origin).
  Bearer requests are exempt.
* **Tenancy in the path**: `/workspaces/:workspaceId/...` and
  `/workspaces/:workspaceId/businesses/:businessId/...`. Middleware loads the
  membership; the body cannot change tenant.
* **Errors**: `{ error: { code, message, details?, requestId } }`.
  Codes: `validation_error` 400, `unauthenticated` 401, `forbidden` 403,
  `not_found` 404 (also used for other-tenant resources, to avoid existence leaks),
  `conflict` 409, `rate_limited` 429, `internal` 500.
* **Pagination**: cursor-based: `?limit=20&cursor=<opaque>` → `{ data, nextCursor }`.
* **Idempotency**: `Idempotency-Key` header on side-effecting POSTs (workflow
  creation, approval decisions). Same key + same body → stored response; same key
  + different body → 409.
* **Rate limiting**: Redis fixed-window per IP for auth routes, per user elsewhere.
* **Request id**: `X-Request-Id` echoed/generated, included in logs.
* **Long work**: returns `202 { data: { runId, status: "queued" } }`; progress via SSE.

## Phase 1 endpoints

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | /health/live | — | process alive |
| GET | /health/ready | — | DB + Redis reachable |
| GET | /auth/options | — | `{ registration: "open" \| "invite" }` |
| POST | /auth/register | — | create user + personal workspace; `invitation` (token) is needed when registration is by invitation |
| POST | /auth/login | — | create session |
| POST | /auth/logout | user | revoke session |
| GET | /auth/me | user | current user + memberships |
| GET | /workspaces | user | list my workspaces |
| POST | /workspaces | user | create workspace (caller becomes owner) |
| GET | /workspaces/:wid | member | details |
| PATCH | /workspaces/:wid | admin | rename |
| GET | /workspaces/:wid/members | member | list |
| POST | /workspaces/:wid/members | admin | add an existing user by email |
| PATCH | /workspaces/:wid/members/:uid | owner | change role |
| DELETE | /workspaces/:wid/members/:uid | admin | remove |
| PUT | /workspaces/:wid/members/:uid/access | admin | `{ allBusinesses, businesses: [{ businessId, role, areas }] }`, replaces all entries, audited |
| GET | /workspaces/:wid/businesses | member | list |
| POST | /workspaces/:wid/businesses | admin | create (with profile) |
| GET | /workspaces/:wid/businesses/:bid | member | details + profile |
| PATCH | /workspaces/:wid/businesses/:bid | admin | update business / profile |
| DELETE | /workspaces/:wid/businesses/:bid | owner | soft delete |
| GET | /workspaces/:wid/businesses/:bid/objectives | member | list |
| POST | /workspaces/:wid/businesses/:bid/objectives | member | create |
| PATCH | /workspaces/:wid/businesses/:bid/objectives/:oid | member | update |
| GET | /workspaces/:wid/audit-logs | admin | list; filters `businessId, actorType, actorId, group, from, to`. Also under a business, for its admins |

## Phase 2 endpoints

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | /workspaces/:wid/ai/providers | viewer | provider configured/available state, models, prices (never keys) |
| GET | /workspaces/:wid/businesses/:bid/ai/usage?days=30 | viewer | totals, by model, month-to-date spend vs budget, last 20 calls (estimates) |
| PUT | /workspaces/:wid/businesses/:bid/ai/budget | admin | `{ monthlyLimitUsd, hardLimit }`, audited |
| GET | /workspaces/:wid/businesses/:bid/plans | viewer | saved plans, without content |
| GET | /workspaces/:wid/businesses/:bid/plans/:id | viewer | one plan |
| POST | /workspaces/:wid/businesses/:bid/plans | member | `{ title, content, source }`, audited. Stores a document; executes nothing |
| DELETE | /workspaces/:wid/businesses/:bid/plans/:id | admin | audited |

## Later phases (shape only)

```
/workspaces/:wid/businesses/:bid/
  workflows                 POST {goal, isPrivate, budgetUsd} → 202 (Idempotency-Key supported); GET list
  workflows/:id             GET with tasks and runs; /answer POST; /{pause,resume,retry,cancel} POST
  tasks                     GET ?status=
  events                    GET (SSE): "changed" events for the business, no data
  tasks, tasks/:id          GET; /:id/messages GET
  approvals                 GET ?status, view=past, agentKey, automatic; /:id/decision POST {decision, reason, payloadHash}. GET /workspaces/:wid/approvals: all businesses the person can open
  autonomy                  GET level, rules, choices, limits; /rules POST {agentKey, tool, perDay, days}; /rules/:id DELETE ends it (admin)
  agents                    GET registry + config + webSearch (on/off); /:key PATCH {enabled}; /:key/runs POST {instruction, isPrivate}
  agent-runs                GET list; /:id GET; /:id/cancel POST; /:id/save-plan POST {title}
  knowledge/memories        GET, POST {category, content, isPrivate}; /:id PUT {…, version} (409 if changed), DELETE; /:id/versions GET
  knowledge/search          POST {query, includePrivate}: passages with source, title, page
  knowledge/documents       GET; POST raw bytes, name in X-File-Name, X-Private → 202; /:id GET (text), DELETE; /:id/file GET (download); /:id/reindex POST
  videos                    GET (also voices), POST {brief, isPrivate, targetSeconds, format, voice, accent}; /:id GET, PUT {version, title, scenes, …} (409 if changed), DELETE
  videos/import             POST raw MP4 (≤ 60 MB), title in X-File-Name: H.264/AAC, 9:16, 1:1 or 16:9, ≤ 10 minutes
  videos/:id/write|render   POST → 202 (409 while busy); /:id/stop POST; /:id/file GET (Range; ?download)
  videos/:id/post           POST {version, caption, aiLabel} → {approvalId}: asks for approval to post on Instagram
  videos/:id/photos         POST raw bytes, name in X-File-Name; /:photoId GET, DELETE (409 while used)
  projects                  GET, POST {name, kind, brief, isPrivate, files?: [{path, content}] | null = let the AI write}; /:id GET, DELETE
  projects/:id/files        PUT {version, files, summary, source} saves a new version and checks it (409 if changed)
  projects/:id/write        POST {request} → 202; /:id/check, /:id/stop POST
  projects/:id/versions/:n  /preview GET {page, html} as JSON; /zip GET; /restore, /confirm-claims POST
  projects/:id/publish      POST {version, contentHash, repo, folder, title} → an approval request, nothing is sent yet
  projects (Creator)        CRUD; /:id/files; /:id/builds POST
  integrations              GET; /google/start and /instagram/start POST → {url}; /instagram/choices GET; /instagram/choose POST {id}; /hubspot, /github POST {token, repos?}; /google/settings PUT {signature}; /:key DELETE
  sales/leads               GET ?stage&q, POST; /import POST {csv}; /import-hubspot POST; /:id GET, PATCH, DELETE; /:id/notes POST
  sales/pipeline|outbound   GET
  sales/emails              POST {contentId, version, leadIds} → approval request; /preview POST → the finished emails
  sales/hubspot             POST {leadIds} → approval request
  campaigns, content        GET, POST; campaigns/:id GET, PATCH, DELETE; content/:id PATCH {version, …}, DELETE; /:id/confirm-claims POST
  finance/report|entries     GET; entries POST, /:id PATCH, DELETE; import POST {csv, dateOrder}; budgets PUT; sharing PUT {shared} (admin)
  tickets                    GET, POST; /:id GET, PATCH, DELETE; /:id/messages POST; /:id/answer POST, DELETE; /:id/confirm-claims POST; /:id/reply POST {version} → approval request
  operations/workload        GET; operations/procedures GET, POST; /:id GET, PATCH, DELETE; /:id/activate POST {version}
  (/oauth/google/callback   GET, outside the business path: where Google sends the browser back)
  analytics                 GET ?days=7|30|90&tz: counted figures, finance, tickets and leads only for people with that access; /overview GET
  (/workspaces/:wid/notifications   GET; /seen POST {asOf}: across the businesses the person can open)
  (/workspaces/:wid/invitations     GET, POST {email, role, allBusinesses} → token, shown once; /:id DELETE (admin))
  (/invitations/preview, /accept    POST {token}: preview without sign-in; accept as the invited address)
  (/auth/me PATCH {name}; /auth/password POST; /auth/sessions GET; /auth/sessions/end-others POST)
/admin/providers            platform-admin provider/model configuration
```

The approval decision request must echo the `payloadHash` the user saw; a mismatch
returns 409 so a user can never approve a payload different from the one displayed.

OpenAPI: `apps/api/openapi.yaml`, generated/maintained alongside routes, served at
`/api/v1/openapi.json` in non-production.
