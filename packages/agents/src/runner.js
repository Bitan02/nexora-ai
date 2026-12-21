import { AppError } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { loadAccess } from '@nexora/security';
import { financeReport } from '@nexora/finance';
import { workload } from '@nexora/operations';
import { getAgent, listAgents } from './registry.js';
import { TOOLS } from './tools.js';
import { decide } from './policy.js';
import { sendMessage } from './messages.js';
import { agentEnabled, requestApproval, runByRule } from './approvals.js';
import { ruleFor } from './rules.js';
import { STALE_MS, enqueue, wakeWorkflow } from './jobs.js';
import { FINANCE_PRIVATE, RunError, converse, plannableTeam, planJob, reviewJob, taskJob } from './steps.js';

const PASSAGES = { standard: { limit: 6, chars: 1200 }, private: { limit: 3, chars: 800 } };
const PRIVATE_OUTPUT_TOKENS = 2000; // the local model has a small context window
/** Figures for the agents that work with them. Money stays on this PC unless the owner allows monthly totals to leave it. */
const FIGURES = {
  finance_report: async (tx, run, now) => {
    const today = new Date(now);
    const { shared, months, firstMonth, currentMonthIsIncomplete: _, ...report } = await financeReport(tx, run, { today, months: 6 });
    if (!run.isPrivate && !shared) return null;
    // Small models compare the running month with full ones and read months without records as "no income", so neither is in the list.
    const daysLeft = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate() - today.getUTCDate();
    return {
      ...report, completeMonths: months.slice(0, -1).filter((m) => firstMonth && m.month >= firstMonth),
      currentMonthSoFar: { ...months.at(-1), note: `Not over, ${daysLeft} days are missing. Can not be compared with a complete month.` },
    };
  },
  workload: (tx, run, now) => workload(tx, run, { now }),
};
const DEADLINE_MS = 10 * 60_000;

/**
 * Runs one agent run from start to finish.
 * @param {{ prisma: any, gateway: { complete: Function }, web?: ReturnType<import("@nexora/research").createWeb>, searchKnowledge?: ReturnType<import("@nexora/knowledge").createSearch>, logger?: any, audit?: (tx: any, e: any) => Promise<any>, notify?: (businessId: string) => any, now?: () => number }} deps
 */
export function createRunner({ prisma, gateway, web, searchKnowledge, logger, audit = async () => {}, notify = () => {}, now = Date.now }) {
  /** Reads what the agent may know. Private plans are visible only to private runs. */
  async function loadContext(tx, run) {
    const business = await tx.business.findFirst({ where: { id: run.businessId, deletedAt: null }, include: { profile: true } });
    if (!business) throw new RunError('not_found', 'The business no longer exists');
    const objectives = await tx.businessObjective.findMany({
      where: { businessId: run.businessId, status: { in: ['proposed', 'active'] } },
      orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }], take: 20,
      select: { id: true, title: true, description: true, status: true, priority: true, targetDate: true },
    });
    const plans = await tx.businessPlan.findMany({
      where: { businessId: run.businessId, ...(run.isPrivate ? {} : { isPrivate: false }), area: null },
      orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, title: true },
    });
    const hasKnowledge = searchKnowledge && await tx.knowledgeChunk.findFirst({ where: { businessId: run.businessId, isPrivate: false }, select: { id: true } });
    const p = business.profile;
    const wf = run.workflowId ? await loadWorkflow(tx, run) : null;
    const kind = getAgent(run.agentKey)?.figures;
    // Work never shows a person more than they may see themselves, also when their access changed after they started it.
    const mayFinance = Boolean((await loadAccess(tx, { ...run, userId: run.createdById }))?.areas.includes('finance'));
    if (kind === 'finance_report' && !mayFinance) throw new RunError('access', 'The person who started this has no access to Finance');
    const figures = kind ? await FIGURES[kind](tx, run, now()) : null;
    if (kind === 'finance_report' && !figures) throw new RunError('private', FINANCE_PRIVATE);
    return {
      wf,
      hasKnowledge: Boolean(hasKnowledge),
      hasLeads: Boolean(await tx.lead.findFirst({ where: { businessId: run.businessId }, select: { id: true } })),
      autonomyLevel: p?.autonomyLevel ?? 1,
      financeShared: p?.financeShared ?? false,
      mayFinance,
      figures: figures ? kind : null,
      data: {
        business_profile: {
          name: business.name, industry: business.industry, description: business.description, targetMarket: p?.targetMarket,
          productsServices: p?.productsServices, brandVoice: p?.brandVoice, region: p?.region, currency: p?.currency, website: p?.website,
        },
        objectives: objectives.map((o) => ({ ...o, description: o.description.slice(0, 500) })),
        saved_plans: plans,
        ...(figures ? { [kind]: figures } : {}),
        ...wf?.data,
      },
    };
  }

  /** The parts of a workflow this run needs: the CEO sees every task, an agent only the ones it depends on. */
  async function loadWorkflow(tx, run) {
    const wf = await tx.workflow.findFirst({ where: { id: run.workflowId, businessId: run.businessId } });
    const tasks = await tx.task.findMany({ where: { workflowId: wf.id }, orderBy: { position: 'asc' } });
    const task = tasks.find((t) => t.id === run.taskId);
    const wanted = task ? tasks.filter((t) => task.dependsOn.includes(t.position)) : tasks;
    const done = await tx.agentRun.findMany({ where: { workflowId: wf.id, taskId: { not: null }, status: 'completed' }, orderBy: { createdAt: 'asc' }, select: { taskId: true, output: true } });
    const outputOf = new Map(done.map((r) => [r.taskId, r.output])); // the latest result wins
    const limit = run.isPrivate ? 2000 : 6000;
    const result = (t) => {
      const o = outputOf.get(t.id);
      return { task: t.position, title: t.title, agent: t.agentKey, ...(task ? {} : { acceptance: t.acceptance }), status: t.status, ...(t.error ? { error: t.error } : {}),
        ...(o ? { summary: o.summary, items: o.items, deliverable: o.deliverable.slice(0, limit), actions: o.actions.map((a) => ({ tool: a.tool, status: a.status })) } : {}) };
    };
    const results = wanted.map(result);
    return {
      wf, tasks,
      // A colleague's fact keeps its original source; their guesses can't become facts here.
      sources: results.flatMap((r) => (r.items ?? []).filter((i) => i.kind === 'fact').map((i) => i.source)),
      documents: wanted.flatMap((t) => outputOf.get(t.id)?.documents ?? []),
      data: {
        overall_goal: wf.goal,
        ...(wf.answer ? { questions_to_owner: wf.questions, owner_answer: wf.answer } : {}),
        ...(results.length ? { task_results: results } : {}),
        ...(run.purpose === 'revise' && task ? { your_previous_result: result(task) } : {}),
      },
    };
  }

  async function claim(tx, job) {
    const run = await tx.agentRun.findFirst({ where: { id: job.runId, businessId: job.businessId } });
    if (!run) return null;
    const { count } = await tx.agentRun.updateMany({ where: { id: run.id, status: 'queued' }, data: { status: 'running', startedAt: new Date(now()) } });
    if (count) return run;
    if (run.status !== 'running') { // finished or cancelled; make sure the workflow heard about it
      if (job.recheck) await wakeWorkflow(tx, run);
      return null;
    }
    // A routine check on a run that is still being worked on: look again later.
    if (job.recheck && now() - run.startedAt.getTime() < STALE_MS) {
      await enqueue(tx, { kind: 'agent.recheck', workspaceId: run.workspaceId, businessId: run.businessId, refId: run.id, delayMs: STALE_MS });
      return null;
    }
    // The worker died part-way. Nothing was carried out, so a workflow can safely start a new run.
    return { ...run, interrupted: true };
  }

  /** Passages that fit the question. Private ones only for private runs, which use only the AI on this computer. */
  async function passages(query, run, tenant) {
    const { limit, chars } = PASSAGES[run.isPrivate ? 'private' : 'standard'];
    const { results } = await searchKnowledge({ tenant, query, includePrivate: run.isPrivate, limit });
    return results.map((r) => ({ source: r.source, title: r.title, ...(r.page ? { page: r.page } : {}), text: r.text.slice(0, chars) }));
  }

  /** Runs a tool that reads this business's own data. */
  async function readData(tool, args, { tenant, run }) {
    if (tool === 'knowledge.search') return { result: await passages(args.query, run, tenant) };
    try {
      return { result: await withTenant(tenant, (tx) => TOOLS[tool].execute(tx, run, args), { prisma }) };
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      return { error: err.message };
    }
  }

  async function execute(run, tenant, totals) {
    const agent = getAgent(run.agentKey);
    if (!agent) throw new RunError('not_found', 'This agent no longer exists');
    const { ctx, enabled, team } = await withTenant(tenant, async (tx) => {
      const off = await tx.agentConfiguration.findMany({ where: { businessId: run.businessId, enabled: false }, select: { agentKey: true } });
      const isOn = (key) => !off.some((c) => c.agentKey === key);
      return { ctx: await loadContext(tx, run), enabled: isOn(run.agentKey), team: listAgents().filter((a) => isOn(a.key)) };
    }, { prisma });
    if (!enabled) throw new RunError('disabled', 'This agent is turned off for this business');
    // Found before the first AI call, so it costs none and also works for small local models. Never for an agent with web access.
    if (searchKnowledge && !agent.needsWeb && run.purpose !== 'review') {
      const found = await passages(run.instruction, run, tenant);
      if (found.length) ctx.data.knowledge = found;
    }
    const common = { run, agent, ctx, today: new Date(now()).toISOString().slice(0, 10) };
    const job = run.purpose === 'plan' ? planJob({ ...common, team: plannableTeam(team, { web, isPrivate: run.isPrivate, financeShared: ctx.financeShared, mayFinance: ctx.mayFinance }) })
      : run.purpose === 'review' ? reviewJob(common) : taskJob({ ...common, web, readData: (tool, args) => readData(tool, args, { tenant, run }) });
    return loop(run, tenant, agent, job, totals);
  }

  /** Talk to the model within the time, step and budget limits. Returns null when cancelled. */
  function loop(run, tenant, agent, job, totals) {
    const deadline = now() + DEADLINE_MS;
    return converse(job, { maxSteps: agent.limits.maxSteps, ask: async ({ step, system, messages, schema, maxOutputTokens = Infinity }) => {
      if (now() > deadline) throw new RunError('timeout', 'The agent ran out of time');
      const current = await withTenant(tenant, (tx) => tx.agentRun.findFirst({ where: { id: run.id }, select: { status: true, workflow: { select: { budgetUsd: true } } } }), { prisma });
      if (current?.status !== 'running') return null;
      const res = await gateway.complete({
        // A workflow's budget covers all of its runs together.
        ctx: { workspaceId: run.workspaceId, businessId: run.businessId, workflowRunId: run.workflowId ?? run.id, taskId: run.taskId ?? undefined, agentKey: agent.key,
          workflowBudgetUsd: current.workflow ? Number(current.workflow.budgetUsd) : agent.limits.maxCostUsd },
        capability: agent.model, sensitivity: run.isPrivate ? 'private' : 'standard', system, messages,
        maxOutputTokens: Math.min(maxOutputTokens, run.isPrivate ? PRIVATE_OUTPUT_TOKENS : agent.limits.maxOutputTokens), timeoutMs: 120_000,
      }, { schema });
      totals.steps = step;
      totals.inputTokens += res.usage.inputTokens;
      totals.outputTokens += res.usage.outputTokens;
      totals.costUsd += res.usage.costUsd;
      totals.model = `${res.provider}:${res.model}`;
      return res;
    } });
  }

  /** Store the result and carry out its actions together: all of it, or none. */
  async function finish(run, tenant, { output, planned = [] }, totals) {
    await withTenant(tenant, async (tx) => {
      const { count } = await tx.agentRun.updateMany({ where: { id: run.id, status: 'running' }, data: { status: 'completed', finishedAt: new Date(now()), ...totals } });
      if (!count) return; // cancelled while the model was answering: discard everything
      // Settings may have changed during the run, so decide with the current ones.
      const profile = await tx.businessProfile.findUnique({ where: { businessId: run.businessId } });
      const enabled = await agentEnabled(tx, run.businessId, run.agentKey);
      const done = [];
      for (const a of planned) {
        const entry = { tool: a.tool, args: a.args };
        const autonomyLevel = profile?.autonomyLevel ?? 1;
        // An action the agent named before a lookup and did not repeat: never by rule. A person may still want an internal change, so that becomes a request.
        const rule = !a.rejected && !a.dropped && autonomyLevel >= 4 ? await ruleFor(tx, run, a.tool, now()) : null;
        const v = decide({ agent: getAgent(run.agentKey), enabled, tool: a.tool, autonomyLevel, isPrivate: run.isPrivate, hasRule: Boolean(rule) });
        const refused = a.rejected ?? (v.decision === 'deny' ? v.reason : a.dropped && TOOLS[a.tool].kind !== 'change' ? 'The agent left this out of its final answer' : null);
        if (refused) { done.push({ ...entry, status: 'refused', detail: refused }); continue; }
        try {
          if (v.decision === 'approval') {
            const approval = await requestApproval(tx, { run, tool: a.tool, args: a.args, now: now(),
              reason: a.dropped ? `The agent named this early on and left it out of its final answer. Check that it is still right. ${a.reason ?? ''}`.trim().slice(0, 1000) : a.reason });
            done.push({ ...entry, status: 'waiting_for_approval', approvalId: approval.id });
          } else if (v.decision === 'automatic') {
            const { approval, result } = await runByRule(tx, { run, rule, tool: a.tool, args: a.args, reason: a.reason, now: now() });
            await audit(tx, { workspaceId: run.workspaceId, businessId: run.businessId, actorType: 'agent', actorId: run.agentKey,
              action: 'approval.automatic', targetType: 'approval', targetId: approval.id, metadata: { tool: a.tool, ruleId: rule.id, payloadHash: approval.payloadHash } });
            done.push({ ...entry, status: 'done', automatic: true, approvalId: approval.id, result });
          } else {
            const result = await TOOLS[a.tool].execute(tx, run, a.args);
            await audit(tx, { workspaceId: run.workspaceId, businessId: run.businessId, actorType: 'agent', actorId: run.agentKey,
              action: `agent.${a.tool}`, targetType: 'agent_run', targetId: run.id, metadata: result });
            done.push({ ...entry, status: 'done', result });
          }
        } catch (err) {
          if (!(err instanceof AppError)) throw err; // a database error undoes the whole transaction
          done.push({ ...entry, status: 'refused', detail: err.message });
        }
      }
      await tx.agentRun.updateMany({ where: { id: run.id }, data: { output: { ...output, actions: done } } });
      await sendMessage(tx, run, { sender: run.agentKey, recipient: run.taskId ? 'ceo' : 'user', messageType: 'task.complete', payload: { summary: output.summary ?? output.title } });
      await wakeWorkflow(tx, run);
    }, { prisma });
  }

  async function fail(run, tenant, kind, message, totals) {
    const text = message.slice(0, 1000);
    await withTenant(tenant, async (tx) => {
      const { count } = await tx.agentRun.updateMany({ where: { id: run.id, status: 'running' },
        data: { status: 'failed', errorKind: kind, error: text, finishedAt: new Date(now()), ...totals } });
      if (!count) return;
      await sendMessage(tx, run, { sender: run.agentKey, recipient: run.taskId ? 'ceo' : 'user', messageType: 'task.fail', payload: { kind, message: text } });
      await wakeWorkflow(tx, run);
    }, { prisma });
  }

  return {
    /** @param {{ runId: string, workspaceId: string, businessId: string, recheck?: boolean }} job  ids only; everything else is read under RLS */
    async run(job) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const run = await withTenant(tenant, (tx) => claim(tx, job), { prisma });
      if (!run) return;
      notify(run.businessId);
      if (run.interrupted) {
        await fail(run, tenant, 'interrupted', 'The worker stopped during this run. Nothing was changed; start it again.', {});
        notify(run.businessId);
        return;
      }
      const totals = { steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, model: null };
      try {
        const result = await execute(run, tenant, totals);
        if (result) await finish(run, tenant, result, totals);
      } catch (err) {
        const known = err instanceof RunError || err?.name === 'LLMError';
        logger?.error({ runId: run.id, kind: err.kind, err: err.message }, 'agent run failed');
        await fail(run, tenant, known ? err.kind : 'internal', known ? err.message : 'Something went wrong while running this agent', totals);
      }
      notify(run.businessId);
    },
  };
}
