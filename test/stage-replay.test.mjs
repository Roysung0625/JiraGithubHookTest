import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Controller } from '../lib/controller.mjs';
import { validateTicket } from '../lib/policy.mjs';
import { P, NOW, Fake, approve, sha } from './fixture.mjs';

const improvement='POC-1', release='POC-4';
function setup() {
  const mapping=JSON.parse(readFileSync('config/jira-mapping.example.json'));
  mapping.enabled=mapping.verified=true;
  mapping.transitions.planReview.targetStatusId='10061';
  mapping.transitions.requestDevelopment.fromStatusIds=['10062'];
  const io=new Fake();
  let ms=NOW;
  const c=new Controller(io,{...P,jiraMapping:mapping,nativeApprovalsVerified:true,dispatchActors:['agent']},()=>ms++);
  const moves=[];
  io.transitionState=async(k,n)=>{
    const t=io.tickets.get(k);
    const state=mapping.transitions[n];
    assert.ok(state.fromStatusIds.includes(t.statusId));
    t.statusId=state.targetStatusId;
    moves.push(n);
  };
  const issue=io.tickets.get(improvement);
  const ticket=io.tickets.get(release);
  ticket.scope.form={kind:'release',values:{version:'0.1.0',selected:'["POC-1"]',report:'PENDING',tests:'PENDING',recoveryPlan:'복구 PR'}};
  ticket.statusId='10025';issue.statusId='10033';
  const fields=ticket.scope.form.values;
  io.writeReleasePlan=async(k,candidate,summary)=>{
    fields.report=summary.report;fields.tests=summary.tests;
    fields.candidateSha=candidate.sha;fields.baseSha=candidate.base;
  };
  const request=()=>c.handle('repository_dispatch',{action:'poc-command',repository:{full_name:P.repository,private:false},sender:{login:'agent'},
    client_payload:{action:'bind-approval',phase:'release',issueKey:release,project:'POC',repository:P.repository,synthetic:true}});
  const build=()=>c.buildCandidate(release,'0.1.0',[improvement]);
  const prepare=async()=>{
    await io.integrated(improvement,sha('1'));
    const rc=await build();
    io.prs.set(2,{...await io.pr(1),number:2,base:'release',baseSha:rc.base,branch:rc.branch,head:rc.sha});
    await c.draftRelease(release,2);
  };
  return {c,io,moves,issue,ticket,fields,build,prepare,request};
}

test('branch creation requires the approved branch preparation status before the first write',async()=>{
  for(const state of ['10027','10034','10029','10061']) {
    const {c,issue,io}=setup();
    issue.scope.form={kind:'improvement'};issue.scope.plan={text:'내부 계획'};
    issue.statusId=state;issue.planApproval=approve(validateTicket(issue,P),'planner');
    await assert.rejects(c.prepare(improvement),/BRANCH_PREPARATION_REQUIRED/);
    assert.equal(await io.branch('feature/'+improvement),null);
    assert.equal(io.records.size+io.sent.length,0);
  }
});

test('a declined customer plan cannot silently reuse the original internal approval',async()=>{
  const {c,issue,moves}=setup();
  issue.scope.form={kind:'improvement'};issue.scope.plan={text:'내부 계획'};
  issue.statusId='10027';issue.planApproval=null;issue.developmentApproval=null;
  const first=await c.bindApproval(improvement,'plan');
  issue.planApproval=approve(first.binding,'planner');issue.statusId='10062';
  issue.customerPlan={id:'1',text:'고객용 계획'};await c.prepare(improvement);
  const customer=await c.bindApproval(improvement,'development');
  issue.developmentApproval={...approve(customer.binding),decision:'declined'};
  issue.statusId='10027';
  await assert.rejects(c.bindApproval(improvement,'plan'),/REVISED_PLAN_REQUIRED/);
  assert.equal(moves.length,2);
  issue.scope.plan.text+=' 보완한 작업';
  assert.notEqual((await c.bindApproval(improvement,'plan')).binding,first.binding);
  assert.equal(issue.statusId,'10061');
});

test('initial candidate builds require the release and each included ticket to be in the right state',async()=>{
  for (const [state,selected] of [['10024','10033'],['10022','10033'],['10026','10033'],['10025','10032'],['10025','10007']]) {
    const {io,issue,ticket,build}=setup();
    issue.statusId=selected;ticket.statusId=state;
    await io.integrated(improvement,sha('1'));
    await assert.rejects(build(),/RELEASE_(CANDIDATE_STATUS_REQUIRED|STATUS_INVALID)/);
    assert.equal(await io.branch('rc/0.1.0'),null);
    assert.equal(await io.record(release,'candidate'),null);
  }
});
test('a retry while awaiting final approval revalidates the snapshot and makes no change or second transition',async()=>{
  const {io,moves,ticket,fields,prepare,request}=setup();
  await prepare();fields.report+='\n추가 안내';await request();
  const ctx=await io.record(release,'release-pending-context');
  assert.equal(ticket.statusId,'10026');
  io.save=async()=>assert.fail('unexpected write');
  io.upsertReport=async()=>assert.fail('unexpected comment');
  await request();
  ticket.releaseApproval=approve(ctx.binding);ticket.statusId='10023';
  await request();
  assert.deepEqual(moves,['reviewCandidate','requestRelease']);
  assert.deepEqual(await io.record(release,'release-pending-context'),ctx);
  fields.recoveryPlan+=' 변경';
  await assert.rejects(request(),/RELEASE_PLAN_CHANGED/);
  assert.equal(io.publishes,0);
});
test('an unbound approval stage or an unrelated decision cannot be mistaken for a retry',async()=>{
  const {io,ticket,prepare,request}=setup();
  await prepare();ticket.statusId='10026';
  await assert.rejects(request(),/RELEASE_INTERNAL_REVIEW_REQUIRED/);
  assert.equal(await io.record(release,'release-pending-context'),null);
  ticket.statusId='10027';await request();ticket.statusId='10023';
  ticket.releaseApproval=approve(sha('0'));
  await assert.rejects(request(),/STALE_APPROVAL|RELEASE_APPROVAL_CONTEXT/);
});
test('a declined release can be revised in internal review and must receive a fresh decision',async()=>{
  const {io,c,ticket,fields,prepare,request}=setup();
  await prepare();await request();
  const first=await io.record(release,'release-pending-context');
  ticket.statusId='10022';
  ticket.releaseApproval={...approve(first.binding),decision:'declined'};
  await assert.rejects(request(),/RELEASE_INTERNAL_REVIEW_REQUIRED/);
  await assert.rejects(c.publishRelease(release,2),/NATIVE_APPROVAL/);
  ticket.statusId='10027';fields.recoveryPlan+=' 수정 후 재검증';
  await request();
  const second=await io.record(release,'release-pending-context');
  assert.notEqual(first.binding,second.binding);
  assert.equal(ticket.statusId,'10026');
  ticket.statusId='10023';ticket.releaseApproval=approve(first.binding);
  await assert.rejects(c.publishRelease(release,2),/STALE_APPROVAL/);
  assert.equal(io.publishes,0);
});
