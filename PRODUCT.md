# JiraGithubHookTest

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

내부 담당자는 개발계획과 완료보고를 확인하고 릴리스 대상을 선택합니다. 개발자는 상태를 바꾸고 PR을 직접 작성합니다. 고객 승인 담당자는 개발 전 계획과 개발 후 릴리스 묶음을 JSM 고객 화면 또는 Teams·Slack 개인 대화에서 각각 검토합니다. 같은 고객이 양쪽에서 동일한 개요를 보고 한 번만 결정합니다. PR 상세와 코드는 이 역할에 허용하지 않습니다.

## Product Purpose

프로젝트 도입에 앞서 GitHub Actions, Jira, Teams와 Slack을 연결할 수 있는지 합성 자료로 평가합니다. 담당자가 실제로 처리한 단계와 향후 설정해야 하는 단계를 구분하고, 교육용으로 반복해 볼 수 있어야 합니다.

## Capabilities and Constraints

개발 PR 승인 시 완료보고 초안을 만듭니다. 선택된 A·C만 반영하고 B를 대기로 유지하는지가 대표 합격 기준입니다. 알림은 2·4·10단계이며 실제 배포는 범위 밖입니다. 실제 승인·반영·전송은 각각 원본 기록으로 확인합니다.

## Evidence on Hand

[고객용 실습](evidence/approval-preview.html), [로컬 시험](evidence/verification.json), [가상 시나리오](evidence/demo.json), [실제 GitHub 실행](evidence/github-observed.json), [Jira와 Slack 확인 범위](evidence/service-checks.json), [지침](docs/project-guidelines.md)을 근거로 사용합니다. 고객·계정의 민감 정보와 사이트 식별자는 공개 자료에 포함하지 않습니다.
