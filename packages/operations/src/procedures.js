import { z } from 'zod';
import { conflict, notFound } from '@nexora/shared';
import { createMemory, updateMemory } from '@nexora/knowledge';

/** Agents are shown up to 1200 characters of a note, so a longer procedure would lose its last steps. */
export const PROCEDURE_LIMITS = { total: 200, steps: 15, text: 1200 };
export const procedureFields = {
  title: z.string().trim().min(1).max(150), purpose: z.string().trim().max(400).default('').describe('When and why this is done'),
  steps: z.array(z.string().trim().min(1).max(300)).min(1).max(PROCEDURE_LIMITS.steps).describe(`One action each. Title, purpose and steps together at most ${PROCEDURE_LIMITS.text} characters`),
};
const tenantOf = (t) => ({ workspaceId: t.workspaceId, businessId: t.businessId });
export const procedureText = (p) => [`How we do it: ${p.title}`, p.purpose, ...p.steps.map((s, i) => `${i + 1}. ${s}`)].filter(Boolean).join('\n');
const fits = (p) => { const n = procedureText(p).length; if (n > PROCEDURE_LIMITS.text) throw conflict(`This procedure has ${n} characters. Shorten it to ${PROCEDURE_LIMITS.text}, or split it in two.`); };
const changed = () => conflict('This procedure was changed in the meantime. Reload and try again.');

export async function findProcedure(tx, tenant, id) {
  const p = await tx.procedure.findFirst({ where: { id, businessId: tenant.businessId } });
  if (!p) throw notFound('Procedure');
  return p;
}
/** Always a draft: only a person puts it into use. */
export async function createProcedure(tx, tenant, fields, origin) {
  fits(fields);
  if (await tx.procedure.count({ where: { businessId: tenant.businessId } }) >= PROCEDURE_LIMITS.total) throw conflict(`A business can have ${PROCEDURE_LIMITS.total} procedures. Delete one first.`);
  return tx.procedure.create({ data: { ...tenantOf(tenant), ...fields, origin } });
}
/** The change waits as a draft, and the agents keep the wording that was approved before. */
export async function updateProcedure(tx, tenant, id, { version, ...patch }, origin) {
  const before = await findProcedure(tx, tenant, id);
  fits({ ...before, ...patch });
  const { count } = await tx.procedure.updateMany({ where: { id, businessId: tenant.businessId, version }, data: { ...patch, status: 'draft', origin, version: version + 1 } });
  if (!count) throw changed();
  return findProcedure(tx, tenant, id);
}
/** Puts exactly the version the person saw into use, as a knowledge note that every agent finds. */
export async function activateProcedure(tx, tenant, id, version) {
  const p = await findProcedure(tx, tenant, id);
  if (p.version !== version) throw changed();
  const note = { category: 'process', content: procedureText(p), isPrivate: false };
  const old = p.memoryId && await tx.businessMemory.findFirst({ where: { id: p.memoryId, businessId: tenant.businessId }, select: { version: true } });
  const memory = old ? await updateMemory(tx, tenant, p.memoryId, { ...note, version: old.version }) : await createMemory(tx, tenant, { ...note, origin: 'user' });
  const { count } = await tx.procedure.updateMany({ where: { id, version }, data: { status: 'active', memoryId: memory.id, version: version + 1 } });
  if (!count) throw changed();
  return findProcedure(tx, tenant, id);
}
export async function removeProcedure(tx, tenant, id) {
  const p = await findProcedure(tx, tenant, id);
  if (p.memoryId) await tx.businessMemory.deleteMany({ where: { id: p.memoryId, businessId: tenant.businessId } });
  await tx.procedure.deleteMany({ where: { id } });
}
