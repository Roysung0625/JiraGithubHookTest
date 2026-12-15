import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeTap, scenarioSummary, verifyScenario } from '../scripts/evidence.mjs';

const tap = '# tests 19\n# suites 0\n# pass 19\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1.3\n';
test('TAP evidence has explicit passing counts and never silently drops skipped, cancelled or absent results', () => {
  assert.deepEqual(summarizeTap(tap), {tests:19,pass:19,fail:0,cancelled:0,skipped:0,todo:0});
  for (const t of [tap.replace('tests 19','tests 20'), tap.replace('skipped 0','skipped 1'), tap.replace('cancelled 0',''), tap.replace('19','0'), tap.replace('todo 0','todo 1'), tap+tap]) {
    assert.throws(()=>summarizeTap(t), /TAP_/);
  }
});
test('CI and local demos exercise the real controller with service doubles', () => {
  assert.match(readFileSync('scripts/demo.mjs','utf8'), /scenario.mjs/);
  assert.match(readFileSync('scripts/verify.mjs','utf8'), /--test-reporter=tap/);
  assert.match(readFileSync('test/end-to-end.test.mjs','utf8'), /GITHUB_STEP_SUMMARY/);
  assert.match(readFileSync('.github/workflows/ci.yml','utf8'), /--test-reporter=tap/);
});
const example = {
  mode:'LOCAL_GIT_SIMULATED_SERVICES', networkRequests:0, selected:['POC-101','POC-103'],
  done:['POC-101','POC-103','POC-104'], unselectedStatus:'릴리스 대기',
  developFiles:['A.mjs','B.mjs','C.mjs'], releaseFiles:['A.mjs','C.mjs'], releaseBase:'a'.repeat(40),
  candidate:'b'.repeat(40),releaseHead:'b'.repeat(40),selectedCommitCount:2,blockedBeforeApproval:true,blockedOnDecline:true,duplicateMergeCount:0,
  blockedWhileTesting:true,sameDraftAfterCI:true,testedDraft:'전체 시험 통과 · 담당자 수동 기록 · develop 통합 대기',
  blockedOnReleaseDecline:true,releaseDecisions:2,reboundAfterRevision:true,
  slack:[2,4,2,4,2,4,10].map(step=>({step})),approvedDraft:'완료보고 초안 · PR 승인 완료 / 통합 대기 · 시험 증거 미확인 (진행 중)\n<text>\n```',
  approvalPlan:'전체 시험 통과 · POC-101 POC-103',finalReport:'담당자 수동 기록 · release 0.1.0 integrated',
  stages:Array.from({length:10},(_,i)=>({step:i+1,name:'업무',result:'PASS'}))
};
test('the Actions report labels simulated approvals and keeps the developer draft inside a safe code block', () => {
  const text = scenarioSummary(example);
  assert.match(text,/시험 직후/); assert.match(text,/합성 시험/); assert.match(text,/실제 고객 승인/);
  assert.match(text,/PR 승인 완료 \/ 통합 대기/);
  assert.match(text,/    <text>\n    ```/);
  assert.match(text,/A\.mjs, C\.mjs/);
});
test('evidence is rejected for a stale release SHA, included B, missing gate or absent delivery', () => {
  for (const patch of [{networkRequests:4},{candidate:'0'.repeat(40)},{releaseFiles:example.developFiles},{blockedBeforeApproval:false},
      {slack:[]},{testedDraft:'통합 완료'},{blockedWhileTesting:false},{sameDraftAfterCI:false},{blockedOnReleaseDecline:false},{releaseDecisions:1},{reboundAfterRevision:false},{stages:example.stages.slice(1)},{approvedDraft:'already integrated'},{duplicateMergeCount:1}]) {
    assert.throws(()=>verifyScenario({...example,...patch}));
  }
});
