import test from 'node:test';
import assert from 'node:assert/strict';
import { approval, validateTicket, reviewApproval, validatePR, testsPassed, validateSelection, notification, validateEvent, releaseBinding } from '../lib/policy.mjs';
import { P, NOW, Fake, approve, sha, ticket } from './fixture.mjs';
test('synthetic POC scope only', () => { const t = ticket('POC-1'); assert.ok(validateTicket(t, P)); t.project = 'OTHER'; assert.throws(() => validateTicket(t, P), /WRONG_PROJECT/); });
test('status or label cannot impersonate native approval', () => assert.throws(() => approval({ source: 'status', decision: 'approved' }, 'x', ['customer'], P, NOW), /NATIVE_APPROVAL/));
test('expired, future and unauthorized approvals fail closed', () => {
  for (const a of [{ ...approve('x'), at: '2020-01-01' }, { ...approve('x'), at: '2030-01-01' }, approve('x', 'intruder')]) assert.throws(() => approval(a, 'x', ['customer'], P, NOW));
});
test('scope changes invalidate prior native approval', () => { const t = ticket('POC-1'); t.scope.acceptance = 'changed'; assert.throws(() => approval(t.planApproval, validateTicket(t, P), P.planApprovers, P, NOW), /STALE/); });
test('a single account cannot approve its own PR', async () => { const io = new Fake(); const pr = await io.pr(1); pr.author = 'reviewer'; assert.throws(() => reviewApproval(pr, io.reviewList, P.reviewers), /INDEPENDENT/); });
test('approval of old SHA is invalid; reapproval of new SHA works', async () => {
  const io = new Fake(); const pr = await io.pr(1); pr.head = sha('f');
  assert.throws(() => reviewApproval(pr, io.reviewList, P.reviewers), /INDEPENDENT/);
  io.reviewList.push({ ...io.reviewList[0], id: 2, commit: sha('f') }); assert.equal(reviewApproval(pr, io.reviewList, P.reviewers).id, 2);
});
test('dismissal and changes requested invalidate earlier approval', async () => {
  const io = new Fake(); const pr = await io.pr(1);
  for (const state of ['DISMISSED', 'CHANGES_REQUESTED']) assert.throws(() => reviewApproval(pr, [...io.reviewList, { ...io.reviewList[0], id: 2, state }], P.reviewers));
});
test('later review comment does not erase approval', async () => { const io = new Fake(); assert.equal(reviewApproval(await io.pr(1), [...io.reviewList, { ...io.reviewList[0], id: 2, state: 'COMMENTED' }], P.reviewers).id, 1); });
test('main, fork and trusted file changes cannot integrate', async () => {
  const io = new Fake(); const pr = await io.pr(1);
  for (const change of [{ base: 'main' }, { headRepository: 'attacker/fork' }, { files: [{ path: '.github/workflows/control.yml' }] }, { files: [{ path: 'sample/good', previousPath: 'lib/live.mjs' }] }]) assert.throws(() => validatePR({ ...pr, ...change }, P));
});
test('whole exact candidate tests required, not HTTP success or stale tests', () => {
  const valid = { head: sha('a'), base: sha('b'), conclusion: 'success', trusted: true, wholeCandidate: true, runId: 1 };
  testsPassed(valid, sha('a'), sha('b'));
  for (const patch of [{ head: sha('c') }, { base: sha('c') }, { conclusion: 'failure' }, { trusted: false }, { wholeCandidate: false }, { runId: null }]) assert.throws(() => testsPassed({ ...valid, ...patch }, sha('a'), sha('b')));
});
test('A depends on B: do not silently add B to A/C', () => {
  const a = { ...ticket('POC-1'), squashSha: sha('1') }; a.scope.dependencies = ['POC-2'];
  const c = { ...ticket('POC-3'), squashSha: sha('3') };
  assert.throws(() => validateSelection(['POC-1', 'POC-3'], [a, c]), /EXPLICIT_DEPENDENCY_REQUIRED/);
});
test('explicit dependencies sort safely; cycles and duplicates reject', () => {
  const a = { ...ticket('POC-1'), squashSha: sha('1') }; const b = { ...ticket('POC-2'), squashSha: sha('2') }; a.scope.dependencies = ['POC-2'];
  assert.deepEqual(validateSelection(['POC-1', 'POC-2'], [a, b]), ['POC-2', 'POC-1']);
  b.scope.dependencies = ['POC-1']; assert.throws(() => validateSelection(['POC-1', 'POC-2'], [a, b]), /CYCLIC/);
  assert.throws(() => validateSelection(['POC-1', 'POC-1'], [a, b]), /SELECTION/);
});
test('webhook rejects unknown fields, wrong project/repository/key/event', () => {
  const e = notification('branch.created', 'POC-1', sha('a'), P, 1);
  for (const patch of [{ secret: 'not-a-real-secret' }, { project: 'ABC' }, { issueKey: 'POC-0' }, { repository: 'attacker/fork' }, { event: 'deploy.prod' }, { eventId: 'fake' }]) assert.throws(() => validateEvent({ ...e, ...patch }, P));
});
test('release binding changes with sha, base, scope or selection', () => {
  const c = { version: '0.1.0', sha: sha('a'), base: sha('b'), selected: ['POC-1'], commits: [], scopeDigests: { 'POC-1': 'a' } };
  for (const patch of [{ sha: sha('c') }, { base: sha('c') }, { selected: ['POC-3'] }, { scopeDigests: {} }]) assert.notEqual(releaseBinding(c), releaseBinding({ ...c, ...patch }));
});
