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
| **CEO** | yes | interpret, plan, delegate, review, consolidate | memory.read, task.create | reasoning | none directly; escalates |
| **Researcher** | yes | market/competitor/industry/customer/trend research, sources | web.search, web.fetch, memory.read | summarize | none |
| **Analyzer** | yes | SWOT, segments, risks, opportunities, financial read | memory.read, data.query | reasoning | none |
| **Planner** | yes | roadmap, tasks, dependencies, milestones, replanning | task.create, memory.read | reasoning | none |
| **Creator** | yes | websites, apps, code, docs, reports, PDFs | project.fs, sandbox.run, github.* , artifact.put | code | deploy, push to default branch, create PR (approval) |
| Strategist | phase 5 | strategy, positioning, pricing, revenue models | memory.read | reasoning | none |
| Marketing | phase 8 | SEO, calendars, copy, campaigns | memory.read, web.search, integrations (drafts) | fast/summarize | publish, send email, spend ads (approval) |
| Sales | phase 8 | leads, qualification, scripts, CRM | crm.read, crm.write(approval), email.draft | fast | contact leads, CRM writes (approval) |
| Finance | phase 9 | budgets, projections, P&L analysis | accounting.read | reasoning | **no payment execution** — never |
| Support | phase 9 | classify, draft replies, FAQ | kb.read, ticket.read | classify | auto-reply only if business enables it |
| Operations | phase 9 | SOPs, bottlenecks, workflow optimisation | task.read, memory.read | reasoning | none |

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

LangGraph state graph:

```
interpret → retrieve_context → plan ──> dispatch ──> await_tasks ──> review ──┐
                                 ▲                                    │        │
                                 └──────────── replan (bounded) ◄─────┘        ▼
                                                                         consolidate → done
   any node ──> approval_interrupt (waits) / budget_exceeded / cancelled / failed
```

* **interpret**: structured output `{ objective, required_capabilities[], missing_info[], clarifying_questions[] }`.
  If blocking info is missing → run pauses with a clarification request.
* **plan**: selects agents by matching `required_capabilities` to the registry,
  emits tasks + dependency edges; the orchestrator rejects cycles and unknown agents.
* **dispatch**: enqueues all tasks whose dependencies are complete (parallel).
* **review**: CEO checks each output against the task's acceptance criteria plus the
  agent's deterministic `evaluate`; may request one revision per task (bounded).
* Limits: `maxPlanIterations=3`, `maxTasks=25`, `maxRevisionsPerTask=1`, run budget
  and deadline from Budget/limits.

## 5. Autonomy levels

| Level | Behaviour |
|---|---|
| 1 Advisory | Agents produce analysis only; no drafts of external actions. |
| 2 Drafting | Agents produce drafts and proposed actions; nothing executes externally. |
| 3 Approval | External actions execute only after an approval decision bound to the payload hash. |
| 4 Restricted automation | Only actions matching an explicit allow-rule (action type, destination, limits) auto-execute; all else falls back to Level 3. |

The policy engine (`packages/approvals`) decides; it is pure code with tests.

## 6. Evaluation

`tests/agent-evaluations/` holds fixture objectives with expected properties
(e.g. "market research objective must not select finance/creator"). Evaluations
run against recorded LLM responses in CI and optionally against live providers.
