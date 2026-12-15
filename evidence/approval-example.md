## Jira와 GitHub 연동 합성 시험

가상 역할로 승인·반려를 시험했습니다. 실제 고객 승인, Jira 기록, Slack 발송은 이 실행에 포함되지 않습니다.
로컬 Git에서 10단계를 통과했습니다. 개발계획과 릴리스가 각각 반려됐을 때 진행을 차단했습니다. 보완한 복구 계획에 새 승인을 받은 뒤 반영했습니다.

| 구분 | 결과 |
| --- | --- |
| develop | A.mjs, B.mjs, C.mjs |
| release | A.mjs, C.mjs |
| B 제외 후 상태 | 릴리스 대기 |
| 선택 후보와 release의 동일 SHA | db0901a50780420a62a85ec125c93f0b26a5521a |
| 모의 Slack 알림 | 접수 3건 · 브랜치 3건 · 최종 1건 |

### PR 승인 직후의 내부 완료보고 예시

    [poc:pr:1:sha:c7aab22932b8a6b760039d4e6b78114c5411d86e:auto:start]
    완료보고 초안 · POC-101 · PR #1
    요청 사항  접수 번호 표시
    작업 범위  내부 개발 계획 초안 · 재검토
    메시지에 같은 요청 번호가 중복 표시되지 않게 검증합니다.
    완료 조건별 인수 결과 · 아래 수동 기록란에 실제 결과를 추가해 주세요.
      미확인 · 접수 완료 문구에 요청 번호가 표시됩니다.
    변경 요약  접수 번호 표시
    PR 링크  https://github.com/example/JiraGithubHookTest/pull/1
    작성자 설명 (자동 검증 대상 외)
      │ 변경한 기능과 경계값을 시험했습니다.
    변경 파일 1개  added sample/A.mjs
    PR 승인  reviewer · 2026-12-15T09:00:32.000Z · review #1
    승인 SHA  c7aab22932b8a6b760039d4e6b78114c5411d86e
    시험 결과  candidate-tests · 시험 증거 미확인 (진행 중)
    시험 기준  병합 커밋 미확인 · base adf269bd780e0be02a06dc896348ec4252346385
    시험 기록  https://github.com/example/JiraGithubHookTest/actions/runs/501
    통합 상태  PR 승인 완료 / 통합 대기 · develop 통합 대기
    남은 작업  현재 코드 시험 확인 → develop 통합 → 선택 후보 시험 → 고객 릴리스 승인 → release 반영
    [poc:pr:1:sha:c7aab22932b8a6b760039d4e6b78114c5411d86e:auto:end]
    수동 기록란 · 이 아래 내용은 자동 갱신 시 유지됩니다.

### 시험 직후 같은 초안의 갱신 결과

    [poc:pr:1:sha:c7aab22932b8a6b760039d4e6b78114c5411d86e:auto:start]
    완료보고 초안 · POC-101 · PR #1
    요청 사항  접수 번호 표시
    작업 범위  내부 개발 계획 초안 · 재검토
    메시지에 같은 요청 번호가 중복 표시되지 않게 검증합니다.
    완료 조건별 인수 결과 · 아래 수동 기록란에 실제 결과를 추가해 주세요.
      미확인 · 접수 완료 문구에 요청 번호가 표시됩니다.
    변경 요약  접수 번호 표시
    PR 링크  https://github.com/example/JiraGithubHookTest/pull/1
    작성자 설명 (자동 검증 대상 외)
      │ 변경한 기능과 경계값을 시험했습니다.
    변경 파일 1개  added sample/A.mjs
    PR 승인  reviewer · 2026-12-15T09:00:32.000Z · review #1
    승인 SHA  c7aab22932b8a6b760039d4e6b78114c5411d86e
    시험 결과  candidate-tests · 전체 시험 통과 (success)
    시험 기준  68e90d1d297ea2cc1cba82d269724a1eec3fa529 · base adf269bd780e0be02a06dc896348ec4252346385
    시험 기록  https://github.com/example/JiraGithubHookTest/actions/runs/501
    통합 상태  PR 승인 완료 / 통합 대기 · develop 통합 대기
    남은 작업  develop 통합 → 선택 후보 시험 → 고객 릴리스 승인 → release 반영
    [poc:pr:1:sha:c7aab22932b8a6b760039d4e6b78114c5411d86e:auto:end]
    수동 기록란 · 이 아래 내용은 자동 갱신 시 유지됩니다.
    담당자 수동 기록 · 합성 인수 조건 재확인

### A와 C만 포함한 릴리스 승인안 예시

    [poc:release:0.1.0:auto:start]
    릴리스 승인안 0.1.0 · PR #4

    https://github.com/example/JiraGithubHookTest/pull/4

    선택 범위  POC-101, POC-103

    적용 순서  POC-101 → POC-103

    후보  rc/0.1.0 · db0901a50780420a62a85ec125c93f0b26a5521a

    기준 release  adf269bd780e0be02a06dc896348ec4252346385

    POC-101 · 접수 번호 표시
      완료 조건  접수 완료 문구에 요청 번호가 표시됩니다.
      변경  변경한 기능과 경계값을 시험했습니다.
      검토  https://github.com/example/JiraGithubHookTest/pull/1 · reviewer · 2026-12-15T09:00:32.000Z
      승인 SHA  c7aab22932b8a6b760039d4e6b78114c5411d86e
      develop squash  367cead2dd0b2c6f908fe16d99458d347df0e255
      개별 시험  https://github.com/example/JiraGithubHookTest/actions/runs/501

    POC-103 · 예상 처리 영업일 표시
      완료 조건  0과 양의 정수만 영업일로 표시하며 음수와 소수는 거부합니다.
      변경  변경한 기능과 경계값을 시험했습니다.
      검토  https://github.com/example/JiraGithubHookTest/pull/3 · reviewer · 2026-12-15T09:01:30.000Z
      승인 SHA  89a518c582520fadbe4bfd53816dcfcd749ca571
      develop squash  f571e8690f6c20e8c759dc26dda82235f60416fa
      개별 시험  https://github.com/example/JiraGithubHookTest/actions/runs/503

    담당자는 각 요청의 인수 결과와 변경 범위를 검토해 주세요. 승인 대상은 위 후보의 코드 통합까지입니다.

    전체 시험 통과 · 시도 1
    https://github.com/example/JiraGithubHookTest/actions/runs/504
    시험 SHA  db0901a50780420a62a85ec125c93f0b26a5521a

    반영 및 복구 계획
    선택 범위와 시험 기록을 확인합니다. 문제가 생기면 반영을 멈추고 이전 상태로 되돌리는 PR을 새로 검토합니다.
    반려 후 보완 · 복구 PR의 시험 결과와 담당자를 확인합니다.

    내부 검토 및 고객 승인 후 release 통합 대기
    [poc:release:0.1.0:auto:end]
    수동 기록란 · 이 아래 내용은 자동 갱신 시 유지됩니다.
