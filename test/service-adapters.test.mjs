import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHub } from '../lib/github.mjs';
import { Jira } from '../lib/jira.mjs';
import { validatePR, approval } from '../lib/policy.mjs';
import { P, NOW, Fake, sha } from './fixture.mjs';

function transport(router, calls = []) {
  return async (url, options) => {
    const path = new URL(url).pathname + new URL(url).search; calls.push({ path, method: options.method });
    const value = await router(path, options);
    assert.notEqual(value, undefined, `Unmapped offline fixture: ${path}`);
    return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}
test('GitHub adapter binds forbidden paths to captured immutable SHA despite mutable PR changing', async () => {
  const calls = []; const repo = { full_name: P.repository };
  const gh = new GitHub(P, 'fixture-only', transport(path => {
    if (path.endsWith('/pulls/1')) return { number: 1, user: { login: 'developer' }, state: 'open', draft: false, merged: false, changed_files: 1, head: { sha: sha('a'), ref: 'feature/POC-1', repo }, base: { sha: sha('b'), ref: 'develop', repo } };
    if (path.includes('/compare/')) { assert.ok(path.includes(`${sha('b')}...${sha('a')}`)); return { base_commit: { sha: sha('b') }, files: [{ filename: '.github/workflows/control.yml', status: 'modified' }] }; }
    if (path.includes('/files')) return [{ filename: 'sample/safe.mjs', status: 'modified' }]; // later mutable head B, never consulted
  }, calls));
  const pr = await gh.pr(1); assert.equal(pr.head, sha('a')); assert.throws(() => validatePR(pr, P), /TRUSTED_CODE_CHANGE/);
  assert.ok(!calls.some(c => c.path.includes('/files')));
});
test('GitHub adapter refuses truncated immutable file comparisons', async () => {
  const repo = { full_name: P.repository };
  const gh = new GitHub(P, 'fixture-only', transport(path => path.endsWith('/pulls/1')
    ? { number: 1, user: { login: 'developer' }, changed_files: 301, head: { sha: sha('a'), repo }, base: { sha: sha('b'), repo } }
    : { base_commit: { sha: sha('b') }, files: [{ filename: 'sample/A', status: 'added' }] }));
  await assert.rejects(gh.pr(1), /IMMUTABLE_PR_DIFF_INCOMPLETE/);
});

test('GitHub recovery ancestry requires exact immutable base and descendant history', async () => {
  for (const [status, base, expected] of [['ahead', sha('a'), true], ['identical', sha('a'), true], ['behind', sha('a'), false], ['diverged', sha('a'), false], ['ahead', sha('f'), false]]) {
    const gh = new GitHub(P, 'fixture-only', transport(path => {
      assert.equal(path, `/repos/${P.repository}/compare/${sha('a')}...${sha('b')}?per_page=1`);
      return { status, base_commit: { sha: base } };
    }));
    assert.equal(await gh.isAncestor(sha('a'), sha('b')), expected);
  }
});

async function ciEvidence({ release = false, proof = true, proofSha, testsConclusion = 'success' } = {}) {
  const pr = await new Fake().pr(1); pr.mergeSha = sha('9');
  if (release) { pr.base = 'release'; pr.branch = 'rc/0.1.0'; }
  const expected = release ? pr.head : pr.mergeSha;
  const steps = [{ name: 'Test whole candidate merge tree without secrets', conclusion: testsConclusion }];
  if (proof) steps.unshift({ name: `Verify checked-out SHA ${proofSha ?? expected}`, conclusion: 'success' });
  const gh = new GitHub(P, 'fixture-only', transport(path => {
    if (path.includes('/git/commits/')) return { sha: pr.mergeSha, parents: [{ sha: pr.baseSha }, { sha: pr.head }] };
    if (path.endsWith('/actions/workflows/ci.yml')) return { id: 10 };
    if (path.includes('/actions/workflows/10/runs')) return { workflow_runs: [{ id: 11, run_attempt: 1, repository: { full_name: P.repository }, head_repository: { full_name: P.repository }, head_branch: pr.branch, head_sha: pr.head, conclusion: 'success', pull_requests: [{ number: pr.number, head: { sha: pr.head }, base: { sha: pr.baseSha } }] }] };
    if (path.includes('/actions/runs/11/attempts/1/jobs')) return { total_count: 1, jobs: [{ name: P.ciJob, conclusion: 'success', steps }] };
  }));
  return { evidence: await gh.tests(pr), expected };
}
test('successful workflow name alone is insufficient candidate test evidence', async () => {
  const { evidence } = await ciEvidence({ proof: false }); assert.equal(evidence.trusted, false); assert.equal(evidence.testedMerge, null);
});
test('a different tested checkout SHA is rejected despite successful run', async () => {
  const { evidence } = await ciEvidence({ proofSha: sha('8') }); assert.equal(evidence.trusted, false);
});
test('exact successful checkout proof and whole test step are required', async () => {
  const { evidence, expected } = await ciEvidence(); assert.equal(evidence.trusted, true); assert.equal(evidence.testedMerge, expected);
  assert.equal((await ciEvidence({ testsConclusion: 'skipped' })).evidence.trusted, false);
});
test('release workflow_dispatch proof binds to candidate SHA, not a synthetic merge', async () => {
  assert.equal((await ciEvidence({ release: true })).evidence.trusted, true);
  assert.equal((await ciEvidence({ release: true, proofSha: sha('9') })).evidence.trusted, false);
});

function nativeFixture(overrides = {}) {
  const context = { issueKey: 'POC-1', phase: 'development', binding: 'scope-binding', boundAt: '2026-10-04T08:00:00Z', approvalId: '1', ...overrides.context };
  const current = { id: '1', name: P.nativeStages.development, createdDate: { epochMillis: Date.parse('2026-10-04T09:00:00Z') }, completedDate: { epochMillis: Date.parse('2026-10-04T09:30:00Z') }, finalDecision: 'approved', approvers: [{ approverDecision: 'approved', approver: { accountId: 'customer' } }], ...overrides.current };
  const jira = new Jira(P, 'fixture-only', 'fixture-only', transport(path => {
    if (path.endsWith('/properties/poc.development-pending-context')) return { value: null };
    if (path.endsWith('/properties/poc.development-context')) return { value: context };
    if (path.endsWith('/approval/1')) return current;
    if (path.includes('/approval?')) return { isLastPage: true, values: overrides.values ?? [current] };
  }));
  return { jira, current };
}
test('Jira native adapter rereads approval resource and validates actor/context', async () => {
  const { jira } = nativeFixture(); const evidence = await jira.nativeApproval('POC-1', 'development');
  assert.equal(approval(evidence, 'scope-binding', P.customerApprovers, P, NOW).id, '1');
});
test('Jira adapter rejects old approval when a later same-stage approval exists', async () => {
  const { current } = nativeFixture(); const { jira } = nativeFixture({ values: [current, { ...current, id: '2', createdDate: { epochMillis: NOW - 60000 }, finalDecision: 'pending' }] });
  await assert.rejects(jira.nativeApproval('POC-1', 'development'), /SUPERSEDED_NATIVE_APPROVAL/);
});
test('Jira native pending or declined state is never reported as approval', async () => {
  for (const decision of ['pending', 'declined']) {
    const { jira } = nativeFixture({ current: { finalDecision: decision } }); const evidence = await jira.nativeApproval('POC-1', 'development');
    assert.throws(() => approval(evidence, 'scope-binding', P.customerApprovers, P, NOW), /NATIVE_APPROVAL_REQUIRED/);
  }
});

test('native approval requires every assigned approver to have approved', async () => {
  const { jira } = nativeFixture({ current: { approvers: [{ approverDecision: 'approved', approver: { accountId: 'customer' } }, { approverDecision: 'pending', approver: { accountId: 'second-customer' } }] } });
  await assert.rejects(jira.nativeApproval('POC-1', 'development'), /ALL_ASSIGNED_APPROVERS_REQUIRED/);
});
test('Jira approval context created after native approval cannot bind retroactively', async () => {
  const { jira } = nativeFixture({ context: { boundAt: '2026-10-04T09:15:00Z' } }); await assert.rejects(jira.nativeApproval('POC-1', 'development'), /CONTEXT_ORDER/);
});
