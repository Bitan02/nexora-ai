import { getAgent } from './registry.js';
import { sendMessage } from './messages.js';

/** A run that has been working for longer than this has lost its worker. Longer than any run may take. */
export const STALE_MS = 15 * 60_000;

/**
 * Request background work inside the transaction that needs it, so neither can exist without the other.
 * @param {{ kind: 'agent.run'|'agent.recheck'|'workflow.tick', workspaceId: string, businessId: string, refId: string, delayMs?: number }} job
 */
export async function enqueue(tx, { kind, workspaceId, businessId, refId, delayMs = 0 }) {
  await tx.jobOutbox.createMany({ data: [{ kind, workspaceId, businessId, refId, availableAt: new Date(Date.now() + delayMs) }] });
}

/** Create an agent run together with its job, a later safety check, and its first message. */
export async function createRun(tx, data, { sender = 'user', delayMs = 0 } = {}) {
  const run = await tx.agentRun.create({ data: { ...data, agentVersion: getAgent(data.agentKey).version, createdAt: new Date() } });
  await sendMessage(tx, run, { sender, recipient: run.agentKey, messageType: 'task.delegate', payload: { instruction: run.instruction } });
  const ref = { workspaceId: run.workspaceId, businessId: run.businessId, refId: run.id };
  await enqueue(tx, { ...ref, kind: 'agent.run', delayMs });
  // If the queue loses the job (for example, Redis is wiped), this picks the run up again.
  await enqueue(tx, { ...ref, kind: 'agent.recheck', delayMs: delayMs + STALE_MS });
  return run;
}

/** Tell the workflow of a run, if it has one, that something changed. */
export async function wakeWorkflow(tx, run) {
  if (run.workflowId) await enqueue(tx, { kind: 'workflow.tick', workspaceId: run.workspaceId, businessId: run.businessId, refId: run.workflowId });
}

/**
 * Move due jobs from the outbox to the queue. Several workers may do this at once.
 * A crash between the two can deliver a job twice, so every handler must tolerate repeats.
 * @param {{ prisma: any, deliver: (job: { id: string, kind: string, workspaceId: string, businessId: string, refId: string }) => Promise<any>, now?: Date }} o
 * @returns {Promise<number>} jobs moved
 */
export async function relayJobs({ prisma, deliver, now = new Date() }) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, kind, workspace_id AS "workspaceId", business_id AS "businessId", ref_id AS "refId"
      FROM job_outbox WHERE available_at <= ${now} ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`;
    for (const r of rows) await deliver({ ...r, id: String(r.id) });
    if (rows.length) await tx.jobOutbox.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    return rows.length;
  });
}
