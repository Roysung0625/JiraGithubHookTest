import { Http } from './http.mjs';
import { requireThat, validSha } from './policy.mjs';

function successfulCandidateJob(jobs, name, expectedSha) {
  return jobs.some(job => job.name === name && job.conclusion === 'success'
    && job.steps?.some(step => step.name === `Verify checked-out SHA ${expectedSha}` && step.conclusion === 'success')
    && job.steps?.some(step => step.name === 'Test whole candidate merge tree without secrets' && step.conclusion === 'success'));
}

export class GitHub {
  constructor(policy, token, fetcher) {
    this.policy = policy;
    this.http = new Http('https://api.github.com', { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }, fetcher);
    this.root = `/repos/${policy.repository}`;
  }
  async get(path, options) { return this.http.request(this.root + path, options); }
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
    return { number: pr.number, author: pr.user.login, state: pr.state, draft: pr.draft, merged: pr.merged,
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
  async preflight({ smoke = false } = {}) {
    const repo = await this.get('');
    requireThat(!repo.private && repo.owner.type === 'User' && repo.full_name === this.policy.repository, 'PERSONAL_PUBLIC_TEST_REPO_REQUIRED');
    requireThat(repo.default_branch === this.policy.controllerBranch, 'TRUSTED_DEFAULT_BRANCH_REQUIRED');
    requireThat(repo.allow_squash_merge === true, 'SQUASH_MUST_BE_ENABLED');
    for (const name of (smoke ? [] : [this.policy.trustedBranch, this.policy.releaseBranch])) {
      const p = await this.get(`/branches/${name}/protection`);
      requireThat(p.required_status_checks?.strict === true && p.enforce_admins?.enabled === true && p.allow_force_pushes?.enabled !== true && p.allow_deletions?.enabled !== true, 'STRICT_PROTECTION_REQUIRED');
      requireThat(p.required_status_checks.contexts?.includes(this.policy.ciJob), 'REQUIRED_TEST_CHECK_MISSING');
      if (name === this.policy.trustedBranch) requireThat(p.required_pull_request_reviews?.dismiss_stale_reviews === true && p.required_pull_request_reviews?.required_approving_review_count >= 1, 'REVIEW_PROTECTION_REQUIRED');
    }
    // This GET may require an approved administration-read credential. Failure closes the gate.
    const environment = await this.get('/environments/poc-control');
    requireThat(environment.deployment_branch_policy?.custom_branch_policies === true, 'PROTECTED_SECRET_ENVIRONMENT_REQUIRED');
    const policies = await this.get('/environments/poc-control/deployment-branch-policies');
    requireThat(policies.branch_policies?.length === 1 && policies.branch_policies[0].name === this.policy.controllerBranch && policies.branch_policies[0].type === 'branch', 'SECRET_ENVIRONMENT_CONTROLLER_ONLY');
  }
  async squashMerge(number, head) { return this.get(`/pulls/${number}/merge`, { method: 'PUT', body: { sha: head, merge_method: 'squash' } }); }
}
