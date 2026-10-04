import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { GitOps } from '../lib/git-ops.mjs';
import { P } from './fixture.mjs';

function localTransport() {
  const root = mkdtempSync(join(tmpdir(), 'poc-adapter-test-'));
  const remote = join(root, 'remote.git'), source = join(root, 'source');
  mkdirSync(source);
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_AUTHOR_NAME: 'Synthetic Test', GIT_AUTHOR_EMAIL: 'synthetic@example.invalid', GIT_COMMITTER_NAME: 'Synthetic Test', GIT_COMMITTER_EMAIL: 'synthetic@example.invalid',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: join(root, 'disabled-hooks') };
  const invoke = (cwd, args, extra = {}) => execFileSync('git', args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  invoke(root, ['init', '--bare', remote]);
  const git = (args, extra) => invoke(source, args, extra);
  git(['init', '--initial-branch=develop']); git(['remote', 'add', 'origin', remote]);
  mkdirSync(join(source, 'sample')); writeFileSync(join(source, 'sample/shared.txt'), 'baseline\n'); git(['add', '.']); git(['commit', '-m', 'synthetic baseline']);
  const base = git(['rev-parse', 'HEAD']); git(['branch', 'release']);
  writeFileSync(join(source, 'sample/A.txt'), 'A\n'); writeFileSync(join(source, 'sample/shared.txt'), 'feature A\n'); git(['add', '.']); git(['commit', '-m', 'synthetic A squash']);
  const a = git(['rev-parse', 'HEAD']);
  writeFileSync(join(source, 'sample/C.txt'), 'C\n'); git(['add', '.']); git(['commit', '-m', 'synthetic C squash']); const c = git(['rev-parse', 'HEAD']);
  git(['push', 'origin', 'develop', 'release']);
  const calls = []; const folders = [];
  class OfflineGitOps extends GitOps {
    withRepo(fn) {
      const folder = mkdtempSync(join(root, 'operation-')); folders.push(folder);
      const run = (args, extra) => {
        calls.push([...args]);
        const value = invoke(folder, args, extra);
        if (args[0] === 'ls-remote' && this.afterLsRemote) this.afterLsRemote();
        if (args[0] === 'merge-base' && this.afterAncestor) this.afterAncestor();
        return value;
      };
      try { run(['init', '--initial-branch=temporary']); run(['remote', 'add', 'origin', remote]); return fn(run); }
      finally { assert.ok(resolve(folder).startsWith(resolve(root) + sep)); rmSync(folder, { recursive: true, force: true }); }
    }
  }
  const ops = new OfflineGitOps(P, 'fixture-not-a-credential');
  return { root, source, remote, git, invoke, base, a, c, calls, folders, ops,
    plan: { base, branch: 'rc/0.1.0', commits: [{ key: 'POC-1', sha: a }, { key: 'POC-3', sha: c }] },
    ref: name => invoke(root, ['--git-dir', remote, 'rev-parse', `refs/heads/${name}`]),
    close: () => { assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep)); rmSync(root, { recursive: true, force: true }); }
  };
}
test('GitOps adapter: real local cherry-pick conflict publishes no RC and cleans temporary state', () => {
  const t = localTransport(); try {
    t.git(['checkout', 'release']); writeFileSync(join(t.source, 'sample/shared.txt'), 'release diverged\n'); t.git(['add', '.']); t.git(['commit', '-m', 'release conflict']); const changed = t.git(['rev-parse', 'HEAD']); t.git(['push', 'origin', 'release']);
    assert.throws(() => t.ops.cherryPick({ ...t.plan, base: changed }));
    assert.equal(t.ref('release'), changed); assert.throws(() => t.ref('rc/0.1.0')); assert.ok(!t.calls.some(args => args[0] === 'push'));
    assert.ok(t.folders.every(folder => !existsSync(folder)));
  } finally { t.close(); }
});
test('GitOps adapter: retry produces same RC SHA and only one creation push', () => {
  const t = localTransport(); try {
    const first = t.ops.cherryPick(t.plan); const second = t.ops.cherryPick(t.plan);
    assert.equal(first, second); assert.equal(t.ref('rc/0.1.0'), first); assert.equal(t.calls.filter(args => args[0] === 'push').length, 1);
  } finally { t.close(); }
});
test('GitOps adapter: concurrent RC creation is never overwritten', () => {
  const t = localTransport(); try {
    t.ops.afterLsRemote = () => { t.invoke(t.root, ['--git-dir', t.remote, 'update-ref', 'refs/heads/rc/0.1.0', t.base]); t.ops.afterLsRemote = null; };
    assert.throws(() => t.ops.cherryPick(t.plan)); assert.equal(t.ref('rc/0.1.0'), t.base);
  } finally { t.close(); }
});
test('GitOps adapter: exact base lease rejects release advance at push boundary', () => {
  const t = localTransport(); try {
    const candidate = t.ops.cherryPick(t.plan);
    t.ops.afterAncestor = () => { t.invoke(t.root, ['--git-dir', t.remote, 'update-ref', 'refs/heads/release', t.a, t.base]); t.ops.afterAncestor = null; };
    assert.throws(() => t.ops.publishCAS(t.base, candidate, t.plan.branch)); assert.equal(t.ref('release'), t.a);
  } finally { t.close(); }
});
test('GitOps adapter: successful release fast-forward uses actual lease and exact candidate', () => {
  const t = localTransport(); try {
    const candidate = t.ops.cherryPick(t.plan); t.ops.publishCAS(t.base, candidate, t.plan.branch);
    assert.equal(t.ref('release'), candidate); assert.ok(t.calls.some(args => args.includes(`--force-with-lease=refs/heads/release:${t.base}`)));
  } finally { t.close(); }
});
