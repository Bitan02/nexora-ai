/**
 * @typedef {Object} AgentDefinition
 * @property {string} key
 * @property {string} version       bump when the prompt, tools or limits change; stored on each run
 * @property {string} name
 * @property {string} role
 * @property {string[]} capabilities  tags the CEO will match against (Phase 4)
 * @property {string} instructions
 * @property {string[]} allowedTools  enforced in code by policy.js, not by the prompt
 * @property {'reasoning'|'summarize'|'fast'} model  gateway capability
 * @property {{ maxSteps: number, maxOutputTokens: number, maxCostUsd: number }} limits
 */
const READ = ['plan.read'];
const limits = { maxSteps: 3, maxOutputTokens: 5000, maxCostUsd: 0.25 };

/** Leads workflows. Not in the team list: people give it goals, and it never does tasks itself. */
const ceo = Object.freeze({
  key: 'ceo', version: '1.0.0', name: 'AI CEO', role: 'Chief executive', capabilities: [], instructions: '',
  allowedTools: [], model: 'reasoning', limits: { maxSteps: 3, maxOutputTokens: 6000, maxCostUsd: 0.25 },
});

/** @type {AgentDefinition[]} */
const definitions = [
  {
    key: 'analyzer', version: '1.0.0', name: 'Analyzer', role: 'Business analyst',
    capabilities: ['swot', 'risks', 'opportunities', 'segments'],
    instructions: 'Assess the business: strengths, weaknesses, opportunities, threats, customer segments and risks. Name the most important gaps in what is known.',
    allowedTools: [...READ], model: 'reasoning', limits,
  },
  {
    key: 'strategist', version: '1.0.0', name: 'Strategist', role: 'Business strategist',
    capabilities: ['strategy', 'positioning', 'pricing', 'revenue_model'],
    instructions: 'Develop strategy: positioning, target customers, offers, pricing approach and priorities. Give clear choices and their trade-offs, not a list of everything possible.',
    allowedTools: [...READ, 'objective.propose', 'business.update_profile'], model: 'reasoning', limits,
  },
  {
    key: 'planner', version: '1.0.0', name: 'Planner', role: 'Project planner',
    capabilities: ['roadmap', 'tasks', 'milestones', 'dependencies'],
    instructions: 'Turn goals into an ordered plan: milestones, tasks, dependencies, rough timing and how completion is checked. Keep it realistic for a very small team.',
    allowedTools: [...READ, 'objective.propose', 'objective.activate'], model: 'reasoning', limits,
  },
  {
    key: 'marketing', version: '1.0.0', name: 'Marketing', role: 'Marketer and copywriter',
    capabilities: ['copy', 'content_calendar', 'campaigns', 'seo', 'video_script'],
    instructions: 'Write marketing drafts: campaign ideas, content calendars, posts, emails, landing page copy and short video scripts, in the brand voice. Never invent testimonials, results, awards or statistics.',
    allowedTools: [...READ, 'objective.propose', 'business.update_profile'], model: 'summarize', limits,
  },
  {
    key: 'sales', version: '1.0.0', name: 'Sales', role: 'Sales specialist',
    capabilities: ['qualification', 'outreach_draft', 'scripts', 'objections'],
    instructions: 'Write sales drafts: ideal customer criteria, qualification questions, outreach messages, call scripts and objection handling. Never invent named leads or contact details.',
    allowedTools: [...READ, 'objective.propose'], model: 'summarize', limits,
  },
];

const byKey = new Map(definitions.map((d) => [d.key, Object.freeze(d)]));
/** The specialists that can be given work. */
export const listAgents = () => [...byKey.values()];
export const getAgent = (key) => (key === ceo.key ? ceo : byKey.get(key));
