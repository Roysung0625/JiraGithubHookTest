# 문서 안내

처음 실행할 때는 1~3번을 읽고, 실제 계정에 설정할 때는 4~6번과 승인 미니앱 문서을 이어서 확인합니다.

| 순서 | 문서 | 확인할 내용 |
| --- | --- | --- |
| 1 | [검증 현황](STATUS.md) | 로컬, GitHub, Jira, Slack에서 각각 무엇을 확인했는지 |
| 2 | [교육용 실습](tutorial.md) | 가상 A·B·C로 10단계와 반려·재시도를 따라 하는 방법 |
| 3 | [전체 구조](architecture.md) | 이벤트 경로, 역할, 승인과 상태, 실패 후 복구 |
| 4 | [Jira 매핑](JIRA.md) | 요구 필드, 고객 화면, 승인자와 상태 ID, 필요한 전환 |
| 5 | [설치 및 점검](SETUP.md) · [자동화 규칙 보완](automation-maintenance.md) | 실제 연결 순서, 권한, 제한된 변수, 중단 및 재개 |
| 6 | [검증 재현](REPRODUCE.md) | 전체 시험·특정 회귀 시험과 실제 승인 검증 기준 |
| 7 | [저장 데이터와 DB](database/index.md) | 관리하는 DB의 범위, Jira 속성, Git 참조와 시험 증거 |
| 8 | [프로젝트 지침](project-guidelines.md) | 사용자 요청과 설계 결정, 검증 및 변경 이력 |
| 9 | [과거 검토](REVIEW.md) · [시계열](HISTORY.md) | 최초 구축과 이번 보완 기록, 과거 수치의 적용 범위 |

## 승인 미니앱

[고객 역할과 두 단계 승인](miniapp.md)에서 시작합니다. [설치 파일 생성](miniapp-package.md), [Teams 개인 채팅](miniapp-teams.md), [Slack 개인 메시지](miniapp-slack.md) 순으로 확인합니다. 내부 운영 채널의 진행 알림은 [설치 및 점검](SETUP.md)에서 별도로 다룹니다.

## 결과를 직접 확인하기

[브라우저용 실습 보고서](../evidence/report.html)를 내려받아 열면 단계별 결과와 세 시점의 보고서를 비교할 수 있습니다.

- [고객용 예·아니오 실습](../evidence/approval-preview.html) · [두 채널 모의 연동 기록](../evidence/approval-cards.json)
- [PR 승인 직후 초안과 A·C 릴리스 승인안](../evidence/approval-example.md)
- [실습 전체 출력](../evidence/demo.json) · [로컬 시험 집계](../evidence/verification.json) · [개별 TAP 결과](../evidence/tests.tap)
- [공개 HTTP 응답](../evidence/public-http.json) · [GitHub 원격 대조 기록](../evidence/github-observed.json) · [실서비스 확인 내역](../evidence/service-checks.json)
- [비활성 Jira 규칙 예시](../jira/automation.template.json) · [설정 예시](../config/setup.example.json) · [프로젝트 첫 화면](../README.md)
