# JiraGithubHookTest 작업 지침

작업을 시작하거나 재개할 때 [프로젝트 지침서](docs/project-guidelines.md)의 유효 항목, [현재 검증 범위](docs/STATUS.md), [구조](docs/architecture.md)를 먼저 읽는다.

- 고객을 대신해 승인하지 않는다. 공개 시험에는 합성 자료만 넣는다. 실제 사이트·참여자·비밀값은 로컬 비공개 설정에서 관리한다.
- GitHub에서 담당 개발자가 만든 PR의 최신 SHA를 다른 검토자가 승인해야 완료보고를 작성한다. 자동 영역 밖의 수동 기록을 보존한다.
- 실행 경로와 매핑을 바꾸면 [설치 절차](docs/SETUP.md), [실습](docs/tutorial.md), [DB 목록](docs/database/index.md)과 근거를 함께 검토한다. 지시 변경은 유효 날짜와 대체 관계를 남긴다.
- `node scripts/verify.mjs`와 `node scripts/public-check.mjs`를 실행하고 GitHub CI, Jira 및 Slack 실검증은 각 서비스에서 별도로 확인한다. [재현 방법](docs/REPRODUCE.md)을 따른다.
- 서비스 연결을 활성화하기 전 역할, 승인 단계, 브랜치 보호, 비밀 관리 범위를 확인한다. 운영 배포는 이 시험의 범위 밖이다.
- 고객은 개발계획과 최종 반영 모두 같은 승인자 한 명이다. [승인 미니앱](docs/miniapp.md)의 공개 개요와 내부 증거를 분리하고, 두 채널의 첫 응답만 JSM 회차에 반영한다. GitHub 접근 제한은 비공개 저장소에서 별도 확인한다.
- [기본 설치 예시](docs/miniapp-package.md)를 실제 환경에 올리지 않는다. 앱 변경 때는 계획 서식, 두 채널의 서명 검증, 중복·반려·만료, 임시 Git 통합과 설치 파일 검사를 함께 돌린다. 모의 클릭과 실제 설치를 구분한다.
