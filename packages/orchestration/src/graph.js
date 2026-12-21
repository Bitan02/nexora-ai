import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { withTenant } from '@nexora/database';
import { createRun } from '@nexora/agents';
import { lockWorkflow } from './commands.js';

// LangGraph can send every state to LangChain's cloud if these are set. Business data must not go there.
process.env.LANGSMITH_TRACING = 'false';
process.env.LANGCHAIN_TRACING_V2 = 'false';

const MAX_ATTEMPTS = 2;
/** Worth one more try. */
const RETRY = new Set(['interrupted', 'internal', 'timeout', 'server', 'rate_limit', 'schema_validation', 'limit', 'unknown']);
/** Not the task's fault, and the next task would fail too: stop, and let the user retry later. */
const FATAL = new Set(['quota', 'budget_exceeded', 'auth', 'no_provider']);
const RATE_LIMIT_DELAY_MS = 60_000;

const active = (r) => r.status === 'queued' || r.status === 'running';
const State = Annotation.Root({ wf: Annotation(), tasks: Annotation(), runs: Annotation(), next: Annotation() });
const txOf = (config) => config.configurable.tx;

async function reload(tx, wf) {
  return {
    wf: await tx.workflow.findFirst({ where: { id: wf.id } }),
    tasks: await tx.task.findMany({ where: { workflowId: wf.id }, orderBy: { position: 'asc' } }),
    runs: await tx.agentRun.findMany({ where: { workflowId: wf.id }, orderBy: { createdAt: 'asc' } }),
  };
}

const start = (tx, wf, data, delayMs) => createRun(tx, {
  workspaceId: wf.workspaceId, businessId: wf.businessId, workflowId: wf.id, isPrivate: wf.isPrivate, createdById: wf.createdById, ...data,
}, { sender: data.agentKey === 'ceo' ? 'user' : 'ceo', delayMs });

const startTask = (tx, wf, t, delayMs) => start(tx, wf, {
  agentKey: t.agentKey, taskId: t.id, purpose: t.revision > 0 ? 'revise' : 'work',
  instruction: [t.title, t.instruction, `Done when: ${t.acceptance}`, ...(t.feedback ? [`Improve your previous result. Feedback: ${t.feedback}`] : [])].join('\n\n'),
}, delayMs);

const failWorkflow = (tx, wf, errorKind, error) => tx.workflow.updateMany({ where: { id: wf.id }, data: { status: 'failed', errorKind, error, finishedAt: new Date() } });

/** Another attempt for a failed run, or null if there is none. Attempts are counted since the user's last retry. */
function retryDelay(wf, runs) {
  const last = runs.at(-1);
  const failures = runs.filter((r) => r.status === 'failed' && (!wf.retriedAt || r.createdAt > wf.retriedAt)).length;
  if (failures === 0) return 0; // failed before the user pressed retry
  if (!RETRY.has(last.errorKind) || failures >= MAX_ATTEMPTS) return null;
  return last.errorKind === 'rate_limit' ? RATE_LIMIT_DELAY_MS : 0;
}

/** Bring tasks in line with their runs. */
async function sync({ wf, tasks, runs }, config) {
  const tx = txOf(config);
  const set = (t, data) => tx.task.updateMany({ where: { id: t.id }, data });
  const finishedAt = new Date();
  for (const t of tasks.filter((x) => x.status === 'running')) {
    const mine = runs.filter((r) => r.taskId === t.id);
    const last = mine.at(-1);
    if (active(last)) continue;
    if (last.status === 'completed') { await set(t, { status: 'completed', error: null, finishedAt }); continue; }
    if (last.status === 'cancelled') { await set(t, { status: 'failed', error: 'Cancelled by a user', finishedAt }); continue; }
    if (FATAL.has(last.errorKind) && !(wf.retriedAt && last.createdAt < wf.retriedAt)) {
      await set(t, { status: 'failed', error: last.error, finishedAt });
      await failWorkflow(tx, wf, last.errorKind, last.error);
      return { ...await reload(tx, wf), next: END };
    }
    const sinceStart = mine.filter((r) => (r.purpose === 'revise') === (t.revision > 0));
    const delay = retryDelay(wf, sinceStart);
    if (delay !== null) await startTask(tx, wf, t, delay);
    // A failed revision still leaves the first result to use.
    else if (mine.some((r) => r.status === 'completed')) await set(t, { status: 'completed', finishedAt });
    else await set(t, { status: 'failed', error: last.error, finishedAt });
  }
  // Tasks behind a failed one can't be done.
  for (;;) {
    const now = await tx.task.findMany({ where: { workflowId: wf.id } });
    const dead = new Set(now.filter((t) => t.status === 'failed' || t.status === 'skipped').map((t) => t.position));
    const { count } = await tx.task.updateMany({ where: { id: { in: now.filter((t) => t.status === 'pending' && t.dependsOn.some((d) => dead.has(d))).map((t) => t.id) } },
      data: { status: 'skipped', error: 'A task it depends on failed', finishedAt } });
    if (!count) break;
  }
  const state = await reload(tx, wf);
  const open = state.tasks.some((t) => t.status === 'pending' || t.status === 'running');
  return { ...state, next: !state.tasks.length ? 'plan' : open ? 'dispatch' : 'review' };
}

/** Make sure the CEO's plan or review has run. Returns the finished run, or null while waiting or after giving up. */
async function ceoStep(tx, wf, runs, purpose) {
  const last = runs.at(-1);
  if (last?.status === 'completed') return last;
  if (last && active(last)) return null;
  const old = last && wf.retriedAt && last.createdAt < wf.retriedAt;
  const delay = !last || old ? 0 : last.status === 'cancelled' ? null : retryDelay(wf, runs);
  if (delay === null) await failWorkflow(tx, wf, last.errorKind ?? 'cancelled', last.error ?? 'The CEO step was cancelled');
  else await start(tx, wf, { agentKey: 'ceo', purpose, instruction: wf.goal }, delay);
  return null;
}

async function plan({ wf, runs }, config) {
  const tx = txOf(config);
  const plans = runs.filter((r) => r.purpose === 'plan');
  const last = plans.at(-1);
  // The owner has answered the questions of the last plan: plan again.
  const outdated = last?.status === 'completed' && last.output.questions.length > 0 && wf.answer;
  const done = await ceoStep(tx, wf, outdated ? [] : plans, 'plan');
  if (!done) return { next: END };
  const { title, assumptions, questions, tasks } = done.output;
  if (questions.length) {
    await tx.workflow.updateMany({ where: { id: wf.id }, data: { status: 'needs_input', title, assumptions, questions } });
    return { next: END };
  }
  await tx.workflow.updateMany({ where: { id: wf.id }, data: { title, assumptions } });
  await tx.task.createMany({ data: tasks.map((t) => ({ ...t, workspaceId: wf.workspaceId, businessId: wf.businessId, workflowId: wf.id })) });
  return { ...await reload(tx, wf), next: 'dispatch' };
}

/** Start every task whose dependencies are done. Independent tasks run at the same time. */
async function dispatch({ wf, tasks }, config) {
  const tx = txOf(config);
  const done = new Set(tasks.filter((t) => t.status === 'completed').map((t) => t.position));
  for (const t of tasks.filter((x) => x.status === 'pending' && x.dependsOn.every((d) => done.has(d)))) {
    await tx.task.updateMany({ where: { id: t.id }, data: { status: 'running' } });
    await startTask(tx, wf, t);
  }
  return {};
}

async function review({ wf, tasks, runs }, config) {
  const tx = txOf(config);
  if (!tasks.some((t) => t.status === 'completed')) {
    await failWorkflow(tx, wf, 'tasks_failed', `No task could be completed. ${tasks.find((t) => t.status === 'failed')?.error ?? ''}`.trim());
    return { next: END };
  }
  const reviews = runs.filter((r) => r.purpose === 'review');
  const appliedAt = reviews.filter((r) => r.status === 'completed')[wf.reviews - 1]?.createdAt;
  const done = await ceoStep(tx, wf, reviews.filter((r) => !appliedAt || r.createdAt > appliedAt), 'review');
  if (!done) return { next: END };

  const { revise = [], ...output } = done.output;
  if (wf.reviews > 0 || !revise.length) {
    await tx.workflow.updateMany({ where: { id: wf.id }, data: { status: 'completed', reviews: wf.reviews + 1, output, finishedAt: new Date() } });
    return { next: END };
  }
  // Send tasks back once. Whatever was built on them has to be updated as well.
  const feedback = new Map(revise.map((r) => [r.task, r.feedback]));
  for (const t of tasks) { // ordered, so dependencies come first
    if (t.status === 'completed' && !feedback.has(t.position) && t.dependsOn.some((d) => feedback.has(d))) {
      feedback.set(t.position, 'A result you used was revised. Update your work to match it.');
    }
  }
  for (const t of tasks.filter((x) => feedback.has(x.position))) {
    await tx.task.updateMany({ where: { id: t.id }, data: { status: 'pending', revision: t.revision + 1, feedback: feedback.get(t.position), finishedAt: null } });
  }
  await tx.workflow.updateMany({ where: { id: wf.id }, data: { reviews: 1 } });
  return { ...await reload(tx, wf), next: 'dispatch' };
}

const go = (s) => s.next;
const graph = new StateGraph(State)
  .addNode('sync', sync)
  .addNode('plan', plan)
  .addNode('dispatch', dispatch)
  .addNode('review', review)
  .addEdge(START, 'sync')
  .addConditionalEdges('sync', go, ['plan', 'dispatch', 'review', END])
  .addConditionalEdges('plan', go, ['dispatch', END])
  .addConditionalEdges('review', go, ['dispatch', END])
  .addEdge('dispatch', END)
  .compile();

/**
 * Take the next steps of a workflow, then stop. No AI is called here: it only starts agent runs, and each
 * finished run calls this again. Everything is decided from the database under a lock, so repeating a call,
 * running two at once, or continuing on another worker after a crash is safe.
 * @param {{ prisma: any, workspaceId: string, businessId: string, workflowId: string }} o
 */
export function advanceWorkflow({ prisma, workspaceId, businessId, workflowId }) {
  return withTenant({ workspaceId, businessId }, async (tx) => {
    const wf = await lockWorkflow(tx, { id: workflowId, businessId });
    if (wf?.status !== 'running') return;
    await graph.invoke(await reload(tx, wf), { configurable: { tx } });
  }, { prisma, timeout: 20_000 });
}
