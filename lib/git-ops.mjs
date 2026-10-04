import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { requireThat, validSha } from './policy.mjs';

export function gitEnvironment(folder, token, parent = process.env) {
  return { PATH: parent.PATH, SystemRoot: parent.SystemRoot, TEMP: parent.TEMP,
    GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
    GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: join(folder, 'disabled-hooks'), GIT_CONFIG_KEY_2: 'credential.helper', GIT_CONFIG_VALUE_2: '',
    GIT_AUTHOR_NAME: 'PoC Controller', GIT_AUTHOR_EMAIL: 'controller@example.invalid', GIT_COMMITTER_NAME: 'PoC Controller', GIT_COMMITTER_EMAIL: 'controller@example.invalid' };
}

export class GitOps {
  constructor(policy, token) { this.policy = policy; this.token = token; }
  withRepo(fn) {
    const folder = mkdtempSync(join(tmpdir(), 'jira-release-poc-'));
    const env = gitEnvironment(folder, this.token);
    const git = (args, extra = {}) => {
      try { return execFileSync('git', args, { cwd: folder, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim(); }
      catch { throw new Error('GIT_OPERATION_FAILED_RECONCILE_REMOTE_BEFORE_RETRY'); }
    };
    try {
      git(['init', '--initial-branch=poc-temp']);
      git(['remote', 'add', 'origin', `https://github.com/${this.policy.repository}.git`]);
      return fn(git);
    } finally {
      // Only delete the exact freshly created temporary repository, within the OS temp directory.
      requireThat(resolve(folder).startsWith(resolve(tmpdir()) + '\\') || resolve(folder).startsWith(resolve(tmpdir()) + '/'), 'TEMP_PATH_INVALID');
      rmSync(folder, { recursive: true, force: true });
    }
  }
  cherryPick(plan) {
    requireThat(validSha(plan.base) && /^rc\/[0-9]+\.[0-9]+\.[0-9]+$/.test(plan.branch) && plan.commits.every(c => validSha(c.sha)), 'GIT_PLAN_INVALID');
    return this.withRepo(git => {
      git(['fetch', '--no-tags', 'origin', plan.base]);
      git(['checkout', '--detach', plan.base]);
      for (const item of plan.commits) {
        git(['fetch', '--no-tags', 'origin', item.sha]);
        const parents = git(['show', '-s', '--format=%P', item.sha]).split(' ');
        requireThat(parents.length === 1 && validSha(parents[0]), 'SQUASH_SINGLE_PARENT_REQUIRED');
        const paths = git(['diff-tree', '--no-commit-id', '--name-only', '-r', item.sha]).split('\n').filter(Boolean);
        requireThat(paths.length && paths.every(p => this.policy.allowedFeaturePrefixes.some(prefix => p.startsWith(prefix))), 'RC_TRUSTED_CODE_CHANGE_FORBIDDEN');
        const when = git(['show', '-s', '--format=%cI', item.sha]);
        git(['cherry-pick', '-x', item.sha], { GIT_COMMITTER_DATE: when });
      }
      const sha = git(['rev-parse', 'HEAD']);
      git(['merge-base', '--is-ancestor', plan.base, sha]);
      const current = git(['ls-remote', '--refs', 'origin', `refs/heads/${plan.branch}`]).split(/\s+/)[0];
      requireThat(!current || current === sha, 'EXISTING_RC_COLLISION');
      if (!current) git(['push', `--force-with-lease=refs/heads/${plan.branch}:`, 'origin', `${sha}:refs/heads/${plan.branch}`]);
      return sha;
    });
  }
  publishCAS(base, sha, branch) {
    requireThat(validSha(base) && validSha(sha) && /^rc\/[0-9]+\.[0-9]+\.[0-9]+$/.test(branch), 'PUBLISH_INPUT_INVALID');
    requireThat(this.policy.releaseBranch === 'release', 'RELEASE_ONLY');
    return this.withRepo(git => {
      git(['fetch', '--no-tags', 'origin', `refs/heads/${branch}`, 'refs/heads/release']);
      git(['merge-base', '--is-ancestor', base, sha]);
      // Lease provides an atomic expected-old-SHA check. Ancestry check above forbids history rewriting.
      // Server branch protection still applies; never enable bypass or loosen rules for this command.
      git(['push', `--force-with-lease=refs/heads/release:${base}`, 'origin', `${sha}:refs/heads/release`]);
    });
  }
}
