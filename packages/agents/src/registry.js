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
 * @property {boolean} [needsWeb]     only useful with web access
 * @property {'finance_report'|'workload'} [figures]  calculated by code and given to the agent, see runner.js
 * @property {{ maxSteps: number, maxOutputTokens: number, maxCostUsd: number }} limits
 */
const READ = ['plan.read', 'knowledge.search'];
const limits = { maxSteps: 3, maxOutputTokens: 5000, maxCostUsd: 0.25 };

/** Leads workflows. Not in the team list: people give it goals, and it never does tasks itself. */
const ceo = Object.freeze({
  key: 'ceo', version: '1.2.0', name: 'AI CEO', role: 'Chief executive', capabilities: [], instructions: '',
  allowedTools: [], model: 'reasoning', limits: { maxSteps: 3, maxOutputTokens: 6000, maxCostUsd: 0.25 },
});

/** @type {AgentDefinition[]} */
const definitions = [
  {
    // Reads pages written by strangers, so it has no tool that saves or changes anything. It never gets the documents
    // of the business either, because its search words leave this PC.
    key: 'researcher', version: '1.0.0', name: 'Researcher', role: 'Market researcher', needsWeb: true,
    capabilities: ['market_research', 'competitors', 'prices', 'trends', 'customer_research', 'web_sources'],
    instructions: 'Answer the question from the web. First search with 2 to 4 short, different queries at once. Then read the most useful pages in full, preferably original and recent sources. Then answer. Every outside fact needs the address it came from; when sources disagree, say so. Say how old the information is when it matters, and list what you could not find.',
    allowedTools: ['web.search', 'web.fetch'], model: 'reasoning', limits: { maxSteps: 4, maxOutputTokens: 6000, maxCostUsd: 0.4 },
  },
  {
    key: 'analyzer', version: '1.3.0', name: 'Analyzer', role: 'Business analyst',
    capabilities: ['swot', 'risks', 'opportunities', 'segments'],
    instructions: 'Assess the business: strengths, weaknesses, opportunities, threats, customer segments and risks. Name the most important gaps in what is known.',
    allowedTools: [...READ, 'pipeline.read'], model: 'reasoning', limits,
  },
  {
    key: 'strategist', version: '1.2.0', name: 'Strategist', role: 'Business strategist',
    capabilities: ['strategy', 'positioning', 'pricing', 'revenue_model'],
    instructions: 'Develop strategy: positioning, target customers, offers, pricing approach and priorities. Give clear choices, not a list of everything possible, and state the main trade-off or risk of each choice.',
    allowedTools: [...READ, 'objective.propose', 'memory.save', 'business.update_profile'], model: 'reasoning', limits,
  },
  {
    key: 'planner', version: '1.2.0', name: 'Planner', role: 'Project planner',
    capabilities: ['roadmap', 'tasks', 'milestones', 'dependencies'],
    instructions: 'Turn goals into an ordered plan: milestones, tasks, dependencies, rough timing and how completion is checked. Keep it realistic for a very small team.',
    allowedTools: [...READ, 'objective.propose', 'objective.activate'], model: 'reasoning', limits,
  },
  {
    key: 'marketing', version: '1.3.0', name: 'Marketing', role: 'Marketer and copywriter',
    capabilities: ['copy', 'content_calendar', 'campaigns', 'seo', 'video_script'],
    instructions: 'Write marketing drafts: campaign ideas, content calendars, posts, emails, landing page copy and short video scripts, in the brand voice. When finished texts are asked for, also save them once with campaign.create, or email.draft for a single email; keep the deliverable short then, and say where the texts are. Never invent testimonials, results, awards or statistics.',
    allowedTools: [...READ, 'campaign.create', 'email.draft', 'objective.propose', 'memory.save', 'business.update_profile', 'instagram.post'], model: 'summarize', limits,
  },
  {
    key: 'sales', version: '1.3.0', name: 'Sales', role: 'Sales specialist',
    capabilities: ['qualification', 'outreach_draft', 'scripts', 'objections'],
    instructions: 'Write sales drafts: ideal customer criteria, qualification questions, outreach messages, call scripts and objection handling. When an email for leads is asked for, also save it once with email.draft. Never invent named leads or contact details.',
    allowedTools: [...READ, 'pipeline.read', 'email.draft', 'email.send', 'hubspot.save_contacts', 'objective.propose', 'memory.save'], model: 'summarize', limits,
  },
  {
    key: 'creator', version: '1.0.0', name: 'Creator', role: 'Web and software maker',
    capabilities: ['website', 'landing_page', 'web_design', 'small_program', 'automation_script'],
    instructions: 'Turn a request for a website, page or small program into one clear project. Write a complete brief: purpose, audience, pages or functions, the exact content and facts to use, and the style. Then start it once with project.create. Do not write code in the deliverable: give the brief there, say that the project is being built under Projects, and list what the owner still has to provide.',
    allowedTools: [...READ, 'project.create', 'github.pull_request'], model: 'reasoning', limits,
  },
  {
    // Has no tool that touches money, and none exists. Its figures leave this PC only when the owner allows it.
    key: 'finance', version: '1.0.0', name: 'Finance', role: 'Financial analyst', figures: 'finance_report',
    capabilities: ['profit_and_loss', 'budgets', 'costs', 'cash_outlook'],
    instructions: 'Explain the money of the business using only finance_report. Its figures were calculated by code: repeat them exactly and never work out new totals yourself. currentMonthSoFar is not over: never call it a drop or a rise, and compare only completeMonths with each other. Name the largest changes, budgets that are exceeded and what the owner should look at. When the report has no figures, say so and stop. Do not give tax, legal or investment advice; name the question for an accountant instead. You can not pay, transfer or book anything.',
    allowedTools: [...READ, 'objective.propose'], model: 'reasoning', limits,
  },
  {
    // Never sees tickets: customer messages are read only by the drafting job, on the AI of this PC (packages/operations/src/answer.js).
    key: 'support', version: '1.0.0', name: 'Support', role: 'Customer support specialist', figures: 'workload',
    capabilities: ['faq', 'reply_templates', 'support_quality'],
    instructions: 'Write help for customers: answers to frequent questions, reply templates and rules for good support, based on the documents and notes of the business. You see how many tickets there are, never what customers wrote. Never invent policies, prices or promises: list what the owner has to decide. When a repeatable procedure is asked for, save it once with procedure.create.',
    allowedTools: [...READ, 'procedure.create', 'support.reply', 'memory.save'], model: 'summarize', limits,
  },
  {
    key: 'operations', version: '1.0.0', name: 'Operations', role: 'Operations manager', figures: 'workload',
    capabilities: ['procedures', 'checklists', 'bottlenecks', 'process_improvement'],
    instructions: 'Make the daily work simpler: describe how things are done as short procedures, find what is stuck, and suggest the smallest useful change first. Use the numbers in workload exactly as they are. When a procedure is asked for, save it once with procedure.create, with one action per step; ask in the deliverable about steps you had to assume.',
    allowedTools: [...READ, 'procedure.create', 'objective.propose', 'memory.save'], model: 'reasoning', limits,
  },
];

const byKey = new Map(definitions.map((d) => [d.key, Object.freeze(d)]));
/** The specialists that can be given work. */
export const listAgents = () => [...byKey.values()];
export const getAgent = (key) => (key === ceo.key ? ceo : byKey.get(key));
