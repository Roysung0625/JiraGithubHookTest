# 실서비스 연결과 중단 절차

**실제 연결은 관리 설정과 별도 계정 검증이 필요합니다.** 아래는 설치할 때 사용할 절차입니다. [실제 확인한 범위](STATUS.md)와 [Jira 매핑](JIRA.md)을 먼저 읽으세요. 초기 상태에서 비밀값을 넣지 않아도 [로컬 실습](tutorial.md)은 실행됩니다.

## 1. 시험 범위와 담당자 확정

- 내부 담당자 한 명이 계획 작성·내부 승인·코드 검토와 최종 반영안 확정을 맡습니다. 개발자는 다른 GitHub 계정으로 개발 PR을 직접 만듭니다. 고객 승인 담당자 한 명이 두 외부 승인 단계를 모두 맡습니다.
- 기본 연습은 기존 `POC`, 공개 `OWNER/JiraGithubHookTest`와 내부 합성 시험 Slack 채널을 사용합니다. 고객 코드 접근 제한과 개인 승인 앱은 별도 비공개 저장소에서만 허용합니다. 현재 확인한 GitHub 소유 유형은 개인 `User`입니다. 조직에서 시험할 경우 `Organization`과 정확한 소유자, 설치 대상, 권한을 확인합니다.
- 소스와 GitHub PR에 실제 고객 자료·회사 정보·서비스 주소·토큰·첨부파일을 넣지 않습니다. Jira가 자동 라벨을 붙이므로 이 테스트 프로젝트에는 가상 문의만 허용합니다. 사용량·외부 발송 범위·승인자 권한을 사이트에서 먼저 확인합니다.

고객의 코드 열람을 막는 환경에서는 GitHub의 [비공개 저장소 보호 기능](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)과 [환경 비밀값 지원](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)을 먼저 확인합니다. 이번 설계 기준으로 개인 Pro, 조직 Team 또는 Enterprise가 필요합니다. 요금 변경이나 안전장치 해제 없이 기본 로컬 실습을 진행할 수 있습니다.

## 2. Jira workflow 준비

1. [양식과 상태표](JIRA.md)에 맞춰 업무 유형과 담당자를 대조합니다. 두 요청 유형에서 기본 승인 단계와 각 사용자 목록 필드를 연결합니다. 이번 현장에는 별도 사용자 목록 `customfield_10100`과 `내부 계획승인 대기`가 저장돼 있습니다. 승인 후 `브랜치 준비`로 이동합니다. 기본 승인 단계는 모든 지정된 승인자의 승인을 요구합니다. [JSM 팀 관리 승인 절차](https://support.atlassian.com/jira-service-management-cloud/docs/add-an-approval-to-a-request-type-in-team-managed-projects/)를 참고합니다.
2. 고객이 계획을 승인한 뒤 개발 대기로 이동하는지 확인합니다. 최종 승인은 반영 대기로 이동합니다. 완료 전환 둘은 검증된 통합 결과를 쓰는 용도로 제한합니다. 사이트 권한상 이를 강제할 수 없다면 차단 시험을 미통과로 남기고 실연동을 켜지 않습니다.
3. [저장한 전환 표](JIRA.md)와 `GET /rest/api/3/issue/{key}/transitions`에서 각 출발 상태의 ID·도착 상태를 확인합니다. 이 작업 전에는 [설정 예시](../config/setup.example.json)의 null을 임의 값으로 채우지 않습니다.
4. `poc.scope` 속성에 명시적인 선행 티켓 정보가 있으면 [예시](../jira/scope.examples.json)처럼 `dependencies`를 작성합니다. 없으면 빈 목록입니다. 고객 글·PR 본문에서 선행 관계를 추측하지 않습니다. 승인 전에 내부 담당자가 관계를 확인합니다.

## 3. GitHub 브랜치·검사와 자격증명

검토를 마친 연동 도구가 기본 브랜치 `main`에 있어야 합니다. 최초 사용 시 해당 도구와 CI를 포함한 신뢰할 수 있는 동일 기준에서 `develop`과 `release`를 준비합니다. 이미 운영 중인 브랜치는 덮어쓰지 않습니다.

| 브랜치 | 필수 검사와 보호 | 쓰기 동작 |
| --- | --- | --- |
| main | `candidate-tests`, 최신 다른 리뷰 1개 이상, 변경 시 승인 취소 | 검토된 도구 변경만 적용 |
| develop | main과 같은 조건 및 `jira/develop-approved` | 검토된 feature PR의 squash |
| release | `candidate-tests` 및 `jira/release-approved`, 승인한 후보와 동일 SHA만 전진 | 예상 기준 SHA를 지정한 fast-forward push |

- 세 브랜치 모두 관리자 적용과 strict 상태 검사를 켜고 강제 push와 삭제를 금지합니다. 검사 이름과 제공 앱을 모두 고정합니다. 이번 시험의 Actions 앱 ID는 15368입니다. 조직 정책이 release의 직접 fast-forward를 금지하면 이 방식은 차단됩니다. 보호 규칙을 우회하지 않습니다. [GitHub 보호 규칙](https://docs.github.com/en/rest/branches/branch-protection)과 [검사 상태 API](https://docs.github.com/en/rest/commits/statuses)를 참고합니다.
- 전용 GitHub App은 선택한 시험 저장소만 설치 대상으로 지정합니다. Administration 읽기와 Commit statuses 쓰기를 부여합니다. GitHub Actions의 일반 토큰으로 Jira 승인 검사를 대신 생성하지 않습니다. App 키로 제한된 설치 토큰을 발급하고 실행 후 폐기합니다. [App 인증](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app)
- 보호 환경 `poc-control`에서 배포 브랜치 정책은 정확히 `main` 브랜치 한 개만 허용합니다. 환경 이름은 비밀 접근 범위를 뜻합니다. 이 도구는 애플리케이션 배포 명령을 실행하지 않습니다. [환경 정책 조회](https://docs.github.com/en/rest/deployments/branch-policies)
- Actions의 시험 저장소 토큰에는 컨트롤러에서만 contents·pull-requests·actions 쓰기를 요청합니다. squash 허용과 후보 PR 생성 권한을 확인합니다. Actions의 PR 생성이 금지됐다면 RC를 만든 뒤 담당자가 동일 RC에서 release로 PR을 작성하고 `build-rc`를 재실행합니다. 자동 승인을 사용하지 않습니다. [Actions 이벤트와 실행 제약](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

## 4. 보호 환경에 입력할 값

[.env.example](../.env.example)은 이름만 알려주는 참고 자료입니다. 스크립트는 이 파일을 읽지 않습니다. 저장소 변수 3개 이외의 값은 보호 환경의 Actions secrets에 입력합니다. 비밀값을 소스·채팅·명령 기록에 남기지 않습니다.

| 이름 | 용도 |
| --- | --- |
| POC_REPOSITORY | 저장소 변수. 정확한 owner/repository |
| POC_LIVE_ENABLED | 저장소 변수. 설치 중 false. 선행 확인을 마친 뒤에만 true |
| POC_PRIVATE_CODE | 저장소 변수. 공개 합성 시험은 false, 고객 코드 접근 제한을 검증할 비공개 시험은 true |
| POC_APPROVAL_ORIGIN, POC_APPROVAL_KEY | 개인 승인 앱을 연결할 때만 함께 설정. 전용 HTTPS 원점과 서버의 startKey |
| POC_SETUP_JSON | 아래와 같이 실제 사이트 설정과 확인 항목을 넣은 JSON |
| JIRA_BASE_URL | 확인한 HTTPS Jira Cloud 원본 주소. 경로·검색어·끝 슬래시 제외 |
| JIRA_EMAIL, JIRA_API_TOKEN | 지정 Jira 연동 계정의 Basic 인증. 해당 사이트 원본에서 이슈·댓글·속성·상태·승인 조회와 필요한 기록 작업이 가능해야 함 |
| JIRA_WEBHOOK_URL, JIRA_WEBHOOK_SECRET | Jira incoming webhook에서 생성한 URL과 별도 헤더 토큰 |
| POC_REVIEWERS_JSON | GitHub 검토자 로그인 하나를 담은 JSON 배열 |
| POC_PLAN_APPROVERS_JSON | 내부 담당자의 Jira accountId 하나를 담은 JSON 배열 |
| POC_CUSTOMER_APPROVERS_JSON | 별도 고객 accountId 하나를 담은 JSON 배열 |
| POC_DISPATCH_ACTORS_JSON | Jira가 사용하는 GitHub 발신 계정과 수동 실행을 허용한 담당자 로그인 배열 |
| POC_SLACK_CHANNEL | 합성 시험에 허용한 Slack 채널 ID |
| POC_APP_PRIVATE_KEY | 설치 대상과 권한이 제한된 전용 App의 여러 줄 PEM 키 |
| POC_STATE_SIGNING_KEY | 충분한 난수로 생성한 전용 서명키. 32자 이상, 기존 승인·통합 기록 복구에 필요 |

`GITHUB_TOKEN`은 Actions가 실행 때 주입합니다. `POC_SETUP_JSON`에는 실제 repository, jiraOrigin, project, ownerType, 숫자 appId와 installationId를 넣습니다. `statuses` 두 ID와 `transitions` 여덟 ID는 실제 문자열 값입니다. `planApproverField`는 내부 승인용 사용자 목록의 `customfield_번호`입니다. `nativeStages` 세 이름은 실제 JSM 회차의 이름과 일치해야 합니다.

`secretEnvironmentVerified`, `slackTargetVerified`, `mappingVerified`는 각 관리 항목 확인 후 true로 지정합니다. `nativeApprovalsVerified`, `protectionsVerified`는 단계와 보호 설정을 실제 점검한 뒤 true로 바꿉니다. 이 값은 담당자의 점검 표시입니다. 성공 여부는 별도 로그·조회로 검증합니다. 사이트·권한이 다르면 초기 차단 상태를 유지합니다.

## 5. Jira Automation 7개 준비

이번 프로젝트에는 7개를 가져왔고 전부 비활성입니다. **다시 7개를 가져오지 마세요.** 수동 03·09에는 실행자 비교가 아직 없습니다. [관리자 API로 두 규칙만 보완](automation-maintenance.md)한 뒤 권한을 확인하세요. 설치본의 외부 요청 인증 헤더 8개는 비어 있습니다. 검증 전에는 규칙과 실연동을 꺼 둡니다.

다른 합성 시험 환경에서 시작할 때만 [최신 규칙 예시](../jira/automation.template.json)를 해당 프로젝트에 맞게 생성합니다. 대상 프로젝트·소유자·실행자·트리거와 숨김 헤더를 확인합니다. 사이트 설정에 따라 형식이 다를 수 있습니다. [Atlassian 가져오기 절차](https://support.atlassian.com/cloud-automation/docs/import-and-export-jira-automation-rules/)

현장용 생성은 권한 있는 로컬 세션의 `POC_IMPORT_TARGET_JSON`에 `repository, channel, cloudId, projectId, actor, jiraOrigin` 여섯 식별자를 설정해 진행합니다. 수동 실행을 맡을 내부 담당자가 실행 계정과 다르면 `manualInitiator`를 추가합니다. API 토큰이나 암호는 넣지 않습니다. 기본 예시와 [생성 코드](../lib/automation.mjs)를 대조합니다.

~~~powershell
New-Item -ItemType Directory -Path .local -Force
node scripts/automation.mjs .local/jira-poc-disabled.json
~~~

출력은 새 파일에만 기록합니다. 실제 계정과 사이트 값이 있는 파일은 공개 저장소 밖에 보관합니다.

| 규칙 | 시작과 조건 | 동작 |
| --- | --- | --- |
| 02 | POC 개선 요청 생성 | 합성 라벨 추가 후 `intake` |
| 03 | POC 개선 요청 내부 검토에서 담당자 수동 실행 | `bind-approval`, phase `plan` |
| 04 | 내부 승인으로 브랜치 준비 진입 | `prepare`로 브랜치·링크·알림을 확인하고 고객 계획 승인 요청 |
| 08 | POC 릴리스가 후보 검증에 진입 | 합성 라벨 추가 후 `build-rc` |
| 09 | 릴리스 내부 검토에서 담당자 수동 실행 | `bind-approval`, phase `release` |
| 10 | 기본 승인으로 반영 대기 진입 | `publish-release` |
| 02·04·10 알림 | Incoming webhook의 이벤트와 Jira 대기 기록 일치 | Slack 전송 후 성공 응답만 이슈 속성에 기록 |

앞 여섯 규칙의 Send web request는 `POST https://api.github.com/repos/OWNER/JiraGithubHookTest/dispatches`에 숨김 Authorization과 JSON Content-Type을 설정합니다. GitHub에 전달하는 형식은 [6개 요청 본문](../jira/commands.example.json)을 따릅니다. GitHub 인증은 해당 저장소만 허용하고 [repository dispatch](https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event)에 필요한 Contents 쓰기 범위로 제한합니다. 수동 규칙 03·09는 내부 담당자만 실행하도록 제한합니다.

알림 규칙은 아래 순서를 지킵니다.

1. Jira에서 수신 URL과 확인 토큰을 생성합니다. Actions는 `X-Automation-Webhook-Token` 헤더를 사용합니다. 허용 경로는 `https://api-private.atlassian.com/automation/webhooks/jira/a/{cloudId}/{hookId}`입니다. URL에 비밀을 붙이지 않습니다. [Atlassian 웹훅](https://support.atlassian.com/cloud-automation/docs/configure-the-incoming-webhook-trigger-in-atlassian-automation/)
2. 규칙의 범위를 POC와 시험 라벨로 제한합니다. 웹훅의 저장소·키·이벤트·실행·문구·ID를 `pocPending.value`와 비교합니다. 이미 `pocSlackLast`에 기록한 이벤트는 제외합니다.
3. 고객이 들어오지 않는 내부 시험 채널에 진행 알림용 Slack 앱을 초대합니다. Jira에서 `chat:write` 권한의 봇 토큰을 숨김 헤더에 입력해 [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/)를 호출합니다. 본문은 티켓 키, 처리 결과, Jira 링크와 저장소·실행 번호로 제한합니다.
4. 응답을 기다리고 HTTP 200, `ok=true`와 채널을 확인합니다. `pocSlackLast` 저장 요청에는 Jira 권한의 별도 숨김 Authorization을 사용합니다. 응답의 채널·메시지 시각과 호출 때 받은 확인값을 넣습니다. [Jira 속성 API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-properties/)
5. Jira의 감사 기록과 Slack 실제 메시지, 해당 GitHub 실행, 컨트롤러가 서명한 `poc.receipt-…`를 대조합니다. 웹훅 접수 응답만으로 완료 처리하지 않습니다.

## 6. 실행 순서

1. `node scripts/check-connectivity.mjs`로 로컬에서 공개 실행과 Slack 응답만 대조할 수 있습니다. `node scripts/readiness.mjs`는 현재 프로세스의 설정 모양을 로컬에서 확인합니다. 누락됐으면 코드 2입니다. 로컬에는 GitHub secrets가 자동 전달되지 않습니다. 이 도구가 성공해도 인증과 원격 연결은 확인되지 않습니다.
2. 시험용 설정과 담당자 점검을 마친 뒤, GitHub Actions의 PoC Trusted Controller를 main에서 수동 실행합니다. `preflight`는 실제 GitHub 보호 규칙·환경과 Jira 요청 유형·필드·상태를 읽습니다. 짧게 사용하는 GitHub App 토큰을 발급·폐기하고 업무 데이터와 Slack은 변경하지 않습니다.
3. `smoke`와 실제 합성 개선 티켓 키를 선택해 전용 시험 채널에서 수신 확인을 검증합니다. 이후 신규 합성 요청으로 2단계를 시험합니다. 규칙을 만들기 전에 생성한 건은 접수 이벤트가 소급되지 않으므로 `intake`로 시험합니다.
4. [실습 순서](tutorial.md)에 따라 담당자가 계획·승인자 필드를 작성하고 03을 실행합니다. 고객 공개용 계획을 작성한 뒤 내부 승인합니다. 04 후 고객 승인, 개발자의 작업 시작과 PR 생성, 다른 검토자의 승인을 확인합니다. 승인 직후 Jira 내부 초안을 확인한 뒤 담당자가 `merge-develop`과 개발 PR 번호로 통합합니다.
5. 릴리스 요청을 만들고 08에서 09, 10까지 진행합니다. 후보 시험이 진행 중이어서 시간 초과가 났다면 해당 RC의 실제 PR 번호로 `draft-release`를 다시 실행합니다. [실측 체크리스트](REPRODUCE.md)에서 각 성공 증거를 수집합니다.

## 7. 중단과 복구

- **중단** 시 먼저 Jira 규칙과 `POC_LIVE_ENABLED`를 끕니다. 진행 중인 실행, 이슈 속성, 원격 브랜치, Slack 채널을 재조회합니다. 중단만으로 이미 쓴 결과가 취소되지는 않습니다.
- **브랜치·상태·초안**은 원본을 확인한 뒤 같은 키로 `prepare`, 같은 PR 번호로 `sync-pr`나 `report`를 재실행합니다. 기존 브랜치나 내부 메모의 소유자·서명이 맞지 않으면 수동 조사합니다.
- **후보 실패**는 Jira 내부 검증 중단 기록과 실제 CI를 확인합니다. 코드·선택·기준 변경 시 새 버전과 새 요청으로 다시 시작합니다. 에러가 사라졌더라도 기존 승인을 재사용하지 않습니다.
- **통합 후 Jira 실패**는 원래 키와 PR로 `merge-develop` 또는 `publish-release`를 재실행합니다. 서명된 실행 의도와 같은 SHA 및 Git 이력이 확인돼야 기록 보완을 진행합니다.
- **Slack 결과 불명**은 Jira 감사 기록, 정확한 채널과 미확인 이벤트를 조사합니다. 메시지가 있으면 확인 응답 기록을 복구한 뒤 같은 작업을 재실행합니다. 결과를 증명할 수 없으면 발송을 보류합니다. 자동 재전송으로 중복을 만들지 않습니다.
- **서명키 변경**은 기존 상태 검증에 영향을 줍니다. 키를 교체해야 하면 진행 중 요청을 먼저 정리하고, 원본 감사 기록과 Git 상태에서 수동으로 재조정합니다. 서명 오류를 무시하는 코드는 두지 않습니다.


## 고객용 개인 승인 앱 추가 설정

공개 시험은 저장소 변수 `POC_PRIVATE_CODE=false`로 두고 보호 환경 비밀값 `POC_APPROVAL_ORIGIN`과 `POC_APPROVAL_KEY`는 비웁니다. 개인 승인 앱을 사용하려면 별도 비공개 저장소와 고객 포털 전용 계정을 준비하고 고객의 코드 접근 권한을 점검합니다. 비공개 모드는 `POC_PRIVATE_CODE=true`와 `POC_SETUP_JSON`의 `privateCode`, `customerPortalOnlyVerified`를 모두 true로 설정합니다. 고객의 GitHub 이름을 `customerGithubLogin`에 지정해 권한 없음을 조회합니다. 해당 계정이 실제로 없는 경우에 한해 이름을 생략하고 `customerHasNoGithubAccount=true`를 기록합니다.

전용 HTTPS 원점과 임의로 생성한 32바이트 키를 승인 앱과 보호 환경에만 둡니다. Jira 서명키와 분리합니다. [승인 앱 안내](miniapp.md)의 계정 매핑, 패키지 재생성, `--check`와 접근 검토를 완료합니다. 별도 구성 없이 예시 앱을 설치하거나 채널에 메시지를 보내지 마세요.
