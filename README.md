# JiraGithubHookTest

Jira 승인, GitHub PR·선택 릴리스, Slack 알림을 연결하는 연동 시험용 PoC입니다.

## 주요 기능

- Jira 승인 상태를 확인해 개발 및 릴리스 진행 여부 판단
- GitHub PR 변경·리뷰·CI 결과를 Jira에 보고
- 선택한 변경만 릴리스 후보에 반영
- 알림 중복 방지와 실패 후 복구 흐름 검증

## 로컬 실행

Node.js 20.20 이상과 Git이 필요하며, 외부 npm 패키지 설치는 필요하지 않습니다.

```sh
git clone https://github.com/Roysung0625/JiraGithubHookTest.git
cd JiraGithubHookTest
npm test
npm run demo
node scripts/public-check.mjs
```

테스트와 데모는 가상 데이터 및 로컬 Git 저장소를 사용합니다. 데모 결과의 `SIMULATED_ONLY`는 모의 실행을 뜻합니다.

## 실제 연동 설정

실제 Jira↔GitHub hook과 Slack 알림은 아직 연결·검증되지 않았으며, 기본 설정에서 live 실행은 비활성화되어 있습니다. 실제 연동에는 별도 인증 정보, 승인자, webhook 및 보호 환경 설정이 필요합니다. `.env.example`은 참고용이며 자동으로 로드되지 않습니다.

자세한 내용은 [연동 설정](docs/SETUP.md), [구조](docs/ARCHITECTURE.md), [재현 방법](docs/REPRODUCE.md), [현재 상태](docs/STATUS.md)를 참고하세요.
