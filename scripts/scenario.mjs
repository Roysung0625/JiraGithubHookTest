import assert from 'node:assert/strict';
import { approvalLoopback } from '../test/scenario/approval-loopback.mjs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Controller } from '../lib/controller.mjs';
import { Live } from '../lib/live.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { plain, paragraph, adfText } from '../lib/report.mjs';
import { sandboxGit } from '../test/scenario/git.mjs';
import { GitHubFixture } from '../test/scenario/github.mjs';
import { wholeTreeGit, FullTreeGithub } from '../test/scenario/whole-tree.mjs';
import { JiraFixture } from '../test/scenario/jira.mjs';

const observed = JSON.parse(readFileSync(new URL('../evidence/service-checks.json',import.meta.url))).jira.controller;
const options = { repository:'example/JiraGithubHookTest', jiraOrigin:'https://demo' + '.atlassian.net', project:'POC',
  secretEnvironmentVerified:true, slackTargetVerified:true, protectionsVerified:true, nativeApprovalsVerified:true,
  mappingVerified:true, appId:17, installationId:42, ...observed };
const env = {
  GITHUB_REPOSITORY:options.repository, GITHUB_REF:'refs/heads/main', GITHUB_WORKFLOW_REF:options.repository + '/.github/workflows/control.yml@refs/heads/main',
  GITHUB_RUN_ID:'513', GITHUB_TOKEN:'test', POC_REPOSITORY:options.repository, POC_SLACK_CHANNEL:'CTESTONLY',
  JIRA_BASE_URL:options.jiraOrigin, JIRA_EMAIL:'fixture', JIRA_API_TOKEN:'fixture',
  JIRA_WEBHOOK_URL:'https://api-private.atlassian.com/automation/webhooks/jira/a/cloud-id/test-id', JIRA_WEBHOOK_SECRET:'fixture-only',
  POC_SETUP_JSON:JSON.stringify(options), POC_LIVE_ENABLED:'true', POC_DISPATCH_ACTORS_JSON:'["agent"]', POC_REVIEWERS_JSON:'["reviewer"]',
  POC_CUSTOMER_APPROVERS_JSON:'["customer"]', POC_PLAN_APPROVERS_JSON:'["planner"]', POC_STATE_SIGNING_KEY:'offline-fixture'.repeat(3),
  POC_APP_PRIVATE_KEY:generateKeyPairSync('rsa', {modulusLength:2048}).privateKey
};
const config = name => JSON.parse(readFileSync(new URL('../config/' + name + '.json', import.meta.url)));
const full=process.argv.includes('--whole-tree');
const withCards=full || process.argv.includes('--cards');
if (withCards) Object.assign(env,{
  POC_PRIVATE_CODE:'true',
  POC_SETUP_JSON:JSON.stringify({...options,privateCode:true,customerGithubLogin:'demo-customer',customerPortalOnlyVerified:true}),
  POC_APPROVAL_ORIGIN:'https://example.invalid',POC_APPROVAL_KEY:randomBytes(32).toString('hex')
});
const p = runtimePolicy(config('policy'),config('jira-mapping.example'),env);
let now = withCards ? Date.now()-3600_000 : Date.parse('2026-12-15T09:00:00Z');
const time = () => (now += 1000);
const git = full?wholeTreeGit(p):sandboxGit(p);
const gh = full?new FullTreeGithub(p,git):new GitHubFixture(p,git), jira = new JiraFixture(p,time);
const cards=withCards?await approvalLoopback(p,env,jira,time):null;
const reports=issue=>issue.comments.filter(x=>plain(x.body).includes('[poc:pr:'));
const decide=(key,phase,decision,provider)=>cards?cards.decide(key,phase,decision,provider):jira.decide(key,phase,decision+'d');
const calls = { jira:0, github:0, slack:0 };
const failures = [];
const io = new Live(p,env, async (url, opts) => {
  try {
    assert.equal(opts.redirect,'error');
    if(cards && url===env.POC_APPROVAL_ORIGIN+'/approvals/start')return await cards.post('/approvals/start',opts);
    const body = opts.body && JSON.parse(opts.body);
    if (url.origin === p.jiraOrigin) { calls.jira++; return cards?cards.receive(url,opts.method,body):jira.request(url,opts.method,body); }
    if (url.hostname === 'api.github.com') { calls.github++; return gh.request(url,opts.method,body); }
    if (url.hostname === 'api-private.atlassian.com') { calls.slack++; return jira.callback(body,opts); }
    throw Error('Unexpected origin in offline scenario');
  } catch (err) { failures.push(err); throw err; }
});
io.git = git.ops;
io.wait = async () => {};
const c = new Controller(io,p,time);
const send = (action, key, phase) => {
  const rule = jira.rules.find(r=>r.components.some(n=>n.value?.url?.endsWith('/dispatches') &&
    JSON.parse(n.value.customBody).client_payload.action === action && JSON.parse(n.value.customBody).client_payload.phase === phase));
  assert.ok(rule, action);
  const raw = rule.components.find(n => n.value?.url?.endsWith('/dispatches')).value.customBody;
  const msg = JSON.parse(raw.replace('{{issue.key}}',key));
  return c.handle('repository_dispatch',{action:msg.event_type,client_payload:msg.client_payload,sender:{login:'agent'},repository:gh.repo});
};
const requests = [
  ['POC-101','A','접수 번호 표시','접수 완료 문구에 요청 번호가 표시됩니다.'],
  ['POC-102','B','우선순위 표기 통일','양쪽 공백을 제거하고 소문자로 통일합니다.'],
  ['POC-103','C','예상 처리 영업일 표시','0과 양의 정수만 영업일로 표시하며 음수와 소수는 거부합니다.']
];
const releaseBase = git.ref('release');
let approvedDraft, testedDraft, sameDraftAfterCI=false, blockedWhileTesting=false, blockedOnDecline=false;
try {
  await io.preflight();
  for (const [index,[key,letter,title,criteria]] of requests.entries()) {
    const issue = jira.intake(key,title,criteria);
    assert.equal((await c.ticket(key)).scope.acceptance,criteria);
    await send('intake',key); await send('intake',key);
    issue.fields.status.id = '10027';
    issue.plans.push({ id:'1', public:false, created:{epochMillis:time()}, author:{accountId:'planner'},
      body:'내부 개발 계획 초안\n예시 기능과 경계값을 검증합니다.' });
    await send('bind-approval',key,'plan');
    assert.equal(issue.fields.status.id,observed.statuses.planReview);
    issue.plans.push({ id:'100010', public:true, created:{epochMillis:time()}, author:{accountId:'planner'},
      body:'고객 개발계획\n제목 ' + title + '\n개요 ' + criteria + '\n영향 접수 내역과 안내 문구에 적용합니다.\n일정 다음 점검 주간에 개발합니다.' });
    await assert.rejects(send('prepare',key), /NATIVE_APPROVAL/);
    assert.equal(git.ref('feature/' + key),null);
    jira.decide(key,'plan');
    await send('prepare', key); await send('prepare', key);
    assert.equal(issue.fields.status.id,'10029');
    assert.equal(git.ref('feature/' + key),git.ref('develop'));
    if (!index) {
      await decide(key,'development','decline','teams');
      assert.equal((await c.ticket(key)).developmentApproval.decision,'declined');
      await assert.rejects(c.developmentGate(await c.ticket(key)), /NATIVE_APPROVAL/);
      issue.fields.status.id = '10027';
      issue.plans.push({ id:'2', public:false,created:{epochMillis:time()},author:{accountId:'planner'},
        body:'내부 개발 계획 초안 · 재검토\n메시지에 같은 요청 번호가 중복 표시되지 않게 검증합니다.' });
      await send('bind-approval',key,'plan');
      await assert.rejects(send('prepare',key), /NATIVE_APPROVAL/);
      issue.plans.push({ id:'100011', public:true, created:{epochMillis:time()}, author:{accountId:'planner'},
        body:'고객 개발계획\n제목 접수 번호 표시 수정\n개요 ' + criteria + ' 요청 번호는 한 번만 표시합니다.\n영향 접수 완료 안내에 적용합니다.\n일정 다음 점검 주간에 개발합니다.' });
      jira.decide(key,'plan');
      await send('prepare', key);
      blockedOnDecline = true;
    }
    await decide(key,'development','approve',index===1?'teams':'slack');
    issue.fields.status.id = '10030';
    const branch = 'feature/' + key;
    const diff = git.develop(branch,letter);
    const pr = gh.newPR(index + 1,branch,'develop',{...diff,letter},title);
    if (!index) gh.running(pr); else gh.ci(pr);
    assert.equal((await c.handle('workflow_run',gh.signal(pr,false))).status,'awaiting_review');
    assert.equal(issue.fields.status.id, '10032');
    assert.equal(reports(issue).length,0);
    gh.reviews.set(pr.number,[{id:pr.number,user:{login:'reviewer'},state:'APPROVED',commit_id:pr.head.sha,submitted_at:new Date(time()).toISOString()}]);
    await c.handle('workflow_run', gh.signal(pr,true));
    assert.equal(reports(issue).length,1);
    if (!index) approvedDraft = plain(reports(issue)[0].body);
    reports(issue)[0].body.content.push(paragraph('담당자 수동 기록 · 합성 인수 조건 재확인'));
    const integrate = () => c.handle('workflow_dispatch',{inputs:{action:'merge-develop',pr:String(pr.number)},sender:{login:'agent'},repository:gh.repo});
    if (!index) {
      const draftId=reports(issue)[0].id;
      await assert.rejects(integrate(),/EXACT_CANDIDATE/);
      assert.equal(gh.merges,0);
      assert.equal(git.ref('develop'),diff.base);
      blockedWhileTesting=true;
      gh.ci(pr);
      assert.equal((await c.handle('workflow_run',gh.signal(pr,'ci'))).status,'draft_updated');
      testedDraft=plain(reports(issue)[0].body);
      sameDraftAfterCI=reports(issue).length===1 && reports(issue)[0].id===draftId;
      assert.ok(sameDraftAfterCI);
      assert.match(testedDraft,/전체 시험 통과/);
      assert.match(testedDraft,/담당자 수동 기록/);
    }
    await integrate(); await integrate();
    assert.equal(issue.fields.status.id,'10033');
    assert.equal(reports(issue).length,1);
  }
  const selected = ['POC-101','POC-103'], key = 'POC-104';
  const release = jira.intake(key,'선택 릴리스',selected);
  release.fields.status.id = '10025';
  const releaseOverview='고객 반영계획\n제목 접수 안내 개선\n개요 접수 번호와 예상 처리 영업일을 함께 안내합니다.\n영향 접수 완료 화면이 바뀝니다.\n일정 정기 점검 시간에 적용합니다.\n복구 ';
  if(cards)release.fields.customfield_10065=adfText(releaseOverview+'문제가 생기면 이전 화면으로 되돌립니다.');
  await send('build-rc',key);
  const plan = await io.record(key,'candidate');
  assert.ok(plan.planEvidence);
  assert.equal(release.fields.status.id, '10027');
  await send('bind-approval',key,'release');
  assert.equal(release.fields.status.id, '10026');
  await assert.rejects(send('publish-release',key), /NATIVE_APPROVAL/);
  assert.equal(git.ref('release'),releaseBase);
  const initial = await io.record(key,'release-pending-context');
  await send('bind-approval',key,'release');
  assert.deepEqual(await io.record(key,'release-pending-context'),initial);
  await decide(key,'release','decline','slack');
  assert.equal(release.fields.status.id,'10022');
  await assert.rejects(send('publish-release',key), /NATIVE_APPROVAL/);
  assert.equal(git.ref('release'),releaseBase);
  assert.equal(jira.slack.some(msg=>msg.step===10),false);
  release.fields.status.id='10027';
  if(cards)release.fields.customfield_10065=adfText(releaseOverview+'반려 후 보완 · 담당자가 이전 화면으로 되돌린 뒤 접수 내역을 확인합니다.');
  else release.fields.customfield_10065.content.push(paragraph('반려 후 보완 · 복구 PR의 시험 결과와 담당자를 확인합니다.'));
  await send('bind-approval',key,'release');
  const revised = await io.record(key,'release-pending-context');
  const approvalPlan=plain(release.comments.find(x=>plain(x.body).includes('[poc:release:')).body);
  assert.notEqual(initial.binding,revised.binding);
  assert.equal(release.fields.status.id,'10026');
  await assert.rejects(send('publish-release',key), /NATIVE_APPROVAL/);
  assert.equal(git.ref('release'),releaseBase);
  await decide(key,'release','approve','teams');
  await send('publish-release',key); await send('publish-release',key);
  assert.ok(gh.statuses.some(s=>s.context==='jira/release-approved' && s.state==='success' && s.sha===plan.sha));
  const releaseHead = git.ref('release');
  const done = [...jira.issues.values()].filter(i=>i.fields.status.id === '10007').map(i=>i.key);
  assert.deepEqual(done,[...selected,key]); assert.equal(releaseHead,plan.sha);
  const developFiles = git.check(git.ref('develop')), releaseFiles = git.check(releaseHead);
  assert.equal(jira.issues.get('POC-102').fields.status.id,'10033');
  const result = {
    ...(cards?{mode:'LOCAL_GIT_LOOPBACK_SIMULATED_PROVIDERS',externalRequests:0,cards:cards.proof()}:
      {mode:'LOCAL_GIT_SIMULATED_SERVICES',networkRequests:0}), selected, done, unselectedStatus:'릴리스 대기',
    developFiles, releaseFiles, releaseBase, candidate:plan.sha, releaseHead,
    selectedCommitCount:Number(git.repo('rev-list','--count',releaseBase+'..'+releaseHead)),
    controllerTransitions:observed.transitions, additionalStatuses:observed.statuses,
    blockedOnReleaseDecline:true, releaseDecisions:release.approvals.length,
    reboundAfterRevision:initial.binding!==revised.binding,
    blockedBeforeApproval:true, blockedOnDecline, duplicateMergeCount:gh.merges - 3 + git.writes() - 1,
    serviceCalls:calls, slack:jira.slack, approvedDraft, testedDraft, sameDraftAfterCI, blockedWhileTesting, approvalPlan,
    finalReport:plain(reports(jira.issues.get('POC-101'))[0].body),
    stages:['문의 양식','Jira 접수와 Slack','내부 계획 승인','개발 브랜치와 Slack','고객 반려와 재승인',
      '개발 상태 변경','PR 생성과 검토','승인 초안과 선택 후보 검증','최종 반려 후 보완과 재승인','release 반영과 완료 및 Slack']
      .map((name,i)=>({ step:i+1, name, result:'PASS' }))
  };
  await io.closeApp();
  assert.deepEqual(failures, []);
  if (full) result.fullTree=git.evidence();
  console.log(JSON.stringify(result,null,2));
} catch (error) {
  throw failures.at(-1) ?? error;
 } finally { git.close(); await cards?.close(); }
