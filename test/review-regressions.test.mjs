import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller } from '../lib/controller.mjs';
import { P, NOW, Fake, sha } from './fixture.mjs';
import { plain, paragraph } from '../lib/report.mjs';
const setup = () => { const io = new Fake(); return { io, c: new Controller(io, P, () => NOW) }; };

test('new SHA with forbidden files invalidates prior report and never merges', async () => {
  const { io, c } = setup(); await c.reviewed(1);
  io.prs.get(1).head = sha('f'); io.prs.get(1).files = [{ path: '.github/workflows/control.yml', status: 'modified' }];
  await assert.rejects(c.reviewed(1), /TRUSTED_CODE_CHANGE_FORBIDDEN/);
  assert.match(plain([...io.reports.values()][0]), /INVALIDATED/); assert.equal(io.merges, 0);
});
test('new ordinary commit needs new independent review and preserves manual additions', async () => {
  const { io, c } = setup(); await c.reviewed(1); const oldId = [...io.reports.keys()][0];
  io.reports.get(oldId).content.push(paragraph('Manual retained on old SHA'));
  io.prs.get(1).head = sha('f'); await assert.rejects(c.mergeDevelop(1), /INDEPENDENT_CURRENT_SHA_REVIEW_REQUIRED/);
  assert.equal(io.merges, 0); assert.match(plain(io.reports.get(oldId)), /INVALIDATED/);
  io.reviewList.push({ ...io.reviewList[0], id: 2, commit: sha('f') }); await c.mergeDevelop(1);
  assert.equal(io.merges, 1); assert.match(plain(io.reports.get(oldId)), /Manual retained on old SHA/);
});
test('review dismissed between initial and final gate prevents merge', async () => {
  const { io, c } = setup(); const readReviews = io.reviews.bind(io); let reads = 0;
  io.reviews = async n => { if (++reads === 2) io.reviewList[0].state = 'DISMISSED'; return readReviews(n); };
  await assert.rejects(c.mergeDevelop(1), /INDEPENDENT/); assert.equal(io.merges, 0);
});
test('squash succeeded but Jira receipt write failed: retry never merges twice', async () => {
  const { io, c } = setup(); const save = io.save.bind(io); let failed = false;
  io.save = async (k, name, v) => { if (name === 'develop' && !failed) { failed = true; throw new Error('synthetic_write_failure'); } return save(k, name, v); };
  await assert.rejects(c.mergeDevelop(1), /synthetic_write_failure/); assert.equal(io.merges, 1);
  await c.mergeDevelop(1); assert.equal(io.merges, 1); assert.equal((await io.record('POC-1', 'develop')).squashSha, sha('d'));
});
test('release uses the selected commit report snapshot, not a newer PR on the same ticket', async () => {
  const { io, c } = setup(); await c.mergeDevelop(1);
  await io.integrated('POC-3', sha('3'));
  const candidate = await c.buildCandidate('POC-4', '0.1.0', ['POC-1', 'POC-3']);
  const original = await io.record('POC-1', 'develop-intent');
  const newer = { ...original, head: sha('f'), report: { ...original.report, marker: `poc:pr:99:sha:${sha('f')}`, pr: 99, approval: { ...original.report.approval, sha: sha('f') } } };
  await io.save('POC-1', 'develop-intent', newer); await io.upsertReport('POC-1', newer.report);
  const { approve } = await import('./fixture.mjs');
  io.prs.set(2, { ...io.prs.get(1), number: 2, merged: false, state: 'open', base: 'release', baseSha: candidate.base, branch: candidate.branch, head: candidate.sha });
  io.tickets.get('POC-4').releaseApproval = approve((await c.draftRelease('POC-4', 2)).binding);
  await c.publishRelease('POC-4', 2);
  assert.doesNotMatch(plain(io.reports.get(`POC-1/${newer.report.marker}`)), /release 0\.1\.0 integrated/);
  assert.match(plain(io.reports.get(`POC-1/${original.report.marker}`)), /release 0\.1\.0 integrated/);
});
test('candidate selection changed during final approval read blocks publish', async () => {
  const { io, c } = setup(); await io.readyRelease(c); const read = io.ticket.bind(io); let reads = 0;
  io.ticket = async k => {
    if (k === 'POC-4' && ++reads === 2) { const candidate = await io.record(k, 'candidate'); candidate.selected = ['POC-3']; await io.save(k, 'candidate', candidate); }
    return read(k);
  };
  await assert.rejects(c.publishRelease('POC-4', 2), /CANDIDATE_CHANGED/); assert.equal(io.publishes, 0);
});
test('A depends on excluded B: controller does not build or expand A/C selection', async () => {
  const { io, c } = setup(); io.tickets.get('POC-1').scope.dependencies = ['POC-2'];
  await io.integrated('POC-1', sha('1')); await io.integrated('POC-3', sha('3'));
  await assert.rejects(c.buildCandidate('POC-4', '0.1.0', ['POC-1', 'POC-3']), /EXPLICIT_DEPENDENCY_REQUIRED/);
  assert.equal(io.lastPlan, undefined); assert.equal(await io.branch('rc/0.1.0'), null);
});
test('partial Jira recovery after later release advance requires a durable receipt and ancestry', async () => {
  const { io, c } = setup(); const candidate = await io.readyRelease(c); io.failClose = 'POC-3';
  await assert.rejects(c.publishRelease('POC-4', 2), /synthetic_jira_failure/);
  io.branches.set('release', sha('f')); io.ancestors = new Set([`${candidate.sha}/${sha('f')}`]); io.failClose = null;
  await c.publishRelease('POC-4', 2); assert.equal(io.publishes, 1); assert.deepEqual(io.closed, ['POC-1', 'POC-3', 'POC-4']);
});
test('recovery refuses unrelated release history even with an integration receipt', async () => {
  const { io, c } = setup(); await io.readyRelease(c); io.failClose = 'POC-3'; await assert.rejects(c.publishRelease('POC-4', 2));
  io.branches.set('release', sha('f')); io.failClose = null;
  await assert.rejects(c.publishRelease('POC-4', 2), /RELEASE_HISTORY_CHANGED/); assert.equal(io.publishes, 1); assert.deepEqual(io.closed, ['POC-1']);
});

test('failed integration receipt is recovered from approved intent and candidate ancestry', async () => {
  const { io, c } = setup(); const candidate = await io.readyRelease(c); const save = io.save.bind(io); let failed = false;
  io.save = async (key, name, value) => {
    if (name === 'release-integrated' && !failed) { failed = true; throw new Error('synthetic_receipt_failure'); }
    return save(key, name, value);
  };
  await assert.rejects(c.publishRelease('POC-4', 2), /synthetic_receipt_failure/); assert.equal(io.publishes, 1);
  assert.equal(await io.record('POC-4', 'release-integrated'), null);
  io.branches.set('release', sha('f')); io.ancestors = new Set([`${candidate.sha}/${sha('f')}`]);
  await c.publishRelease('POC-4', 2); assert.equal(io.publishes, 1); assert.deepEqual(io.closed, ['POC-1', 'POC-3', 'POC-4']);
});

test('candidate ancestry alone cannot bypass a missing or mismatched approved intent', async () => {
  for (const prior of [null, { binding: 'wrong-binding', pr: 2 }, { binding: 'matching', pr: 99 }]) {
    const { io, c } = setup(); const candidate = await io.readyRelease(c);
    if (prior) await io.save('POC-4', 'release-intent', { ...prior, binding: prior.binding === 'matching' ? candidate.binding : prior.binding });
    io.branches.set('release', sha('f')); io.ancestors = new Set([`${candidate.sha}/${sha('f')}`]);
    await assert.rejects(c.publishRelease('POC-4', 2), /RELEASE_BASE_MOVED/);
    assert.equal(io.publishes, 0); assert.deepEqual(io.closed, []);
  }
});
test('release report write failure retries completion without another integration', async () => {
  const { io, c } = setup(); await c.mergeDevelop(1); await io.integrated('POC-3', sha('3'));
  const candidate = await c.buildCandidate('POC-4', '0.1.0', ['POC-1', 'POC-3']);
  const { approve } = await import('./fixture.mjs');
  io.prs.set(2, { ...io.prs.get(1), number: 2, merged: false, state: 'open', base: 'release', baseSha: candidate.base, branch: candidate.branch, head: candidate.sha });
  io.tickets.get('POC-4').releaseApproval = approve((await c.draftRelease('POC-4', 2)).binding);
  const upsert = io.upsertReport.bind(io); let fail = true;
  io.upsertReport = async (k, r) => { if (fail && r.integration.startsWith('release ')) { fail = false; throw new Error('synthetic_report_failure'); } return upsert(k, r); };
  await assert.rejects(c.publishRelease('POC-4', 2), /synthetic_report_failure/); await c.publishRelease('POC-4', 2);
  assert.equal(io.publishes, 1); assert.equal(io.merges, 1); assert.deepEqual(io.closed, ['POC-1', 'POC-3', 'POC-4']);
});
