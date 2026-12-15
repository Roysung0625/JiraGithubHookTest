import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { GitOps } from '../../lib/git-ops.mjs';

export function sandboxGit(policy) {
  const root = mkdtempSync(join(tmpdir(), 'poc-scenario-'));
  const remote = join(root, 'test.git'), source = join(root, 'source');
  const date = '2026-10-04T09:00:00Z';
  const env = { PATH: process.env.PATH, TEMP: process.env.TEMP, SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Fictional Developer', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'Fictional Integration', GIT_COMMITTER_EMAIL: 'bot@example.invalid', GIT_COMMITTER_DATE: date,
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: join(root,'disabled-hooks'),
    GIT_CONFIG_KEY_1: 'core.autocrlf', GIT_CONFIG_VALUE_1: 'false', GIT_ALLOW_PROTOCOL: 'file' };
  const invoke = (cwd, args, extra) => execFileSync('git', args, {
    cwd, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe','pipe'], timeout: 30000
  }).trim();
  const run = (...args) => invoke(source, args);
  const repo = (...args) => invoke(remote, args);
  const close = () => {
    assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'poc-scenario-'));
    rmSync(root, { recursive: true, force: true });
  };
  const ref = branch => {
    try { return repo('rev-parse','--verify', 'refs/heads/' + branch); } catch { return null; }
  };
  const files = branch => repo('ls-tree','-r','--name-only',branch,'sample/').split('\n').filter(Boolean).map(s => s.slice(7));
  const features = {
    A: "export const receipt = id => '접수 완료 ' + id;",
    B: "export const priority = value => value.trim().toLowerCase();",
    C: "export function estimate(days) { if (!Number.isInteger(days) || days < 0) throw Error('invalid'); return days + ' 영업일'; }"
  };
  const tests = {
    A: "assert.equal(a.receipt('DEMO-101'), '접수 완료 DEMO-101');",
    B: "assert.equal(b.priority(' HIGH '), 'high');",
    C: "assert.equal(c.estimate(2), '2 영업일'); assert.equal(c.estimate(0), '0 영업일'); assert.throws(()=>c.estimate(-1)); assert.throws(()=>c.estimate(1.2));"
  };
  function check(sha) {
    const list = files(sha);
    const imports = list.map(path => {
      const letter = path[0];
      const contents = repo('show', sha + ':sample/' + path);
      assert.equal(contents, features[letter]);
      return `import * as ${letter.toLowerCase()} from 'data:text/javascript;base64,${Buffer.from(contents).toString('base64')}';\n${tests[letter]}`;
    });
    execFileSync(process.execPath, ['--input-type=module','-e', ["import assert from 'node:assert/strict';", ...imports].join('\n')], { cwd: root, env });
    return list;
  }
  class LocalGit extends GitOps {
    withRepo(fn) {
      const folder = mkdtempSync(join(root, 'ops-'));
      const git = (args, extra) => invoke(folder, args, extra);
      git(['init', '--initial-branch=temp']); git(['remote','add','origin',remote]);
      return fn(git);
    }
  }
  let writes = 0;
  const ops = new LocalGit(policy, 'fixture');
  const publish = ops.publishCAS.bind(ops);
  ops.publishCAS = (...args) => { writes++; return publish(...args); };
  try {
    mkdirSync(source);
    invoke(root,['init','--bare', remote]);
    run('init','--initial-branch=develop'); run('remote','add','origin',remote);
    mkdirSync(join(source,'sample'));
    writeFileSync(join(source, 'README.md'), 'Synthetic test only\n');
    run('add','.'); run('commit','-m','baseline'); run('branch','release'); run('branch','main');
    run('push','origin','main','develop','release');
  } catch (error) { close(); throw error; }
  return {
    ops, ref, files, close, check, repo, writes: () => writes,
    create(branch, sha) { repo('update-ref','refs/heads/' + branch,sha,'0'.repeat(40)); },
    develop(branch, letter) {
      const base = ref(branch);
      run('switch','-c',branch,base);
      writeFileSync(join(source, 'sample', letter+'.mjs'), features[letter] + '\n');
      run('add','.'); run('commit','-m','demo ' + letter); run('push','origin',branch);
      const head = ref(branch);
      run('switch','--detach',base);
      run('merge','--no-ff',head,'-m','simulated GitHub merge tree');
      const merge = run('rev-parse','HEAD');
      run('push','origin', merge + ':refs/test/' + letter);
      return { base, head, merge };
    },
    squash(head, base, letter) {
      run('switch','develop');
      assert.equal(run('rev-parse','HEAD'), base);
      run('merge','--squash',head); run('commit','-m','squash ' + letter);
      run('push','origin','develop');
      return ref('develop');
    }
  };
}
