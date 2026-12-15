import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Controller } from '../lib/controller.mjs';
import { Fake, NOW, P, sha } from './fixture.mjs';
import { GitHub } from '../lib/github.mjs';
import { notification } from '../lib/policy.mjs';

const policy = { ...P, dispatchActors: ['operator'] };
const repository = { full_name: P.repository, private: false };
const dispatch = (action, body = {}) => ({ action: 'poc-command', sender: { login: 'operator' }, repository,
  client_payload: { action, issueKey: 'POC-1', repository: P.repository, project: 'POC', synthetic: true, ...body } });
function setup() {
  const io = new Fake();
  const c = new Controller(io, policy, () => NOW);
  const run = { id: 12, name: 'PoC Review Signal', path: '.github/workflows/review-signal.yml', workflow_id: 6,
    event: 'pull_request_review', repository, head_repository: repository, head_sha: sha('c'),
    status: 'completed', conclusion: 'success', pull_requests: [{ number: 1, head: { sha: sha('c') }, base: { ref: 'develop' } }] };
  io.github = { get: async path => path === '/actions/runs/12' ? structuredClone(run) : { id: 6 } };
  const event = { action: 'completed', repository, workflow_run: { id: run.id, name: run.name } };
  return { io, c, run, event };
}

test('review signal re-reads the real review, CI refreshes it and dismissal invalidates without merging', async () => {
  const { io, c, run, event } = setup();
  await c.handle('workflow_run', event);
  assert.equal(io.reports.size, 1);
  run.name = event.workflow_run.name = 'PoC CI'; run.path = '.github/workflows/ci.yml'; run.event = 'pull_request';
  io.testConclusion = 'failure'; run.conclusion = 'failure';
  await c.handle('workflow_run', event);
  assert.match(JSON.stringify([...io.reports.values()]), /failure/);
  io.reviewList[0].state = 'DISMISSED';
  const result = await c.handle('workflow_run', event);
  assert.equal(result.status, 'awaiting_review');
  assert.match(JSON.stringify([...io.reports.values()]), /INVALIDATED/);
  assert.equal(io.merges, 0);
});

test('irrelevant push, release PR and stale run do not write to Jira', async () => {
  for (const edit of [r => { r.name = 'PoC CI'; r.event = 'push'; r.path = '.github/workflows/ci.yml'; r.pull_requests = []; },
    r => r.pull_requests[0].base.ref = 'release', r => r.head_sha = sha('a')]) {
    const { io, c, run, event } = setup();
    edit(run); event.workflow_run.name = run.name;
    assert.equal((await c.handle('workflow_run', event)).status, 'ignored');
    assert.equal(io.reports.size, 0);
  }
});

test('foreign repo, shadow workflow, workflow id, malformed action and forged approval are rejected before writes', async () => {
  for (const patch of [{ head_repository: { full_name: 'example/fork' } }, { path: '.github/workflows/other.yml' }, { workflow_id: 99 }, { event: 'repository_dispatch' }]) {
    const { c, run, event, io } = setup(); Object.assign(run, patch);
    await assert.rejects(c.handle('workflow_run', event), /UNTRUSTED_RUN/);
    assert.equal(io.reports.size, 0);
  }
  for (const event of [dispatch('prepare', { approved: true }), dispatch('prepare', { project: 'INVALID' }),
    dispatch('other'), { ...dispatch('prepare'), sender: { login: 'outside' } }, { ...dispatch('prepare'), repository: { private: true } }]) {
    const { c, io } = setup();
    await assert.rejects(c.handle('repository_dispatch', event), /DISPATCH|ACTION|REPOSITORY/);
    assert.equal(io.sent.length, 0);
  }
});

test('Jira-origin intake has no artificial SHA, branch hook binds development before approval and duplicates are safe', async () => {
  const { io, c } = setup();
  io.tickets.get('POC-1').developmentApproval = null;
  for (const action of ['intake','intake','prepare','prepare']) await c.handle('repository_dispatch', dispatch(action));
  assert.deepEqual(io.sent.map(e => e.event), ['request.received','branch.created']);
  assert.equal(io.sent[0].sha, null);
  assert.ok((await io.record('POC-1', 'development-pending-context')).binding);
  assert.throws(() => notification('release.succeeded', 'POC-1', null, P, 3), /EVIDENCE/);
  const result = await c.handle('workflow_dispatch', { repository, sender: { login: 'operator' }, inputs: { action: 'report', pr: '1' } }).catch(e => e.message);
  assert.match(result, /NATIVE_APPROVAL_REQUIRED/);
});

test('receipt retry polls the same event instead of sending Slack twice', async () => {
  const { io, c } = setup();
  let polls = 0;
  io.wait = async () => {};
  const read = io.notificationReceipt.bind(io);
  io.notificationReceipt = async (...args) => ++polls < 4 ? null : read(...args);
  await c.prepare('POC-1'); await c.prepare('POC-1');
  assert.equal(io.sent.length, 1); assert.ok(polls >= 4);
});

test('RC dispatch requires the right ref, does not rerun an existing successful candidate, and stores the verified plan', async () => {
  const { io, c } = setup();
  await io.integrated('POC-1', sha('1')); await io.integrated('POC-3', sha('3'));
  let dispatched = 0;
  io.ensureReleasePR = async candidate => {
    io.prs.set(8, { ...await io.pr(1), number: 8, base: 'release', baseSha: candidate.base, branch: candidate.branch, head: candidate.sha });
    return 8;
  };
  io.ensureCandidateTests = async pr => { assert.equal(pr.branch, 'rc/1.2.0'); dispatched++; };
  const event = dispatch('build-rc', { issueKey: 'POC-4', version: '1.2.0', selected: 'POC-1,POC-3' });
  await c.handle('repository_dispatch', event); await c.handle('repository_dispatch', event);
  assert.equal(dispatched, 1);
  const candidate = await io.record('POC-4', 'candidate');
  assert.equal(candidate.planEvidence.pr, 8);
  io.tickets.get('POC-4').releaseApproval = { ...io.tickets.get('POC-1').developmentApproval, binding: candidate.binding };
  await c.handle('repository_dispatch', dispatch('publish-release', {issueKey: 'POC-4'}));
  assert.equal(io.publishes, 1);
});

test('workflow dispatch endpoint targets the exact rc ref, and an existing matching PR is reused', async () => {
  const calls = [];
  const candidate = { branch: 'rc/1.0.0', version: '1.0.0', sha: sha('c'), base: sha('a') };
  const gh = new GitHub(P, 'fixture', async (url, opts) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/pulls')) return Response.json([{ number: 12, head: { repo: repository, sha: candidate.sha, ref: candidate.branch }, base: { sha: candidate.base, ref: 'release' } }]);
    if (path.includes('/git/ref/')) return Response.json({ object: { sha: candidate.sha } });
    calls.push([path, JSON.parse(opts.body)]);
    return new Response(null, { status: 204 });
  });
  assert.equal(await gh.ensureReleasePR(candidate), 12);
  await gh.dispatchTests(candidate.branch, candidate.sha);
  assert.deepEqual(calls, [[`/repos/${P.repository}/actions/workflows/ci.yml/dispatches`, { ref: candidate.branch }]]);
  await assert.rejects(gh.dispatchTests('main', candidate.sha), /RC_REF/);
  await assert.rejects(gh.dispatchTests(candidate.branch, sha('d')), /RC_REF/);
});

test('public controller logs omit report content, untrusted input and assigned identities', async () => {
  const { c, event } = setup();
  const result = await c.handle('workflow_run', event);
  assert.deepEqual(Object.keys(result).sort(), ['action', 'status']);
  const control = readFileSync('scripts/control.mjs','utf8');
  assert.doesNotMatch(control, /status: 'verified', action, result/);
  const workflow = readFileSync('.github/workflows/control.yml','utf8');
  assert.match(workflow, /queue: max/); assert.match(workflow, /actions: write/);
  assert.match(readFileSync('.github/workflows/review-signal.yml','utf8'), /github.event.review.state/);
});
