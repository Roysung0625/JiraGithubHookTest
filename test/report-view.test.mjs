import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { renderEvidence } from '../scripts/render-report.mjs';
const read=f=>JSON.parse(readFileSync('evidence/'+f+'.json','utf8'));
const data=()=>({demo:read('demo'),local:read('verification'),github:read('github-observed'),services:read('service-checks'),cards:read('approval-cards')});
test('offline report states the evidence boundary and links the exact hosted check, with 10 traceable steps',()=>{
  const v=data(),html=renderEvidence(v);
  assert.match(html,/lang="ko"/);
  assert.match(html,/모의 승인/);
  assert.match(html,/자동 연동 미검증/);
  assert.ok(html.includes(v.github.ci.url));
  assert.ok(html.includes(v.demo.releaseHead));
  assert.ok(html.includes(v.local.tests+'개'));
  assert.equal(html.match(/name="stage"/g).length,10);
  assert.equal(html.match(/name="proof"/g).length,3);
  for(const note of ['PR 승인 완료 / 통합 대기','담당자 수동 기록','POC-6','POC-7','A.mjs','C.mjs']) assert.ok(html.includes(note),note);
  assert.doesNotMatch(html,/<(?:iframe|script|img|form|link)\b|@import|fetch\(|http-equiv="refresh"/i);
});
test('rendering is deterministic, escapes text and refuses unsafe remote links and partial evidence',()=>{
  const source=data();
  source.demo.approvedDraft+='</pre><script>alert("x")</script>';
  const html=renderEvidence(source);
  assert.equal(renderEvidence(source),html);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  source.github.ci.url='https://example.invalid/';
  assert.throws(()=>renderEvidence(source));
  const bad=data(); bad.local.fail=1;
  assert.throws(()=>renderEvidence(bad));
  const badSignal=data();badSignal.services.slack.jiraAutomationDelivery['10']='PASS';
  assert.throws(()=>renderEvidence(badSignal));
});

test('readback and simulated decisions are clearly separated in the report',()=>{
  const v=data(),html=renderEvidence(v);
  for (const phrase of ['관찰 당시 상태','규칙 7개','모두 비활성','03·09','최신 커밋','시험이 진행 중','요청 번호가 보이는','한 번만','릴리스 반려','실제 전체 경로']) assert.ok(html.includes(phrase),phrase);
  assert.ok(html.includes('시험 직후 같은 초안'));
  assert.ok(html.includes('28개 필드'));
  assert.ok(html.includes('POC-8') && html.includes('212바이트'));
  assert.ok(html.includes('approval-preview.html') && html.includes('내부 담당자용'));
  assert.ok(html.includes('실행자 확인'));
  const corrupt=data();corrupt.services.jira.comparison.results[0].match--;
  assert.throws(()=>renderEvidence(corrupt));
  assert.ok(html.split('href="#draft"').length>=3);
  const future=data();
  future.services.jira.automationImport.enabled=1;
  assert.throws(()=>renderEvidence(future));
});

test('report separates simulated private messages from direct progress messages and rejects unsafe conclusions',()=>{
  const html=renderEvidence(data());
  for(const line of ['승인 카드 12건','두 번째 응답 6건','설치와 고객 클릭은 미실행']) assert.ok(html.includes(line),line);
  for(const override of [{ignoredSecondResponses:5},{health:{ready:false}},{actualInstallation:'PASS'},{privateFieldsExposed:1},
    {portalRemoteLinks:1},{externalRequests:1},{releaseHead:'other'},{jiraDecisions:12},{edited:11},{sent:6}]) {
    const altered=data();
    Object.assign(altered.cards,override);
    assert.throws(()=>renderEvidence(altered));
  }
});
