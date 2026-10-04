# 실제 JSM Free 구성과 환경별 매핑

이 문서는 2026-10-04 15:11 JST까지의 실제 클라우드 UI 관찰을 요약합니다. URL은 JIRA_BASE_URL로 표시합니다. 아래 ID는 해당 환경의 **예시**이며 다른 사이트에 그대로 적용하지 않습니다.

## Free 제품과 프로젝트

기존 Jira Premium 체험 상태와 별개로 JSM 미설치를 확인한 후 edition=free 경로로 Service Collection Free를 활성화했습니다. 관리자 제품 화면에서 JSM/CSM Free, 3 agents를 확인했습니다. 새 유료 체험·카드 입력은 하지 않았습니다.

Automation PoC / POC를 team-managed로 만들고 한국어 portal과 개선 요청·릴리스 승인 양식을 구성했습니다. 월 1,250 Automation steps 안내를 확인했고, 15:02 사용량 화면은 steps 0, Rovo 0, 실행 flow 없음이었습니다. steps는 flow run 수와 같지 않으며 이 관찰을 보편적인 향후 요금 보장으로 사용하지 않습니다.

## 저장된 workflow

개선 요청:

~~~text
접수 → 내부검토 → 고객개발승인대기
                 ├─ native 승인 → 개발대기 → 개발중 → 코드검토중 → 릴리스대기
                 └─ 반려 → 계획보완 → 내부검토
~~~

릴리스 승인:

~~~text
작성중 → 후보검증 → 내부검토 → 고객승인대기
                              ├─ native 승인 → 반영대기 (non-Done)
                              └─ 반려 → 승인거절
~~~

모든 assigned approver의 승인을 요구합니다. 릴리스 승인 성공 목적지를 반영대기로 수정했고 완료 상태로 들어오는 transition은 없습니다. UI 승인 성공만으로 code의 SHA/base/선택 강제가 연결된 것은 아닙니다. 내부검토 상태도 code가 요구하는 native 계획 승인 context를 대신하지 않습니다.

## 실제 합성 티켓 시험

| 티켓 | 실제 시험 | 15:11 확인 상태 |
|---|---|---|
| POC-1 | 릴리스 native 승인 | 반영대기 |
| POC-2 | 고객 개선 폼 작성/입력 유지와 개발 native 승인 | 개발대기 |
| POC-3 | 릴리스 native 반려 | 승인거절 |

정확히 3건, 본인 시험 계정 1명, 완료 0건을 새로고침 후 확인했습니다. 실제 GitHub hook·PR 독립 승인·Actions 통합·Slack 알림은 이 시험에 포함되지 않았습니다. 로컬 A/B/C fixture에서 사용하는 같은 번호의 키와 역할이 다릅니다.

## 요청 유형과 필드 예시

portal UI ID는 1, 개선 UI request type은 10014, 릴리스는 10015였습니다. **REST serviceDeskId/requestTypeId와의 대응은 미확인**입니다.

| 양식 | 필드 | 환경별 예시 ID |
|---|---|---|
| 개선 | 제목 | summary |
| 개선 | 현재 문제 | customfield_10054 |
| 개선 | 원하는 변경 | customfield_10055 |
| 개선 | 재현 | customfield_10056 |
| 개선 | 희망일 | customfield_10057 |
| 개선 | 개발 승인자 | customfield_10066 |
| 릴리스 | 버전 | customfield_10059 |
| 릴리스 | 포함 티켓/PR | customfield_10060 |
| 릴리스 | 후보 SHA | customfield_10061 |
| 릴리스 | base SHA | customfield_10062 |
| 릴리스 | 보고서 | customfield_10063 |
| 릴리스 | 시험 증빙 | customfield_10064 |
| 릴리스 | 실행·복구 계획 | customfield_10065 |
| 릴리스 | 승인자 | customfield_10058 |

폼 매핑 예시를 활성화할 때 포함 티켓/PR 필드의 기계 판독 값은 JSON 티켓 배열, 예를 들어 ["POC-1","POC-3"]으로 제한합니다. PR 연결은 보고서 필드에 별도로 적습니다. 자유 문장에서 선택 목록을 추측하거나 누락 의존성을 자동 추가하지 않습니다.

| workflow | 상태 | 환경별 예시 ID |
|---|---|---|
| 개선 | 접수 / 내부검토 / 고객개발승인대기 | 10028 / 10027 / 10029 |
| 개선 | 개발대기 / 개발중 / 코드검토중 | 10031 / 10030 / 10032 |
| 개선 | 릴리스대기 / 계획보완 / 완료 | 10033 / 10034 / 10007 |
| 릴리스 | 작성중 / 후보검증 / 내부검토 | 10024 / 10025 / 10027 |
| 릴리스 | 고객승인대기 / 반영대기 / 승인거절 / 완료 | 10026 / 10023 / 10022 / 10007 |

**Status ID는 transition ID가 아닙니다.** config/jira-mapping.example.json의 transition id와 config/policy.json의 doneTransitionId는 null입니다. 현재 실제 workflow에는 Done incoming이 없으므로 임의로 10007을 transition으로 넣으면 안 됩니다.

## 코드에 연결하는 순서

1. 실제 사이트의 REST 필드·상태·native approval stage를 read-only 확인하고 예시 JSON과 대조합니다.
2. 가상 요청에 synthetic-poc label과 poc.scope property를 설정합니다. scope는 synthetic=true, request, acceptance, dependencies 배열을 명시합니다.
3. 폼 snapshot을 사용할 요청은 poc.form-kind property를 improvement 또는 release로 지정합니다. enabled/verified는 실제 매핑 검증 뒤에만 켭니다. 선택한 모든 mapped 필드는 값이 있어야 하므로 optional 빈 필드는 매핑 목록을 검토합니다.
4. ticket을 읽을 때 폼 값이 scope.form에 포함되어 digest가 바뀝니다. 승인 후 값이 바뀌면 이전 scope 승인이 유효하지 않습니다.
5. 릴리스는 폼의 버전·순서 있는 선택·candidate SHA·base SHA를 후보와 두 번 비교합니다. 사람이 입력한 SHA를 실제 Git ref 대신 신뢰하지 않습니다.
6. 코드검토·릴리스대기 상태 hook은 허용 source, 실제 transition ID, non-Done target과 readback을 확인합니다. 완료는 release 성공 이후 별도 closeTicket 경로에서만 처리합니다.

REST request type 대응, native context 기록 rule, 내부 계획 native 승인, 허용 transition과 실제 controller 연결은 남은 작업입니다.
