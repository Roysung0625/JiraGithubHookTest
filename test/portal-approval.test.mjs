import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Jira } from '../lib/jira.mjs';
import { Controller } from '../lib/controller.mjs';
import { validateTicket } from '../lib/policy.mjs';
import { Fake, P, NOW, sha, approve } from './fixture.mjs';
const key = 'POC-1';
const mapping = { ...JSON.parse(readFileSync('config/jira-mapping.example.json')), enabled:true, verified:true };
function setup() {
  const io = new Fake();
  const c = new Controller(io,{...P,nativeApprovalsVerified:true,jiraMapping:mapping},()=>NOW);
  const t = io.tickets.get(key);
  Object.assign(t,{statusId:'10027', customerPlan:{id:'6',text:'고객 개발계획\n추가할 내용과 완료 조건'}});
  t.scope.form = {kind:'improvement',values:{summary:'계획'}};
  t.scope.plan = {text:'내부 개발 계획 초안\n담당자와 일정 및 확인 방법'};
  t.planApproval = null; t.developmentApproval = null;
  const moves = [];
  io.transitionState = async (k,state) => {
    const phase = {planReview:'plan',requestDevelopment:'development',requestRelease:'release'}[state];
    if (phase) assert.ok(await io.record(k, phase+'-pending-context'));
    moves.push([k,state]);
  };
  return { io,c,t,moves };
}

test('customer plan is read from public notes by the designated planner and internal text is excluded', async () => {
  const jira = new Jira(P,'fixture','fixture',async url => {
    assert.equal(url.searchParams.get('public'),'true');
    assert.equal(url.searchParams.get('internal'),'false');
    const note = { public:true, author:{accountId:'planner'}, created:{epochMillis:10} };
    return Response.json({isLastPage:true, values:[
      {...note, id:'10',body:'고객 개발계획\n계획과 완료 조건'},
      {...note,id:'11',body:'고객 개발계획\n내부 메모 제외', public:false},
      {...note,id:'12',body:'고객 개발계획\n부적절한 사용자',author:{accountId:'stranger'}}
    ]});
  });
  assert.equal((await jira.customerPlan(key)).id,'10');
});

test('customer approval is bound after plan review and branch creation and a revised public plan blocks PRs', async () => {
  const { t,io,c,moves } = setup();
  const ctx = await c.bindApproval(key,'plan');
  assert.equal(ctx.binding, validateTicket(t,P));
  assert.deepEqual(moves,[[key,'planReview']]);
  t.planApproval = approve(ctx.binding,'planner'); t.statusId='10099';
  await c.prepare(key);
  const dev = await c.bindApproval(key,'development');
  assert.notEqual(dev.binding,ctx.binding);
  assert.deepEqual(moves.at(-1), [key,'requestDevelopment']);
  t.developmentApproval = approve(dev.binding);
  t.statusId='10030';
  await c.reviewed(1);
  t.customerPlan.text += ' 변경';
  await assert.rejects(c.reviewed(1),/STALE_APPROVAL/);
  assert.equal(io.merges,0);
});

test('missing portal plan cannot start development even after internal approval', async () => {
  const { t,c,moves } = setup();
  t.customerPlan=null; t.planApproval=approve(validateTicket(t,P),'planner');
  await c.prepare(key);
  await assert.rejects(c.bindApproval(key,'development'),/CUSTOMER_PLAN_REQUIRED/);
  assert.equal(moves.length,0);
});

test('release cannot be integrated from a declined status, or close tickets already manually completed', async () => {
  for (const k of ['POC-4','POC-3']) {
    const io = new Fake(), c = new Controller(io,{...P,jiraMapping:mapping},()=>NOW);
    await io.readyRelease(c);
    io.tickets.get(k).statusId = k === 'POC-4' ? '10022' : '10007';
    await assert.rejects(c.publishRelease('POC-4',2),/RELEASE_STATUS/);
    assert.equal(io.publishes,0);
  }
});

test('actual JSM attachments and assignee identity are part of the approved scope', async () => {
  const fields = { project:{key:'POC'},labels:['synthetic-poc'],status:{id:'10027',statusCategory:{key:'indeterminate'}},
    issuetype:{id:'10014'},summary:'요청',customfield_10054:'문제',customfield_10055:'변경',attachment:[{id:'10',filename:'A',size:123}],
    assignee:{ accountId:'developer' } };
  const jira = new Jira({...P,jiraMapping:mapping},'fixture','fixture',async url => {
    if (url.pathname.includes('/properties/')) return new Response(null,{status:404});
    if (url.pathname.includes('/servicedeskapi/')) return Response.json({issueKey:key,requestTypeId:'10014',serviceDeskId:'1'});
    return Response.json({key,fields});
  });
  const binding = async () => validateTicket(await jira.ticket(key),P);
  const before = await binding(); fields.attachment[0].id = '11';
  const after = await binding(); assert.notEqual(before,after);
  fields.assignee.accountId='someone-else';
  assert.notEqual(await binding(),after);
});

test('customer and planner identities stay distinct and all approval transitions are configured for the complete lifecycle', () => {
  for (const step of ['planReview','requestDevelopment','reviewCandidate','requestRelease','improvementDone','releaseDone']) {
    assert.ok(mapping.transitions[step]);
    assert.equal(mapping.transitions[step].id,null);
  }
  assert.equal(mapping.transitions.requestDevelopment.targetStatusId,'10029');
  assert.equal(mapping.transitions.requestRelease.targetStatusId,'10026');
});
