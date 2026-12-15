import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Live } from '../lib/live.mjs';
import { JiraFixture } from './scenario/jira.mjs';
import { Controller } from '../lib/controller.mjs';
import { digest, releaseBinding, validateTicket } from '../lib/policy.mjs';
import { adfText } from '../lib/report.mjs';
import { portalRelease } from '../lib/customer-overview.mjs';
import { signStart, verifyStart } from '../lib/approval-channel.mjs';
import { createJiraSource } from '../miniapp/jira-source.mjs';
import { P, NOW, sha } from './fixture.mjs';

const planner = 'planner', customer = 'customer', key = 'POC-42';
const token = 'fixture-customer-oauth';
const cloudId = '12345678-1234-4321-8123-123456789000';
const appKey = randomBytes(32).toString('hex');
const overview = '제목 배송 정보 개선\n개요 배송 준비 단계를 표시합니다.\n영향 주문 내역 이용자에게 적용합니다.\n일정 다음 정기 점검 시간에 진행합니다.';
const settings = {
  ...P, project:'POC',jiraOrigin:'https://synthetic' + '.atlassian.net',privateCode:true,liveEnabled:true,
  nativeApprovalsVerified:true,protectionsVerified:true,customerPortalOnlyVerified:true,customerHasNoGithubAccount:true,
  customerApprovers:[customer],planApprovers:[planner],slackChannel:'CDEMO001',approvalMaxAgeHours:72,
  nativeStages:{plan:'계획',development:'개발 전',release:'반영 전'}
};
const env = {POC_APPROVAL_KEY:appKey,POC_STATE_SIGNING_KEY:randomBytes(32).toString('hex'),
  POC_APPROVAL_ORIGIN:'https://example.invalid', JIRA_EMAIL:'agent@example.invalid', JIRA_API_TOKEN:'fixture-agent'};

async function sample(phase,options={}) {
  let ms=Date.now()-10_000;
  const now=()=>ms++;
  const map=JSON.parse(readFileSync('config/jira-mapping.example.json'));
  map.enabled=map.verified=true;
  map.approverFields={...map.approverFieldExamples,plan:'customfield_19999'};
  map.transitions.planReview.targetStatusId='10061';
  map.transitions.requestDevelopment.fromStatusIds=['10062'];
  for(const [i,item] of Object.values(map.transitions).entries()) item.id=String(i+1);
  const policy={...settings,jiraMapping:map};
  const api = new JiraFixture(policy,now);
  const item=api.intake(key,'내부 업무 제목',phase==='development'?'내부 검증 문구':['POC-14']);
  const calls=[], actions=[];
  const controls={canAnswer:true,me:customer,cloudId,assigned:customer,extra:false};
  let current;
  const fetcher=async(input,opts)=>{
    const url=new URL(input);
    const body=opts.body && JSON.parse(opts.body);
    const call={origin:url.origin,path:url.pathname,method:opts.method,body};
    calls.push(call);
    if(url.origin===env.POC_APPROVAL_ORIGIN) {
      assert.equal(url.pathname,'/approvals/start');
      assert.equal(opts.redirect,'error');
      const head=Object.fromEntries(new Headers(opts.headers));
      actions.push(verifyStart(Buffer.from(opts.body),head,appKey,Date.now()));
      return Response.json({sent:2},{status:202});
    }
    if(url.origin==='https://api.atlassian.com'){
      assert.equal(opts.headers.Authorization,'Bearer '+token);
      if(url.pathname==='/me') return Response.json({account_id:controls.me});
      if(url.pathname==='/oauth/token/accessible-resources') return Response.json([{id:controls.cloudId,url:policy.jiraOrigin}]);
      assert.equal(url.pathname,`/ex/jira/${cloudId}/rest/servicedeskapi/request/${key}/approval/${current.id}`);
      if(opts.method==='POST'){
        assert.deepEqual(Object.keys(body),['decision']);
        assert.ok(['approve','decline'].includes(body.decision));
        current.finalDecision=body.decision+'d';
        current.approvers[0].approverDecision=current.finalDecision;
        current.completedDate={epochMillis:now()};
        item.fields.status.id=phase==='release'?'10023':'10031';
        if(controls.loseResponse) throw Error('test response loss');
      }
      const approval=structuredClone(current);
      approval.approvers[0].approver.accountId=controls.assigned;
      if(controls.extra)approval.approvers.push(approval.approvers[0]);
      return Response.json({...approval,canAnswerApproval:controls.canAnswer && current.finalDecision==='pending'});
    }
    assert.equal(url.origin,policy.jiraOrigin);
    assert.match(opts.headers.Authorization,/^Basic /);
    const result=api.request(url,opts.method,body);
    if(url.pathname.endsWith('/transitions') && opts.method==='POST' &&
        ['10029','10026'].includes(item.fields.status.id)) {
      current={id:String(++api.id),name:policy.nativeStages[phase],createdDate:{epochMillis:now()},finalDecision:'pending',
        approvers:[{approver:{accountId:customer},approverDecision:'pending'}]};
      if(!options.lag)item.approvals.push(current);
    }
    return result;
  };
  const io=new Live(policy,env,fetcher);
  io.wait=async ms=>{
    assert.ok(ms>0 && ms<=5000);
    options.waits?.push(ms);
    if(options.releaseOnWait===options.waits?.length && options.lag) item.approvals.push(current);
  };
  const c=new Controller(io,policy,now);
  if(phase==='development'){
    item.fields.status.id='10027';
    item.plans.push(...[false,true].map(visible=>({id:String(++api.id),author:{accountId:planner},public:visible,created:{epochMillis:now()},
      body:visible?'고객 개발계획\n'+overview:'내부 개발 계획 초안\ninternal.mjs https://example.invalid/pull/1'})));
    await c.bindApproval(key,'plan');
    api.decide(key,'plan');
    const t=await c.ticket(key);
    await io.save(key,'branch',{phase:'created',branch:'feature/'+key,binding:validateTicket(t,policy),approvalId:t.planApproval.id});
  } else {
    item.fields.status.id='10027';
    const candidate={version:'0.1.0',sha:sha('a'),base:sha('b'),selected:['POC-14']};
    const view=portalRelease(candidate);
    Object.assign(item.fields,{customfield_10061:view.candidateSha,customfield_10062:view.baseSha,
      customfield_10063:adfText(view.report),customfield_10064:adfText(view.tests),
      customfield_10065:adfText('고객 반영계획\n'+overview+'\n복구 이전 화면으로 되돌립니다.')});
    candidate.planEvidence={scopeDigest:validateTicket(await io.ticket(key),policy),pr:7};
    candidate.binding=releaseBinding(candidate);
    await io.save(key,'candidate',candidate);
  }
  await c.bindApproval(key,phase);
  assert.equal(actions.length,1);
  const source=createJiraSource({policy,cloudId,email:env.JIRA_EMAIL,token:env.JIRA_API_TOKEN,
    customerToken:()=>token},{fetcher,now});
  const posts=()=>calls.filter(a=>a.method==='POST'&&a.origin==='https://api.atlassian.com');
  return {io,c,item,current,source,policy,api,calls,actions,request:actions[0],posts,controls};
}

test('the start hook authenticates raw bytes, time, format and issue-scoped opaque evidence',()=>{
  const request={issueKey:key,phase:'development',approvalId:'5',boundAt:new Date(NOW).toISOString(),fingerprint:digest('binding')};
  const signed=signStart(request,appKey,NOW);
  const raw=Buffer.from(signed.body);
  assert.deepEqual(verifyStart(raw,signed.headers,appKey,NOW),request);
  for(const [buf,headers,k,ms] of [[Buffer.concat([raw,Buffer.from(' ')]),signed.headers,appKey,NOW],
    [raw,{},appKey,NOW],[raw,signed.headers,appKey,NOW+301000],[raw,signed.headers,appKey,NOW-301000],
    [raw,signed.headers,appKey.slice(0,4),NOW]]) assert.throws(()=>verifyStart(buf,headers,k,ms));
  for(const change of [{phase:'plan'},{approvalId:'1/2'},{issueKey:'POC-01'},{pr:'123'},{fingerprint:'x'},{boundAt:'2025'}]) {
    assert.throws(()=>signStart({...request,...change},appKey,NOW));
  }
});

test('development checks the rich Jira comment behind the public JSM text before a card decision',async()=>{
  for(const change of ['link','inline-card','author','plain-mismatch','wrong-id']){
    const {source,request,item,posts}=await sample('development');
    const note=item.plans.find(n=>n.public);
    const rich=note.adf=adfText(note.body);
    if(change==='link')rich.content[1].content[0].marks=[{type:'link',attrs:{href:'https://example.invalid/private'}}];
    if(change==='inline-card')rich.content[1].content.push({type:'inlineCard',attrs:{url:'https://example.invalid/pull/1'}});
    if(change==='author')note.otherAuthor=true;
    if(change==='plain-mismatch')rich.content[1].content[0].text+=' 다른 범위';
    if(change==='wrong-id')note.wrongId=true;
    await assert.rejects(source.answer(request,'approve'),/OVERVIEW_PLAIN_ONLY/,change);
    assert.equal(posts().length,0);
  }
});

for (const phase of ['development','release']) {
  test(phase+' uses the pending native approval, one customer and the customer OAuth token only',async()=>{
    const {source,request,current,calls,posts,actions,c}=await sample(phase);
    assert.doesNotMatch(JSON.stringify(request),/internal|example|https|고객|planner|배송|customer|branch|candidate/);
    assert.equal(request.approvalId,current.id);
    await c.bindApproval(key,phase);
    assert.equal(actions.length,2);
    assert.deepEqual(actions[1],request);
    calls.length=0;
    const before=await source.inspect(request);
    assert.equal(before.status,'pending');
    assert.equal(before.overview.title,'배송 정보 개선');
    const answer=phase==='development'?'approve':'decline';
    await source.answer(request,answer);
    assert.equal(posts().length,1);
    assert.equal((await source.inspect(request)).status,answer+'d');
    await assert.rejects(source.answer(request,'approve'));
    assert.equal(posts().length,1);
    assert.equal(calls.some(a=>a.origin!== 'https://api.atlassian.com' && a.method!=='GET'),false);
  });
  test(phase+' refuses changed plan content or a replacement approval before a decision',async()=>{
    for (const what of ['context','plan','account','customer','stage','approvalId','evidence','status']) {
      const {source,item,request,current,posts}=await sample(phase);
      if(what==='context')item.props.get('poc.'+phase+'-pending-context').value.binding=digest('bad');
      if(what==='plan')item.fields.summary+=' changed';
      if(what==='account')item.fields[phase==='release'?'customfield_10058':'customfield_10066']=[{accountId:'other'}];
      if(what==='customer')current.approvers[0].approver.accountId='other';
      if(what==='stage')current.name='different';
      if(what==='approvalId')current.id='200';
      if(what==='evidence')item.props.get(phase==='release'?'poc.candidate':'poc.branch').value.phase='tampered';
      if(what==='status')item.fields.status.id='10027';
      await assert.rejects(source.answer(request,'approve'),undefined,what);
      assert.equal(posts().length,0,what);
    }
  });
}
test('approvals fail closed if customer identity, cloud, assignment, decision or authority differs',async()=>{
  const {controls,source,request,posts}=await sample('development');
  for(const [k,v] of Object.entries({me:'agent',assigned:'other',extra:true,canAnswer:false,cloudId:'another'})){
    const initial=controls[k];controls[k]=v;
    await assert.rejects(source.answer(request,'approve'));
    controls[k]=initial;
  }
  await assert.rejects(source.answer(request,'any'));
  await assert.rejects(source.answer({...request,fingerprint:digest('changed')},'approve'));
  assert.equal(posts().length,0);
});
test('the protected controller never calls a customer app from public or unauthenticated settings',async()=>{
  let sent=0;
  for(const change of [{POC_APPROVAL_KEY:'short'},{POC_APPROVAL_KEY:env.POC_STATE_SIGNING_KEY},
    {POC_APPROVAL_ORIGIN:'https://example.invalid/path'},{POC_APPROVAL_ORIGIN:'http://example.invalid'}]){
    const io=new Live(settings,{...env,...change},async()=>{sent++;});
    await assert.rejects(io.requestCustomerDecision({issueKey:key,phase:'release'}));
  }
  const io=new Live({...settings,privateCode:false},env,async()=>{sent++;});
  await assert.rejects(io.requestCustomerDecision({issueKey:key,phase:'development'}));
  assert.equal(sent,0);
});
test('the private approval reader rejects hidden release links and altered signed envelopes',async()=>{
  for(const change of ['hidden','envelope','title','media']) {
    const {source,item,request,posts}=await sample('release');
    if (change==='hidden') item.fields.customfield_10065.content[1].content[0].marks=[{type:'link',attrs:{href:'https://example.invalid/private'}}];
    if (change==='media') item.fields.attachment=[{id:'35',filename:'internal.mjs',size:32}];
    if (change==='envelope') item.props.get('poc.candidate').signature='b'.repeat(64);
    if (change==='title') item.fields.summary='https://example.invalid/pull/12';
    await assert.rejects(source.answer(request,'approve'),undefined,change);
    assert.equal(posts().length,0);
  }
});

test('a delayed JSM approval retries reads only, never resubmits the workflow transition',async()=>{
  const waits=[];
  const {actions,calls}=await sample('development',{lag:true,releaseOnWait:2,waits});
  assert.equal(waits.length,2);
  assert.equal(actions.length,1);
  assert.equal(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/transitions')).length,2);
  const stalled=[];
  await assert.rejects(sample('release',{lag:true,waits:stalled}),/APP_NATIVE_REQUIRED/);
  assert.equal(stalled.length,3);
});

test('controller distinguishes a partial delivery from malformed receipts without resending',async()=>{
  const {io,request}=await sample('development');
  for (const [body,code] of [[{sent:1},/APP_PARTIAL_DELIVERY/],[{sent:0},/APP_CONFIRMATION_REQUIRED/],
      [{sent:'2'},/APP_CONFIRMATION_REQUIRED/],[{success:true},/APP_CONFIRMATION_REQUIRED/],[null,/APP_CONFIRMATION_REQUIRED/]]) {
    let sent=0;
    io.fetcher=async()=>{sent++;return body?Response.json(body,{status:202}):new Response(null,{status:202});};
    await assert.rejects(io.requestCustomerDecision(request),code);
    assert.equal(sent,1);
  }
});
