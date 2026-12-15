import assert from 'node:assert/strict';

export function summarizeTap(tap) {
  const counts = {};
  for (const key of ['tests','pass','fail','cancelled','skipped','todo']) {
    const matches = [...tap.matchAll(new RegExp('^# ' + key + ' (\\d+)\\r?$','gm'))];
    assert.equal(matches.length,1,'TAP_COUNT_MISSING_OR_DUPLICATE');
    counts[key] = Number(matches[0][1]);
  }
  assert.ok(counts.tests > 0 && counts.pass === counts.tests &&
    !(counts.fail || counts.cancelled || counts.skipped || counts.todo),'TAP_INCOMPLETE');
  return counts;
}

export function verifyScenario(d) {
  assert.equal(d.mode,'LOCAL_GIT_SIMULATED_SERVICES');
  assert.equal(d.networkRequests,0);
  assert.deepEqual(d.selected,['POC-101','POC-103']);
  assert.deepEqual(d.done,[...d.selected,'POC-104']);
  assert.equal(d.unselectedStatus,'릴리스 대기');
  assert.deepEqual(d.developFiles,['A.mjs','B.mjs','C.mjs']);
  assert.deepEqual(d.releaseFiles,['A.mjs','C.mjs']);
  assert.match(d.releaseBase,/^[0-9a-f]{40}$/);
  assert.match(d.candidate,/^[0-9a-f]{40}$/);
  assert.equal(d.releaseHead,d.candidate);
  assert.notEqual(d.releaseBase,d.candidate);
  assert.equal(d.selectedCommitCount,2);
  assert.equal(d.blockedBeforeApproval,true);
  assert.equal(d.blockedOnDecline,true);
  assert.equal(d.blockedWhileTesting,true);
  assert.equal(d.sameDraftAfterCI,true);
  assert.match(d.approvedDraft,/시험 증거 미확인.*진행 중/);
  assert.doesNotMatch(d.approvedDraft,/전체 시험 통과/);
  assert.match(d.testedDraft,/전체 시험 통과/);
  assert.match(d.testedDraft,/담당자 수동 기록/);
  assert.match(d.testedDraft,/develop 통합 대기/);
  assert.equal(d.blockedOnReleaseDecline,true);
  assert.equal(d.releaseDecisions,2);
  assert.equal(d.reboundAfterRevision,true);
  assert.equal(d.duplicateMergeCount,0);
  assert.deepEqual(d.slack.map(a=>a.step),[2,4,2,4,2,4,10]);
  assert.match(d.approvedDraft,/PR 승인 완료 \/ 통합 대기/);
  assert.match(d.approvalPlan,/전체 시험 통과/);
  assert.ok(d.selected.every(k=>d.approvalPlan.includes(k)));
  assert.doesNotMatch(d.approvalPlan,/POC-102/);
  assert.match(d.finalReport,/담당자 수동 기록/);
  assert.match(d.finalReport,/release 0\.1\.0 integrated/);
  assert.equal(d.stages.length,10);
  assert.ok(d.stages.every(({step,result},i)=>step===i+1 && result==='PASS'));
}

export function scenarioSummary(d) {
  verifyScenario(d);
  const block = text => text.split(/\r?\n/).map(line=>('    '+line).trimEnd());
  return [
    '## Jira와 GitHub 연동 합성 시험', '',
    '가상 역할로 승인·반려를 시험했습니다. 실제 고객 승인, Jira 기록, Slack 발송은 이 실행에 포함되지 않습니다.',
    '로컬 Git에서 10단계를 통과했습니다. 개발계획과 릴리스가 각각 반려됐을 때 진행을 차단했습니다. 보완한 복구 계획에 새 승인을 받은 뒤 반영했습니다.', '',
    '| 구분 | 결과 |', '| --- | --- |',
    `| develop | ${d.developFiles.join(', ')} |`,
    `| release | ${d.releaseFiles.join(', ')} |`,
    `| B 제외 후 상태 | ${d.unselectedStatus} |`,
    `| 선택 후보와 release의 동일 SHA | ${d.releaseHead} |`,
    `| 모의 Slack 알림 | 접수 3건 · 브랜치 3건 · 최종 1건 |`,
    '', '### PR 승인 직후의 내부 완료보고 예시', '',
    ...block(d.approvedDraft), '', '### 시험 직후 같은 초안의 갱신 결과', '',
    ...block(d.testedDraft), '', '### A와 C만 포함한 릴리스 승인안 예시', '',
    ...block(d.approvalPlan), ''
  ].join('\n');
}


export function verifyCardEvidence(data,cards) {
  assert.equal(data.mode,'LOCAL_GIT_LOOPBACK_SIMULATED_PROVIDERS');
  assert.equal(data.externalRequests,0);
  assert.equal(cards.sent,12);
  assert.equal(cards.edited,12);
  assert.equal(cards.jiraDecisions,6);
  assert.equal(cards.ignoredSecondResponses,6);
  assert.equal(cards.privateFieldsExposed,0);
  assert.equal(cards.portalRemoteLinks,0);
  assert.equal(cards.actualInstallation,'NOT_RUN');
  assert.deepEqual(cards.health,{ready:true,pending:0,review:0,deliveryWarnings:0});
  assert.deepEqual(cards.decisions.map(v=>[v.phase,v.provider,v.decision]),[
    ['development','teams','decline'],['development','slack','approve'],
    ['development','teams','approve'],['development','slack','approve'],
    ['release','slack','decline'],['release','teams','approve']
  ]);
  assert.ok(cards.localCalls>=18);
  assert.deepEqual(data.releaseFiles,['A.mjs','C.mjs']);
  assert.deepEqual(data.developFiles,['A.mjs','B.mjs','C.mjs']);
  assert.equal(data.candidate,data.releaseHead);
  assert.equal(data.duplicateMergeCount,0);
}

export function verifyCardScenario(data) {
  verifyCardEvidence(data,data.cards);
  assert.ok(data.blockedOnDecline && data.blockedOnReleaseDecline && data.blockedBeforeApproval);
  assert.equal(data.stages.length,10);
  assert.ok(data.stages.every(({step,result},i)=>step===i+1 && result==='PASS'));
  assert.deepEqual(data.slack.map(a=>a.step),[2,4,2,4,2,4,10]);
}
