# JiraGithubHookTest

Jira Service Management에 접수된 개선 요청을 GitHub에서 개발하고, 고객이 승인한 변경만 `release`에 반영하는 연동 실습입니다. **개발 PR을 승인하면 GitHub Actions가 즉시 Jira 내부 완료보고 초안을 작성**하도록 설계했습니다. `develop` 통합과 고객 최종 승인 결과는 별도로 기록합니다.

[검증 보고서 내려받기](evidence/report.html) · [검증 현황](docs/STATUS.md) · [완료보고 예시](evidence/approval-example.md) · [10단계 실습](docs/tutorial.md) · [문서 목록](docs/README.md)

## 고객 승인 미니앱

같은 고객이 개발 전과 최종 반영 전에 **Teams 또는 Slack에서 ‘승인하시겠습니까?’에 예·아니오로 답합니다.** 먼저 접수한 한 건만 처리하고 Jira에서 확인한 결과로 양쪽 카드를 갱신합니다. 제목·개요·영향·일정과 최종 복구 안내만 고객에게 보입니다. 코드, PR, 커밋과 상세 보고서는 내부에 둡니다.

[예·아니오 실습 내려받기](evidence/approval-preview.html) · [설치와 운영](docs/miniapp.md) · [패키지 만들기](docs/miniapp-package.md) · [모의 응답 기록](evidence/approval-cards.json)

현재 공개 저장소에는 합성 자료만 있습니다. **코드 접근을 차단하려면 별도 비공개 저장소와 고객 권한 점검이 필요합니다.** 앱은 로컬에서 검증했습니다. 설치용 예시는 가상 주소와 ID를 사용합니다.

## 로컬에서 시작하기

저장소 루트에서 Node.js 20.20 이상과 Git을 사용합니다. 별도 패키지 설치 없이 실행됩니다.

~~~sh
node scripts/demo.mjs
node scripts/scenario.mjs --cards
node scripts/test.mjs
node scripts/verify.mjs
~~~

실습은 임시 Git 저장소에서 A·B·C를 개발한 뒤 A·C만 선택해 릴리스합니다. 외부 서비스와 승인자는 모의 응답으로 대체합니다. 기본 실습의 `networkRequests: 0`과 카드 실습의 `externalRequests: 0`을 확인하세요. 후자는 같은 컴퓨터의 임시 HTTP 서버를 사용합니다.

## 실제 서비스 연결

[연동 설정](docs/SETUP.md)과 [Jira 필드·상태](docs/JIRA.md)를 먼저 확인하세요. `node scripts/readiness.mjs`는 로컬 설정의 누락 항목을 보여줍니다. 초기 상태에서는 종료 코드 2로 실연동 준비가 필요함을 알립니다.

Jira 워크플로를 저장했고 가져온 7개 규칙은 전부 꺼져 있습니다. 실행 전에 [수동 규칙 두 개의 실행자 조건](docs/automation-maintenance.md)과 연동 계정 및 승인자를 확인해야 합니다. GitHub Actions의 합성 시험, 실제 Jira 시험 티켓 및 Slack 직접 발송과 서비스 간 자동 연동 결과를 [검증 기록](docs/STATUS.md)에 구분했습니다. 배포 작업은 포함하지 않습니다.

자세한 설계는 [구조 문서](docs/architecture.md), 검증 방법은 [재현 절차](docs/REPRODUCE.md), 작업 지침은 [AGENTS.md](AGENTS.md)를 참고하세요.
