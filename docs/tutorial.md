# 실습 | 내 요청이 어느 릴리스에 들어갔을까

**학습 목표**는 세 가지입니다. PR 승인 시점에 남는 기록을 해석하고, A와 C만 선택하는 이유를 이해하고, 실제로 승인된 변경만 반영됐는지 증거로 확인합니다. Node.js 20.20 이상, Git과 압축을 푼 프로젝트만 준비하세요. 이 실습은 외부로 요청을 보내지 않습니다.

## 1. 세 건의 문의를 구분하기

| 기능 | 로컬 실습 | 이번 실제 Jira 합성 요청 | 고객이 확인할 조건 | 이번 묶음 |
| --- | --- | --- | --- | --- |
| A | POC-101 | POC-4 | 접수 문구에 가상 요청 번호 표시. 모의 반려 뒤 한 번만 표시하도록 보완 | 포함 |
| B | POC-102 | POC-6 | 양끝 공백을 지우고 우선순위를 소문자로 통일 | 제외 |
| C | POC-103 | POC-5 | 0과 양의 정수를 영업일로 표시하고 음수·소수 거부 | 포함 |
| 릴리스 | POC-104 | POC-7 | A·C를 한 번에 승인하고 B는 대기 | 0.1.0 |

실제 Jira의 POC-1~3은 이전 승인·반려 시험용입니다. 일부 단위 시험의 POC-1~4는 격리된 가짜 데이터입니다. 실습 번호를 실제 서비스에 제출하지 마세요.

## 2. 실행하고 결과 읽기

프로젝트 루트의 PowerShell에서 실행합니다. 결과를 바로 보고 싶으면 [검증 예시](../evidence/approval-example.md)를 엽니다.

~~~powershell
node scripts/verify.mjs
$run = Get-Content -Raw -Encoding utf8 evidence/demo.json | ConvertFrom-Json
$run.stages | Format-Table
$run.approvedDraft
$run.testedDraft
$run.approvalPlan
$run.finalReport
~~~

`verify`는 로컬 테스트와 독립적인 데모 실행 결과를 `evidence/` 아래에 갱신합니다. 결과를 덮어쓰지 않고 데모만 볼 때는 `node scripts/demo.mjs`를 사용합니다. 실습은 임시 원격 저장소를 만들고 실행 후 정리합니다. 실제 GitHub·Jira·Slack용 인증 정보는 필요하지 않습니다.

## 3. 단계별로 역할 바꿔 보기

| 단계 | 누가 무엇을 하나요 | 결과에서 찾을 단서 |
| --- | --- | --- |
| 1 | 가상 고객이 제목·현재 문제·원하는 변경과 선택 항목을 입력합니다. | A의 요청 번호 조건 |
| 2 | JSM이 개선 요청을 생성하고 Jira가 접수 알림을 보냅니다. | `slack` 중 step 2가 3건 |
| 3 | 내부 담당자가 범위·작업·일정·담당·완료 조건과 고객에게 보여 줄 계획을 정리하고 내부 승인합니다. | 승인 전에는 브랜치가 없다는 단언 |
| 4 | Actions가 `develop`을 기준으로 `feature/POC-101`을 만들고 Jira와 연결합니다. | step 4가 3건, 재실행해도 추가 전송 없음 |
| 5 | 고객이 A를 한 번 반려합니다. 담당자가 계획을 보완하고 다시 내부 승인을 받아 고객에게 재요청합니다. | `blockedOnDecline`이 true |
| 6 | 고객이 승인하면 개발자가 Jira에서 개발을 시작합니다. | 모의 상태 ID가 10030으로 이동 |
| 7 | 개발자가 feature에서 develop으로 PR을 만듭니다. | Jira가 코드 검토 중으로 이동하지만 아직 완료보고는 0건 |
| 8 | 검토자가 최신 SHA를 승인합니다. Actions가 완료보고를 작성합니다. 검증 후 squash하고 A·C만 후보로 시험합니다. | `approvedDraft`의 진행 중, `testedDraft`의 시험 통과, `approvalPlan`의 선택 목록 비교 |
| 9 | 고객이 릴리스를 한 번 반려하고, 복구 계획 보완 후 다시 승인합니다. | `blockedBeforeApproval`, `blockedOnReleaseDecline`, `reboundAfterRevision`이 true이며 `releaseDecisions`가 2 |
| 10 | Actions가 승인된 SHA로 release를 갱신하고 Jira 완료를 확인합니다. Jira가 성공을 알립니다. | `releaseHead`가 `candidate`와 같고 step 10이 1건 |

**승인 직후와 통합 직후를 구분하세요.** 초안의 “PR 승인 완료 / 통합 대기”는 코드 검토가 끝났다는 뜻입니다. `blockedWhileTesting`은 시험 중 통합을 막았다는 뜻이고 `sameDraftAfterCI`는 시험 후에도 동일한 메모를 갱신했다는 뜻입니다. 개별 인수 조건은 담당자가 검증해 기록하기 전까지 미확인입니다. `finalReport`에서 실제 통합 결과와 “담당자 수동 기록”이 함께 남았는지 확인합니다. 자동 영역의 시작·끝 표시는 그대로 두고 수동 기록란 아래에 내용을 보완합니다.

## 4. 왜 develop 전체를 합치지 않을까요

~~~text
develop  기준 ── A ── B ── C
release  기준 ────────────────┐
                              ├─ rc/0.1.0 = 기준 + A′ + C′
                              └─ 고객 승인 뒤 동일한 후보 SHA로 전진
~~~

한 요청의 여러 커밋을 하나로 합치는 방식이 squash입니다. 선택한 커밋의 변경만 새 기준에 옮기는 동작이 cherry-pick입니다. A′와 C′는 부모가 달라 SHA도 바뀔 수 있습니다. 그래서 개별 개발 PR 시험 후에 후보 전체를 다시 시험합니다. C가 B를 필요로 하면 이번 묶음은 실패해야 합니다. B를 추가하려면 선택과 승인을 새로 받습니다.

~~~powershell
$run.developFiles
$run.releaseFiles
$run.releaseHead -eq $run.candidate
$run.done
$run.slack | Group-Object step | Format-Table Name,Count
~~~

기대값은 develop의 A·B·C, release의 A·C, 동일 SHA를 뜻하는 True, 완료된 POC-101·103·104입니다. B는 릴리스 대기에 남습니다. 모의 Slack 알림은 3+3+1건입니다.

## 5. 일부러 실패하는 경우 따라가기

아래 테스트는 안전하게 오류를 재현합니다. 차단이 정상 동작이면 해당 테스트는 통과로 표시됩니다.

~~~powershell
node --test test/stage-replay.test.mjs test/manual-rules.test.mjs
node --test test/portal-approval.test.mjs test/internal-report.test.mjs
node --test test/policy.test.mjs test/git-ops.test.mjs
node --test test/review-regressions.test.mjs test/automation.test.mjs
~~~

| 생각해 볼 문제 | 확인할 결과 |
| --- | --- |
| 고객이 본 문구를 바꿨는데 그대로 합쳐도 될까요 | 새로운 승인이 필요합니다. 작성자·내용·담당자와 승인 회차가 연결돼 있습니다. |
| 시험이 중단됐는데 완료보고를 만들 수 있나요 | 유효한 독립 PR 승인이 있으면 초안에는 시험 증거 미확인으로 표시합니다. 통합은 차단합니다. |
| release 통합 직후 Jira가 응답하지 않으면 어떻게 되나요 | 통합 기록과 Git 이력을 재확인하고 아직 끝나지 않은 Jira 처리만 재개합니다. |
| Slack 응답이 늦으면 바로 다시 보내도 되나요 | Jira 감사 기록과 대상 채널을 먼저 확인합니다. 확인값이 없는 모호한 상태는 자동 재전송을 차단합니다. |

## 6. 코드 없이 최고 승인자 역할 해 보기

1. [고객 승인 실습](../evidence/approval-preview.html)을 내려받아 엽니다. **개발계획**을 선택하고 영향을 읽은 뒤 Teams에서 **아니오**를 누릅니다. Slack 카드의 버튼도 사라지고 계획 보완 상태가 됩니다.
2. **다시 선택**을 누르고 Slack에서 **예**를 누릅니다. 두 곳 모두 개발 대기로 이어집니다. 실제 재승인은 보완한 계획으로 새 회차를 열어야 합니다.
3. **최종 반영**으로 이동합니다. 두 건의 검토 결과와 시험 통과, 복구 방법이 포함됩니다. 한쪽에서 답한 뒤 다시 개발계획을 열어 앞선 선택이 유지되는지 봅니다.
4. 개발자가 볼 수 있는 [초안 예시](../evidence/approval-example.md)와 나란히 비교합니다. 고객 카드에는 파일 경로·PR 주소·커밋·코드가 없습니다. 공개 시험 저장소이므로 카드와 별개로 이 예시 자체는 누구나 볼 수 있습니다.

~~~sh
node miniapp/check-plan.mjs development config/approval-development.example.txt
node miniapp/check-plan.mjs release config/approval-release.example.txt
node scripts/scenario.mjs --cards
~~~

첫 두 명령은 Jira에 글을 게시하지 않습니다. [개발계획 예시](../config/approval-development.example.txt)를 별도 파일로 복사하고 개요에 기술 링크를 넣어 다시 검사합니다. `OVERVIEW_BUSINESS_TEXT_REQUIRED`로 차단되며 본문을 출력하지 않습니다.

마지막 명령의 [검증 결과](../evidence/approval-cards.json)에서 발송 12건, 갱신 12건, 결정 6건, 두 번째 응답 무시 6건을 찾으세요. A의 개발계획이 반려된 뒤 다시 승인되고 B와 C가 각각 승인됩니다. 최종 A·C 묶음도 반려와 재승인을 거쳐 총 6회입니다. 개발계획을 승인한 B가 최종 반영되지 않은 이유는 최종 선택 대상에 B가 없기 때문입니다. 자세한 연결 방법은 [미니앱 실습과 설치](miniapp.md)를 따릅니다.

## 7. 실제 서비스에서 시험할 때

[실서비스 검증 기록](STATUS.md)에서 현재 한계를 확인합니다. [설정 절차](SETUP.md)에 따라 서로 다른 역할로 Jira 승인, 실제 PR 리뷰, Actions 로그, Jira 내부 초안과 Slack 수신을 연결해야 합니다. [검증 절차](REPRODUCE.md)의 증거표를 사용하세요. [직접 실행 코드](../scripts/scenario.mjs)에서는 가상 사용자가 어떤 순서로 동작했는지 확인할 수 있습니다.
