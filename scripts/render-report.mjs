import assert from 'node:assert/strict';
import { verifyScenario, verifyCardEvidence } from './evidence.mjs';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./report.css',import.meta.url),'utf8');
const escape = v => String(v).replace(/[&<>"']/g, s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const steps = [
  ['문의 작성','고객','Jira 고객 화면에서 개선 요청을 작성합니다.','가상 요청 A의 완료 조건은 접수 문구에 요청 번호가 보이는 것입니다. 문제와 원하는 변경을 필수 항목으로 받고 재현 방법·첨부·희망일은 선택할 수 있습니다.'],
  ['접수 알림','Jira','제출한 양식이 요청 한 건으로 남습니다.','합성 문의 세 건을 접수했습니다. Jira의 접수 웹훅을 같은 키로 두 번 처리해도 알림은 요청마다 하나씩, 총 3건입니다.'],
  ['내부 승인','내부 담당자','개발 범위와 고객에게 보여 줄 계획을 구분합니다.','담당자가 작성한 내부 계획의 범위와 승인 회차를 함께 확인합니다. 내부 승인 전 브랜치 생성은 차단됩니다.'],
  ['브랜치','GitHub Actions','승인한 요청별로 기능 브랜치를 만듭니다.','develop 기준 SHA에서 feature/POC-101을 만들고 원격 참조를 다시 읽습니다. Jira 내부 메모에 링크를 남기고, 브랜치 생성 알림 3건을 확인합니다.'],
  ['고객 검토','고객','계획을 반려하면 작업을 진행할 수 없습니다.','A를 한 차례 반려한 뒤 요청 번호를 한 번만 표시하도록 보완하고 내부 승인과 고객 승인을 다시 받았습니다. 기존 브랜치는 그대로 유지했습니다.'],
  ['개발 시작','개발자','고객이 계획을 승인하면 개발자가 작업을 시작합니다.','개발 대기에서 개발 중으로 직접 이동합니다. A는 접수 번호, B는 우선순위, C는 예상 영업일 표시를 구현합니다.'],
  ['PR 생성','개발자','PR을 열면 Jira가 코드 검토 중으로 이동합니다.','기능별 브랜치에서 develop으로 PR을 엽니다. 독립 검토자가 현재 커밋을 승인하기 전까지 완료보고는 생성되지 않습니다.'],
  ['PR 승인','검토자 · GitHub Actions','PR을 승인하면 통합 전에 완료보고 초안이 생깁니다.','작성자와 다른 내부 검토자가 최신 커밋을 승인하면 초안을 Jira 내부 메모로 남깁니다. 시험이 진행 중이면 대기로 표시하고, 시험과 통합 결과가 확인되면 수동 기록을 유지하며 갱신합니다. 코드가 바뀌면 기존 보고는 무효입니다. <a href="#draft">초안과 반영 결과 비교</a>'],
  ['최종 승인','내부 담당자 · 고객','검증을 마친 후보 한 묶음을 고객이 승인합니다.','A·C의 변경과 기준·후보 SHA, 전체 시험, 반영과 복구 계획을 고정했습니다. 릴리스 반려 후에는 통합이 차단됐고, 담당자가 복구 계획을 보완한 뒤 새 승인을 받았습니다.'],
  ['반영 확인','GitHub Actions · Jira','승인된 코드가 release에 반영된 뒤에만 완료합니다.','A와 C, 릴리스 요청 세 건을 완료했습니다. B는 릴리스 대기에 남았습니다. 같은 작업을 반복해도 통합은 한 번만 수행되고 성공 알림은 1건입니다.']
];
function reader(name,legend,items,choice) {
  return `<fieldset class="${name}"><legend>${legend}</legend>${items.map(([label,body],i)=>
    `<input type="radio" name="${name}" id="${name}${i}" aria-controls="${name}-body${i}"${i===choice?' checked':''}><label for="${name}${i}">${label}</label><article id="${name}-body${i}">${body}</article>`).join('')}</fieldset>`;
}
function branchDiagram(candidate) {
  return `<figure aria-labelledby="diagram-title">
  <figcaption id="diagram-title">선택 릴리스 <span>0.1.0</span></figcaption>
  <div class="rails">
    <div class="railnames"><strong>develop</strong><strong>release</strong></div>
    <div class="track" role="img" aria-label="develop의 A, B, C에서 A와 C만 선택해 release로 반영. B는 대기">
    <svg width="100%" height="100%" viewBox="0 0 600 152" preserveAspectRatio="none" aria-hidden="true">
      <path stroke="#6d86ac" d="M0 30H600"/><path stroke="#0e7767" d="M0 121H600"/>
      <path stroke="#0e7767" stroke-dasharray="5 5" d="M90 30C90 84 174 69 174 121 M465 30C465 84 522 69 522 121"/>
    </svg>
    <span class="node a">A</span><span class="node b">B</span><span class="node c">C</span>
    <span class="node a2">A</span><span class="node c2">C</span>
    <span class="defer">B 대기</span>
    </div>
    <div class="railend"><span>3건 통합</span><strong>2건 반영</strong></div>
  </div>
  <div class="entries"><span><b>A</b>접수 번호</span><span><b>B</b>우선순위</span><span><b>C</b>예상 영업일</span></div>
  <details><summary>검증한 파일과 SHA</summary><p>기준에서 두 커밋만 추가했습니다. 승인 후보와 최종 release의 SHA가 같습니다.</p>
    <dl><dt>develop</dt><dd>${candidate.developFiles.join(', ')}</dd><dt>release</dt><dd>${candidate.releaseFiles.join(', ')}</dd>
    <dt>기준 SHA</dt><dd>${candidate.releaseBase}</dd><dt>후보 SHA</dt><dd>${candidate.candidate}</dd><dt>최종 SHA</dt><dd>${candidate.releaseHead}</dd></dl></details>
  </figure>`;
}

export function renderEvidence({demo,local,github,services,cards}) {
  verifyScenario(demo);
  verifyCardEvidence(cards,cards);
  assert.equal(cards.releaseHead,demo.releaseHead);
  assert.equal(local.approvalCards,'LOCAL_LOOPBACK_ONLY');
  assert.equal(local.installedApps,'NOT_RUN');
  assert.equal(local.externalCustomerDecision,'NOT_RUN');
  assert.ok(local.scope==='OFFLINE_ONLY' && local.pass===local.tests && local.pass>0 && local.fail===0 &&
    local.cancelled===0 && local.skipped===0 && local.todo===0);
  assert.ok(github.mode==='PUBLIC_GET_ONLY' && github.ci.trusted && github.ci.conclusion==='success');
  assert.match(github.repository,/^[A-Za-z0-9-]+\/JiraGithubHookTest$/);
  const repo='https://github.com/'+github.repository;
  assert.ok(Number.isSafeInteger(github.ci.runId) && github.ci.url === repo+'/actions/runs/'+github.ci.runId);
  assert.ok(github.tests===github.pass && github.pass>0 && github.fail===0);
  assert.equal(services.externalApprovalChain,'NOT_RUN');
  assert.deepEqual(services.slack.jiraAutomationDelivery,{'2':'NOT_RUN','4':'NOT_RUN','10':'NOT_RUN'});
  assert.equal(services.slack.connectorSendAndReadBack,'PASS');
  assert.equal(services.jira.workflowChanges,'APPLIED_AND_READ_BACK');
  assert.equal(services.jira.automationImport.observed,7);
  assert.equal(services.jira.automationImport.enabled,0);
  assert.equal(services.jira.automationImport.execution,'NOT_RUN');
  assert.deepEqual(services.jira.syntheticCreated.map(t=>t.key),['POC-4','POC-6','POC-5','POC-7','POC-8']);
  const evidence=services.jira.comparison;
  assert.equal(evidence.matched,28);
  assert.equal(evidence.nonEmpty,24);
  assert.deepEqual(evidence.results.map(r=>r.key),services.jira.syntheticCreated.map(r=>r.key));
  assert.deepEqual(evidence.results.map(r=>r.fields),[5,5,5,8,5]);
  assert.equal(evidence.results.reduce((a,r)=>a+r.populated,0),24);
  assert.ok(evidence.results.every(r=>r.metadata && r.fields===r.match && r.mismatches.length===0));
  const attached=services.jira.syntheticCreated.at(-1).attachment;
  assert.equal(attached.bytes,212);
  assert.equal(attached.downloadSha256Matched,true);
  assert.equal(attached.uploadTiming,'AFTER_REQUEST_CREATION');
  assert.equal(attached.customerPortalSubmission,'NOT_RUN');
  const stages=reader('stage','단계 선택',steps.map(([label,actor,title,body],i)=>[
    `<span>${i+1}</span>${label}`,`<div class="stepbody"><div><strong>${i+1}단계</strong> · ${actor}</div><h3>${title}</h3><p>${body}</p></div>`
  ]),7);
  const drafts=reader('proof','기록 시점 선택',[
    ['승인 직후',demo.approvedDraft],['릴리스 승인안',demo.approvalPlan],['반영 후',demo.finalReport]
  ].map(([label,report])=>[label,`<h3>${label}</h3><pre>${escape(report.replace(/^\[poc:[^\n]+\]\n/gm,''))}</pre>`]),0);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>선택 릴리스 검증 보고서 · JiraGithubHookTest</title><style>${css}</style></head>
<body>
<header><div class="wrap top"><a class="brand" href="#top"><svg width="25" height="25" viewBox="0 0 26 26" aria-hidden="true"><path d="M6 5V19Q6 22 10 22H20 M6 15C6 10 20 16 20 6" fill="none" stroke="currentColor" stroke-width="2.2"/><g stroke="currentColor" fill="white" stroke-width="2.2"><circle cx="6" cy="5" r="3"/><circle cx="20" cy="5" r="3"/><circle cx="20" cy="22" r="3"/></g></svg>JiraGithubHookTest</a>
<nav aria-label="문서"><a href="#trace">10단계</a><a href="#draft">완료보고</a><a href="#live">실제 연동</a></nav></div></header>
<main class="wrap" id="top">
<div class="intro">
<div class="finding"><h1>선택 릴리스 검증 보고서</h1>
<p class="summary">로컬 Git에서 <strong>A와 C만 반영</strong>하고 B는 릴리스 대기로 남겼습니다.</p>
<p>모의 승인으로 10단계를 확인했습니다. Jira 접수에서 GitHub 승인과 release 반영을 거쳐 Slack에 알리는 실제 전체 경로는 미검증입니다.</p>
<div class="checks"><strong>로컬 시험 ${local.tests}개 통과</strong><a href="#live">자동 연동 미검증</a></div>
</div>${branchDiagram(demo)}</div>
<section id="trace"><div class="heading"><h2>문의부터 반영까지</h2><span>모의 승인 · 임시 Git</span></div>
<p>단계를 선택해 담당자와 처리 조건을 확인하세요. Slack 진행 알림은 2·4·10단계에 보냅니다. 5·9단계의 <a href="approval-preview.html">Slack·Teams 개인 승인 실습</a>에서는 두 채널의 예·아니오를 눌러 볼 수 있습니다.</p>
${stages}
<details><summary>고객 개인 대화로 두 단계 모의 승인</summary>
<p>개발계획은 Teams에서 반려한 뒤 Slack에서 다시 승인했습니다. 최종 반영은 Slack에서 반려한 뒤 Teams에서 보완안을 승인했습니다. 실제 앱 설치와 고객 클릭은 미실행입니다.</p>
<p>두 채널에 승인 카드 ${cards.sent}건을 보내고 ${cards.edited}건을 갱신했습니다. 모의 Jira 결정은 ${cards.jiraDecisions}건이며 반대 채널의 두 번째 응답 ${cards.ignoredSecondResponses}건을 무시했습니다. 카드에 내부 코드 정보가 들어간 사례는 ${cards.privateFieldsExposed}건입니다.</p>
</details>
</section>
<section id="draft"><div class="heading"><h2>완료보고 비교</h2><span>합성 요청 POC-101</span></div>
<p>내부 담당자용 기록입니다. PR 승인, 후보 확인, 반영 후의 내용을 비교하세요. 고객에게는 별도로 작성한 업무 개요만 표시합니다.</p>
${drafts}
<details><summary>시험 직후 같은 초안에서 바뀐 내용</summary>
<p>시험을 기다리는 동안 통합을 차단했습니다. 시험이 통과한 뒤 같은 메모에 결과를 채웠고 담당자 수동 기록도 남아 있습니다.</p>
<pre>${escape(demo.testedDraft.replace(/^\[poc:[^\n]+\]\n/gm,''))}</pre></details>
</section>
<section id="live"><div class="heading"><h2>실제 서비스에서 확인한 범위</h2><span>${escape(services.jira.updatedLocallyOn)} · JST</span></div>
<div class="observations">
<div><h3>GitHub</h3><div><p>구현 <a href="${repo}/pull/1" rel="noreferrer">PR #1</a>의 호스팅 CI에서 합성 시험을 실행했습니다. <a href="${github.ci.url}" rel="noreferrer">저장한 실행 #${github.ci.runId}</a>은 ${github.pass}개를 통과했습니다. 이 수치는 해당 시점의 코드 기준입니다.</p>
<p class="muted">PR 작성자와 다른 검토자의 실제 승인과 고객 기능 통합은 미실행입니다.</p></div></div>
<div><h3>Jira</h3><div><p>합성 요청 5건의 28개 필드를 대조했습니다. 입력값 24개와 빈 선택 항목 4개가 일치했습니다. 접수 후 올린 212바이트 첨부도 내려받아 원본과 대조했습니다. 기존 요청에서 승인 2건과 반려 1건을 확인했습니다. 내부 계획 승인과 브랜치 준비, 두 완료 전환을 저장했습니다. 가져온 규칙 7개는 모두 비활성 상태입니다.</p>
<table><caption>실제 Jira의 합성 요청</caption><thead><tr><th>업무</th><th>요청 키</th><th>관찰 당시 상태</th><th>계획</th></tr></thead><tbody>
${services.jira.syntheticCreated.map((t,i)=>`<tr><td>${['A','B','C','묶음','첨부 시험'][i]}</td><td>${escape(t.key)}</td><td>${escape(t.status)}</td><td>${['포함','제외','포함','A·C','대상 외'][i]}</td></tr>`).join('')}
</tbody></table></div></div>
<div><h3>Slack</h3><div><p>시험 채널로 직접 보낸 메시지 1건을 다시 읽었습니다. Jira가 발송하는 접수·브랜치 생성·릴리스 성공 알림은 실제 전송을 확인하지 못했습니다.</p>
<details><summary>모의 알림 7건 확인</summary><ol>${demo.slack.map(m=>`<li>${m.step}단계 · ${escape(m.key)} · ${({2:'접수',4:'브랜치 생성',10:'릴리스 반영'})[m.step]}</li>`).join('')}</ol></details></div></div>
</div>
<h3 class="next">실제 연결을 마치려면</h3>
<ol><li>Jira 수동 규칙 03·09에 실행자 확인을 추가하고 전용 실행 계정으로 전환 권한을 확인합니다.</li><li>GitHub 보호 환경과 전용 앱을 구성하고 Jira 자동화 규칙과 Slack 시험 채널을 연결합니다.</li><li>개인 승인 앱은 별도 비공개 시험 저장소에서 설치하고 고객의 코드 접근 차단을 확인합니다. 고객과 별도 검토자가 실제 단계별 증거를 대조합니다.</li></ol>
</section>
<footer><span>합성 자료 전용 · 운영 배포 제외</span><a href="#top">처음으로</a></footer>
</main></body></html>\n`;
}
