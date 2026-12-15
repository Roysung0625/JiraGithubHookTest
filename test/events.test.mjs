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

test('candidate build replays a failed post-save transition but preserves an already reviewed plan', async()=>{
  const {io}=setup();
  await io.integrated('POC-1',sha('1'));
  const ticket=io.tickets.get('POC-4');
  const config={...policy,nativeApprovalsVerified:true,jiraMapping:{enabled:true,statusExamples:{release:{candidateVerification:'10025',internalReview:'10027'}}}};
  const c=new Controller(io,config,()=>NOW);
  ticket.statusId='10025';
  ticket.scope.form={kind:'release',values:{version:'1.2.0',selected:'["POC-1"]',recoveryPlan:'기준점으로 복구'}};
  let attempts=0,dispatches=0;
  io.ensureReleasePR=async rc=>{
    io.prs.set(8,{...await io.pr(1),number:8,base:'release',baseSha:rc.base,branch:rc.branch,head:rc.sha});
    return 8;
  };
  io.ensureCandidateTests=async()=>{dispatches++;};
  io.transitionState=async(k,action)=>{
    assert.equal(action,'reviewCandidate');
    if (++attempts===1) throw Error('JIRA_TEMPORARY_FAILURE');
    ticket.statusId='10027';
  };
  const event=dispatch('build-rc',{issueKey:'POC-4'});
  await assert.rejects(c.handle('repository_dispatch',event),/JIRA_TEMPORARY_FAILURE/);
  assert.ok((await io.record('POC-4','candidate')).planEvidence);
  await c.handle('repository_dispatch',event);
  assert.equal(ticket.statusId,'10027');assert.equal(attempts,2);
  ticket.scope.form.values.recoveryPlan='보완한 복구 방법';
  await c.handle('repository_dispatch',event);
  assert.equal(dispatches,1);assert.equal(attempts,2);
  assert.equal(ticket.scope.form.values.recoveryPlan,'보완한 복구 방법');
});

test('malformed release selection records a sanitized Jira failure in the validated release request', async()=>{
  const {io,c}=setup();
  io.tickets.get('POC-4').scope.form={kind:'release',values:{selected:'private-invalid-json'}};
  await assert.rejects(c.handle('repository_dispatch',dispatch('build-rc',{issueKey:'POC-4'})));
  assert.equal(io.reports.size,1);
  assert.doesNotMatch(JSON.stringify([...io.reports.values()]),/private-invalid-json/);
});

test('an independently verified review on the current merge ref refreshes a draft only for the exact PR head and base',async()=>{
  for(const missing of ['none','head','base','merge']){
    const {io,c,run,event}=setup();
    const pr=io.prs.get(1);
    pr.mergeSha=sha('e');
    run.head_sha=missing==='merge'?sha('f'):pr.mergeSha;
    run.pull_requests[0].head.sha=missing==='head'?sha('b'):pr.head;
    run.pull_requests[0].base.sha=missing==='base'?sha('b'):pr.baseSha;
    const result=await c.handle('workflow_run',event);
    assert.equal(result.status,missing==='none'?'draft_updated':'ignored');
    assert.equal(io.reports.size,missing==='none'?1:0);
  }
});
test('a PR signal with an edited forbidden file invalidates the prior approval report',async()=>{
  const {io,c,run,event}=setup();
  await c.handle('workflow_run',event);
  run.name=event.workflow_run.name='PoC PR Signal';run.path='.github/workflows/pr-signal.yml';run.event='pull_request';
  const current=io.prs.get(1);
  current.head=run.head_sha=run.pull_requests[0].head.sha=sha('e');
  current.files=[{path:'lib/not-permitted.mjs',status:'added'}];
  await assert.rejects(c.handle('workflow_run',event),/TRUSTED_CODE_CHANGE_FORBIDDEN/);
  assert.match(JSON.stringify([...io.reports.values()]),/INVALIDATED/);
  assert.equal(io.merges,0);
});
test('a temporarily unavailable CI lookup still gives an approved draft without exposing error details or permitting a merge',async()=>{
  const {io,c,run,event}=setup();
  io.tests=async()=>{throw new Error('private CI payload')};
  const result=await c.handle('workflow_run',event);
  assert.equal(result.status,'draft_updated');
  assert.equal(io.reports.size,1);
  const stored=JSON.stringify([...io.reports.values()]);
  assert.match(stored,/시험 증거 미확인.*조회 실패/);
  assert.doesNotMatch(stored,/private CI payload|전체 시험 통과/);
  await assert.rejects(c.mergeDevelop(1),/EXACT_CANDIDATE/);
  assert.equal(io.merges,0);
  run.name=event.workflow_run.name='PoC CI';run.path='.github/workflows/ci.yml';run.event='pull_request';
  io.tests=Fake.prototype.tests.bind(io);
  await c.handle('workflow_run',event);
  assert.equal(io.reports.size,1);
  assert.match(JSON.stringify([...io.reports.values()]),/전체 시험 통과/);
});
