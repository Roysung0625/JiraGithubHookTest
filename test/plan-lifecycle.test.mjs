import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Controller } from '../lib/controller.mjs';
import { Jira } from '../lib/jira.mjs';
import { validateTicket } from '../lib/policy.mjs';
import { Fake, P, NOW, approve, sha } from './fixture.mjs';
const key = 'POC-1';
function setup() {
  const io = new Fake(), t = io.tickets.get(key);
  t.scope.form = {kind:'improvement',values:{summary:'개선'}};
  t.scope.plan = { id:'11', text:'입력 규칙을 변경하고 경계값을 검사합니다.' };
  t.planApproval = approve(validateTicket(t,P),'planner');
  t.developmentApproval = null;
  const c = new Controller(io,P,()=>NOW);
  return { t, io, c };
}

test('the latest internal plan is part of the approval, empty plans cannot be submitted', async () => {
  const { t, c, io } = setup();
  t.scope.plan = null;
  await assert.rejects(c.bindApproval(key, 'plan'), /INTERNAL_PLAN_REQUIRED/);
  assert.equal(await io.record(key,'plan-pending-context'), null);
  await assert.rejects(c.bindApproval(key, 'development'), /BRANCH_RECEIPT_REQUIRED/);
});

test('JSM internal plan text binds to the latest reviewed note while public, empty or unrelated notes cannot override it', async () => {
  const mapping = { ...JSON.parse(readFileSync('config/jira-mapping.example.json')), enabled:true, verified:true };
  const notes = [
    { id:'1', body:'내부 개발 계획 초안\n초기 범위', public:false, created:{epochMillis:10} },
    { id:'2', body:'내부 개발 계획 초안\n다른 사람', public:false, created:{epochMillis:11}, author:{accountId:'outside'} },
    { id:'3', body:'내부 개발 계획 초안\n외부', public:true, created:{epochMillis:12} },
    { id:'4', body:'다른 메모', public:false, created:{epochMillis:13} },
    { id:'5', body:'내부 개발 계획 초안 · 보완안\n변경한 범위', public:false, created:{epochMillis:14} }
  ].map(x=>({author:{accountId:'planner'},...x}));
  const jira = new Jira({...P,jiraMapping:mapping},'agent','fixture',async url => {
    assert.equal(url.searchParams.get('internal'),'true');
    assert.equal(url.searchParams.get('public'),'false');
    return Response.json({isLastPage:true, values:notes});
  });
  const plan = await jira.internalPlan(key);
  assert.equal(plan.id,'5');
  assert.match(plan.text, /변경한 범위/);
  notes.pop();
  assert.equal((await jira.internalPlan(key)).id,'1');
});

test('decline with revised plan needs a new plan approval and untouched ref, the original checkout is preserved', async () => {
  const { t, io, c } = setup();
  await c.prepare(key);
  const initial = validateTicket(t,P);
  t.developmentApproval = { ...approve(initial), decision:'declined' };
  t.scope.plan.text = '변경한 계획';
  await assert.rejects(c.prepare(key), /STALE_APPROVAL/);
  t.planApproval = { ...approve(validateTicket(t,P),'planner'), id:'3' };
  await c.prepare(key);
  assert.equal(io.sent.length,1);
  assert.equal((await io.record(key,'branch')).binding, validateTicket(t,P));
  assert.equal((await io.record(key,'branch')).base,sha('a'));
  t.scope.plan.text += ' 변경';
  t.planApproval = { ...approve(validateTicket(t,P),'planner'), id:'4' };
  io.branches.set('feature/' + key,sha('e'));
  await assert.rejects(c.prepare(key), /BRANCH_SCOPE_CHANGED/);
  assert.equal(await io.branch('feature/' + key),sha('e'));
});

test('pre-existing same-base branch is not adopted and deleted prepared work does not reappear', async () => {
  const { io, c } = setup();
  io.branches.set('feature/' + key,sha('a'));
  await assert.rejects(c.prepare(key), /COLLISION/);
  io.branches.delete('feature/' + key);
  await c.prepare(key);
  io.branches.delete('feature/' + key);
  await assert.rejects(c.prepare(key), /BRANCH_DISAPPEARED/);
  assert.equal(await io.branch('feature/' + key), null);
});

test('approval without a matching prepared branch or review after Done cannot unblock a real PR', async () => {
  const { io, t, c } = setup();
  t.developmentApproval = approve(validateTicket(t,P));
  await assert.rejects(c.reviewed(1), /BRANCH_RECEIPT_REQUIRED/);
  assert.equal(io.reports.size,0);
  await c.prepare(key);
  t.status = 'done';
  await assert.rejects(c.reviewed(1), /TICKET_ALREADY_DONE/);
  assert.equal(io.reports.size,0);
});

test('a label change, PR approval revocation or plan change during a write cancels the gate', async () => {
  for (const kind of ['label','plan','review']) {
    const { io, t, c } = setup(); await c.prepare(key);
    t.developmentApproval = approve(validateTicket(t,P));
    const save = io.save.bind(io);
    io.save = async (k,n,v) => {
      await save(k,n,v);
      if (n === 'develop-intent') {
        if (kind === 'label') t.synthetic = false;
        if (kind === 'plan') t.scope.plan.text = '다른 계획';
        if (kind === 'review') io.reviewList[0].state = 'DISMISSED';
      }
    };
    await assert.rejects(c.mergeDevelop(1), /STALE|GATE|SYNTHETIC_ONLY|INDEPENDENT|BRANCH_RECEIPT/);
    assert.equal(io.merges,0);
  }
});
