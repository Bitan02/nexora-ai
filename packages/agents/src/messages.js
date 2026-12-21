import { z } from 'zod';
import { getAgent } from './registry.js';

const payloads = {
  'task.delegate': z.strictObject({ instruction: z.string().max(8000) }),
  progress: z.strictObject({ text: z.string().max(1000) }),
  'approval.request': z.strictObject({ approvalId: z.uuid(), tool: z.string(), summary: z.string() }),
  'task.complete': z.strictObject({ summary: z.string() }),
  'task.fail': z.strictObject({ kind: z.string(), message: z.string().max(1000) }),
};
const party = z.string().refine((v) => v === 'user' || v === 'system' || Boolean(getAgent(v)), 'Unknown sender or recipient');
const envelope = z.strictObject({ sender: party, recipient: party, messageType: z.enum(Object.keys(payloads)), payload: z.unknown() });

/** Validates a message and stores it. The tenant comes from the run, never from the message. */
export async function sendMessage(tx, run, message) {
  const m = envelope.parse(message);
  const payload = payloads[m.messageType].parse(m.payload);
  await tx.agentMessage.createMany({
    data: [{ ...m, payload, runId: run.id, workspaceId: run.workspaceId, businessId: run.businessId }] });
}
