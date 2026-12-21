import { TOOLS, listAgents } from '@nexora/agents';
import { AREAS } from '@nexora/security';

/** Agents whose results contain money figures. */
const MONEY = listAgents().filter((a) => a.figures === 'finance_report').map((a) => a.key);
const sees = (tenant, area) => Boolean(tenant.areas?.includes(area));

/** Filters for people without Finance: work that used money figures doesn't exist for them. */
const freeOfMoney = { tasks: { none: { agentKey: { in: MONEY } } } };
export const visibleWorkflows = (t) => (sees(t, 'finance') ? {} : freeOfMoney);
export const visibleRuns = (t) => (sees(t, 'finance') ? {} : { agentKey: { notIn: MONEY }, OR: [{ workflowId: null }, { workflow: freeOfMoney }] });
export const visibleTasks = (t) => (sees(t, 'finance') ? {} : { workflow: freeOfMoney });
export const visiblePlans = (t) => (sees(t, 'finance') ? {} : { area: null });
export const usesMoney = async (tx, run) => MONEY.includes(run.agentKey) || Boolean(run.workflowId && await tx.task.findFirst({ where: { workflowId: run.workflowId, agentKey: { in: MONEY } }, select: { id: true } }));
export const isMoneyAgent = (key) => MONEY.includes(key);

/** Requests that show customers or leads are hidden from people without that area. */
export function visibleApprovals(t) {
  const hidden = AREAS.filter((a) => !sees(t, a));
  const tools = Object.keys(TOOLS).filter((k) => hidden.includes(TOOLS[k].area));
  return tools.length ? { tool: { notIn: tools } } : {};
}
