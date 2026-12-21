import { z } from 'zod';

/** Procedures and figures. Tickets are not here: what customers write stays on the user's PC. */
export function operationsTools({ tool, api, businessId, READ, ADD }) {
  const at = async (id, path) => `${await api.businessPath(id)}/${path}`;
  const show = (p) => ({ id: p.id, version: p.version, title: p.title, purpose: p.purpose, steps: p.steps, status: p.status === 'active' ? 'in use' : p.memoryId ? 'changed, the older wording is still in use' : 'draft' });

  tool('get_workload', 'What is waiting or stuck in a business: open tickets, approvals, failed runs, untouched leads. Only numbers.', { businessId }, READ,
    async (a) => api.request(await at(a.businessId, 'operations/workload')));
  tool('get_finance_report', 'Income, expenses, budgets and an outlook per month, calculated by NEXORA. Available only when the owner allowed monthly totals to leave their PC. Single entries are never shown.', { businessId }, READ, async (a) => {
    const { shared, allCategories: _, ...report } = await api.request(await at(a.businessId, 'finance/report'));
    if (!shared) throw new Error('The owner keeps the money figures on their PC. They can allow monthly totals in NEXORA under Finance.');
    return report;
  });
  tool('list_procedures', 'List how things are done in a business, step by step.', { businessId }, READ, async (a) => (await api.request(await at(a.businessId, 'operations/procedures?limit=100'))).map(show));
  tool('save_procedure', 'Save how something is done, as a draft. To change one, send its id and the version you read. The user puts it into use in NEXORA under Operations.', {
    businessId, procedureId: z.string().uuid().optional(), version: z.number().int().min(1).optional(), title: z.string().min(1).max(150), purpose: z.string().max(400).default(''),
    steps: z.array(z.string().min(1).max(300)).min(1).max(15).describe('One action each. Everything together at most 1200 characters'),
  }, ADD, async ({ businessId: b, procedureId, version, ...body }) => {
    if (procedureId && !version) throw new Error('Send the version you read');
    return show(await api.request(await at(b, `operations/procedures${procedureId ? `/${procedureId}` : ''}`), { method: procedureId ? 'PATCH' : 'POST', body: { ...body, source: 'claude', ...(procedureId ? { version } : {}) } }));
  });
}
