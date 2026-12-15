import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller } from '../lib/controller.mjs';
import { plain } from '../lib/report.mjs';
import { releaseBinding, validateTicket } from '../lib/policy.mjs';
import { Fake, P, NOW, sha, approve } from './fixture.mjs';

const key = 'POC-4';
const selection = ['POC-1','POC-3'];
async function prepare() {
  const io = new Fake();
  const c = new Controller(io, P, () => NOW);
  for (const i of [1, 2, 3]) {
    const pr = { ...io.prs.get(1), number: i, branch: `feature/POC-${i}`, head: sha(String(i)),
      state: 'open', merged: false, title: `변경 ${i}`, baseSha: await io.branch('develop') };
    io.prs.set(i, pr);
    io.reviewList[0].commit = pr.head;
    await c.mergeDevelop(i);
  }
  io.tickets.get(key).scope.recoveryPlan = '이상 시 담당자가 이전 상태 복구 PR을 작성한다.';
  const candidate = await c.buildCandidate(key, '0.1.0', selection);
  io.prs.set(9, { ...io.prs.get(1), number: 9, state: 'open', merged: false, branch: candidate.branch, head: candidate.sha, base: 'release', baseSha: candidate.base });
  return { io, c, candidate };
}

test('unverified candidate cannot enter release approval or publish even with a client-provided approval', async () => {
  const { io, c, candidate } = await prepare();
  io.tickets.get(key).releaseApproval = approve(candidate.binding);
  await assert.rejects(c.bindApproval(key, 'release'), /RELEASE_PLAN_REQUIRED/);
  await assert.rejects(c.publishRelease(key, 9), /RELEASE_PLAN_REQUIRED/);
  assert.equal(io.publishes, 0);
});

test('release plan groups only A and C, whole RC CI, squash SHAs, exact PR, recovery and release base', async () => {
  const { io, c, candidate } = await prepare();
  const finalized = await c.draftRelease(key, 9);
  const text = plain(io.reports.get(`${key}/poc:release:0.1.0`));
  for (const fragment of ['변경 1', '변경 3', 'POC-1', 'POC-3', '#9', '복구 PR', 'actions/runs/10', candidate.sha, candidate.base, '전체 시험 통과']) {
    assert.ok(text.includes(fragment), fragment);
  }
  assert.doesNotMatch(text, /POC-2|변경 2/);
  assert.equal(finalized.binding, releaseBinding(finalized));
  assert.notEqual(finalized.binding, candidate.binding);
  assert.equal(finalized.planEvidence.scopeDigest, validateTicket(await io.ticket(key), P));
  assert.deepEqual(await c.draftRelease(key, 9), finalized);
  await c.bindApproval(key, 'release');
  io.tickets.get(key).releaseApproval = approve(finalized.binding);
  await c.publishRelease(key, 9);
  assert.deepEqual(io.closed, [...selection, key]);
  assert.equal(io.sent.at(-1).event, 'release.succeeded');
  await c.syncPR(1);
  assert.match(plain(io.reports.get(`POC-1/poc:pr:1:sha:${sha('1')}`)), /release 0.1.0 integrated/);
  assert.doesNotMatch(plain(io.reports.get(`${key}/poc:release:0.1.0`)), /통합 대기/);
});

test('changed rollback text, another CI attempt or another RC PR invalidates customer authorization', async () => {
  for (const kind of ['scope', 'test', 'pr']) {
    const { io, c } = await prepare();
    const finalized = await c.draftRelease(key, 9);
    io.tickets.get(key).releaseApproval = approve(finalized.binding);
    if (kind === 'scope') io.tickets.get(key).scope.recoveryPlan = '다른 복구 가정';
    if (kind === 'test') { const tests = io.tests.bind(io); io.tests = async p => ({ ...await tests(p), attempt: 2 }); }
    if (kind === 'pr') io.prs.set(10, { ...io.prs.get(9), number: 10 });
    await assert.rejects(c.publishRelease(key, kind === 'pr' ? 10 : 9), /RELEASE_PLAN_CHANGED/);
    assert.equal(io.publishes, 0);
  }
});

test('release ticket completion failure restores the receipt on retry, without duplicate integration or alert', async () => {
  const { io, c } = await prepare();
  const plan = await c.draftRelease(key, 9);
  io.tickets.get(key).releaseApproval = approve(plan.binding);
  io.failClose = key;
  await assert.rejects(c.publishRelease(key, 9), /synthetic_jira_failure/);
  assert.deepEqual(io.closed, selection);
  assert.equal(io.sent.length, 0);
  io.failClose = null;
  await c.publishRelease(key, 9); await c.publishRelease(key, 9);
  assert.equal(io.publishes, 1);
  assert.equal(io.sent.length, 1);
  assert.deepEqual(io.closed, [...selection, key]);
});

test('changing the selected ticket right before integration or invalidating a snapshot blocks the push', async () => {
  for (const change of ['ticket','snapshot']) {
    const { io, c, candidate } = await prepare();
    const plan = await c.draftRelease(key, 9);
    io.tickets.get(key).releaseApproval = approve(plan.binding);
    const read = io.tests.bind(io);
    io.tests = async pr => {
      if (change === 'ticket') io.tickets.get('POC-3').scope.request = 'changed';
      if (change === 'snapshot') await io.save('POC-3', 'snapshot-' + candidate.sha, {});
      return read(pr);
    };
    await assert.rejects(c.publishRelease(key, 9), /SCOPE_CHANGED|SNAPSHOT/);
    assert.equal(io.publishes, 0);
  }
});

test('RC creation requires a real integrated completion draft and no previous release receipt', async () => {
  const { io, c } = await prepare();
  await io.save('POC-2', 'release', { sha: sha('b') });
  await assert.rejects(c.buildCandidate(key, '0.2.0', ['POC-2']), /ALREADY_RELEASED/);
  const record = await io.record('POC-3', 'develop');
  await io.save('POC-3', 'develop', { ...record, report: null });
  await assert.rejects(c.buildCandidate(key, '0.2.0', ['POC-3']), /INTEGRATED_REPORT/);
  assert.equal(await io.branch('rc/0.2.0'), null);
});
