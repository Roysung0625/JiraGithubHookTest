import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GitHub } from '../lib/github.mjs';
import { Jira } from '../lib/jira.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { dispatch } from '../lib/events.mjs';
import { adfText, plain } from '../lib/report.mjs';
import { customerOverview, portalRelease } from '../lib/customer-overview.mjs';
import { P, sha } from './fixture.mjs';

const site = 'https://test-team' + '.atlassian.net';
const repository = 'demo/JiraGithubHookTest';
const mapping = JSON.parse(readFileSync('config/jira-mapping.example.json'));
const candidate = { version:'1.2.0', selected:['POC-20','POC-30'], sha:sha('a'), base:sha('b') };
const lines = ['제목 배송 조회 개선','개요 배송 준비 단계도 조회할 수 있습니다.','영향 주문 내역 이용자에게 적용됩니다.','일정 다음 점검 시간에 반영합니다.'];
const plan = ['고객 개발계획', ...lines].join('\n');
const ticket = (text=plan) => ({ key:'POC-1', customerPlan:{author:'planner',text},
  scope:{request:'DO_NOT_COPY',plan:{text:'gh-private'},form:{kind:'improvement',values:{summary:'private.mjs'}}} });
const published = () => ({scope:{form:{kind:'release',values:{...portalRelease(candidate), recoveryPlan: [
  '고객 반영계획',...lines, '복구 오류가 발생하면 이전 화면으로 복원합니다.'].join('\n')}}}});
const config = {planApprovers:['planner']};

test('only the planning officer’s four public business fields enter the customer view',()=>{
  const v = customerOverview(ticket(),'development',config);
  assert.deepEqual(Object.keys(v),['title','summary','impact','schedule']);
  assert.equal(v.title,'배송 조회 개선');
  assert.doesNotMatch(JSON.stringify(v), /DO_NOT_COPY|private|POC-1|planner/);
  assert.throws(()=>customerOverview(ticket(),'plan',config));
  assert.throws(()=>customerOverview(ticket(),'development',{planApprovers:['other']}));
  assert.throws(()=>customerOverview(ticket(plan+'\n기타 안녕하세요'),'development',config));
  assert.throws(()=>customerOverview(ticket(plan.replace('개요 ','제목 ')),'development',config));
  assert.throws(()=>customerOverview(ticket(plan.replace('영향 ', '영향 '+ '나'.repeat(300))),'development',config));
});
test('customer plans reject links, filenames, metadata, embedded code and hidden text before dispatch',()=>{
  for(const part of ['https://example.invalid/pull/2','lib/code.mjs','commit 13bdf09','GitHub','PR #10','풀 리퀘스트 34',
    '커밋 번호','브랜치 이름','코드 상세','1'.repeat(40),'a'.repeat(40),'@담당자','<가>','[메시지]','*메시지*',
    '문구\u202e','복사\u200b','고객\n추가','POC-23','select * from orders','x = 5','개요: https','가.다.라']) {
    assert.throws(()=>customerOverview(ticket(plan.replace('배송 조회',part)),'development',config),/OVERVIEW/,part);
  }
});
test('release overview includes the verified count and rollback with no technical input',()=>{
  const t = published();
  const v = customerOverview(t,'release',config,candidate);
  assert.match(v.summary,/2건/);
  assert.match(v.summary,/시험 통과/);
  assert.match(v.impact,/이전 화면/);
  assert.doesNotMatch(JSON.stringify(v),/POC-|github|aaaaaa|bbbbbb/i);
  for(const k of ['tests','report','candidateSha','baseSha','recoveryPlan']) {
    const changed = structuredClone(t);
    changed.scope.form.values[k]+=' http://example.invalid/pull/11';
    assert.throws(()=>customerOverview(changed,'release',config,candidate),/OVERVIEW/);
  }
});
test('Jira portal fields contain status labels only and private code links are agent-only',async()=>{
  const fields={customfield_10059:candidate.version,customfield_10060:adfText(JSON.stringify(candidate.selected)),
    customfield_10061:'PENDING',customfield_10062:'PENDING',customfield_10063:adfText('PENDING'),customfield_10064:adfText('PENDING')};
  const p = {...P,jiraOrigin:site,privateCode:true,jiraMapping:{...mapping,enabled:true,verified:true}};
  const writes=[];
  const jira = new Jira(p,'agent','test',async(url, options)=>{
    assert.doesNotMatch(url.pathname,/remotelink/);
    if (options.method==='PUT') {
      const data=JSON.parse(options.body); writes.push(data);
      Object.assign(fields,data.fields);
    }
    return Response.json({fields});
  });
  const internal = {report:'https://example.invalid/pull/11',tests:'lib/code.mjs'};
  await jira.writeReleasePlan('POC-9',candidate,internal);
  await jira.assertReleaseFields('POC-9',candidate,internal);
  assert.equal(writes.length,1);
  assert.doesNotMatch(JSON.stringify(writes), /example.invalid|lib\/|a{40}|b{40}|POC-|pull/);
  assert.equal(plain(fields.customfield_10063),portalRelease(candidate).report);
  let note;
  jira.upsertReport=async(key,report)=>{note=report;};
  await jira.link('POC-9','pr','pull/11');
  assert.match(note.planText,/pull\/11/);
  p.privateCode=false;
  await jira.link('POC-9','candidate','pull/12');
  assert.match(note.planText,/pull\/12/);
});

test('non-public mode checks actual visibility and customer permission before branch protection',async()=>{
  const policy={...P,repository,privateCode:true,customerPortalOnlyVerified:true,ownerType:'Organization',customerGithubLogin:'client'};
  const event={repository:{full_name:repository,private:true},inputs:{action:'preflight'},sender:{login:'actor'}};
  assert.equal(dispatch('workflow_dispatch',event,{...policy,dispatchActors:['actor']}).action,'preflight');
  event.repository.private=false;
  assert.throws(()=>dispatch('workflow_dispatch',event,policy),/REPOSITORY_MISMATCH/);
  for(const [visible,permission,expected] of [[true,'none',/PRIVATE_CODE/],[false,'read',/CUSTOMER_CODE_ACCESS/],
    [false,null,/CUSTOMER_CODE_ACCESS/],[false,'none',/PROTECTION_REQUIRED/]]) {
    const gh=new GitHub(policy,'test',async url=>{
      if(url.pathname.endsWith('/collaborators/client/permission')) return Response.json({permission,user:{login:'client'}});
      if(url.pathname.endsWith('/protection')) return Response.json({});
      return Response.json({full_name:repository,owner:{type:'Organization'},private:!visible,visibility:visible?'public':'private',default_branch:'main',allow_squash_merge:true});
    });
    await assert.rejects(gh.preflight(),expected);
  }
});
test('private connector config requires a portal-only and access-reviewed customer',()=>{
  const settings={repository,jiraOrigin:site,project:'POC',appId:1,installationId:2,ownerType:'User',
    mappingVerified:true,slackTargetVerified:true,protectionsVerified:true,nativeApprovalsVerified:true,
    secretEnvironmentVerified:true,statuses:{planReview:'20001',branchReady:'20002'},planApproverField:'customfield_20005',
    transitions:Object.fromEntries(Object.keys(mapping.transitions).map((k,i)=>[k,String(i+1)])),
    privateCode:true,customerPortalOnlyVerified:true,customerGithubLogin:'client'};
  const env={POC_REPOSITORY:repository,JIRA_BASE_URL:site,POC_LIVE_ENABLED:'true',POC_PRIVATE_CODE:'true',
    POC_CUSTOMER_APPROVERS_JSON:'["customer"]',POC_PLAN_APPROVERS_JSON:'["planner"]'};
  const get = (change={},variables={})=>runtimePolicy(P,mapping,{...env,POC_SETUP_JSON:JSON.stringify({...settings,...change}),...variables});
  assert.equal(get().privateCode,true);
  assert.equal(get({customerGithubLogin:undefined,customerHasNoGithubAccount:true}).privateCode,true);
  for(const override of [{customerPortalOnlyVerified:false},{customerGithubLogin:'../x'},{customerGithubLogin:undefined},
    {customerHasNoGithubAccount:true},{privateCode:false},{protectionsVerified:false}]) assert.throws(()=>get(override));
  assert.throws(()=>get({}, {POC_PRIVATE_CODE:''}));
  assert.throws(()=>get({privateCode:false},{POC_PRIVATE_CODE:'',POC_APPROVAL_ORIGIN:'https://example.invalid'}));
});

test('local deadline is explicit and readable across midnight on both platforms',async()=>{
  const {slackCard}=await import('../miniapp/slack.mjs');
  const {teamsCard}=await import('../miniapp/teams.mjs');
  const {exampleCards}=await import('../miniapp/preview.mjs');
  const view={...customerOverview(ticket(),'development',config),phase:'development',status:'approved',expiresAt:'2026-12-31T15:01:35.098Z'};
  for(const card of [teamsCard(view),slackCard(view)]) {
    assert.match(JSON.stringify(card),/2027-01-01 00:01:35 \(한국·일본 시간\)/);
    assert.doesNotMatch(JSON.stringify(card),/35.098Z/);
  }
  for(const card of Object.values(exampleCards('release')))assert.match(JSON.stringify(card),/2026-12-19 09:00:00/);
  assert.throws(()=>teamsCard({...view,expiresAt:'bad'}));
});
