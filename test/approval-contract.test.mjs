import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller } from '../lib/controller.mjs';
import { GitHub } from '../lib/github.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { Fake, NOW, P, sha, approve } from './fixture.mjs';
import { plain } from '../lib/report.mjs';
import { readFileSync } from 'node:fs';
const mapping = JSON.parse(readFileSync('config/jira-mapping.example.json'));
const repo = 'sample/JiraGithubHookTest', site = 'https://sample' + '.atlassian.net';
const init = () => { const io = new Fake(); return { io, c:new Controller(io,P,()=>NOW) }; };

test('public organization is permitted only for the configured owner and never for a different or private target', async () => {
  const input = { repository:repo, jiraOrigin:site, project:'POC', ownerType:'Organization', secretEnvironmentVerified:true,
    slackTargetVerified:true, protectionsVerified:false, nativeApprovalsVerified:false, mappingVerified:true,appId:13,installationId:24 };
  const p = runtimePolicy(P,mapping,{POC_REPOSITORY:repo,JIRA_BASE_URL:site,POC_LIVE_ENABLED:'true',POC_SETUP_JSON:JSON.stringify(input)});
  assert.equal(p.ownerType,'Organization');
  for (const [type,isPrivate] of [['User',false],['Organization',true],['Organization',false]]) {
    const gh = new GitHub(p,'fixture',async url => {
      if (url.pathname.endsWith('protection')) return Response.json({});
      return Response.json({full_name:repo,owner:{type},private:isPrivate,default_branch:'main',allow_squash_merge:true});
    });
    await assert.rejects(gh.preflight(),type==='User'||isPrivate ? /PUBLIC_TEST_REPO/ : /PROTECTION_REQUIRED/);
  }
});

test('PR approval text states pending integration and lists each acceptance criterion and the approved scope', async () => {
  const { io,c } = init();
  const t = io.tickets.get('POC-1');
  t.scope.plan = {text:'작업 범위는 영업일 계산과 표기입니다.'};
  t.scope.acceptance = '양수는 영업일로 표시\n음수 입력은 거절';
  const {validateTicket} = await import('../lib/policy.mjs');
  t.planApproval = approve(validateTicket(t,P),'planner');
  t.developmentApproval = approve(validateTicket(t,P));
  await c.reviewed(1);
  const text = plain([...io.reports.values()][0]);
  assert.match(text, /PR 승인 완료 \/ 통합 대기/);
  assert.match(text, /작업 범위는 영업일 계산/);
  assert.match(text, /미확인.*양수/); assert.match(text, /미확인.*음수/);
  assert.match(text, /candidate-tests/);
});

test('integration cannot silently replace an older ticket PR or use a second PR for the same request', async () => {
  const { io,c } = init();
  await c.mergeDevelop(1);
  io.prs.set(2,{...io.prs.get(1),number:2,merged:false,state:'open',baseSha:sha('d')});
  await assert.rejects(c.mergeDevelop(2), /ONE_PR_PER_REQUEST/);
  assert.equal(io.merges,1);
  assert.equal((await io.record('POC-1','develop')).pr,1);
});

test('branch and develop results produce Jira links and recover them after a partial failure', async () => {
  const { io, c } = init();
  const refs = new Map();
  io.link = async (key,kind,value) => refs.set(key+'/'+kind,value);
  await c.prepare('POC-1'); await c.prepare('POC-1');
  await c.mergeDevelop(1);
  assert.equal(refs.get('POC-1/branch'), 'tree/feature/POC-1');
  assert.equal(refs.get('POC-1/pr'), 'pull/1');
  assert.equal(refs.get('POC-1/develop'), 'commit/'+sha('d'));
});

test('record a sanitized internal failure for an RC conflict or test failure without marking a release', async () => {
  for (const mode of ['conflict','tests']) {
    const { io,c } = init();
    await io.integrated('POC-1',sha('a'));
    const event = {repository:{full_name:P.repository,private:false},sender:{login:'operator'},inputs:{issueKey:'POC-4',action:'build-rc',version:'1.0.0',selected:'POC-1'}};
    const op = new Controller(io,{...P,dispatchActors:['operator']},()=>NOW);
    if (mode === 'conflict') io.cherryPick = async () => { throw Error('conflict: PRIVATE_VALUE'); };
    io.ensureReleasePR = async rc => {
      io.prs.set(3,{...await io.pr(1),number:3,baseSha:rc.base,base:'release',head:rc.sha,branch:rc.branch});
      return 3;
    };
    io.ensureCandidateTests = async () => { throw Error('RC_TESTS_FAILED'); };
    await assert.rejects(op.handle('workflow_dispatch',event));
    const report = plain([...io.reports.values()][0]);
    assert.match(report,/후보 검증 중단/);
    assert.doesNotMatch(report,/PRIVATE_VALUE/);
    assert.equal(io.sent.length,0); assert.equal(io.publishes,0);
  }
});

test('a hand-edited customer summary is preserved and requires a separately confirmed scope before release', async () => {
  const { io,c } = init();
  const rc = await io.readyRelease(c);
  io.tickets.get('POC-4').scope.recoveryPlan = '보완한 복구 계획';
  await assert.rejects(c.publishRelease('POC-4',2),/RELEASE_PLAN_CHANGED/);
  const refreshed = await c.confirmRelease('POC-4');
  assert.notEqual(refreshed.binding,rc.binding);
  await assert.rejects(c.publishRelease('POC-4',2),/STALE/);
  io.tickets.get('POC-4').releaseApproval = approve(refreshed.binding);
  await c.publishRelease('POC-4',2);
  assert.equal(io.publishes,1);
});

test('release denial and stale release test after intent creation cause no push or success status', async () => {
  for (const evidence of ['decision','test','selection']) {
    const { io,c } = init();
    await io.readyRelease(c);
    const save = io.save.bind(io);
    const calls = [];
    io.setApprovalStatus = async (...args) => calls.push(args);
    io.save = async (key,name,data) => {
      await save(key,name,data);
      if (name === 'release-intent') {
        if (evidence === 'decision') io.tickets.get(key).releaseApproval.decision = 'declined';
        if (evidence === 'test') io.testConclusion = 'failure';
        if (evidence === 'selection') { const rc = await io.record(key,'candidate'); rc.selected.reverse(); await save(key,'candidate',rc); }
      }
    };
    await assert.rejects(c.publishRelease('POC-4',2),/CANDIDATE|APPROVAL/);
    assert.equal(io.publishes,0); assert.deepEqual(calls,[]);
  }
});
