import { checkPrivateAccess } from './customer-overview.mjs';
import { sign } from 'node:crypto';
import { Http } from './http.mjs';
import { requireThat, testsPassed, validSha } from './policy.mjs';

function successfulCandidateJob(jobs, name, expectedSha) {
  return jobs.some(job => job.name === name && job.conclusion === 'success'
    && job.steps?.some(step => step.name === `Verify checked-out SHA ${expectedSha}` && step.conclusion === 'success')
    && job.steps?.some(step => step.name === 'Test whole candidate merge tree without secrets' && step.conclusion === 'success'));
}

export class GitHub {
  constructor(policy, token, fetcher) {
    this.policy = policy;
    this.fetcher = fetcher;
    this.readOnly = !token;
    this.http = new Http('https://api.github.com', { ...(token ? {Authorization: `Bearer ${token}`} : {}), 'X-GitHub-Api-Version': '2022-11-28' }, fetcher);
    this.root = `/repos/${policy.repository}`;
  }
  async openApp(key) {
    const { appId, installationId, repository } = this.policy;
    requireThat(Number.isSafeInteger(appId) && Number.isSafeInteger(installationId) && key, 'SETUP_APP_REQUIRED');
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const prefix = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: now - 60, exp: now + 480, iss: String(appId) });
    const jwt = prefix + '.' + sign('RSA-SHA256', Buffer.from(prefix), key).toString('base64url');
    const client = token => new Http('https://api.github.com', { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }, this.fetcher);
    const { token } = await client(jwt).request(`/app/installations/${installationId}/access_tokens`, {
      method: 'POST', body: { repositories: [repository.split('/')[1]], permissions: { administration: 'read', statuses: 'write' } }
    });
    requireThat(typeof token === 'string' && token, 'APP_INSTALLATION_REQUIRED');
    this.app = client(token);
  }
  async closeApp() {
    if (!this.app) return;
    const app = this.app;
    this.app = null;
    await app.request('/installation/token', { method: 'DELETE' });
  }
  async setApprovalStatus(branch, sha, state) {
    requireThat(this.app && ['develop', 'release'].includes(branch) && validSha(sha) &&
      ['success','failure'].includes(state), 'APPROVAL_STATUS_INVALID');
    const context = `jira/${branch}-approved`;
    const applied = await this.app.request(`${this.root}/statuses/${sha}`, {
      method: 'POST', body: { context, state, description: state === 'success' ? 'Verified Jira approvals and candidate' : 'Reconciliation required' }
    });
    requireThat(applied.state === state && applied.context === context, 'STATUS_UNCONFIRMED');
  }
  async get(path, options) {
    requireThat(!this.readOnly || (options?.method ?? 'GET') === 'GET', 'READ_ONLY');
    return this.http.request(this.root + path, options);
  }
  async publicEvidence(number) {
    const pr = await this.pr(number);
    requireThat(pr.repository === this.policy.repository && pr.headRepository === this.policy.repository, 'WRONG_REPOSITORY');
    const ci = await this.tests(pr);
    testsPassed(ci, pr.head, pr.baseSha);
    requireThat(ci.testedMerge === pr.mergeSha && validSha(pr.mergeSha), 'EXACT_CANDIDATE_TESTS_REQUIRED');
    const reviews = (await this.reviews(number)).length;
    const again = await this.pr(number);
    requireThat(pr.head === again.head && pr.baseSha === again.baseSha && pr.mergeSha === again.mergeSha, 'PR_CHANGED');
    return { repository: pr.repository, number, base: pr.base, branch: pr.branch, reviews, ci };
  }
  async verifySquash(intent, current) {
    const merge = intent.report?.test?.testedMerge;
    requireThat(validSha(merge) && validSha(current.mergeSha), 'SQUASH_TEST_SHA_REQUIRED');
    const [tested, squash] = await Promise.all([this.get(`/git/commits/${merge}`),this.get(`/git/commits/${current.mergeSha}`)]);
    requireThat(tested.sha === merge && tested.parents?.length === 2 && tested.parents[0].sha === intent.base &&
      tested.parents[1].sha === intent.head && squash.sha === current.mergeSha && squash.parents?.length === 1 &&
      squash.parents[0].sha === intent.base, 'SQUASH_PARENT_MISMATCH');
    requireThat(validSha(tested.tree?.sha) && tested.tree.sha === squash.tree?.sha, 'SQUASH_TREE_MISMATCH');
    const tip = await this.branch(this.policy.trustedBranch);
    requireThat(tip === current.mergeSha || await this.isAncestor(current.mergeSha, tip), 'SQUASH_HISTORY_MISMATCH');
  }
  async list(path) {
    const result = [];
    for (let page = 1; page <= 30; page++) {
      const batch = await this.get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      requireThat(Array.isArray(batch), 'GITHUB_LIST_FORMAT');
      result.push(...batch);
      if (batch.length < 100) return result;
    }
    throw new Error('PAGINATION_LIMIT');
  }
  async branch(name) { const ref = await this.get(`/git/ref/heads/${encodeURIComponent(name)}`, { allow404: true }); return ref?.object?.sha ?? null; }
  async createBranch(name, sha) { return this.get('/git/refs', { method: 'POST', body: { ref: `refs/heads/${name}`, sha } }); }
  async pr(number) {
    requireThat(Number.isInteger(number) && number > 0, 'PR_NUMBER_INVALID');
    const pr = await this.get(`/pulls/${number}`);
    requireThat(validSha(pr.base.sha) && validSha(pr.head.sha), 'PR_SHA_INVALID');
    // Capture the diff by immutable SHAs. /pulls/N/files can race with a new head.
    const comparison = await this.get(`/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`);
    const files = comparison.files;
    requireThat(comparison.base_commit?.sha === pr.base.sha && Array.isArray(files) && Number.isInteger(pr.changed_files) && files.length === pr.changed_files && files.length <= 300, 'IMMUTABLE_PR_DIFF_INCOMPLETE');
    return { number: pr.number, title: pr.title ?? '', description: pr.body ?? '', author: pr.user.login, state: pr.state, draft: pr.draft, merged: pr.merged,
      mergeSha: pr.merge_commit_sha, head: pr.head.sha, base: pr.base.ref, baseSha: pr.base.sha, branch: pr.head.ref,
      repository: pr.base.repo.full_name, headRepository: pr.head.repo.full_name,
      files: files.map(f => ({ path: f.filename, previousPath: f.previous_filename ?? null, status: f.status })) };
  }
  async reviews(number) { return (await this.list(`/pulls/${number}/reviews`)).map(r => ({ id: r.id, user: r.user.login, state: r.state, commit: r.commit_id, at: r.submitted_at })); }
  async isAncestor(base, head) {
    requireThat(validSha(base) && validSha(head), 'ANCESTRY_SHA_INVALID');
    const compared = await this.get(`/compare/${base}...${head}?per_page=1`);
    return compared.base_commit?.sha === base && ['ahead', 'identical'].includes(compared.status);
  }
  async tests(pr) {
    if (pr.base === this.policy.releaseBranch) {
      // Explicit CI dispatch on rc/V tests the exact approved candidate commit.
      // GITHUB_TOKEN-created pushes do not start CI automatically.
      const workflow = await this.get(`/actions/workflows/${this.policy.ciWorkflow}`);
      const data = await this.get(`/actions/workflows/${workflow.id}/runs?event=workflow_dispatch&head_sha=${pr.head}&per_page=100`);
      const run = data.workflow_runs.filter(r => r.repository.full_name === this.policy.repository && r.head_branch === pr.branch && r.head_sha === pr.head).sort((a, b) => b.id - a.id)[0];
      if (!run) return { conclusion: 'not_run', head: pr.head, base: pr.baseSha };
      const jobs = await this.get(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
      requireThat(jobs.total_count <= 100, 'JOBS_PAGINATION_LIMIT');
      const passed = successfulCandidateJob(jobs.jobs, this.policy.ciJob, pr.head);
      return { conclusion: run.conclusion, head: pr.head, base: pr.baseSha, runId: run.id, attempt: run.run_attempt, trusted: passed, wholeCandidate: passed, url: run.html_url };
    }
    // CI tests refs/pull/N/merge. Verify both parents, run ownership, workflow id and job success.
    if (!pr.mergeSha) return { conclusion: 'not_run', head: pr.head, base: pr.baseSha };
    const merge = await this.get(`/git/commits/${pr.mergeSha}`);
    if (merge.parents?.[0]?.sha !== pr.baseSha || merge.parents?.[1]?.sha !== pr.head) return { conclusion: 'stale', head: pr.head, base: pr.baseSha };
    const workflow = await this.get(`/actions/workflows/${this.policy.ciWorkflow}`);
    // A PR run's head_sha is its head commit, not necessarily refs/pull/N/merge.
    const data = await this.get(`/actions/workflows/${workflow.id}/runs?event=pull_request&head_sha=${pr.head}&per_page=100`);
    const candidates = data.workflow_runs.filter(r => r.repository.full_name === this.policy.repository && r.head_repository.full_name === this.policy.repository && r.pull_requests.some(p => p.number === pr.number && p.head.sha === pr.head && p.base.sha === pr.baseSha)).sort((a, b) => b.id - a.id);
    const run = candidates[0];
    if (!run) return { conclusion: 'not_run', head: pr.head, base: pr.baseSha };
    const jobs = await this.get(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    requireThat(jobs.total_count <= 100, 'JOBS_PAGINATION_LIMIT');
    const passed = successfulCandidateJob(jobs.jobs, this.policy.ciJob, merge.sha);
    return { conclusion: run.conclusion, head: pr.head, base: pr.baseSha, testedMerge: passed ? merge.sha : null, runId: run.id, attempt: run.run_attempt, trusted: passed, wholeCandidate: passed, url: run.html_url };
  }
  async ensureReleasePR(candidate) {
    const branch = candidate.branch;
    requireThat(/^rc\/[0-9]+\.[0-9]+\.[0-9]+$/.test(branch), 'INVALID_RC_BRANCH');
    const base = this.policy.releaseBranch;
    const head = `${this.policy.repository.split('/')[0]}:${branch}`;
    const matches = await this.list(`/pulls?state=open&base=${base}&head=${encodeURIComponent(head)}`);
    requireThat(matches.length <= 1, 'RELEASE_PR_AMBIGUOUS');
    const pr = matches[0] ?? await this.get('/pulls', { method: 'POST', body: {
      base, head: branch, title: `[PoC] 선택 릴리스 ${candidate.version}`,
      body: '고객 승인과 전체 후보 시험을 확인한 후 전용 컨트롤러가 반영합니다. 수동 병합 금지.'
    } });
    requireThat(pr.head.repo?.full_name === this.policy.repository && pr.head.ref === branch && pr.head.sha === candidate.sha &&
      pr.base.ref === base && pr.base.sha === candidate.base && Number.isSafeInteger(pr.number), 'RELEASE_PR_MISMATCH');
    return pr.number;
  }
  async dispatchTests(branch, sha) {
    requireThat(/^rc\/[0-9]+\.[0-9]+\.[0-9]+$/.test(branch) && validSha(sha) && await this.branch(branch) === sha, 'RC_REF_CHANGED');
    return this.get(`/actions/workflows/${this.policy.ciWorkflow}/dispatches`, { method: 'POST', body: { ref: branch } });
  }
  async preflight({ smoke = false } = {}) {
    const read = path => (this.app ?? this.http).request(this.root + path);
    const repo = await read('');
    const target = repo.owner.type === (this.policy.ownerType ?? 'User') && repo.full_name === this.policy.repository;
    if (this.policy.privateCode) {
      checkPrivateAccess(this.policy);
      requireThat(target && repo.private === true && repo.visibility === 'private', 'PRIVATE_CODE_REQUIRED');
      const login = this.policy.customerGithubLogin;
      if (login) {
        const access = await read(`/collaborators/${login}/permission`);
        requireThat(access?.user?.login?.toLowerCase() === login.toLowerCase() && access.permission === 'none' &&
          (!access.role_name || access.role_name === 'none') && access.user.permissions?.pull !== true,
          'CUSTOMER_CODE_ACCESS_FORBIDDEN');
      }
    } else requireThat(target && repo.private === false, 'APPROVED_PUBLIC_TEST_REPO_REQUIRED');
    requireThat(repo.default_branch === this.policy.controllerBranch, 'TRUSTED_DEFAULT_BRANCH_REQUIRED');
    requireThat(repo.allow_squash_merge === true, 'SQUASH_MUST_BE_ENABLED');
    for (const name of (smoke ? [this.policy.controllerBranch] : [this.policy.controllerBranch, this.policy.trustedBranch, this.policy.releaseBranch])) {
      const p = await read(`/branches/${name}/protection`);
      requireThat(p.required_status_checks?.strict === true && p.enforce_admins?.enabled === true && p.allow_force_pushes?.enabled !== true && p.allow_deletions?.enabled !== true, 'STRICT_PROTECTION_REQUIRED');
      const checks = p.required_status_checks.checks;
      requireThat(checks?.some(check => check.context === this.policy.ciJob && check.app_id === 15368), 'REQUIRED_TEST_CHECK_MISSING');
      if (name !== this.policy.controllerBranch) requireThat(checks.some(check =>
        check.context === `jira/${name}-approved` && check.app_id === this.policy.appId), 'APPROVAL_CHECK_MISSING');
      if (name !== this.policy.releaseBranch) requireThat(p.required_pull_request_reviews?.dismiss_stale_reviews === true && p.required_pull_request_reviews?.required_approving_review_count >= 1, 'REVIEW_PROTECTION_REQUIRED');
    }
    // This GET may require an approved administration-read credential. Failure closes the gate.
    const environment = await this.get('/environments/poc-control');
    requireThat(environment.deployment_branch_policy?.custom_branch_policies === true, 'PROTECTED_SECRET_ENVIRONMENT_REQUIRED');
    const policies = await this.get('/environments/poc-control/deployment-branch-policies');
    requireThat(policies.total_count === 1 && policies.branch_policies?.length === 1 && policies.branch_policies[0].name === this.policy.controllerBranch && policies.branch_policies[0].type === 'branch', 'SECRET_ENVIRONMENT_CONTROLLER_ONLY');
  }
  async squashMerge(number, head) { return this.get(`/pulls/${number}/merge`, { method: 'PUT', body: { sha: head, merge_method: 'squash' } }); }
}
