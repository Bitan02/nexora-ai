import { TOOLS } from './tools.js';

/**
 * Decides what happens to a tool call. Pure code: nothing a model writes can change the answer.
 * Autonomy: 1 advisory, 2 drafting, 3 approval-based, 4 restricted automation.
 * Level 4 is level 3 plus the rules an admin wrote (rules.js). A rule can cover only tools marked `automatable`;
 * nothing that reaches outside NEXORA ever is.
 * @param {{ agent?: { allowedTools: string[] }, enabled: boolean, tool: string, autonomyLevel: number, isPrivate?: boolean, byPerson?: boolean, hasRule?: boolean }} q
 * @returns {{ decision: 'allow'|'automatic'|'approval'|'deny', reason?: string }}
 */
export function decide({ agent, enabled, tool, autonomyLevel, isPrivate = false, byPerson = false, hasRule = false }) {
  const def = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : undefined;
  const deny = (reason) => ({ decision: 'deny', reason });
  if (!def) return deny('Unknown tool');
  if (!agent) return deny('Unknown agent');
  if (!enabled) return deny('This agent is turned off');
  if (!agent.allowedTools.includes(tool)) return deny('This agent may not use this tool');
  if (def.byPerson && !byPerson) return deny('Only a person can ask for this');
  if (isPrivate) return deny('Private runs only return a result, so private data cannot spread');
  if (def.kind === 'read') return { decision: 'allow' };
  if (autonomyLevel < 2) return deny('The business is at autonomy level 1 (advice only)');
  if (def.kind === 'draft') return { decision: 'allow' };
  if (def.kind === 'change') return { decision: hasRule && autonomyLevel >= 4 && def.automatable === true ? 'automatic' : 'approval' };
  if (def.kind === 'external') return autonomyLevel >= 3 ? { decision: 'approval' } : deny('External actions need autonomy level 3');
  return deny('Unsupported action kind');
}
