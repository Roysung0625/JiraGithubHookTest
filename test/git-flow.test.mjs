import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
test('real local git: squash A/B/C into develop; cherry-pick A/C from release; CAS rejects stale base', () => {
  const folder = mkdtempSync(join(tmpdir(), 'poc-git-test-'));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_AUTHOR_NAME: 'Synthetic Test', GIT_AUTHOR_EMAIL: 'synthetic@example.invalid', GIT_COMMITTER_NAME: 'Synthetic Test', GIT_COMMITTER_EMAIL: 'synthetic@example.invalid' };
  const git = args => execFileSync('git', args, { cwd: folder, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git(['init', '--initial-branch=develop']);
    writeFileSync(join(folder, 'README'), 'Synthetic repository only\n'); git(['add', 'README']); git(['commit', '-m', 'baseline']);
    const base = git(['rev-parse', 'HEAD']); git(['branch', 'release']);
    mkdirSync(join(folder, 'sample'));
    const commits = {};
    for (const label of ['A', 'B', 'C']) {
      git(['checkout', '-b', `feature/${label}`, 'develop']);
      mkdirSync(join(folder, 'sample'), { recursive: true });
      writeFileSync(join(folder, 'sample', `${label}.txt`), `${label} synthetic feature\n`);
      git(['add', 'sample']); git(['commit', '-m', `${label} feature`]); git(['checkout', 'develop']); git(['merge', '--squash', `feature/${label}`]); git(['commit', '-m', `${label} squash`]); commits[label] = git(['rev-parse', 'HEAD']);
    }
    git(['checkout', '-b', 'rc/0.1.0', 'release']); git(['cherry-pick', '-x', commits.A]); git(['cherry-pick', '-x', commits.C]);
    assert.ok(existsSync(join(folder, 'sample', 'A.txt'))); assert.ok(existsSync(join(folder, 'sample', 'C.txt'))); assert.equal(existsSync(join(folder, 'sample', 'B.txt')), false);
    assert.equal(git(['rev-list', '--count', `${base}..HEAD`]), '2'); const candidate = git(['rev-parse', 'HEAD']);
    git(['merge-base', '--is-ancestor', base, candidate]);
    // Git update-ref uses the same expected-old-value compare-and-swap invariant as the remote lease.
    git(['update-ref', 'refs/heads/release', candidate, base]);
    assert.throws(() => git(['update-ref', 'refs/heads/release', commits.B, base]));
    assert.equal(git(['rev-parse', 'release']), candidate);
    assert.equal(git(['branch', '--list', 'main']), '');
  } finally {
    assert.ok(resolve(folder).startsWith(resolve(tmpdir()) + (process.platform === 'win32' ? '\\' : '/')));
    rmSync(folder, { recursive: true, force: true });
  }
});
