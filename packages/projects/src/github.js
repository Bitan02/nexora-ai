import { AppError, conflict } from '@nexora/shared';
import { withTenant } from '@nexora/database';
import { filesHash } from './files.js';
import { findProject, findVersion } from './store.js';
import { slug } from './zip.js';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
export const FOLDER = /^(?:[A-Za-z0-9_-][A-Za-z0-9_-]{0,40}(?:\/[A-Za-z0-9_-][A-Za-z0-9_-]{0,40}){0,3})?$/;

/**
 * One GitHub token for this installation, limited to the repositories in GITHUB_REPOS. Meant for one owner on their
 * own PC; connections per workspace come with Phase 8, so it stays off in production.
 */
export function githubFromEnv(env = process.env) {
  const token = env.GITHUB_TOKEN?.trim();
  const repos = (env.GITHUB_REPOS ?? '').split(',').map((r) => r.trim()).filter((r) => REPO.test(r));
  return token && repos.length && env.NODE_ENV !== 'production' ? { repos, token } : { repos: [], token: null };
}

/** Checked when the approval is requested and again when it is carried out. */
export async function publishable(tx, tenant, { projectId, version, contentHash, repo, folder }, github = githubFromEnv()) {
  if (!github.token) throw conflict('GitHub is not connected. Set GITHUB_TOKEN and GITHUB_REPOS in .env.');
  if (!github.repos.includes(repo)) throw conflict(`${repo} is not in the list of allowed repositories (GITHUB_REPOS)`);
  if (!FOLDER.test(folder)) throw new AppError('validation_error', 'This folder name is not allowed');
  const project = await findProject(tx, tenant, projectId);
  if (project.isPrivate) throw conflict('A private project never leaves this PC');
  const v = await findVersion(tx, tenant, projectId, version);
  if (v.contentHash !== contentHash || filesHash(v.files) !== contentHash) throw conflict('The files are not the ones that were shown');
  if (v.check?.status !== 'passed') throw conflict('Only a version that passed its checks can be sent to GitHub');
  if (v.unverified.length) throw conflict(`First correct or confirm the marked claims: ${v.unverified.slice(0, 5).join(', ')}`);
  return { project, version: v };
}

/** Called in the transaction of the approval: keeps exactly what was approved, and the worker sends it afterwards. */
export async function queuePublication(tx, tenant, args, github) {
  const { version } = await publishable(tx, tenant, args, github);
  const ref = { workspaceId: tenant.workspaceId, businessId: tenant.businessId };
  const pub = await tx.projectPublication.create({ data: { ...ref, projectId: args.projectId, version: args.version, files: version.files, repo: args.repo, folder: args.folder, title: args.title } });
  await tx.jobOutbox.createMany({ data: [{ ...ref, kind: 'project.publish', refId: pub.id }] });
  return { publicationId: pub.id };
}

class GitHubError extends Error {
  constructor(message, { retry = false, status = 0 } = {}) { super(message); this.retry = retry; this.status = status; }
}
const REASONS = {
  401: 'GitHub refused the token. It may have expired.',
  403: 'The GitHub token may not do this. For this repository it needs "Contents" and "Pull requests" with read and write.',
  404: 'GitHub did not find the repository, or the token has no access to it.',
  409: 'The repository is empty. Add a first file on GitHub, for example a README.',
};

/** The few GitHub calls that are needed: read a repository, add a branch, open a pull request. Nothing is merged or deleted. */
export function createGitHub({ token, fetch = globalThis.fetch }) {
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(`https://api.github.com${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'nexora', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new GitHubError('GitHub could not be reached', { retry: true }); }
    if (res.ok) return res.json();
    throw new GitHubError(REASONS[res.status] ?? `GitHub answered with an error (${res.status})`, { status: res.status, retry: res.status >= 500 || res.status === 429 });
  }
  const orNull = (p) => p.catch((err) => { if (err.status === 404) return null; throw err; });

  /** Can be repeated: the branch and pull request of an earlier try are found again. */
  return async function openPullRequest({ repo, branch, folder, files, title, body }) {
    const base = `/repos/${repo}`;
    const info = await call('GET', base);
    if (!await orNull(call('GET', `${base}/git/ref/heads/${branch}`))) {
      const head = (await call('GET', `${base}/git/ref/heads/${encodeURIComponent(info.default_branch)}`)).object.sha;
      const parent = await call('GET', `${base}/git/commits/${head}`);
      const tree = await call('POST', `${base}/git/trees`, { base_tree: parent.tree.sha, tree: files.map((f) => ({ path: folder ? `${folder}/${f.path}` : f.path, mode: '100644', type: 'blob', content: f.content })) });
      const commit = await call('POST', `${base}/git/commits`, { message: title, tree: tree.sha, parents: [head] });
      await call('POST', `${base}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
    }
    const existing = await call('GET', `${base}/pulls?state=all&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}`);
    const pr = existing[0] ?? await call('POST', `${base}/pulls`, { title, body, head: branch, base: info.default_branch });
    if (!/^https:\/\/github\.com\//.test(pr.html_url)) throw new GitHubError('GitHub gave an unexpected answer');
    return pr.html_url;
  };
}

/** Carries out approved publications in the worker. Throws only when trying again later can help. */
export function createPublisher({ prisma, github = githubFromEnv(), fetch, notify = () => {}, logger, audit = async () => {} }) {
  return {
    async run(job, { lastTry = true } = {}) {
      const tenant = { workspaceId: job.workspaceId, businessId: job.businessId };
      const pub = await withTenant(tenant, (tx) => tx.projectPublication.findFirst({ where: { id: job.refId, status: 'waiting' }, include: { project: { select: { name: true } } } }), { prisma });
      if (!pub) return;
      const settle = (data) => withTenant(tenant, async (tx) => {
        const { count } = await tx.projectPublication.updateMany({ where: { id: pub.id, status: 'waiting' }, data });
        if (count) await audit(tx, { ...tenant, actorType: 'system', actorId: 'worker', action: `project.publish_${data.status}`, targetType: 'project', targetId: pub.projectId, metadata: { repo: pub.repo, version: pub.version, ...(data.url ? { url: data.url } : {}) } });
      }, { prisma });
      try {
        if (!github.token || !github.repos.includes(pub.repo)) throw new GitHubError('GitHub is no longer connected to this repository');
        const url = await createGitHub({ token: github.token, fetch })({
          repo: pub.repo, folder: pub.folder, files: pub.files, title: pub.title,
          branch: `nexora/${slug(pub.project.name)}-v${pub.version}-${pub.id.slice(0, 8)}`,
          body: `Version ${pub.version} of "${pub.project.name}", made with NEXORA and approved there.\n\nFiles with the same name are replaced. Nothing is deleted. Review it before you merge.`,
        });
        await settle({ status: 'done', url, error: null });
      } catch (err) {
        logger?.error({ publicationId: pub.id, err: err.message }, 'could not send a project to GitHub');
        if (err.retry && !lastTry) throw err;
        await settle({ status: 'failed', error: err instanceof GitHubError ? err.message : 'Something went wrong while sending it to GitHub' });
      }
      notify(job.businessId);
    },
  };
}
