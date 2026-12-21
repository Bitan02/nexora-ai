import { Router } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { requestByPerson } from '@nexora/agents';
import { KINDS, confirmClaims, createProject, filesSchema, findProject, findVersion, githubFromEnv, previewPage, resolveLink, restoreVersion, saveFiles, slug, startJob, stopJob, zipFiles } from '@nexora/projects';
import { parse } from '../../lib/validate.js';
import { text, paginationQuery, uuid } from '../../lib/schemas.js';
import { audit, reqMeta } from '../../lib/audit.js';
import { pageArgs, toPage } from '../../lib/pagination.js';
import { requirePermission } from '../../middleware/tenant.js';

const source = z.enum(['person', 'claude']).default('person'); // who wrote the files: what an AI claims is checked
const createSchema = z.strictObject({ name: text(100), kind: z.enum(KINDS), brief: text(4000), isPrivate: z.boolean().default(false),
  /** Files that exist already, or null to let the AI write them, or nothing to start empty. */
  files: filesSchema.nullish(), source });
const writeSchema = z.strictObject({ request: text(4000) });
const saveSchema = z.strictObject({ version: z.number().int().min(0), files: filesSchema, summary: z.string().trim().max(500).default(''), source });
const numberSchema = z.coerce.number().int().min(1);
const publishSchema = z.strictObject({ version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/), repo: text(150), folder: z.string().trim().max(170).default(''), title: text(100) });
const listFields = { id: true, name: true, kind: true, isPrivate: true, version: true, stage: true, error: true, createdAt: true, updatedAt: true };
const versionFields = { number: true, summary: true, origin: true, check: true, createdAt: true };

/** Small websites and programs. The worker writes and checks them; only an approved request can leave this PC. */
export function projectRoutes({ prisma }) {
  const r = Router({ mergeParams: true });
  const opts = { prisma };
  const id = (req) => parse(uuid, req.params.id);
  const number = (req) => parse(numberSchema, req.params.number);
  const log = (tx, req, action, metadata) => audit(tx, { ...reqMeta(req), workspaceId: req.tenant.workspaceId, businessId: req.tenant.businessId, action, targetType: 'project', targetId: req.params.id, metadata });
  const read = (req) => withTenant(req.tenant, (tx) => findVersion(tx, req.tenant, id(req), number(req)), opts);

  r.get('/', requirePermission('project.read'), async (req, res) => {
    const q = parse(paginationQuery, req.query);
    const rows = await withTenant(req.tenant, (tx) => tx.project.findMany({ where: { businessId: req.tenant.businessId }, select: { ...listFields, versions: { orderBy: { number: 'desc' }, take: 1, select: { check: true } } }, ...pageArgs(q) }), opts);
    const page = toPage(rows, q.limit);
    res.json({ ...page, data: page.data.map(({ versions, ...p }) => ({ ...p, checked: versions[0]?.check?.status ?? null })) });
  });

  r.post('/', requirePermission('project.write'), async (req, res) => {
    const { files, source: origin, ...body } = parse(createSchema, req.body);
    const project = await withTenant(req.tenant, async (tx) => {
      const p = await createProject(tx, req.tenant, body);
      req.params.id = p.id;
      if (files) await saveFiles(tx, req.tenant, p.id, { version: 0, files, summary: 'First version', origin });
      if (files === null) await startJob(tx, req.tenant, p.id, 'writing', body.brief);
      await log(tx, req, 'project.created', { kind: p.kind, isPrivate: p.isPrivate, source: origin });
      return findProject(tx, req.tenant, p.id);
    }, opts);
    res.status(201).json({ data: project });
  });

  /** The project with the files of its newest version and a list of the older ones. */
  r.get('/:id', requirePermission('project.read'), async (req, res) => {
    const data = await withTenant(req.tenant, async (tx) => {
      const p = await findProject(tx, req.tenant, id(req));
      return {
        ...p,
        current: p.version ? await findVersion(tx, req.tenant, p.id, p.version) : null,
        versions: await tx.projectVersion.findMany({ where: { projectId: p.id }, orderBy: { number: 'desc' }, select: versionFields }),
        publications: await tx.projectPublication.findMany({ where: { projectId: p.id }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, version: true, repo: true, folder: true, status: true, url: true, error: true, createdAt: true } }),
      };
    }, opts);
    res.json({ data: { ...data, github: { repos: githubFromEnv().repos } } });
  });

  r.put('/:id/files', requirePermission('project.write'), async (req, res) => {
    const { source: origin, ...body } = parse(saveSchema, req.body);
    const version = await withTenant(req.tenant, async (tx) => {
      const n = await saveFiles(tx, req.tenant, id(req), { ...body, summary: body.summary || 'Changed by hand', origin });
      await log(tx, req, 'project.changed', { version: n, source: origin });
      return n;
    }, opts);
    res.json({ data: { id: req.params.id, version, stage: 'checking' } });
  });

  r.post('/:id/write', requirePermission('project.write'), async (req, res) => {
    const { request } = parse(writeSchema, req.body);
    await withTenant(req.tenant, async (tx) => { await startJob(tx, req.tenant, id(req), 'writing', request); await log(tx, req, 'project.write_requested'); }, opts);
    res.status(202).json({ data: { id: req.params.id, stage: 'writing' } });
  });
  r.post('/:id/check', requirePermission('project.write'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => { await startJob(tx, req.tenant, id(req), 'checking'); await log(tx, req, 'project.check_requested'); }, opts);
    res.status(202).json({ data: { id: req.params.id, stage: 'checking' } });
  });
  r.post('/:id/stop', requirePermission('project.write'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => { await stopJob(tx, req.tenant, id(req)); await log(tx, req, 'project.stopped'); }, opts);
    res.json({ data: { id: req.params.id, stage: 'idle' } });
  });

  r.delete('/:id', requirePermission('project.delete'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      const { count } = await tx.project.deleteMany({ where: { id: id(req), businessId: req.tenant.businessId } });
      if (!count) throw notFound('Project');
      await log(tx, req, 'project.deleted');
    }, opts);
    res.status(204).end();
  });

  r.post('/:id/versions/:number/restore', requirePermission('project.write'), async (req, res) => {
    const version = await withTenant(req.tenant, async (tx) => {
      const n = await restoreVersion(tx, req.tenant, id(req), number(req));
      await log(tx, req, 'project.restored', { from: number(req), version: n });
      return n;
    }, opts);
    res.json({ data: { id: req.params.id, version } });
  });

  r.post('/:id/versions/:number/confirm-claims', requirePermission('project.write'), async (req, res) => {
    await withTenant(req.tenant, async (tx) => {
      const claims = await confirmClaims(tx, req.tenant, id(req), number(req));
      await log(tx, req, 'project.claims_confirmed', { version: number(req), claims });
    }, opts);
    res.json({ data: { id: req.params.id } });
  });

  /**
   * One page as text inside JSON, for a sandboxed frame. It is never served as a web page of its own: written by an AI,
   * it would then run with the rights of the person who is signed in. `from` + `link` follow a link between pages.
   */
  r.get('/:id/versions/:number/preview', requirePermission('project.read'), async (req, res) => {
    const q = parse(z.object({ page: z.string().max(120).default('index.html'), link: z.string().max(500).optional() }), req.query);
    const { files } = await read(req);
    const page = q.link === undefined ? q.page : resolveLink(q.page, q.link);
    const html = page && (previewPage(files, page) ?? previewPage(files, `${page}/index.html`));
    if (!html) throw notFound('Page');
    res.json({ data: { page, html } });
  });

  r.get('/:id/versions/:number/zip', requirePermission('project.read'), async (req, res) => {
    const { project, version } = await withTenant(req.tenant, async (tx) => ({ project: await findProject(tx, req.tenant, id(req)), version: await findVersion(tx, req.tenant, id(req), number(req)) }), opts);
    res.attachment(`${slug(project.name)}-v${version.number}.zip`).type('application/zip').set('Cache-Control', 'private, no-store').send(await zipFiles(project.name, version.files));
  });

  /** Asks for approval. An owner or admin decides on the Approvals page; only then does anything go to GitHub. */
  r.post('/:id/publish', requirePermission('project.write'), async (req, res) => {
    const body = parse(publishSchema, req.body);
    if (!githubFromEnv().token) throw new AppError('conflict', 'GitHub is not connected. Set GITHUB_TOKEN and GITHUB_REPOS in .env.');
    const approval = await withTenant(req.tenant, async (tx) => {
      const a = await requestByPerson(tx, req.tenant, { agentKey: 'creator', tool: 'github.pull_request', args: { projectId: id(req), ...body } });
      await log(tx, req, 'project.publish_requested', { version: body.version, repo: body.repo, approvalId: a.id });
      return a;
    }, opts);
    res.status(201).json({ data: { approvalId: approval.id } });
  });

  return r;
}
