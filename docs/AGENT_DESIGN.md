# NEXORA AI — Agent Design

## 1. Agent contract

Every agent is a registry entry implementing:

```js
/**
 * @typedef {Object} AgentDefinition
 * @property {string} key            stable id, e.g. "researcher"
 * @property {string} version        semver; stored as AgentVersion
 * @property {string} role           one-line role statement
 * @property {string[]} capabilities tags the CEO matches against ("market_research", "swot"...)
 * @property {import('zod').ZodType} inputSchema
 * @property {import('zod').ZodType} outputSchema
 * @property {string[]} allowedTools tool keys; enforced by tools package, not by prompt
 * @property {{read:string[], write:string[]}} memoryAccess  memory categories
 * @property {{maxIterations:number, maxToolCalls:number, maxTokens:number, timeoutMs:number}} limits
 * @property {{task:string}} modelPolicy  gateway capability tag, e.g. "reasoning"
 * @property {(input, ctx) => Promise<Output>} run
 * @property {(output, input) => {score:number, issues:string[]}} [evaluate]  deterministic checks
 */
```

The registry (`packages/agents/registry.js`) is a map of definitions. Adding an
agent = adding a directory and one `register()` call; the CEO reads capabilities
from the registry, so the CEO and orchestrator are not edited.

## 2. Agents

| Agent | MVP? | Capabilities | Default tools | Model tag | Sensitive actions |
|---|---|---|---|---|---|
| **CEO** | yes | interpret, plan, delegate, review, consolidate | knowledge.search, task.create | reasoning | none directly; escalates |
| **Researcher** | yes | market/competitor/industry/customer/trend research, sources | web.search, web.fetch (no documents, see SECURITY_DESIGN §5) | reasoning | none |
| **Analyzer** | yes | SWOT, segments, risks, opportunities, financial read | knowledge.search, data.query | reasoning | none |
| **Planner** | yes | roadmap, tasks, dependencies, milestones, replanning | task.create, knowledge.search | reasoning | none |
| **Creator** | yes | websites, apps, code, docs, reports, PDFs | project.fs, sandbox.run, github.* , artifact.put | code | deploy, push to default branch, create PR (approval) |
| Strategist | phase 5 | strategy, positioning, pricing, revenue models | knowledge.search | reasoning | none |
| Marketing | phase 8 | SEO, calendars, copy, campaigns | knowledge.search, web.search, integrations (drafts) | fast/summarize | publish, send email, spend ads (approval) |
| Sales | phase 8 | leads, qualification, scripts, CRM | crm.read, crm.write(approval), email.draft | fast | contact leads, CRM writes (approval) |
| Finance | built | profit and loss, budgets, costs, outlook | the report calculated by code (`finance_report`), knowledge.search, objective.propose | reasoning; private unless the owner shares totals | **no payment execution** — never |
| Support | built | FAQ, reply templates, support quality | `workload` (numbers only, never tickets), knowledge.search, procedure.create, memory.save | summarize; ticket drafts are a separate job on local AI | every answer to a customer (approval, asked for by a person) |
| Operations | built | procedures, checklists, bottlenecks | `workload`, knowledge.search, procedure.create, objective.propose, memory.save | reasoning | putting a procedure into use is up to a person |

`memory.save` (Strategist, Marketing, Sales) only creates an approval request. Passages are added to every other task before its first AI call.

Outputs always separate **facts (with sources)**, **estimates**, **assumptions**
and **recommendations** — enforced by the output schemas (each claim item has a
`kind` field).

## 3. Agent message protocol

```js
AgentMessage = {
  message_id: uuid, workspace_id: uuid, business_id: uuid,
  workflow_id: uuid, task_id: uuid | null,
  sender: AgentKey | 'system' | 'user', recipient: AgentKey | 'system',
  message_type: 'task.delegate' | 'task.accept' | 'task.complete' | 'task.fail'
              | 'progress' | 'agent.request' | 'approval.request' | 'result'
              | 'escalation' | 'cancel',
  payload: <discriminated by message_type, Zod-validated>,
  correlation_id: uuid, schema_version: 1, created_at: ISO datetime
}
```

* Validated on send and on receive. Invalid messages are rejected and logged.
* Agents never address each other directly: all messages route through the
  orchestrator, which checks tenancy (`workspace_id`/`business_id` must equal the
  run's) and recipient validity.
* Payload text produced by an LLM is data. It cannot grant permissions,
  change limits, or create approvals that bypass policy.

## 4. CEO orchestration (Phase 4)

LangGraph graph, run once per change ("tick") on the current database rows:

```
sync ──> plan ──> dispatch ──> end
  ├────> dispatch ──> end        (tasks open)
  └────> review ──> dispatch     (first review sends tasks back, once)
             └────> end          (report written)
```

* **sync**: takes over the outcome of finished runs; retries once where that can help; skips tasks behind a
  failed one; stops the workflow on quota, budget or key problems so the user can retry later.
* **plan** (CEO run): up to 3 questions, once; or up to 8 tasks. Code rejects cycles, unknown ids and agents
  that are off, and the CEO corrects the plan.
* **dispatch**: starts every task whose dependencies are complete, in parallel.
* **review** (CEO run): checks all results against their acceptance criteria and writes the report. Revised
  tasks and the tasks built on them run again without repeating their actions. Private workflows skip corrections.
* Facts keep their original source through the whole chain; one agent's guess can't become another's fact.

## 5. Autonomy levels

| Level | Behaviour |
|---|---|
| 1 Advisory | Agents produce analysis only; no drafts of external actions. |
| 2 Drafting | Agents produce drafts and proposed actions; nothing executes externally. |
| 3 Approval | External actions execute only after an approval decision bound to the payload hash. |
| 4 Restricted automation | Only actions matching an explicit allow-rule (action type, destination, limits) auto-execute; all else falls back to Level 3. |

The policy engine (`packages/approvals`) decides; it is pure code with tests.

## 6. Evaluation

`packages/agents/evals/` holds made-up businesses and web pages with properties a good answer must have
(for example: a caption job must not use the Researcher; prices must wait for the research; orders hidden in a web
page are ignored). `npm run eval:live -w @nexora/agents` scores them with real AI; `--record` saves the replies, which
the normal tests replay for free. Replays catch broken validation, not worse prompts: after a prompt change, run it live.
