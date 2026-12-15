import { appendFileSync } from 'node:fs';
import { verifyCardScenario } from '../scripts/evidence.mjs';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
test('the ten-step private simulation uses both signed personal channels and release contains A and C only',{timeout:180000},()=>{
  const result=JSON.parse(execFileSync(process.execPath,['scripts/scenario.mjs','--cards'],{encoding:'utf8',timeout:175000}));
  verifyCardScenario(result);
  assert.equal(result.mode,'LOCAL_GIT_LOOPBACK_SIMULATED_PROVIDERS');
  assert.equal(result.externalRequests,0);
  assert.equal(result.stages.length,10);
  assert.deepEqual(result.developFiles,['A.mjs','B.mjs','C.mjs']);
  assert.deepEqual(result.releaseFiles,['A.mjs','C.mjs']);
  assert.equal(result.duplicateMergeCount,0);
  assert.equal(result.candidate,result.releaseHead);
  assert.equal(result.blockedBeforeApproval,true);
  assert.equal(result.blockedOnReleaseDecline,true);
  assert.equal(result.blockedOnDecline,true);
  assert.equal(result.sameDraftAfterCI,true);
  assert.match(result.approvedDraft,/완료보고 초안/);
  assert.match(result.approvedDraft,/통합 대기/);
  assert.deepEqual(result.slack.map(a=>a.step),[2,4,2,4,2,4,10]);
  assert.deepEqual(result.cards.decisions.map(a=>[a.phase,a.provider,a.decision]),[
    ['development','teams','decline'],['development','slack','approve'],
    ['development','teams','approve'],['development','slack','approve'],
    ['release','slack','decline'],['release','teams','approve']
  ]);
  assert.equal(result.cards.sent,12);
  assert.equal(result.cards.edited,12);
  assert.equal(result.cards.ignoredSecondResponses,6);
  assert.equal(result.cards.jiraDecisions,6);
  assert.deepEqual(result.cards.health,{ready:true,pending:0,review:0,deliveryWarnings:0});
  assert.equal(result.cards.privateFieldsExposed,0);
  assert.equal(result.cards.portalRemoteLinks,0);
  assert.equal(result.cards.actualInstallation,'NOT_RUN');
  assert.doesNotMatch(JSON.stringify(result.cards),/POC-|\.mjs|\/pull\/|authorization|token|[a-f0-9]{40}/i);
  if (process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,[
      '', '## 고객 개인 승인 카드 · 로컬 HTTP 모의 시험', '',
      '두 단계에서 모의 결정 6건을 기록하고 다른 채널의 두 번째 응답 6건을 무시했습니다.',
      '카드 발송 12건, 갱신 12건, 중복 통합 0건입니다. 실제 계정 연결과 승인은 미실행입니다.', ''
    ].join('\n'));
    console.log('Signed Slack and Teams loopback scenario verified in isolation');
  }
});
