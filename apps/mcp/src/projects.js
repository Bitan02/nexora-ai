import { z } from 'zod';

const file = z.object({ path: z.string().min(1).max(120).describe('For example index.html or test/price.test.js'), content: z.string().max(200_000).describe('The complete file') });

/** Tools for small websites and programs. Private projects are never shown to Claude or changed by it. */
export function projectTools({ tool, api, businessId, READ, ADD }) {
  const base = async (id) => `${await api.businessPath(id)}/projects`;
  const project = { businessId, projectId: z.string().uuid().describe('Project id from list_projects') };

  /** Every tool that takes a project id goes through here. */
  async function open(a) {
    const url = `${await base(a.businessId)}/${a.projectId}`;
    const p = await api.request(url);
    if (p.isPrivate) throw new Error('This project is private and can only be opened in NEXORA.');
    return { url, p };
  }
  const show = (p) => ({
    id: p.id, name: p.name, kind: p.kind, version: p.version, status: p.stage === 'idle' ? (p.error ? 'problem' : p.version ? 'saved' : 'empty') : p.stage, ...(p.error ? { problem: p.error } : {}),
    ...(p.checked ? { check: p.checked } : {}),
  });

  tool('list_projects', 'List the websites and small programs of a business. Private ones are left out.', { businessId }, READ,
    async (a) => (await api.request(`${await base(a.businessId)}?limit=100`)).filter((p) => !p.isPrivate).map(show));

  tool('get_project', 'Read one project: its files and the result of the automatic checks. Use it after create_project or update_project; checking takes a few seconds.', project, READ, async (a) => {
    const { p } = await open(a);
    const c = p.current;
    return { ...show(p), brief: p.brief, ...(c ? {
      check: c.check ? { status: c.check.status, problems: c.check.problems, notes: c.check.notes, output: c.check.output.slice(-4000) } : 'not finished yet',
      ...(c.unverified.length ? { checkWithUser: c.unverified, note: 'These claims are not in the business profile or its documents. Ask the user whether they are true, or remove them.' } : {}),
      files: c.files } : {}) };
  });

  tool('create_project', 'Save a new small website or program that you wrote, so the user can preview, change and download it. A website needs index.html, works without a server and loads nothing from other sites. A tool is a Node.js 24 program without packages, with tests in test/*.test.js (node:test). NEXORA checks it in a sandbox without internet. Never include passwords or keys.', {
    businessId, name: z.string().min(1).max(100), kind: z.enum(['website', 'tool']), brief: z.string().min(1).max(4000).describe('What it is for'), files: z.array(file).min(1).max(40),
  }, ADD, async ({ businessId: b, ...body }) => show(await api.request(await base(b), { method: 'POST', body: { ...body, source: 'claude' } })));

  tool('update_project', 'Change files of a project. Send only new or changed files, each complete. Saves a new version; older versions stay available.', {
    ...project, version: z.number().int().min(0).describe('The version you read with get_project'), changed: z.array(file).max(40).default([]), removed: z.array(z.string().max(120)).max(40).default([]), summary: z.string().min(1).max(500).describe('What you changed, in plain words'),
  }, ADD, async (a) => {
    const { url, p } = await open(a);
    const files = new Map((p.current?.files ?? []).map((f) => [f.path, f.content]));
    for (const path of a.removed) files.delete(path);
    for (const f of a.changed) files.set(f.path, f.content);
    return api.request(`${url}/files`, { method: 'PUT', body: { version: a.version, summary: a.summary, source: 'claude', files: [...files].map(([path, content]) => ({ path, content })) } });
  });
}
