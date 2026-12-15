# 처음부터의 구현·검증 시계열

2026-10-04의 시험 연동을 재현할 수 있도록 목적, 구현, 수정, 실제 UI 확인을 구분했습니다. 고객 문의·코드·시험 티켓은 모두 가상입니다. 실제 서비스 주소, 사용자 계정, 비밀값은 공개하지 않습니다.

Jira 작업 시각은 **JST(UTC+09:00)**입니다. 로컬 시험은 JSON 증거의 UTC 시각을 변환해 병기했습니다. 시각이 없는 사건은 순서만 기록하며 분 단위 시각을 추정하지 않았습니다.

## 1. 목표 확정 — 시각 미기록

가상의 A/B/C 문의를 Jira로 접수하고 내부 계획 승인, feature/티켓키 준비, 고객 개발 승인/반려를 거쳐 개발자가 PR을 직접 만드는 흐름을 목표로 삼았습니다. 지정된 다른 reviewer가 현재 SHA를 승인하면 완료 보고서를 Jira에 등록합니다. 승인과 시험을 다시 확인한 뒤 squash 방식으로 develop에 통합합니다.

릴리스는 develop 전체를 가져오지 않습니다. 현재 release에서 rc/버전 후보를 만들고 선택한 A/C의 squash commit만 cherry-pick합니다. 후보 전체 시험과 고객 release 승인이 끝난 뒤 SHA·선택 목록·base가 그대로인지 재확인하고 release를 통합합니다. 성공 readback 이후 선택된 티켓만 완료합니다. Jira가 Slack에 알릴 시점은 접수, 브랜치 생성 성공, 릴리스 통합 성공입니다.

## 2. 승인 범위와 무료 조건 — 시각 미기록

초기 범위는 개인 공개 시험 저장소, JSM Automation PoC / POC, 가상 데이터와 비-main 개발 작업이었습니다. 이후 게시 대상이 기존 공개 시험 저장소 JiraGithubHookTest로 확정되고, 이 PoC의 소스·문서 게시에 한해 main 반영이 승인되었습니다. 이는 실제 release 통합이나 배포의 자동 승인을 뜻하지 않습니다.

비용은 0원 조건입니다. 새 유료 플랜·체험 신청·카드 입력·유료 AI API·대형 runner·배포를 사용하지 않습니다. 로컬에서는 기존 Node/Git을 사용했고 npm 의존성을 추가하지 않았습니다. 원격 CI는 공개 저장소의 표준 hosted runner로 제한합니다. 기존 서비스 데이터의 공개 전환과 다른 프로젝트 변경도 하지 않습니다.

한 계정의 자기 PR approve는 독립 검토의 증거가 될 수 없습니다. 한 계정 hook smoke, native Jira 승인 UI 시험, 독립 GitHub reviewer 시험을 서로 다른 항목으로 관리합니다.

## 3. 최초 조사와 구현 — 시각 미기록

기존 연결로 개인 시험 저장소 메타데이터를 읽었습니다. 예정된 새 저장소는 당시 조회에서 발견되지 않았고, 다른 저장소를 임의로 대체 사용하지 않았습니다. 지원되는 로컬 브라우저 도구가 제공되지 않아 열린 Jira/Slack 화면 확인을 완료하지 못했습니다. 브라우저 프로필이나 자격증명을 추출하지 않고 독립적으로 가능한 로컬 코드를 작성했습니다.

구현 순서는 다음과 같습니다.

1. policy.mjs에서 POC 키·가상 데이터·정확한 repo·native 승인 context·지정 reviewer·현재 SHA 조건을 정의했습니다.
2. controller.mjs에 브랜치 준비, 승인 보고, develop squash, 선택 후보 구성, 승인된 release 통합과 부분실패 복구를 작성했습니다.
3. GitHub/Jira HTTP adapter와 임시 Git 저장소 기반 cherry-pick/CAS adapter를 분리했습니다. 다른 origin과 redirect를 거부하고 오류에 응답 본문·비밀값을 넣지 않았습니다.
4. PR 코드를 시험하는 CI와 비밀을 받는 trusted controller를 분리했습니다. Controller는 github.workflow_sha의 검토된 소스만 checkout합니다.
5. Jira 자동 보고는 PR+SHA별 자동 영역만 교체하고 밖의 수동 ADF 문장·링크·표를 보존하도록 만들었습니다.
6. Automation blueprint, dispatch 예시, 가상 A/B/C 요구사항, 로컬 데모와 실패 시험을 추가했습니다.

초기 설계는 controller와 develop을 같은 기본 브랜치로 가정했습니다. main 게시 준비 단계에서는 controller 소스를 main에 두고 개발 통합 대상 develop과 분리했습니다. 실제 secret 환경과 보호규칙 설정은 아직 미적용입니다.

## 4. 최초 45개 검증 — 11:00:12.551 JST

증거 시각은 2026-10-04T02:00:12.551Z입니다. 로컬 개발 참조 8adec54에 구현과 45개 통과 결과를 저장했습니다. 이 SHA는 로컬 개발 이력이며 공개 저장소의 commit SHA와 같다고 가정하지 않습니다.

승인 누락·자기 승인·거절·오래된 SHA·base 변경·부분 Jira 실패·중복 실행·수동 보고 보존·HTTP 200만으로 성공 판단 금지를 시험했습니다. 실제 로컬 Git 시험에서는 A/B/C를 develop에 squash한 뒤 release에서 A/C만 cherry-pick하고 B가 없는지 확인했습니다. GitHub 서버의 PR merge나 보호규칙을 시험한 결과는 아닙니다.

## 5. 리뷰와 77개 검증 — 11:31:19.570 JST

승인·복구와 Git·secret 경계의 두 관점에서 검토한 뒤 다음 결함을 재현·수정했습니다.

- 금지 파일을 포함한 새 SHA에서 오래된 승인 보고서가 무효화되지 않던 문제.
- PR metadata와 변경 파일 조회가 서로 다른 시점의 head를 가리킬 수 있던 문제.
- 성공 job 이름만으로 현재 merge SHA가 시험됐다고 간주하던 문제.
- RC 부재 확인 뒤 다른 실행이 만든 브랜치를 일반 push가 갱신할 수 있던 경쟁.
- 과거 후보가 같은 티켓의 더 최신 PR 보고서를 릴리스 완료로 갱신하던 문제.
- 마지막 승인 조회 중 후보 선택 변경, 통합 후 Jira 기록 실패 및 release가 더 전진한 경우의 복구.

불변 SHA 비교, checkout SHA 확인 step, expected-absent lease, 후보별 보고서 snapshot, 승인 intent·통합 receipt·ancestry 기반 복구를 추가했습니다. 추가 32개와 기존 45개를 합쳐 77개가 통과했습니다. 증거 시각은 2026-10-04T02:31:19.570Z, 로컬 참조는 e6468ba입니다. 자세한 수정은 [REVIEW.md](REVIEW.md)에 있습니다.

## 6. 브라우저 경로 재확인과 실제 Jira 구축

13:07에 열린 로컬 브라우저 접근 경로를 다시 확인했으나 지원 도구가 제공되지 않았습니다. 13:48에 승인된 클라우드 브라우저 경로로 Jira 작업을 전환했습니다. 이후 기록은 **실제 서비스 UI 관찰**이며 로컬 adapter의 자동 적용 결과가 아닙니다.

| JST 시각 | 실제 수행·확인 결과 |
|---|---|
| 14:16 | Google 로그인 후 Jira 접근. 기존 Jira Premium 체험과 별개로 JSM 미설치 확인 |
| 14:16 이후, 정확한 분 미기록 | edition=free 경로로 Service Collection Free 활성화. 관리자 화면에서 JSM/CSM Free, 3 agents 확인 |
| 14:25 | Automation PoC / POC, team-managed 프로젝트와 한국어 portal 생성 |
| 14:32 | 고객 portal에서 개선 요청 폼 확인 |
| 14:42 | 릴리스 승인 성공 목적지를 non-Done인 반영 대기로 수정·저장. 완료 incoming transition 없음 확인 |
| 14:47 | 릴리스: 작성중→후보검증→내부검토→고객승인대기→native 승인→반영대기, 반려→승인거절 저장 |
| 14:55 | 릴리스 증빙 폼 확인 |
| 15:00 | 개선: 접수→내부검토→고객개발승인대기→native 승인→개발대기→개발중→코드검토중→릴리스대기. 반려는 계획보완→내부검토로 재진입 |
| 15:01 | POC-2 고객 폼 생성과 입력 유지 확인. POC-1 릴리스 native 승인 후 반영대기 확인 |
| 15:02 | 10월 Automation steps 0, Rovo 0, 실행 flow 없음 확인 |
| 15:05 | POC-2 개발 승인 후 개발대기, POC-3 릴리스 반려 후 승인거절 확인 |
| 15:11 | 새로고침 후 합성 티켓 정확히 3건, 시험 계정 1명, 완료 0건 재확인 |

할당된 승인자 전원의 승인을 요구합니다. JSM Free 월 1,250 Automation **steps** 안내도 확인했으나 안내 확인 시각은 기록되지 않았습니다. steps와 flow 실행 횟수는 다른 수치입니다. 이 수치는 해당 시험 시점·계정의 관찰이며 모든 계정의 향후 요금 조건을 보장하지 않습니다.

실제 POC-1은 릴리스 승인, POC-2는 개발 승인, POC-3은 릴리스 반려 시험입니다. 로컬 fixture의 POC-1=A, POC-2=B, POC-3=C와 혼용하지 않습니다.

## 7. 전체 hook·공개 문서 준비 — 시각 미기록

PR 생성·동기화·종료 신호, Jira 초안 보고, 기록된 merge 복구, 환경별 field/status mapping 예시를 추가했습니다. 폼의 후보 SHA·base·선택 목록을 실제 후보와 재확인하고, non-Done 상태 transition의 source/target/readback을 검사합니다. UI status ID를 REST transition ID로 사용하지 않도록 transition ID 기본값은 비워 두었습니다.

개인 주소·계정·비밀값은 placeholder로 바꾸고 모든 실연동·mapping 활성화 값은 false로 유지했습니다. main의 자동 CI에는 Jira·Slack 권한을 주지 않습니다. 기존 77개에 hook·매핑·전체 승인자 검증 13개를 더해 **90/90 통과**했습니다. 이번 실행의 증거 시각은 2026-10-04T07:07:01.456Z이며 이후 재실행의 정확한 결과는 최신 [verification.json](../evidence/verification.json)에 있습니다.

## 8. 2026-10-04까지 남았던 항목

실제 GitHub↔Jira hook, PR 독립 승인, Actions를 통한 develop/release 통합, Jira→Slack 세 시점 알림은 미검증입니다. 승인 UI 성공만으로 선택 목록·SHA·base 일치 강제가 연결된 것은 아닙니다. 완료 티켓은 0건이며 실제 배포도 없습니다. 다음 순서는 [SETUP.md](SETUP.md), 현재 판정은 [STATUS.md](STATUS.md)를 참고합니다.

## 9. 2026-12-15 재검증과 수정

기존 시험 소스의 main 기준 커밋은 `9567a88`입니다. [구현 PR](https://github.com/Roysung0625/JiraGithubHookTest/pull/1)에서 도구를 변경했습니다. PR 승인 시점에 최신 SHA 기준으로 내부 초안을 만들고 이후 단계에 따라 실제 결과를 갱신하도록 수정했습니다. Jira 내부 메모를 고객에게 공개하지 않고 고객용 개발계획을 별도로 확인합니다.

지원되는 Jira 연결에서 기존 승인 2건·반려 1건을 재조회했습니다. POC-4와 POC-5는 A·C, POC-6은 B입니다. 세 건 모두 내부 검토로 이동했고 POC-7은 작성 중인 묶음입니다. 구현 PR에 대한 Jira 웹 링크와 내부 메모를 확인했습니다. Slack 전용 단일 사용자 채널에는 접수 시험 한 건을 직접 발송하고 조회했습니다. Jira 발신 자동 알림은 별도 확인 대상입니다.

Windows에서 실제 임시 Git을 사용해 전체 흐름, 반려 후 수정, 중복 방지, 선택적 반영과 장애 복구를 검증했습니다. [원격 중간 검증](../evidence/github-observed.json)에서는 GitHub 호스팅 검사 159개와 합성 초안 출력 로그를 확인했습니다. 이 수치는 해당 커밋의 기록입니다. 후속 실행은 [현재 상태](STATUS.md)와 [검증 집계](../evidence/verification.json)를 확인합니다.

## 10. 2026-12-15 워크플로 게시와 재확인

두 업무 유형에 내부 계획 승인, 브랜치 준비, 완료와 릴리스 반려 후 보완 경로를 설정했습니다. 이전의 개선 요청 전환 91은 브랜치 준비에서만 고객 승인으로 연결됩니다. 현재 티켓에서 가능한 다음 전환을 Jira 연결로 다시 확인했습니다. [상태표와 설정 관찰](JIRA.md)을 참고하세요.

단일 프로젝트에 7개 규칙을 가져왔습니다. 모두 비활성이고 인증 헤더를 입력하지 않았습니다. 이후 두 수동 규칙의 내부 담당자 확인 조건을 코드에 넣었으며 설치본 변경과 실행은 미검증입니다. 현재 4개 요청과 이슈의 입력 23개를 대조하고, 로컬에서 공개 CI 조회와 Slack 응답을 [별도로 확인](../evidence/public-http.json)했습니다. 승인과 실제 release 전진 또는 Jira 발신 Slack의 증거는 아직 없습니다.
