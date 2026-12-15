# 고객 승인 미니앱 사용 안내

**기존 고객 승인 담당자 한 명**이 개발 전 계획과 최종 반영을 각각 결정합니다. Slack 개인 메시지와 Teams 개인 채팅에 같은 개요를 보냅니다. 한 곳에서 **승인하시겠습니까?** 아래의 **예** 또는 **아니오**를 누릅니다. Jira의 해당 승인 회차에 결과를 확인하면 두 곳 모두 결정 상태로 바뀌고 버튼이 사라집니다.

[오프라인 실습](../evidence/approval-preview.html) · [10단계 교육](tutorial.md) · [설치 파일](miniapp-package.md) · [Teams 설정](miniapp-teams.md) · [Slack 설정](miniapp-slack.md)

## 지금 바로 확인할 수 있는 것

| 단계 | 고객에게 보이는 정보 | 예 | 아니오 |
| --- | --- | --- | --- |
| 5. 개발계획 | 제목, 변경 개요, 고객 영향, 예정 일정, 응답 기한 | 개발 대기 | 계획 보완과 내부 재승인 |
| 9. 최종 반영 | 같은 항목과 반영 건수, 검토·시험 결과, 복구 안내 | 반영 대기 후 Actions가 검증하고 통합 | 승인안 보완과 새 승인 회차 |

예를 눌러도 즉시 배포되지 않습니다. 최종 반영은 승인한 후보와 실제 Git 이력, CI 결과가 모두 일치해야 진행됩니다. 8단계의 PR 검토와 상세 완료보고 초안은 내부 업무입니다. 2·4·10단계의 Jira 발신 진행 알림도 별도의 **내부 Slack 채널**로 전달합니다. 고객을 이 채널에 초대하지 않습니다.

현재 제공 범위는 **설치 예시, 소스와 로컬 검증**입니다. 가상 주소와 가상 ID를 사용한 예시로 외부 메시지가 전송되지 않습니다. 개인 앱 등록, 공개 HTTPS 연결, 실제 고객 계정의 승인 위임, 비공개 저장소 권한과 실제 고객 클릭은 `NOT_RUN`입니다.

## 로컬 재현

Node.js 20.20 이상과 Git을 준비하고 소스 루트에서 실행합니다. 패키지 설치나 계정이 필요 없습니다. 출력 폴더와 미리보기 파일은 새 이름을 사용합니다.

~~~sh
node miniapp/preview.mjs approval-practice.html
node miniapp/package.mjs plan-check-example
node miniapp/package.mjs --check plan-check-example
node miniapp/check-plan.mjs development config/approval-development.example.txt
node miniapp/check-plan.mjs release config/approval-release.example.txt
node scripts/scenario.mjs --cards
~~~

첫 명령으로 만든 HTML은 독립적인 실습 파일입니다. 실제 카드에 사용한 문구와 두 단계의 예·아니오 동작을 연습할 수 있습니다. **다시 선택**은 연습할 때만 쓰는 기능입니다.

마지막 명령은 임시 Git 저장소와 로컬 HTTP 서버를 사용합니다. HMAC으로 서명한 Slack 요청과 임시 RSA 키로 서명한 Teams 요청을 실제 처리 코드에 전달합니다. 사용자의 계정, 서비스 응답과 토큰은 시험용입니다. [실행 예시](../evidence/approval-cards.json)에서 6회 요청, 두 채널 합계 12건 발송과 12건 갱신, 두 번째 응답 6건 무시, JSM 결정 6건, A·C만 반영된 결과를 확인합니다. 외부 서비스 요청은 0건입니다.

## 고객 문안은 공개 전에 검사하기

내부 계획 담당자가 기술 자료를 검토하고 고객에게 설명할 문안을 직접 작성합니다. PR 설명을 잘라 붙이거나 완료보고를 그대로 전송하지 않습니다. 문안을 별도 UTF-8 텍스트 파일로 저장하고 위의 `check-plan.mjs`로 검사합니다. 파일 이름과 원문은 출력하지 않습니다. `format: PASS`는 서식만 확인한 결과입니다. 게시하기 전 담당자가 고객명·일정·업무상 비밀을 직접 검토해야 합니다.

**개발계획**은 [예시 파일](../config/approval-development.example.txt)과 같이 별도 JSM 공개 댓글로 작성합니다. 지정한 내부 담당자가 작성한 해당 제목의 최신 댓글이 사용됩니다. JSM에 표시된 본문과 Jira 원본 서식의 작성자·본문을 대조합니다. 요약 뒤에 링크가 숨겨져 있거나 원문이 달라지면 중단합니다. 내부 상세는 `내부 개발 계획 초안`으로 시작하는 비공개 메모에 씁니다.

~~~text
고객 개발계획
제목 접수 번호 안내 개선
개요 접수를 마치면 요청 번호를 한 번만 보여 줍니다.
영향 고객이 문의 내역을 더 쉽게 찾을 수 있습니다.
일정 승인 다음 영업일에 개발을 시작합니다.
~~~

**최종 반영**은 [예시 파일](../config/approval-release.example.txt)처럼 릴리스 요청의 `customfield_10065`에 작성합니다. 내부 기술 복구 절차는 별도 내부 메모에 둡니다.

~~~text
고객 반영계획
제목 접수 번호와 처리 예정일 안내
개요 접수 화면에 요청 번호와 예상 처리 영업일을 함께 표시합니다.
영향 접수 완료 화면의 안내 문구가 바뀝니다.
일정 12월 20일 오전 6시부터 30분간 진행합니다.
복구 문제가 생기면 이전 화면으로 되돌립니다.
~~~

각 행은 항목명, 공백 한 칸, 내용 순입니다. 제목 70자, 개요 240자, 영향 160자, 일정 100자, 복구 160자까지 허용합니다. 한글 완성형 음절을 포함하고 숫자·공백·쉼표·가운뎃점·퍼센트·문장 끝 마침표를 쓸 수 있습니다. 영문, URL, 연속 7자리 이상 숫자, 경로, 코드 표기, 일부 기술 용어와 숨은 글자는 제한합니다. 실제 반영 요청에는 링크 서식과 첨부를 허용하지 않습니다. 이 검사는 [카드 생성과 같은 판독기](../lib/customer-overview.mjs)를 사용합니다.

## 설치 전 확인할 권한

**비용과 제약** 2026-12-16에 확인한 GitHub 문서상, 여기서 사용하는 [보호 브랜치](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)와 [Actions 환경·환경 비밀값](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)을 **비공개** 저장소에서 함께 사용하려면 개인은 Pro, 조직은 Team 또는 Enterprise가 필요합니다. 무료 공개 합성 시험과 로컬 실습에서는 코드 접근 제한을 실제로 입증할 수 없습니다. 유료 변경과 새 인프라 생성은 하지 않았습니다.

1. 현재 공개 합성 저장소의 코드는 누구나 읽을 수 있습니다. 코드 접근 제한을 검증하려면 별도 **비공개** 시험 저장소를 준비합니다. 이름은 `OWNER/JiraGithubHookTest` 형식을 사용합니다. 두 시스템의 접근 권한을 따로 관리합니다. [GitHub 공개 범위](https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories)
2. [설정과 보호 규칙](SETUP.md)을 적용합니다. `POC_PRIVATE_CODE=true`와 `setup.privateCode=true`를 맞춥니다. 고객의 GitHub 로그인명을 `customerGithubLogin`에 넣습니다. 저장소 공개 범위가 private이고 해당 사용자의 읽기 권한이 없다는 응답이 확인돼야 합니다. API가 권한을 확인하지 못하면 중단합니다. 고객에게 계정이 실제로 없음을 확인한 경우에만 로그인 항목을 제거하고 `customerHasNoGithubAccount=true`를 설정합니다. [권한 조회](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user)
3. 고객은 JSM 고객 화면만 이용할 수 있도록 설정합니다. 여기서 포털 전용은 허용하는 업무 범위입니다. Atlassian의 [두 고객 계정 유형](https://support.atlassian.com/user-management/docs/manage-jira-service-management-customer-accounts/) 중 어느 쪽이든 OAuth에 동의할 수 있다고 가정하지 않습니다. 앱 시험에는 고객 역할만 가진 Atlassian 계정으로 동의·승인 권한을 먼저 검증합니다. 프로젝트 탐색, 이슈 속성, 내부 댓글, 개발 패널, 운영 채널을 열 수 없도록 합니다. 고객과 같은 권한으로 새 합성 요청과 포털 알림을 검토한 후 `customerPortalOnlyVerified=true`를 설정합니다. 이 값은 수동 확인 기록입니다. 예전에 만든 링크, 다른 사람이 쓴 글과 이미 발송한 메일은 자동으로 제거되지 않습니다.
4. 관리자나 서비스 계정이 고객 대신 응답하지 않습니다. [계정 매핑](../config/approval-server.example.json)을 한 명씩 대조합니다.

| 역할 | 구성 항목 | 실제 확인 |
| --- | --- | --- |
| 최고 승인자 | `customer`, `POC_CUSTOMER_APPROVERS_JSON`의 유일한 값 | JSM 개발·최종 승인 필드와 실제 회차의 유일한 고객 accountId |
| 같은 고객의 Slack | `slack.teamId`, `slack.approverId` | 설치한 워크스페이스의 고객 회원 ID와 1인 DM |
| 같은 고객의 Teams | `teams.tenantId`, `teams.approverId`, `teams.conversationId` | Entra 사용자 Object ID와 고객 한 명의 개인 대화 |
| 내부 담당자 | `planner`, `POC_PLAN_APPROVERS_JSON`의 유일한 값 | 계획 작성·내부 승인 계정. 고객과 구분 |
| 코드 검토자 | `POC_REVIEWERS_JSON` | 최신 PR 작성자와 다른 내부 검토자 |

## 등록 파일과 서버 설정

1. [설치 패키지 만들기](miniapp-package.md)를 따라 공개 HTTPS 원점, 조직 정보와 실제 앱 ID를 넣어 파일을 다시 생성합니다. 예시의 `EXAMPLE_ONLY`는 등록 시험 자료입니다. [Slack](miniapp-slack.md)에는 JSON을, [Teams](miniapp-teams.md)에는 ZIP을 등록합니다. 두 파일에는 비밀값과 고객 ID를 넣지 않습니다.
2. [서버 설정 예시](../config/approval-server.example.json)를 저장소 외부의 접근 제한 폴더에 복사합니다. 포트 기본값은 4080입니다. `setup`은 보호 환경의 `POC_SETUP_JSON`과 같은 값이어야 합니다. 실제 시험은 `synthetic=true`인 합성 자료로 제한합니다. 기본값 `enabled=false`는 준비를 마친 뒤에만 변경합니다.
3. `startKey`와 `ledgerKey`에는 각각 따로 생성한 임의의 32바이트를 소문자 16진수 64자리로 인코딩합니다. `startKey`만 Actions 보호 환경의 `POC_APPROVAL_KEY`와 공유합니다. `POC_APPROVAL_ORIGIN`은 경로·포트·끝 슬래시가 없는 동일 HTTPS 원점입니다. `ledgerKey`는 서버에만 두고 `POC_STATE_SIGNING_KEY`는 Actions에만 둡니다. 서버는 GitHub 토큰을 사용하지 않습니다.
4. `slack`과 `teams` 항목은 각 설치 안내를 따릅니다. Teams의 `appId`는 Azure Bot의 Microsoft App ID입니다. Slack 앱 권한은 `chat:write`입니다. 승인용 봇과 내부 알림용 자격증명을 분리합니다.
5. `jira.readerEmail`, `jira.readerToken`은 승인 정보·필드·내부 계획·이슈 속성을 조회할 수 있는 전용 Jira 계정입니다. 이 경로는 GET 요청만 허용합니다. `jira.cloudId`는 해당 사이트의 Cloud ID입니다.
6. `jira.customerTokenFile`은 별도 비공개 파일의 절대 경로입니다. 이 안에는 승인자 본인이 동의한 Atlassian OAuth 2.0 접근 토큰만 둡니다. [사용자 위임과 사이트 확인](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/)과 [JSM 승인 조회·응답 API](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/#api-rest-servicedeskapi-request-issueidorkey-approval-approvalid-post)를 따릅니다. `read:me`와 서비스 요청 읽기·쓰기 범위인 `read:servicedesk-request`, `write:servicedesk-request`를 확인합니다. 고객 계정의 동의 가능 여부와 실제 권한은 환경에서 확인해야 합니다. 동의 화면과 갱신은 외부에서 관리하며 이 서버는 매 응답 직전에 파일을 다시 읽습니다. 위임을 받을 수 없으면 카드를 활성화하지 않고 고객이 JSM에서 직접 결정합니다.

## 서버 시작과 확인

아래 PowerShell 예시의 환경 변수에는 **설정 파일 경로**만 지정합니다. 원본 설정 예시나 저장소 안의 실제 설정 파일로는 서버가 시작되지 않습니다.

~~~powershell
node miniapp/server.mjs --check $env:APPROVAL_CONFIG_PATH
node miniapp/server.mjs $env:APPROVAL_CONFIG_PATH
~~~

`--check`는 설정과 토큰 파일의 형식만 검사합니다. 정상 실행 시 `127.0.0.1`에서만 수신합니다. 별도 HTTPS 프록시가 아래 POST 세 경로의 헤더와 본문 바이트를 그대로 전달해야 합니다. 인증 헤더·본문·쿼리를 로그로 남기지 말고 요청 크기와 호출 빈도를 제한합니다. 내부 상태 확인 경로는 공개하지 않습니다.

| 경로 | 발신자와 확인 항목 | 처리 |
| --- | --- | --- |
| `POST /approvals/start` | 보호된 Actions의 시각과 본문 HMAC | 현재 승인 회차를 다시 확인해 발송합니다. HTTP 202의 `sent`가 2여야 두 채널 성공입니다. |
| `POST /slack/actions` | Slack 원본 서명, 시각, 앱·워크스페이스·회원, 원래 DM 수신증 | 첫 응답을 기록하고 접수 응답을 반환합니다. |
| `POST /api/messages` | Bot Connector 토큰 서명, 앱, 서비스 주소, 테넌트와 개인 대화 | 승인 버튼 호출을 확인하고 접수 응답을 반환합니다. |
| `GET /healthz` | 로컬 상태 확인 | `ready`만 반환합니다. 외부 연결 성공을 의미하지 않습니다. |

서버가 `/me`와 `/oauth/token/accessible-resources`로 고객과 사이트를 대조합니다. 첫 응답 직후 최신 요청, 계정과 JSM 회차의 `canAnswerApproval`을 다시 확인합니다. 고객 자격으로 `approve` 또는 `decline`만 제출합니다. [카드 기한](../miniapp/deadline.mjs)은 한국·일본 시간으로 표시합니다. 카드 응답은 JSM 승인 요청을 연결한 시점부터 72시간 동안 유효하며, 대상 내용이나 승인 회차가 바뀌면 새 승인이 필요합니다. 포털 먼저 응답·네트워크 지연·중복 클릭은 JSM 재조회 결과를 따릅니다. 60초마다 확인해 표시를 갱신합니다.

## 문제 발생 시

| 표시 또는 증상 | 확인 및 조치 |
| --- | --- |
| `OVERVIEW_…` | 공개 전에 검토한 문안과 Jira에 저장된 줄바꿈, 작성자, 첨부와 링크 표시를 비교합니다. |
| `APP_NATIVE_REQUIRED` | 전환 뒤 JSM 회차가 나타날 때까지 조회만 최대 세 번 재시도합니다. 여전히 없으면 상태·회차명·승인자·시간을 확인합니다. |
| `APP_PARTIAL_DELIVERY_CHECK_RECEIPTS` | 한 곳의 수신증만 확인됐습니다. 한쪽에서 이미 답할 수 있으므로 무작정 다시 보내지 않습니다. |
| `APP_CONFIRMATION_REQUIRED` 또는 응답 유실 | 원본 대화와 JSM 회차를 먼저 대조합니다. 자동 재발송을 하지 않습니다. 필요하면 담당자가 포털의 원래 승인 절차를 안내합니다. |
| 처리 결과 확인 필요 | JSM 승인 원본과 고객 위임 만료 여부를 점검합니다. 제출 결과가 불분명하면 같은 결정을 재전송하지 않습니다. |
| 잠금 파일 존재 | 기존 서버와 진행 중인 쓰기 여부를 확인합니다. 기록과 키를 보존하고 [저장·복구 주의사항](database/index.md)을 따릅니다. |

일시 중단 시 새 요청과 외부 콜백 유입을 중단하고 Ctrl+C로 종료합니다. [연동 중단 절차](SETUP.md)를 함께 적용합니다. 진행 중인 결정과 이미 반영된 Git 이력을 확인합니다. 이 PoC는 단일 서버와 로컬 파일 저장을 사용합니다.

## 설치 후 인수 점검

- 새 합성 안건을 이용해 비공개 저장소와 내부 보고서에 고객이 접근할 수 없는지 직접 확인합니다.
- 두 시점에 같은 고객에게만 카드가 도착하는지 봅니다. 하나의 채널에서 반려하고 보완한 새 회차에 다른 채널로 승인합니다.
- 다른 사용자, 이전 카드, 반대 응답을 시험합니다. JSM 한 회차에 고객 결정이 하나만 남고 양쪽 버튼이 없어야 합니다.
- 8단계 내부 초안이 개발 PR 승인 직후 생성되는지와 10단계 선택 내용·시험 결과·승인 SHA가 일치하는지 대조합니다. 내부 알림은 Jira 감사 기록과 Slack 수신 기록으로 별도 확인합니다.

[전체 구조](architecture.md) · [실제 검증 범위](STATUS.md) · [재현 절차](REPRODUCE.md)
