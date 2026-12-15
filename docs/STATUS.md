# 연동 검증 현황

2026-12-16 JST 기준으로 **로컬 Git과 서비스 모의 응답을 조합한 10단계가 통과**했습니다. GitHub 호스팅 CI에서도 같은 시나리오를 실행했습니다. 실제 Jira 요청, 워크플로 저장, 규칙 7개 비활성 가져오기와 Slack 단독 전송은 확인했습니다. 고객용 Teams·Slack 설치 예시를 만들고 로컬 HTTP로 카드와 응답을 검증했습니다. **Jira 이벤트가 GitHub Actions를 시작하고 고객 승인 후 실제 release 및 Slack까지 이어지는 경로는 미검증**입니다.

## 실측과 시험 결과

| 항목 | 결과 | 근거와 구분 |
| --- | --- | --- |
| 로컬 Node 시험 | PASS | [실행 건수와 도구 버전](../evidence/verification.json), [개별 시험](../evidence/tests.tap) |
| 임시 Git | PASS | A·B·C를 develop에 통합한 뒤 A·C 두 커밋만 선택. 승인 후보와 최종 SHA 일치. [결과](../evidence/demo.json) |
| GitHub 호스팅 CI | PASS | [PR #1](https://github.com/Roysung0625/JiraGithubHookTest/pull/1)의 [고정 검증 실행](https://github.com/Roysung0625/JiraGithubHookTest/actions/runs/49631299294)은 200/200. [저장한 중간 SHA](../evidence/github-observed.json)와 이후 실행을 구분합니다. |
| 실제 JSM | PASS | 요청 양식 2종과 기존 고객 승인·반려 3건 조회. 신규 개선 요청 4건과 릴리스 초안 1건 생성 및 재조회. PR 웹 링크·비공개 검증 메모도 확인. [세부 내역](JIRA.md) |
| Jira 필드별 대조 | PASS | 두 서비스 화면에 대응하는 JSM 요청과 Jira 이슈를 따로 조회했습니다. 5건의 28개 중 값이 있는 24개와 비어 있는 4개가 일치했습니다. POC-8에 요청 생성 후 첨부한 합성 파일 212바이트를 다시 받아 SHA-256을 비교했습니다. |
| Jira 워크플로와 규칙 | 부분 확인 | 내부 계획 승인·브랜치 준비와 완료 경로를 저장했습니다. 현재 상태에서 가능한 전환을 재조회했습니다. 자동화 7개는 모두 비활성입니다. 수동 규칙 03·09의 실행자 비교는 최신 소스에만 있습니다. |
| 공개 HTTP 응답 | PASS | [조회 기록](../evidence/public-http.json)에서 로컬 코드가 고정된 GitHub 실행 번호·head·성공을 확인했고 Slack `api.test`가 200과 true를 반환했습니다. Jira 발신과 메시지 전송은 포함하지 않았습니다. |
| Slack 연결 | PASS | 확인 시 구성원 1명인 시험 채널에 직접 보낸 합성 접수 메시지 1건을 조회했습니다. |
| PR 승인 직후 보고·갱신 | SIMULATED | 등록 전용 비공개 확인, 현재 SHA 검토, 미확인 조건, 수동 영역 보존, 변경·철회 무효화. [예시](../evidence/approval-example.md) |
| Jira 발신 Slack 알림 | SIMULATED | 2·4·10단계 각 3·3·1건. 실서비스의 Jira 발신 3개 시점은 NOT_RUN |
| 고객 승인 카드 | 로컬 PASS | [합성 시나리오](../evidence/approval-cards.json)에서 6회 승인 요청, 개인 카드 12건 발송·12건 갱신, 반대 응답 6건 무시, 모의 JSM 결정 6건. 외부 전송 0건 |
| 앱 등록과 권한 | NOT_RUN | [Teams와 Slack 설치 예시](miniapp-package.md), [오프라인 실습](../evidence/approval-preview.html)은 준비했습니다. 실제 앱 등록·공개 HTTPS·고객 OAuth 위임·비공개 GitHub에서의 권한 차단 확인은 남아 있습니다. |
| 독립 역할과 승인 후 실제 통합 | NOT_RUN | 고객 승인 담당자, 독립 GitHub 리뷰어, 보호 규칙과 연동 계정이 필요합니다. 실제 기능 PR 승인이나 release 반영은 하지 않았습니다. |
| 배포 | 범위 밖 | 운영 애플리케이션과 인프라에 배포하지 않았습니다. |

[새 관찰 기록](../evidence/service-checks.json)과 [기존 UI 기록](../evidence/services-observed.json)은 확인 시점이 다릅니다. 공개 개인 시험 저장소를 사용했습니다. 조직 계정 구성은 코드와 시험에 포함하지만 조직에서 직접 실행하지 않았습니다.

## 실제 연결에 남은 조건

1. [수동 규칙 03·09](automation-maintenance.md)의 내부 담당자를 지정하고 조건을 보완합니다. 가져올 때 사용한 파일과 최신 파일을 비교하면 자동 생성 ID 이외의 변화는 두 실행자 조건입니다. 실제 설치본 두 개의 관리자 API 변경은 NOT_RUN입니다.
2. Jira에서는 실제 연동 계정과 독립 고객 계정을 배정하고 8개 전환의 실행 권한과 승인 필드를 검증합니다. 새 요청들은 아직 승인 전입니다. GitHub는 검토된 main 도구, develop·release 기준, 전용 App, 보호 규칙과 `poc-control` 환경이 필요합니다.
3. 규칙의 인증 헤더 8개, 수신 웹훅 토큰과 전용 시험 채널용 Slack 앱을 설정합니다. [설치 및 중단 순서](SETUP.md)를 따르며 비밀값은 별도로 관리합니다.
4. [승인 앱 설치 안내](miniapp.md)에 따라 별도 비공개 저장소와 포털 전용 고객, 앱별 고객 매핑을 확인합니다. 현재 공개 합성 저장소에는 읽기 제한이 없습니다. 비공개 저장소에서 현재 방식의 보호 브랜치와 Actions 환경을 함께 쓰려면 [지원 요금제](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)를 확인합니다. 기존 시험용 POC-7에는 이전 웹 링크가 있어 새 승인 시험에 쓰지 않습니다.
5. 서로 다른 담당자가 [원격 재현 절차](REPRODUCE.md)를 수행합니다. 원격 실행 ID, Jira 감사 기록과 Slack 수신 시각을 대조합니다. [단계별 보고서](../evidence/report.html)에서 합성 시험의 기대 결과를 확인할 수 있습니다.

## 적용 한계

- GitHub·Jira·Teams·Slack이 하나의 트랜잭션으로 동작하지 않습니다. 외부 동시 편집이나 쓰기 도중 네트워크 중단 시 원본과 서명된 기록을 대조합니다. 전송이 불명확하면 자동 재시도하지 않습니다.
- 명시적인 선행 티켓과 실제 충돌·시험을 검사합니다. 숨은 기능 의존성은 사람이 확인합니다. 이전 릴리스에 포함된 선행 건을 자동 조회하는 기능이 없어 누락된 선행 건은 보수적으로 차단합니다.
- 합성 프로젝트는 변경 파일을 `sample/` 아래로 제한합니다. PR 파일 목록을 완전히 확인할 수 없거나 300개를 넘으면 중단합니다. Jira 속성이 32,768바이트를 넘는 증거는 저장하지 않습니다. 대규모 사용 전에는 저장·권한·요청량을 다시 설계합니다.
- 기본 실연동 스위치와 공개 예시 설정은 비활성입니다. 이번 결과는 무료 사용량, 운영 환경의 권한 강제, 회귀 없는 현장 설치를 보장하지 않습니다.
