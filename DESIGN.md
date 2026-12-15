---
name: JiraGithubHookTest
description: "선택 릴리스의 흐름과 확인 근거를 따라가는 교육용 보고서"
colors:
  paper: "#ffffff"
  ink: "#182e48"
  slate: "#475e73"
  rule: "#cedbe5"
  mist: "#f1f6fa"
  selected: "#164f86"
  included: "#09695a"
  pending: "#8c4911"
  focus: "#cb6521"
typography:
  report-title:
    fontSize: "2.13rem"
    lineHeight: 1.36
    letterSpacing: "-0.028em"
  section-title:
    fontSize: "1.55rem"
    lineHeight: 1.36
    letterSpacing: "-0.028em"
  detail-title:
    fontSize: "1.13rem"
    lineHeight: 1.36
    letterSpacing: "-0.028em"
  conclusion:
    fontSize: "1.39rem"
    fontWeight: 550
    lineHeight: 1.53
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Segoe UI, Malgun Gothic, Apple SD Gothic Neo, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.7
  hash:
    fontFamily: "Consolas, Courier New, monospace"
    fontSize: "0.87rem"
    lineHeight: 1.6
rounded:
  diagram: "14px"
  panel: "10px"
  step: "7px"
  commit: "50%"
spacing:
  control-gap: "4px"
  detail-gap: "0.6rem"
  section-gap: "2.35rem 0 2.7rem"
components:
  release-diagram:
    backgroundColor: "{colors.mist}"
    textColor: "{colors.ink}"
    rounded: "{rounded.diagram}"
    padding: "1.25rem 1.6rem 1rem"
  commit-node:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.selected}"
    rounded: "{rounded.commit}"
    size: "31px"
  commit-node-included:
    backgroundColor: "{colors.included}"
    textColor: "{colors.paper}"
    rounded: "{rounded.commit}"
    size: "31px"
  step-selector:
    textColor: "{colors.slate}"
    rounded: "{rounded.step}"
    padding: "0.7rem 0.25rem"
  step-selector-checked:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.paper}"
    rounded: "{rounded.step}"
    padding: "0.7rem 0.25rem"
  step-detail:
    backgroundColor: "{colors.mist}"
    rounded: "{rounded.panel}"
    padding: "1.45rem 1.65rem"
  proof-reader:
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
  proof-selector-checked:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.paper}"
    padding: "0.85rem"
  proof-text:
    textColor: "#243f5c"
    padding: "1.4rem 1.7rem"
  evidence-disclosure:
    textColor: "{colors.selected}"
    padding: "0.7rem 0 0.13rem"
  evidence-table-heading:
    backgroundColor: "{colors.mist}"
    textColor: "{colors.ink}"
    padding: "0.65rem 1rem"
  document-navigation:
    textColor: "{colors.slate}"
    padding: "0.5rem 0.1rem"
---

# Design System: JiraGithubHookTest

## Overview

**Creative North Star: "릴리스 검증 기록지"**

흰 문서에 짙은 청색 본문을 두고, 옅은 청색 면으로 Git 흐름과 펼친 단계의 근거를 묶습니다. 두 브랜치 도식에서 선택된 변경의 이동을 읽은 뒤 각 단계의 처리 조건과 시점별 보고서를 확인합니다.

모의 실행에는 범위를 밝히는 제목과 설명을 붙입니다. 실제 관찰은 서비스별로 묶고 공개 가능한 원본 근거를 연결합니다. 확인이 남은 조건은 해당 결과 가까이에 적습니다.

**Key Characteristics:**

- 브랜치와 변경의 흐름을 연결한 도식
- 단계를 골라 읽는 근거와 세 시점의 기록
- 로컬 모의 실행과 서비스별 실측의 명시적 범위

## Colors

짙은 청색 본문과 옅은 청색 면을 바탕으로 선택, 반영, 확인 대기 상태를 표시합니다.

### Primary

- **선택 청색**은 링크와 선택된 단계 및 기록에 씁니다. 선택된 컨트롤의 글자는 백색입니다.

### Secondary

- **반영 청록**은 선택 반영된 커밋 노드와 로컬 시험 통과 문구에 씁니다. 도식의 초록 경로는 변경이 release로 이동한 위치를 보여 줍니다.
- **미확인 황갈색**은 자동 연동의 확인 상태를 알리는 링크에 씁니다. 키보드 포커스에는 별도 주황색 테두리를 씁니다.

### Neutral

- **백색**과 **잉크색**은 문서 바탕과 제목에 씁니다. **슬레이트색**은 보조 설명과 B의 대기 표기에 씁니다.
- **옅은 청색**은 도식, 활성 단계의 근거, 표 머리글에 씁니다. **구분선**은 섹션 경계와 컨트롤의 테두리에 씁니다.

### Named Rules

**The Scope Label Rule.** 상태 색에는 반영, 대기, 미검증의 의미를 드러내는 문구를 함께 둡니다.

## Typography

본문은 Segoe UI, 맑은 고딕, Apple SD Gothic Neo 순서의 로컬 글꼴로 표시합니다. 일반 문단은 최대 72ch이며, 숫자 자릿수는 고정 폭으로 표시합니다. Consolas와 Courier New는 파일명과 SHA를 읽는 상세 목록에 사용합니다.

### Hierarchy

- **보고서 제목**은 2.13rem, **섹션 제목**은 1.55rem, **근거 소제목**은 1.13rem입니다. 행간은 모두 1.36이며 제목의 행 길이를 균형 있게 나눕니다.
- **결론 문장**은 1.39rem, 굵기 550, 행간 1.53입니다. 핵심 변경의 이름을 강조합니다.
- **설명 본문**은 1rem, 행간 1.7입니다. **완료보고 원문**은 0.94rem, 행간 1.86으로 줄바꿈과 단락을 보여 줍니다.
- **단계 표기**는 데스크톱에서 번호 1.1rem, 이름 0.87rem입니다. 번호는 업무 순서를 알려 줍니다.
- **600px 이하**에서는 본문을 0.96rem, 행간을 1.65로 조정합니다. 제목은 순서대로 1.65rem, 1.35rem, 1.07rem입니다.

## Layout

문서 폭은 최대 1120px 또는 화면 폭의 90%입니다. 시작 영역은 결론과 도식을 0.9 대 1.1의 두 열에 배치합니다. 단계 선택기는 10열이고 기록 비교는 3열입니다. 선택한 상세는 각 선택기의 아래에서 전체 폭으로 펼칩니다. 섹션은 1px 구분선과 위 2.35rem, 아래 2.7rem의 여백으로 나눕니다.

980px 이하에서는 문서 폭이 최대 760px으로 바뀌고 결론과 도식이 위아래로 쌓입니다. 단계 선택기는 5열로 접힙니다. 600px 이하에서는 도식의 브랜치 이름과 A·B·C 표기가 유지되며 오른쪽 집계 열이 접힙니다. 서비스별 관찰은 한 열로, 기록 비교는 3열로 표시합니다.

인쇄용 스타일은 선택기와 탐색을 숨기고 모든 단계와 세 기록을 펼칩니다. 기록 원문은 공백과 줄바꿈을 보존하며, 긴 파일명과 SHA는 줄바꿈할 수 있습니다.

## Elevation & Depth

백색과 옅은 청색의 면 차이, 구분선과 테두리가 읽는 층위를 만듭니다. 포커스에는 3px 주황색 외곽선과 3px 간격을 사용합니다. 단계·기록 선택의 배경과 글자색은 160ms 동안 전환하며, 동작 줄이기 환경에서는 즉시 바뀝니다.

## Shapes

도식은 14px, 펼친 근거와 기록 프레임은 10px, 단계 컨트롤은 7px 모서리를 사용합니다. 커밋은 31px 원이며 600px 이하에서는 27px입니다. 분기 선은 2px이며 선택되어 이동한 변경만 점선 연결을 사용합니다.

## Components

- **브랜치 도식**은 develop과 release를 두 행으로 보여 줍니다. develop에 흰 바탕의 A·B·C, release에 청록 바탕의 A·C를 배치합니다. B에는 슬레이트색 대기 문구를 붙이고, 상세 접기에서 파일 목록과 SHA를 읽을 수 있습니다.
- **단계 선택기**는 번호·제목과 담당자·처리 조건을 연결합니다. 브라우저의 라디오 그룹을 사용하며 청색/백색 선택, 연청색 호버, 주황색 키보드 포커스, 짙은 청색 누름 상태를 표시합니다.
- **기록 비교**는 승인 직후, 릴리스 승인안, 반영 후 세 시점을 이어서 보여 줍니다. 한 프레임에서 선택한 원문을 읽습니다. 선택기는 단계 선택기와 같은 라디오 동작과 상태 색을 따릅니다.
- **근거 펼침**은 브라우저의 `details`와 `summary`를 사용합니다. 청색 제목 위에 마우스를 두면 밑줄이 나타나며 키보드 포커스에는 주황색 외곽선이 나타납니다.
- **실측 표**는 옅은 청색의 열 제목과 행 사이 구분선으로 값의 관계를 표시합니다. 작은 화면에서는 셀의 좌우 여백을 1rem에서 0.4rem으로 줄입니다.
- **문서 탐색**은 같은 문서의 제목으로 이동합니다. 링크는 마우스를 올리면 밑줄, 키보드로 포커스하면 주황색 외곽선을 표시합니다.

### 고객 승인 실습

[고객 승인 화면](evidence/approval-preview.html)은 두 승인 시점과 두 개인 대화를 구분합니다. 제목, 개요, 영향, 일정, 기한과 예·아니오만 표시합니다. 최종 반영의 복구 안내는 영향에 포함합니다. 두 채널이 같은 결과로 바뀌고, 한 단계의 선택은 다른 단계에 적용되지 않습니다. 실습임을 명시하고 키보드 조작, 작은 화면에서의 줄바꿈, 색에 의존하지 않는 결정 상태를 유지합니다. 내부 검증 보고서는 별도 파일로 제공합니다.

## Do's and Don'ts

### Do:

- **Do** 도식, 단계, 보고 시점에 같은 변경 이름과 상태를 써서 서로 대조할 수 있게 합니다.
- **Do** 서비스에서 확인한 범위와 모의 시나리오의 범위를 제목과 설명에서 드러냅니다.
- **Do** 단계와 보고 시점 사이를 키보드로 이동할 수 있게 하고 인쇄할 때 세 시점과 각 단계의 근거를 모두 펼칩니다.

### Don't:

- **Don't** 반영과 대기를 표시하는 문구를 생략하지 않습니다.
- **Don't** 서비스의 일부 확인을 전체 자동 연동의 확인으로 표시하지 않습니다.

구현의 근거는 [스타일](scripts/report.css), [보고서 생성 코드](scripts/render-report.mjs), [생성된 보고서](evidence/report.html)입니다. 서비스 검증 범위는 [검증 현황](docs/STATUS.md)에서 관리합니다.
