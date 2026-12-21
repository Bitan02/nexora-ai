# NEXORA AI — Security Design

## 1. Threat model (top risks)

1. Cross-tenant data access (workspace or business).
2. Prompt injection from retrieved documents, web pages, emails, tool output.
3. An LLM causing a sensitive external action without human consent.
4. Generated code escaping into infrastructure or reading secrets.
5. Credential theft (provider keys, OAuth tokens, sessions).
6. Runaway cost (loops, abuse).

## 2. Tenant isolation (defence in depth)

| Layer | Control |
|---|---|
| API | `requireWorkspace` / `requireBusiness` middleware resolves membership from path params + session user. Other-tenant IDs → 404. |
| Service | Every service function takes a `TenantContext {userId, workspaceId, businessId?, role}` and filters by it. |
| Database | RLS forced on all tenant tables; runtime role `nexora_app` cannot bypass it. Tenant settings are transaction-local. |
| Retrieval | Vector search runs in the same scoped transaction and always includes `business_id = $1`. |
| Worker | Jobs carry `workspaceId/businessId`; the worker re-reads the run and asserts they match before acting. |

Tested by integration tests that try to read/write across both workspace and
business boundaries via the API **and** directly through the `nexora_app` role.

## 3. Authentication and sessions

* Passwords: argon2id (`@node-rs/argon2`, memory 19 MiB, t=2, p=1 — OWASP baseline).
  Min length 10, max 256. Constant-time-ish login: hash a dummy on unknown email.
* Sessions: opaque random token, SHA-256 stored, 14-day absolute expiry, revocable.
  Cookie httpOnly, SameSite=Lax, Secure in production.
* Login/register rate-limited per IP and per email.

## 4. Authorization (RBAC)

Workspace roles: `owner > admin > member > viewer`. A single permission matrix in
`packages/security/src/rbac.js` is the only place roles map to actions.

Access per business (`packages/security/src/access.js`):

* An entry for a person in a business (none, viewer, member, admin) counts more than their workspace role. Workspace owners and admins always have everything.
* Finance, tickets and leads are areas. They are closed for members and viewers until an admin opens them. Results that contain money figures follow the Finance area.
* No access to a business answers 404, as if it did not exist. Only owners can make, change or remove the admin of a business.
* Work started by a person gets figures only while that person has the Finance area. This is checked again when the run starts.

## 5. AI-specific controls

* **Untrusted content**: all retrieved/tool content is passed to models inside a
  delimited `<untrusted_content source=...>` block with an instruction that it is
  data. This lowers risk but is **not** a security boundary.
* **Web pages** (`packages/research`): http(s) on standard ports only; the address is checked on the connection itself and
  after every redirect, so names pointing at this PC, the home network or cloud metadata are refused. No scripts,
  cookies or logins. The model can open only addresses it got from search or the user.
* **Uploaded files** (`packages/knowledge`): name and first bytes must agree; parsed in a child process without our environment,
  with read access only to our code, a memory and time limit, and a limit on unpacked size. Originals are only offered as downloads.
  Their text is data like any other: a planted instruction can influence wording, not permissions.
* **Videos** (`packages/video`): photos are decoded and saved as new JPEGs, which removes location data; only JPEG, PNG and WebP. This happens in
  the API process, so keep `sharp` up to date. FFmpeg and the voice run as separate processes without our keys, get no text on the command line that a
  user controls, and are ended on stop or after 15 minutes. A private video's script is written only by the local AI. Nothing is published.
* **Imported videos** are read by ffprobe as one local MP4 file in a separate process without our keys, so they can't make it open other files or addresses.
* **The Claude connector** can add and change videos, but never delete, publish or open private ones. It reads only picture and MP4 files by full path.
  Whoever controls the Claude session controls those paths, so approve its tool calls with care.
* **Private documents** reach a model only in runs marked private, which use Ollama alone. Embeddings are always local.
  The web Researcher is never given documents, because its search words leave the PC. The Claude connector searches without private ones.
* **The boundary is code**: tool permission checks, autonomy level, approvals and
  budgets are evaluated deterministically on the server before every tool call.
* **Approvals** are bound to `sha256(canonicalJSON(action))`. Execution re-checks:
  approval status = approved, not expired, hash matches the payload about to run,
  approver still has permission, action not already executed (idempotency key).
* **Rules at level 4** replace the decision only for two internal actions that can be undone (AGENT_DESIGN §5). The rule row is locked while its daily use is counted.
* **Finance**: there is no payment-execution tool in the registry at all. Figures reach only local AI unless an owner or admin allows monthly totals to leave
  the PC; this is checked again when a run starts. Single entries and descriptions reach no AI and not the connector.
* **Tickets**: customer text goes only to the local AI, without tools, so a trick in a message can at worst spoil a draft. What a customer claims stays marked as unverified.
  Agents and the Claude connector get no tickets. An answer is sent only after approval of the exact text; a changed ticket or address stops it.
* Model output is validated against Zod schemas; failures never fall through to
  execution.

## 6. Creator sandbox

**Built (local), `packages/projects`:**

* One container per check: `--network none --read-only --user 1000 --cap-drop ALL --security-opt no-new-privileges --pull never`, 256 MB, 1 CPU,
  128 processes, 45 s, output cut at 20 KB. Files go in through stdin; there are no mounts, no environment values and no Docker socket.
* File names are checked (no hidden files, no `..`, only known text types) and files with keys or tokens are refused before anything is stored or run.
* The preview runs in a frame with `sandbox="allow-scripts"` and a policy that blocks every connection. The API returns it only inside JSON.
* GitHub: a person asks, an owner or admin approves the exact version (hash), the worker sends the approved copy to a listed repository as a pull request.
  Hidden files are impossible, so a project can't add GitHub workflows. The token is stored encrypted and never logged.

**For AWS (planned):**


* Separate runtime (local: separate Docker containers with `--network none` by
  default, `--read-only` root, tmpfs workdir, non-root user, `--pids-limit`,
  `--memory`, `--cpus`, wall-clock kill; AWS: separate ECS cluster in an isolated
  subnet with no route to data stores, task role with S3 write to one prefix only).
* No secrets, no Docker socket, no host mounts other than the job workspace.
* Dependency installs go through an allow-listed registry proxy when network is
  needed. Secret scanning (gitleaks) and dependency audit run on output before
  artifacts are stored.

## 7. Secrets

* Never in git. `.env` is gitignored; `.env.example` documents keys.
* Production: AWS Secrets Manager, injected into ECS tasks as secrets; KMS CMKs for
  RDS, S3, Secrets Manager.
* Keys of connected services (`packages/security/src/vault.js`): AES-256-GCM with a data key per value, wrapped by `NEXORA_MASTER_KEY` (KMS in production).
  Workspace, business and service are part of the encryption, so a copied value can't be opened elsewhere. The API never returns them.
* Google sign-in: a random state, stored hashed for 10 minutes, usable once and only by the person who started it; the role is checked again on return.
  Its return address is logged without the code.
* Emails: line breaks in addresses and subjects are refused, so nobody can add hidden recipients. Error texts of services are never shown or logged.
* Logger redacts `authorization`, `cookie`, `password`, `token`, `apiKey`, `secret`.

## 8. Web security

* `helmet` headers, strict CORS to the web origin, CSRF header requirement for
  cookie auth, body size limits, JSON only.
* Pages: Content Security Policy with a new nonce per request (`apps/web/proxy.js`). Only NEXORA's own scripts run, nothing is loaded from
  other sites, and no other site can show NEXORA in a frame. Inline style attributes are allowed (widths of bars).
* Previews of generated websites: an empty page (`public/preview-frame.html`) in a sandbox without origin, cookies or network. The website reaches it
  only as a message from NEXORA's own page.
* Invitations: a random token, stored only as a hash, for one address, 7 days, usable once. It is in the part of the link after `#`, which browsers don't send to servers,
  and is removed from the address bar. The inviter's rights are checked again when it is accepted; the owner role can't be given.
* Changing the password needs the current one and ends all other sessions.

## 9. Audit

`audit_logs` is append-only for the app role (INSERT/SELECT only). Records auth
events, membership/role changes, business changes, approvals, executions,
integration connects/disconnects, access changes, autonomy levels and rules, and every action done by a rule.
Workspace admins read all entries; the admin of one business reads only that business, also at database level.

## 10. Supply chain / CI

`npm audit --omit=dev`, gitleaks, and dependency review in GitHub Actions;
lockfile committed; container images scanned by ECR on push.
