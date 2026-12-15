# Jira 수동 규칙 03·09 점검

이번 POC에는 규칙 7개가 이미 비활성으로 들어 있습니다. 03은 내부 계획 승인 준비, 09는 릴리스 승인 준비입니다. 기존에는 두 수동 트리거에 실행자 확인이 없습니다. 실제 연결 전에 두 규칙의 프로젝트 검사 바로 뒤에 `{{initiator.accountId}}`와 지정 내부 담당자의 Jira 계정 ID가 같은지 비교하는 조건을 둡니다. 자동화가 동작하는 계정과 수동으로 버튼을 누른 사람은 다를 수 있습니다.

## 브라우저 없이 점검하기

[로컬 명령](../scripts/guard-manual.mjs)은 [Atlassian Automation 규칙 관리 API](https://developer.atlassian.com/cloud/automation/rest/api-group-rule-management/)를 사용합니다. 일반 Jira 이슈 연결과 별도인 [API 토큰 인증](https://developer.atlassian.com/cloud/automation/security/authentication/)이 필요합니다. 현장 관리자에게 권한이 있는 세션에서만 실행합니다. 이 도구에 필요한 관리자 자격증명은 GitHub Actions에 저장하지 않습니다.

1. `POC_IMPORT_TARGET_JSON`에 설치 당시의 `repository, channel, cloudId, projectId, actor, jiraOrigin`과 허용할 내부 담당자 `manualInitiator`를 넣습니다. 회사나 실제 고객의 사이트는 대상이 아닙니다. 설치 당시 프로젝트 ID 10001만 지원합니다. 생성 도구에서 `manualInitiator`를 생략하면 `actor`가 기본이지만, 관리 명령은 두 값을 명시해야 합니다.
2. 로컬 비밀 관리 도구로 `POC_AUTOMATION_EMAIL`과 `POC_AUTOMATION_TOKEN`을 해당 프로세스에만 제공합니다. 명령행, 파일, 공개 로그에 토큰을 기재하지 않습니다. 값이 없으면 `MANUAL_INPUT_REQUIRED`에서 중단됩니다.
3. 기본 명령은 해당 프로젝트의 요약을 검색한 뒤 대상 둘만 읽습니다. 중복, 활성 상태, 변경된 소유자나 구성, 채워진 헤더, 대상 URL 차이, 다른 JQL이면 중단합니다. 출력에는 규칙 번호와 판정만 포함합니다.

~~~powershell
node scripts/guard-manual.mjs
~~~

`CHANGE_NEEDED`가 나오면 해당 규칙의 실행자 조건이 없습니다. `ALREADY_GUARDED`는 같은 조건이 있습니다. 관리자가 비교 결과와 담당자를 확인한 뒤에만 다음 명령을 사용합니다.

~~~powershell
node scripts/guard-manual.mjs --apply-disabled
node scripts/guard-manual.mjs
~~~

적용은 두 규칙 모두 사전 검사한 후 개별 변경 직전 재조회, 기존 UUID에 PUT, 다시 GET 순서입니다. 기존 구성 ID를 유지하고 새 조건에만 ID를 생략합니다. 비활성을 유지하며 규칙 생성·삭제·실행, 자격증명 주입, Slack 발송은 수행하지 않습니다. 두 PUT은 한 트랜잭션이 아닙니다. 일부만 반영됐거나 응답이 끊기면 기본 점검부터 다시 실행합니다. 동시에 다른 관리자가 수정하는 동안 적용하지 않습니다. 응답 구조나 마스킹 방식이 다르면 변경하지 않고 실제 규칙을 대조합니다.

실제 관리자 API 실행은 **NOT_RUN**입니다. [모의 시험](../test/manual-rules.test.mjs)에서 두 번째 규칙이 달라도 첫 번째를 건드리지 않는 동작, 페이지 처리, 변경 직전 검사, 부정확한 저장 응답, 중복 적용을 확인합니다. 이 명령을 실행해도 GitHub·Jira·Slack의 [나머지 연결 설정](SETUP.md)은 별도로 필요합니다.

## 메시지 없이 HTTP 경로 확인

~~~powershell
node scripts/check-connectivity.mjs
~~~

이 명령은 [고정된 공개 실행](../evidence/github-observed.json)의 번호·SHA·성공 여부를 [GitHub 실행 조회](https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run)로 대조합니다. 이어서 [Slack api.test](https://docs.slack.dev/reference/methods/api.test/)에 빈 POST를 보내 HTTP 200과 불리언 `ok=true`를 확인합니다. 최신 번호와 40자리 head SHA를 두 인수로 지정해도 됩니다. 로그인, 쿠키, 티켓 본문, 토큰, 채널 전송이 없습니다.

[로컬에서 실제로 받은 응답의 요약](../evidence/public-http.json)은 로컬 네트워크의 확인 결과입니다. 동일한 두 요청을 포함하는 별도 Jira 수동 진단 예시는 `readOnlyCheck`에서 생성합니다. 비활성 예시이며 기설치된 7개에는 포함되지 않습니다. Jira 발신 여부는 실제 감사 기록과 응답으로, Slack 발송은 해당 채널에서 메시지와 영수증을 조회해 확인합니다.
