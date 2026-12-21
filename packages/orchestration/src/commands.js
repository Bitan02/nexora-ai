import { conflict, notFound } from '@nexora/shared';
import { enqueue } from '@nexora/agents';

const MAX_ACTIVE = 3;

/** Lock a workflow so that commands and the scheduler never change it at the same time. */
export async function lockWorkflow(tx, { id, businessId }) {
  await tx.$queryRaw`SELECT id FROM workflows WHERE id = ${id}::uuid AND business_id = ${businessId}::uuid FOR NO KEY UPDATE`;
  return tx.workflow.findFirst({ where: { id, businessId } });
}

const tick = (tx, wf) => enqueue(tx, { kind: 'workflow.tick', workspaceId: wf.workspaceId, businessId: wf.businessId, refId: wf.id });

/** All commands take a transaction already bound to the tenant. */
export async function startWorkflow(tx, { workspaceId, businessId, userId, goal, isPrivate, budgetUsd }) {
  const active = await tx.workflow.count({ where: { businessId, status: { in: ['running', 'needs_input', 'paused'] } } });
  if (active >= MAX_ACTIVE) throw conflict(`This business already has ${active} open workflows. Finish or cancel one first.`);
  const wf = await tx.workflow.create({ data: { workspaceId, businessId, createdById: userId, title: goal.slice(0, 100), goal, isPrivate, budgetUsd } });
  await tick(tx, wf);
  return wf;
}

export async function answerWorkflow(tx, { id, businessId, answer }) {
  const wf = await lockWorkflow(tx, { id, businessId });
  if (!wf) throw notFound('Workflow');
  if (wf.status !== 'needs_input') throw conflict('This workflow is not waiting for an answer');
  await tx.workflow.updateMany({ where: { id }, data: { answer, status: 'running' } });
  await tick(tx, wf);
}

const FROM = { pause: ['running'], resume: ['paused'], retry: ['failed'], cancel: ['running', 'needs_input', 'paused'] };

/** @param {{ id: string, businessId: string, command: 'pause'|'resume'|'retry'|'cancel' }} o */
export async function controlWorkflow(tx, { id, businessId, command }) {
  const wf = await lockWorkflow(tx, { id, businessId });
  if (!wf) throw notFound('Workflow');
  if (!FROM[command].includes(wf.status)) throw conflict(`This workflow is ${wf.status.replace('_', ' ')}, so you can't ${command} it`);
  const where = { workflowId: id };
  if (command === 'pause') {
    // Agents already working finish their current task; nothing new starts.
    await tx.workflow.updateMany({ where: { id }, data: { status: 'paused' } });
  } else if (command === 'resume') {
    await tx.workflow.updateMany({ where: { id }, data: { status: 'running' } });
  } else if (command === 'retry') {
    await tx.task.updateMany({ where: { ...where, status: { in: ['failed', 'skipped'] } }, data: { status: 'pending', error: null, finishedAt: null } });
    await tx.workflow.updateMany({ where: { id }, data: { status: 'running', retriedAt: new Date(), errorKind: null, error: null, finishedAt: null } });
  } else {
    const finishedAt = new Date();
    await tx.workflow.updateMany({ where: { id }, data: { status: 'cancelled', finishedAt } });
    await tx.task.updateMany({ where: { ...where, status: { in: ['pending', 'running'] } }, data: { status: 'cancelled', finishedAt } });
    // A run that is still thinking notices this and throws its result away.
    await tx.agentRun.updateMany({ where: { ...where, status: { in: ['queued', 'running'] } }, data: { status: 'cancelled', finishedAt } });
    return;
  }
  await tick(tx, wf);
}
