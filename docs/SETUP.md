# 실제 연결 절차와 hook 설정

이 문서는 **아직 실행하지 않은 연결 절차**입니다. 실제 완료한 Jira UI 작업은 [JIRA.md](JIRA.md)에 있습니다. 기존 POC를 재사용하며 중복 프로젝트를 만들지 않습니다. 실제 secret 발급·권한 grant·보호규칙 변경은 각 대상과 최소 범위를 확인한 뒤 사용자 보안 입력으로 진행합니다.

## 1. 공개 소스와 기본 차단

config/policy.json의 liveEnabled, nativeApprovalsVerified, protectionsVerified, secretEnvironmentVerified, slackTargetVerified는 false입니다. mapping의 enabled/verified도 false이고 transition ID는 null입니다. .env.example은 변수 설명이며 실행 시 자동 로드하지 않습니다.

main 게시 시 PoC CI만 합성 시험을 실행합니다. 실제 controller와 PR/review 신호 job은 POC_LIVE_ENABLED=true 및 정확한 POC_REPOSITORY 변수를 요구합니다. default/controller 브랜치는 main, 개발 통합은 develop, 선택 통합은 release로 분리했습니다. main 게시 승인이 외부 통합·배포 승인을 대신하지 않습니다.

## 2. 실제 계정과 환경 확인

POC_REPOSITORY는 승인된 개인 공개 시험 repo의 owner/name, JIRA_BASE_URL은 확인된 HTTPS Jira origin입니다. 공개 코드에는 OWNER/JiraGithubHookTest와 https://jira.example.invalid만 둡니다. JIRA_BASE_URL은 query/path/비밀이 없는 정확한 origin이어야 합니다.

보호 환경 poc-control에는 controller source branch main만 허용합니다. GitHub 사전 검사는 이 환경의 branch policy를 확인합니다. develop/release는 strict candidate-tests, force push/delete 금지, 관리자 적용을 요구하며 develop에는 다른 reviewer 1명 이상과 stale review dismissal이 필요합니다. 실제 규칙 호환성과 조회 권한을 확인하지 못하면 중단합니다. 규칙을 약화하거나 bypass하지 않습니다.

실제 secret 또는 actor 값은 공개 JSON 대신 아래 변수의 보호된 입력을 사용합니다.

| 이름 | 용도 |
|---|---|
| POC_REPOSITORY | 정확한 시험 repo, 저장소 변수 |
| POC_LIVE_ENABLED | workflow의 명시 활성화 변수; 기본 false |
| JIRA_BASE_URL | 확인된 Jira origin |
| JIRA_EMAIL / JIRA_API_TOKEN | 승인된 Jira API 인증의 사용자 보안 입력 |
| JIRA_WEBHOOK_URL / JIRA_WEBHOOK_SECRET | 실제 incoming webhook 화면에서 확인해 보안 입력 |
| POC_REVIEWERS_JSON | 다른 GitHub reviewer의 allowlist JSON |
| POC_PLAN_APPROVERS_JSON / POC_CUSTOMER_APPROVERS_JSON | 검증한 Atlassian accountId JSON |
| POC_DISPATCH_ACTORS_JSON | 명령을 보낼 수 있는 GitHub actor JSON |

GITHUB_TOKEN은 Actions의 실행용 값을 사용합니다. 개인 토큰을 소스·채팅·파일에 붙여 넣지 않습니다. 신규 OAuth/App grant나 자격증명 발급이 필요하면 그 화면에서 최소 scope와 대상 확인 후 사용자가 직접 입력합니다. 이 저장소는 secret을 발급하거나 브라우저에서 추출하는 도구를 포함하지 않습니다.

## 3. Jira scope와 native approval binding

poc.scope property에는 synthetic=true, request, acceptance, dependencies 배열을 저장합니다. synthetic-poc label 및 POC 프로젝트를 함께 확인합니다. [scope.examples.json](../jira/scope.examples.json)은 가상 예시입니다. 실제 UI 시험 3건과 fixture key 의미를 혼용하지 않습니다.

폼 연동은 [jira-mapping.example.json](../config/jira-mapping.example.json)을 검토하고 request kind property를 설정합니다. status ID와 transition ID는 다릅니다. 내부 계획 승인도 native approval resource와 연결해야 하며 내부검토 상태명만 승인 증거로 사용하지 않습니다.

승인 단계 진입 전 bind-approval을 호출하면 poc.PHASE-pending-context가 생성됩니다. PHASE는 plan, development, release 중 하나입니다. 이 context는 승인 요청의 범위를 고정할 뿐 승인 자체가 아닙니다.

Jira의 보호된 rule은 새 native approval 단계에 들어간 후 그 **새 approvalId**를 읽어 issueKey/phase/binding/boundAt과 함께 poc.PHASE-context에 기록해야 합니다. 과거 approval ID를 재사용하지 않습니다. context 시각은 native approval 생성보다 늦을 수 없습니다. 정확한 UI/API 변수명은 실제 Jira에서 확인해야 하며 blueprint의 이름을 실행 가능한 smart value로 간주하지 않습니다.

Adapter는 native resource와 같은 단계의 최신 approval 목록을 다시 읽고, approved 결정·모든 assigned 승인자의 approved·허용 accountId·시각·현재 binding을 검사합니다. Native stage의 실제 이름을 policy에 매핑하고 end-to-end 검증 후에만 nativeApprovalsVerified를 바꿉니다.

## 4. Jira→GitHub 명령 hook

Automation의 Send web request로 다음 endpoint와 [commands.example.json](../jira/commands.example.json)의 body를 사용합니다.

~~~text
POST https://api.github.com/repos/OWNER/JiraGithubHookTest/dispatches
Content-Type: application/json
Authorization: USER_SECURE_INPUT_ONLY
~~~

Authorization 값은 실제 승인된 연결의 hidden header에만 넣습니다. event_type=poc-command와 POC/synthetic/repository/허용 actor를 검사합니다. payload의 승인 boolean을 믿지 않고 서비스를 다시 조회합니다.

| action | 입력 | 외부 동작 조건 |
|---|---|---|
| bind-approval | issueKey, phase | native 단계 진입 전 binding 요청만 저장 |
| prepare | issueKey | native 내부 계획 승인 후 feature/KEY 생성 |
| sync-pr | pr | 가상 요청의 PR 초안·현재 상태 기록; 승인 아님 |
| report | pr | native 계획/개발 승인과 독립 current-SHA review 재확인 |
| merge-develop | pr | 정확한 시험·review·base 후 squash |
| build-rc | issueKey, version, selected | selected는 쉼표로 구분한 명시 key; release base에서만 후보 구성 |
| publish-release | issueKey, pr | release native 승인·후보 전체 시험·SHA/선택/base 재확인 |
| smoke | issueKey | 연결 확인 이벤트만; branch/merge/Done 실행 안 함 |

Jira native Create branch 동작의 feature/KEY slash 호환성은 실측하지 않았습니다. 이 구현은 controller의 GitHub ref API 경로를 사용하며 브랜치명을 임의로 바꾸지 않습니다.

## 5. GitHub PR/CI→Jira

개발자가 PR을 직접 생성합니다. PR과 review workflow는 secret도 PR 코드 checkout도 없이 신호만 보냅니다. workflow_run controller는 authoritative run과 현재 PR를 재조회합니다. PR 식별자가 없거나 오래된 head이면 중단하고 승인된 운영자가 명시 sync-pr/report로 다시 조회합니다.

sync-pr 초안은 승인 미확인이라고 표시합니다. review 승인 때는 지정된 다른 계정의 현재 SHA만 완료보고 근거로 인정합니다. 테스트가 실패하면 실패를 그대로 보고하고 통합을 거부합니다. merge 이벤트는 사전 intent가 있는 통합만 복구하며 외부 수동 merge는 조정 필요 상태로 남깁니다.

보고에는 요청, scope, PR 변경 파일, 실제 test 상태, 승인자/시각/SHA, 통합 상태와 잔여를 포함합니다. 자동 marker 밖의 수동 영역은 유지합니다.

## 6. Actions→Jira incoming webhook와 Slack

[blueprint.json](../jira/blueprint.json)은 다음 설정의 사람 검토용 template입니다. 실제 rule을 아직 만들거나 발급하지 않았습니다.

- Trigger 화면에서 사용자 보안 입력으로 webhook secret을 준비하고 X-Automation-Webhook-Token header를 사용합니다. URL query에 secret을 넣지 않습니다.
- project=POC, exact repository, synthetic=true, POC key 패턴, SHA 40자리, runId 숫자, 허용 event 목록을 모두 검사합니다.
- eventId는 controller가 저장한 poc.notification-pending.eventId와 같고 pending state가 sending이어야 합니다.
- 이미 poc.notification-receipts[eventId].applied=true이면 다시 전송하지 않습니다.
- 확인된 본인 시험 Slack 대상에 **Jira가** 메시지를 보낸 후에만 applied receipt를 기록합니다. 단순 HTTP 수락으로 성공 판정하지 않습니다.
- 접수는 request-created rule, 브랜치·릴리스는 각각 branch.created와 release.succeeded callback입니다. hook.smoke는 세 운영 시점과 별도의 시험 이벤트입니다.

Slack workspace/channel과 다인 채널 전송 대상은 미확정입니다. 연결 화면의 권한과 정확한 채널을 확인한 후 시험합니다. 실제 메시지 내용은 가상 key·eventId·검증 결과만 포함하고 credential header를 기록하지 않습니다.

Smoke의 성공 판정은 GitHub run, Jira audit, applied receipt, 해당 Slack 메시지를 함께 확인하는 것입니다. pending 이후 결과가 불명확하면 맹목적으로 재전송하지 않습니다. audit와 채널에서 미적용이 확인된 뒤에만 해당 pending의 retryAuthorized=true로 1회 재시도를 허용합니다.

## 7. 선택 릴리스와 최종 완료

개발자는 rc/버전→release PR을 직접 만듭니다. RC를 만든 GITHUB_TOKEN push가 CI를 자동 시작할 것이라고 가정하지 않으며 PoC CI를 해당 rc ref로 명시 실행해 exact 후보 시험을 확보합니다. 일반 PR head만의 시험을 후보 전체 시험으로 바꾸어 보고하지 않습니다.

version/selected/candidateSha/baseSha와 scope가 바뀌면 새 후보·새 승인으로 다시 시작합니다. 현재 PoC는 새 release 요청과 새 버전을 사용합니다. release CAS가 성공하고 서비스 readback이 일치한 뒤 선택 티켓만 완료합니다. 현재 Jira 완료 transition은 없으므로 Done 연결은 별도 검토·설정이 필요합니다.

## 참고 문서

아래는 구현 당시 참고한 공식 문서입니다. 실제 적용 시점의 서비스 화면·무료 조건·API 응답을 다시 확인합니다.

- [GitHub Actions 이벤트와 workflow_run](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- [GitHub Actions 과금](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- [Atlassian incoming webhook](https://support.atlassian.com/cloud-automation/docs/configure-the-incoming-webhook-trigger-in-atlassian-automation/)
- [JSM 승인 단계](https://support.atlassian.com/jira-service-management-cloud/docs/set-up-an-approval-stage-for-a-request/)
- [JSM request/approval REST API](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/)
