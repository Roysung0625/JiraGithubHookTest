import { appendFileSync } from 'node:fs';
import { scenarioSummary } from '../scripts/evidence.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('full synthetic chain invokes the real controller, local Git and offline service transports', { timeout: 180000 }, () => {
  const data = JSON.parse(execFileSync(process.execPath, ['scripts/scenario.mjs'], { encoding: 'utf8', timeout: 175000 }));
  assert.equal(data.mode, 'LOCAL_GIT_SIMULATED_SERVICES');
  assert.equal(data.networkRequests, 0);
  assert.deepEqual(data.selected, ['POC-101', 'POC-103']);
  assert.deepEqual(data.developFiles, ['A.mjs','B.mjs','C.mjs']);
  assert.deepEqual(data.releaseFiles, ['A.mjs','C.mjs']);
  assert.notEqual(data.releaseBase, data.releaseHead);
  assert.equal(data.releaseHead, data.candidate);
  assert.equal(data.selectedCommitCount, 2);
  assert.equal(data.blockedBeforeApproval, true);
  assert.equal(data.blockedOnDecline, true);
  assert.equal(data.blockedOnReleaseDecline, true);
  assert.equal(data.releaseDecisions, 2);
  assert.equal(data.reboundAfterRevision, true);
  assert.deepEqual(data.controllerTransitions, {
    planReview:'4',requestDevelopment:'91',reviewCandidate:'111',requestRelease:'91',
    improvementDone:'7',releaseDone:'3',codeReview:'121',releaseWaiting:'3'
  });
  assert.deepEqual(data.additionalStatuses,{planReview:'10061',branchReady:'10062'});
  assert.equal(data.duplicateMergeCount, 0);
  assert.deepEqual(data.done, ['POC-101','POC-103','POC-104']);
  assert.equal(data.unselectedStatus, '릴리스 대기');
  assert.match(data.approvedDraft, /완료보고 초안/);
  assert.match(data.approvedDraft, /develop 통합 대기/);
  assert.match(data.approvedDraft,/시험 증거 미확인.*진행 중/);
  assert.doesNotMatch(data.approvedDraft,/전체 시험 통과/);
  assert.match(data.testedDraft,/전체 시험 통과/);
  assert.match(data.testedDraft,/담당자 수동 기록/);
  assert.match(data.testedDraft,/develop 통합 대기/);
  assert.equal(data.sameDraftAfterCI,true);
  assert.equal(data.blockedWhileTesting,true);
  assert.match(data.approvalPlan,/반려 후 보완/);
  assert.match(data.finalReport, /release 0.1.0 integrated/);
  assert.match(data.finalReport, /담당자 수동 기록/);
  assert.match(data.approvalPlan, /전체 시험 통과/);
  assert.doesNotMatch(data.approvalPlan, /POC-102/);
  assert.deepEqual(data.slack.map(a => a.step), [2,4,2,4,2,4,10]);
  assert.equal(data.stages.length, 10);
  assert.ok(data.stages.every(step => step.result === 'PASS'));
  assert.ok(data.serviceCalls.jira > 100 && data.serviceCalls.github > 100);
  assert.equal(data.serviceCalls.slack, 7);
  const summary = scenarioSummary(data);
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary,'utf8');
    console.log('Synthetic approval draft and A+C evidence written to the Actions summary');
  }
});
