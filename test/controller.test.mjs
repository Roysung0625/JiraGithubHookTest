import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller } from '../lib/controller.mjs';
import { paragraph, plain } from '../lib/report.mjs';
import { P, NOW, Fake, sha, approve } from './fixture.mjs';
function setup() { const io = new Fake(); return { io, c: new Controller(io, P, () => NOW) }; }
test('branch creation follows plan approval and is idempotent', async () => {
  const { io, c } = setup(); await c.prepare('POC-1'); await c.prepare('POC-1');
  assert.equal(io.branches.get('feature/POC-1'), sha('a')); assert.equal(io.sent.length, 1);
});
test('missing plan approval has no branch side effect', async () => { const { io, c } = setup(); io.tickets.get('POC-1').planApproval = null; await assert.rejects(c.prepare('POC-1'), /NATIVE_APPROVAL/); assert.equal(io.branches.size, 2); });
test('branch collision cannot overwrite other work', async () => { const { io, c } = setup(); io.branches.set('feature/POC-1', sha('f')); await assert.rejects(c.prepare('POC-1'), /COLLISION/); assert.equal(io.branches.get('feature/POC-1'), sha('f')); });
test('customer development rejection prevents report and merge', async () => { const { io, c } = setup(); io.tickets.get('POC-1').developmentApproval.decision = 'declined'; await assert.rejects(c.mergeDevelop(1), /NATIVE_APPROVAL/); assert.equal(io.merges, 0); assert.equal(io.reports.size, 0); });
test('PR+SHA report upsert preserves manual ADF content', async () => {
  const { io, c } = setup(); await c.reviewed(1); const id = [...io.reports.keys()][0];
  io.reports.get(id).content.push(paragraph('Manual: customer will recheck Monday.'));
  await c.reviewed(1); assert.equal(io.reports.size, 1); assert.match(plain(io.reports.get(id)), /customer will recheck Monday/);
});
test('failed test is reported truthfully and blocks develop', async () => {
  const { io, c } = setup(); io.testConclusion = 'failure';
  await assert.rejects(c.mergeDevelop(1), /EXACT_CANDIDATE/); assert.equal(io.merges, 0); assert.match(plain([...io.reports.values()][0]), /failure/);
});
test('squash develop merge readback, report update and retry do not merge twice', async () => {
  const { io, c } = setup(); const first = await c.mergeDevelop(1); const second = await c.mergeDevelop(1);
  assert.equal(first.squashSha, sha('d')); assert.deepEqual(first, second); assert.equal(io.merges, 1); assert.equal(io.closed.length, 0);
});
test('base change during develop gate prevents integration', async () => {
  const { io, c } = setup(); io.branches.set('develop', sha('f')); await assert.rejects(c.mergeDevelop(1), /BASE_MOVED/); assert.equal(io.merges, 0);
});
test('untracked already-merged PR cannot fabricate recovery evidence', async () => { const { io, c } = setup(); io.prs.get(1).merged = true; await assert.rejects(c.mergeDevelop(1), /UNTRACKED/); });
test('A/C selection cherry-picks from release and omits B', async () => {
  const { io, c } = setup(); const candidate = await io.readyRelease(c);
  assert.equal(io.lastPlan.base, sha('b')); assert.deepEqual(io.lastPlan.commits.map(x => x.key), ['POC-1', 'POC-3']);
  assert.equal((await c.buildCandidate('POC-4', '0.1.0', ['POC-1', 'POC-3'])).sha, candidate.sha);
});
test('whole candidate test failure does not complete any ticket', async () => {
  const { io, c } = setup(); await io.readyRelease(c); io.testConclusion = 'failure'; await assert.rejects(c.publishRelease('POC-4', 2), /EXACT_CANDIDATE/); assert.equal(io.publishes, 0); assert.deepEqual(io.closed, []);
});
test('missing customer release approval blocks integration', async () => { const { io, c } = setup(); await io.readyRelease(c); io.tickets.get('POC-4').releaseApproval = null; await assert.rejects(c.publishRelease('POC-4', 2), /NATIVE_APPROVAL/); assert.equal(io.publishes, 0); });
test('stale approval after candidate changes fails', async () => { const { io, c } = setup(); await io.readyRelease(c); io.tickets.get('POC-4').releaseApproval = approve('old-binding'); await assert.rejects(c.publishRelease('POC-4', 2), /STALE/); });
test('moving release base requires new candidate and approval', async () => { const { io, c } = setup(); await io.readyRelease(c); io.branches.set('release', sha('f')); await assert.rejects(c.publishRelease('POC-4', 2), /RELEASE_BASE_MOVED/); assert.equal(io.closed.length, 0); });
test('moving RC SHA invalidates customer release approval', async () => { const { io, c } = setup(); await io.readyRelease(c); io.branches.set('rc/0.1.0', sha('f')); await assert.rejects(c.publishRelease('POC-4', 2), /APPROVED_SHA_MOVED/); });
test('request scope change after candidate invalidates release', async () => { const { io, c } = setup(); await io.readyRelease(c); io.tickets.get('POC-1').scope.request = 'changed'; await assert.rejects(c.publishRelease('POC-4', 2), /RELEASE_SCOPE_CHANGED/); });
test('release succeeds before only selected tickets complete; duplicate is safe', async () => {
  const { io, c } = setup(); await io.readyRelease(c); await c.publishRelease('POC-4', 2); await c.publishRelease('POC-4', 2);
  assert.deepEqual(io.closed, ['POC-1', 'POC-3', 'POC-4']); assert.equal(io.publishes, 1); assert.equal(io.sent.length, 1);
});
test('partial Jira failure resumes remaining tickets without reintegrating release', async () => {
  const { io, c } = setup(); await io.readyRelease(c); io.failClose = 'POC-3';
  await assert.rejects(c.publishRelease('POC-4', 2), /synthetic_jira_failure/); assert.equal(io.branches.get('release'), sha('e')); assert.deepEqual(io.closed, ['POC-1']);
  io.failClose = null; await c.publishRelease('POC-4', 2); assert.equal(io.publishes, 1); assert.deepEqual(io.closed, ['POC-1', 'POC-3', 'POC-4']);
});
test('HTTP acceptance without Jira receipt is not service success', async () => { const { io, c } = setup(); io.noReceipt = true; await assert.rejects(c.emit('hook.smoke', 'POC-1', sha('a')), /UNCONFIRMED/); });
test('dismissed review invalidates previous Jira report without removing manual text', async () => {
  const { io, c } = setup(); await c.reviewed(1); const id = [...io.reports.keys()][0]; io.reports.get(id).content.push(paragraph('Manual note survives'));
  io.reviewList.push({ ...io.reviewList[0], id: 2, state: 'DISMISSED' }); await assert.rejects(c.reviewed(1), /INDEPENDENT/);
  assert.match(plain(io.reports.get(id)), /INVALIDATED/); assert.match(plain(io.reports.get(id)), /Manual note survives/);
});
test('compare-and-swap failure leaves Jira tickets open', async () => {
  const { io, c } = setup(); await io.readyRelease(c); io.publishCAS = async () => { throw new Error('lease_failed'); };
  await assert.rejects(c.publishRelease('POC-4', 2), /lease_failed/); assert.deepEqual(io.closed, []);
});
