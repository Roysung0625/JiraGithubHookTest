# 구조와 전체 hook

## 목표 흐름

~~~mermaid
flowchart TD
  A[가상 고객 요청] --> B[Jira 내부 계획 승인]
  B --> C[feature/KEY 준비]
  C --> D[고객 개발 승인 또는 반려]
  D --> E[개발자가 PR 직접 생성]
  E --> F[Jira 초안 / 실제 시험 상태]
  F --> G[독립 reviewer의 현재 SHA 승인]
  G --> H[자동 완료보고 / squash develop]
  H --> I[release base에서 선택 A/C cherry-pick]
  I --> J[후보 전체 시험]
  J --> K[고객 release 승인]
  K --> L[SHA / 선택 / base 재검증]
  L --> M[release CAS 및 readback]
  M --> N[선택 티켓 완료 / Jira→Slack]
~~~

이 그림은 설계와 구현 경로입니다. 실제 연결 완료를 뜻하지 않습니다. Jira UI에서 확인한 두 workflow는 [JIRA.md](JIRA.md)에 별도로 기록했습니다.

## hook과 구현 파일

| 출발 이벤트 | 명령/경로 | 구현 및 효과 |
|---|---|---|
| 요청 접수 | Jira request-created rule | synthetic POC 요청만 대상으로 Jira가 Slack 접수 알림; blueprint |
| 내부 native 계획 승인 | repository_dispatch, prepare | branch intent 저장→GitHub ref 생성/readback→branch.created callback |
| 승인 단계 진입 준비 | bind-approval | 정확한 scope 또는 release 후보 binding을 pending context로 기록. 승인 자체를 만들지 않음 |
| 개발자 PR 생성/수정/종료 | pr-signal.yml→workflow_run→sync-pr | PR를 재조회하고 Jira 초안 갱신. 초안은 NOT VERIFIED이며 통합 권한이 아님 |
| PR review submitted/dismissed | review-signal.yml→workflow_run→report | native 승인과 지정된 타인 reviewer의 현재 SHA를 다시 확인. 유효 승인 완료보고 또는 이전 보고 무효화 |
| CI 완료 | ci.yml→workflow_run→report | 실제 test conclusion·run·SHA 증거를 보고. 실패를 성공으로 바꾸지 않음 |
| 개발 통합 요청 | merge-develop | 승인·시험·base 재확인, expected head의 squash, readback과 develop receipt |
| 이미 merge된 PR 이벤트 | sync-pr | 승인 intent가 있는 merge만 복구. 외부 수동 merge에 승인/통합 receipt를 꾸며내지 않음 |
| 선택 후보 요청 | build-rc | 명시한 티켓들의 squash commit만 release base에서 cherry-pick. rc 생성은 expected-absent lease |
| 고객 release 승인 뒤 통합 요청 | publish-release | exact 후보와 승인, 폼 선택/SHA/base, 시험, 현재 ref를 재조회하고 CAS 수행 |
| branch/release 성공 | Actions→Jira incoming webhook | 엄격한 event 검증→Jira Slack 전송→applied receipt; HTTP 200만으로 성공 아님 |

Jira→GitHub 명령 예시는 [commands.example.json](../jira/commands.example.json), 수신·Slack 규칙은 [blueprint.json](../jira/blueprint.json)에 있습니다. 이 파일들은 비밀 없는 검토용 template이며 생성된 live Automation rule이 아닙니다.

## 코드 구성

| 파일 | 책임 |
|---|---|
| lib/policy.mjs | key/repo/synthetic, native 승인·reviewer·SHA, 명시 의존성, release binding, 알림 schema |
| lib/controller.mjs | 위 명령의 순서, 이중 확인, intent/receipt, 부분실패 복구 |
| lib/github.mjs | 불변 SHA diff, PR/review, 실제 checkout SHA step·전체 시험 step 증거, 서버 보호규칙 사전 확인 |
| lib/git-ops.mjs | 임시 repo, 단일 부모 squash commit, sample 경로 제한, deterministic cherry-pick, ref lease |
| lib/jira.mjs | issue property, native approval 최신 resource, 내부 ADF 보고, 상태 transition/readback |
| lib/jira-mapping.mjs | 폼 snapshot을 scope digest에 포함, release 폼의 version/selection/SHA/base 일치 검사 |
| lib/configuration.mjs | 보호 환경의 repository/site/actor 설정 읽기. 파일 비밀 읽기·네트워크 없음 |
| lib/live.mjs | 실연동 사전 조건, 정확한 origin, webhook의 pending/applied·불명확 전달 차단 |
| lib/report.mjs | 요청/범위/PR 파일/실제 시험/승인자·시각·SHA/통합/잔여 보고와 수동 영역 보존 |
| scripts/control.mjs | 신뢰된 Actions 진입점, 허용 이벤트·발신자 검증과 명령 dispatch |
| config/policy.json | 기본 비활성 정책 |
| config/jira-mapping.example.json | 환경별 UI ID 예시, 검증·활성화 false, transition ID null |
| .env.example | 사용자 보안 입력 변수 이름만 제공; 자동 로드하지 않음 |

## 실행과 secret 경계

main은 controller 소스의 신뢰 브랜치이고 develop은 feature 통합 대상입니다. release는 선택 후보의 통합 대상입니다. Controller가 읽는 코드는 github.workflow_sha에 고정하며 PR의 head 소스나 artifact를 실행하지 않습니다. PR/CI job은 Jira·Slack secret을 참조하지 않습니다. Git 자식 프로세스에는 Jira/Slack 환경값·상속된 Git 주입 변수·NODE_OPTIONS를 넘기지 않습니다.

Controller workflow는 POC_REPOSITORY 일치, public repo, POC_LIVE_ENABLED=true, main ref를 요구합니다. 코드 preflight는 policy.liveEnabled, 확인된 exact JIRA_BASE_URL, 환경 보호 및 필요한 승인 설정을 다시 검사합니다. 새 공개 snapshot은 모두 false이므로 main 게시 자체가 hook·상태 변경·배포를 실행하지 않습니다.

실제 hook에서는 repository_dispatch의 approved 같은 외부 boolean을 신뢰하지 않습니다. POC/synthetic/repo/발신자만 검증한 후 서비스를 다시 조회합니다. 계정과 secret은 보호된 poc-control 환경에서만 설정하고 원문을 로그·보고서·채팅에 남기지 않습니다.

## 승인과 후보의 무효화

Native 승인은 scope digest 또는 후보 binding에 연결하며 최신 같은 단계의 approval resource를 확인합니다. 지정된 모든 native 승인자가 승인해야 합니다. PR 승인은 PR 작성자와 다른 allowlisted reviewer의 현재 head SHA만 인정합니다. 새 commit·dismissal·changes requested는 이전 승인을 무효화합니다.

Release binding에는 버전, base, 후보 SHA, 순서가 있는 명시 선택 목록, squash/PR/head, 각 scope digest와 보고서 snapshot이 포함됩니다. 후보 전체를 시험하며 A가 제외된 B에 의존하면 중단합니다. B를 자동 추가하지 않습니다. 현재 PoC는 변경된 후보에 새 release 요청과 새 버전을 사용합니다.

## 보고와 실패 복구

초안은 PR별, 승인 완료보고는 PR+SHA별 멱등 key를 사용합니다. 자동 영역 밖의 수동 ADF는 보존합니다. 같은 티켓에 더 최신 PR이 생겨도 과거 후보는 자신이 포함한 PR의 보고서 snapshot만 갱신합니다.

develop은 merge intent와 PR readback으로 이미 성공한 squash를 복구합니다. release는 승인 intent, 통합 receipt, candidate ancestry로 이미 성공한 통합의 Jira 마무리를 재개합니다. 기록이 없거나 unrelated history이면 새 통합/완료를 하지 않습니다. 어떤 복구도 새 승인을 만들어내지 않습니다.

Slack 전송은 Jira Automation의 성공과 applied receipt를 확인해야 합니다. pending 뒤 결과가 불분명하면 audit·채널 확인 전 재전송을 막습니다. 여러 서비스에 걸친 exactly-once 보장은 주장하지 않습니다.
