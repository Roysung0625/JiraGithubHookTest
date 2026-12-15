# 전체 구조 | Jira 요청에서 승인된 변경까지

이 프로젝트는 고객의 개선 요청을 JSM에 유지하면서 개발과 시험 증거를 GitHub PR에 연결합니다. **PR을 승인하면 통합 전에 완료보고 초안을 작성합니다.** 고객이 최종 승인한 후보가 실제 `release` 이력에 들어간 뒤에만 선택한 요청을 완료합니다. 배포는 수행하지 않습니다.

[검증 경계](STATUS.md) · [역할별 실습](tutorial.md) · [개인 승인 앱](miniapp.md) · [설정과 중지](SETUP.md)

## 업무와 서비스 연결

~~~mermaid
sequenceDiagram
  autonumber
  actor Client as 고객 승인 담당자
  participant Jira as JSM 및 Jira Automation
  actor Lead as 내부 담당자
  participant Control as main의 보호된 Actions
  participant GH as GitHub 저장소와 CI
  actor Dev as 개발자
  participant Slack as Slack 내부 진행 채널
  Client->>Jira: 정해진 양식으로 문의
  Jira->>Control: intake
  Control->>Jira: 접수 확인
  Jira->>Slack: ② 접수
  Lead->>Jira: 내부 계획과 고객용 계획 작성
  Jira->>Control: bind-approval plan
  Control->>Jira: 범위 고정 후 내부 승인 단계 이동
  Lead->>Jira: 내부 승인
  Jira->>Control: prepare
  Control->>GH: develop에서 feature 생성 후 조회
  Control->>Jira: 내부 메모에 브랜치 링크와 생성 확인
  Jira->>Slack: ④ 브랜치 생성
  Control->>Jira: 고객용 계획 확인 및 승인 단계 이동
  alt 고객 반려
    Client->>Jira: 계획 보완 요청
    Lead->>Jira: 계획 수정 후 내부 재승인 절차
  else 고객 승인
    Client->>Jira: 개발 승인
    Dev->>Jira: 개발 중으로 변경
    Dev->>GH: feature에서 develop으로 PR 생성
    GH->>Control: PR 신호
    Control->>Jira: 코드 검토 중
    Lead->>GH: 현재 SHA의 코드 승인
    GH->>Control: 리뷰 신호
    Control->>Jira: 완료보고 초안과 통합 대기 표시
    GH->>Control: CI 결과 신호
    Control->>Jira: 같은 초안의 시험 증거 갱신
    Lead->>Control: merge-develop
    Control->>GH: 승인 및 시험 재확인 후 squash
    Control->>Jira: 릴리스 대기와 실제 통합 결과
  end
  Lead->>Jira: 릴리스에 A와 C 선택 후 후보 검증
  Jira->>Control: build-rc
  Control->>GH: release 기준 후보, PR과 후보 전체 시험
  GH-->>Control: 후보 SHA와 CI 실행 증거
  Control->>Jira: 선택별 완료보고와 시험 결과, 내부 검토
  Lead->>Jira: 반영·복구 계획 확인 및 승인 요청
  Jira->>Control: bind-approval release
  Control->>Jira: 승인 대상 고정 후 고객 승인 단계 이동
  opt 고객이 반려하면
    Client->>Jira: 릴리스 반려
    Lead->>Jira: 내부 검토 복귀 및 복구 계획 보완
    Jira->>Control: bind-approval release
    Control->>Jira: 새 범위 고정 후 다시 승인 요청
  end
  Client->>Jira: 묶음 최종 승인
  Jira->>Control: publish-release
  Control->>GH: 이전 기준이 같을 때만 release 전진
  GH-->>Control: release의 실제 커밋 확인
  Control->>Jira: A와 C, 릴리스 요청만 완료
  Jira->>Slack: ⑩ release 반영 성공
~~~

그림은 구현한 처리 순서입니다. 원격 서비스에서 직접 확인한 범위는 [실측 기록](../evidence/service-checks.json)에 구분했습니다. 고객 승인 전의 개발 시작은 업무 규칙과 통합 검사로 제한합니다. 개발자의 로컬 편집과 모든 원격 push 자체를 차단하는 기능은 없습니다.

## 고객이 Slack 또는 Teams에서 답하는 경우

위 그림의 개발 승인과 최종 승인에는 같은 고객 한 명이 참여합니다. JSM 포털에서도 답할 수 있습니다. 두 승인 시점에만 아래와 같이 개인 대화를 연결합니다. 일반 진행 알림은 내부 채널에만 전달합니다.

~~~mermaid
sequenceDiagram
  participant G as 보호된 Actions
  participant J as JSM
  participant A as 승인 서버
  participant S as Slack 개인 메시지
  participant T as Teams 개인 채팅
  actor C as 같은 고객
  G->>G: 비공개 저장소와 코드 권한 없음 확인
  G->>J: 단계와 승인 대상 고정 후 JSM 회차 조회
  G->>A: 승인 회차와 대상 해시를 담은 서명 요청
  A->>J: 별도 조회 계정으로 원본과 한글 개요 확인
  par 개별 발송
    A->>S: 개요와 예·아니오
  and
    A->>T: 같은 개요와 예·아니오
  end
  A-->>G: 수신증이 있는 채널 수
  alt Slack에서 첫 응답
    C->>S: 예 또는 아니오
    S->>A: 원문 서명과 사용자·메시지
  else Teams에서 첫 응답
    C->>T: 예 또는 아니오
    T->>A: 인증된 개인 대화의 버튼 호출
  end
  A->>A: 최초 응답 저장 후 접수 회신
  A->>J: 고객 위임 권한과 원본 재확인 후 결정 1건
  A->>J: 실제 승인·반려 결과 조회
  A->>S: 기존 카드 결과 갱신
  A->>T: 기존 카드 결과 갱신
  opt 최종 반영 승인 후
    J->>G: publish-release 요청
    G->>G: 승인한 내용과 현재 후보·기준·시험 재검증
  end
~~~

응답 데이터에는 채널마다 다른 임의 식별자가 들어갑니다. 앱은 고객의 코드 접근 권한을 만들지 않으며 GitHub 토큰도 보유하지 않습니다. JSM 승인 후속 처리는 Jira 규칙과 Actions가 수행합니다. 포털에서 먼저 결정하면 다음 조회에서 양쪽 카드가 그 결과를 따릅니다.

## 구성요소와 신뢰 경계

| 구성요소 | 책임과 연결 이유 |
| --- | --- |
| [Jira Automation 규칙](../lib/automation.mjs)과 [비활성 템플릿](../jira/automation.template.json) | JSM이 이벤트를 GitHub로 보냅니다. Slack은 Jira가 직접 호출하고 응답을 이슈 속성에 남깁니다. |
| [PR](../.github/workflows/pr-signal.yml)·[리뷰](../.github/workflows/review-signal.yml)·[CI](../.github/workflows/ci.yml) | PR 코드와 합성 시험을 서비스 인증 없이 실행합니다. 다른 계정의 승인·철회와 변경을 보호된 실행에 알립니다. |
| [보호된 컨트롤러](../.github/workflows/control.yml)와 [실행 진입점](../scripts/control.mjs) | main의 실행 정의와 일치한 SHA만 체크아웃합니다. 보호 환경에서만 자격증명을 읽고 동일 저장소의 작업을 한 줄로 처리합니다. |
| [이벤트 해석](../lib/events.mjs)과 [업무 처리](../lib/controller.mjs) | 전달받은 키와 PR 번호로 원본 증거를 다시 읽고, 허용된 단계와 상태 전환만 요청합니다. |
| [정책](../lib/policy.mjs)·[환경](../lib/configuration.mjs)·[진단](../lib/readiness.mjs) | 선택·검토·시험·승인·필드 검사를 공통 적용합니다. 설정이 빠지면 실제 쓰기를 중단합니다. |
| [Jira](../lib/jira.mjs)·[필드 변환](../lib/jira-mapping.mjs)·[보고서](../lib/report.mjs) | 원문·계획·승인·서명된 처리기록과 공개 여부를 확인하고, 해당 요청의 내부 메모만 안전하게 갱신합니다. |
| [GitHub](../lib/github.mjs)·[Git](../lib/git-ops.mjs) | 서버의 원본 PR, 리뷰, 실제 검사 커밋과 보호 규칙을 확인하고, 선택한 squash만 가져와 후보를 만들고 release를 전진시킵니다. |
| [릴리스 승인안](../lib/release-plan.mjs) | 티켓별 고정된 초안, PR, 시험, 후보 SHA와 기준 SHA를 조합합니다. 별도 유료 AI나 DB가 필요하지 않습니다. |
| [고객 개요](../lib/customer-overview.mjs)·[승인 요청](../lib/approval-channel.mjs) | 별도 한글 문안만 허용합니다. 고객·단계·선택한 대상·계획·서명과 승인 회차를 묶어 전달합니다. |
| [승인 서버](../miniapp/server.mjs)·[승인 처리와 저장](../miniapp/engine.mjs)·[JSM](../miniapp/jira-source.mjs) | 서버가 원본을 다시 읽고 첫 응답을 기록합니다. 고객이 위임한 계정에 해당하는 기본 승인 회차에만 답합니다. |
| [Teams](../miniapp/teams.mjs)·[Slack](../miniapp/slack.mjs)·[설치 도구](../miniapp/package.mjs) | 채널별로 수신자와 전송 주체를 검증하고 개인 대화에서 카드를 보내고 갱신합니다. |
| [실서비스 연결](../lib/live.mjs)·[HTTP](../lib/http.mjs) | 허용한 원본에만 요청합니다. 토큰과 응답 본문이 공개 실행 로그에 남지 않게 합니다. |
| [데모](../scripts/scenario.mjs)·[시험용 전송 계층](../test/scenario/jira.mjs) | 실제 컨트롤러와 임시 Git을 사용하며 서비스 응답과 사용자 승인을 모의합니다. |

설치된 업무 유형별 상태와 전환 번호는 [Jira 상태표](JIRA.md)를 기준으로 비교합니다. [실습](../scripts/scenario.mjs)은 현장에서 읽은 번호를 사용합니다. 실제 전환은 Jira가 허용한 상태와 ID를 다시 조회한 뒤 수행합니다. [관리 코드](../lib/manual-rules.mjs)는 03·09 두 수동 규칙을 로컬에서만 점검합니다. [공개 HTTP 진단](../lib/connectivity.mjs)은 비밀값 없이 접속 가능 여부만 확인합니다. 두 도구 모두 업무 컨트롤러와 분리돼 있습니다.

## 증거가 이동하는 방식

1. **접수와 계획**  Jira의 요청 유형·프로젝트·시험 라벨을 확인하고, 필수/선택 폼 내용과 첨부 정보, 담당자, 내부 계획, 의존성으로 해시를 만듭니다. 고객용 계획은 공개 댓글에서만 읽습니다. 계정, 입력 정보, 코드를 임의의 웹훅 승인값으로 대체할 수 없습니다.
2. **승인**  JSM 전환 전에 서명한 해시와 시간을 저장합니다. 그 이후 만들어진 해당 단계의 승인 한 건, 지정된 계정과 모든 결정, 72시간 만료 정책을 확인합니다. 개발 승인은 고객 계획과 내부 승인 회차에도 연결됩니다. 고객 반려 뒤에는 수정·재승인과 기존 브랜치에 개발 변경이 없는지 확인합니다. 릴리스 반려 시에도 수정한 승인안과 새 결정을 묶습니다. 같은 승인 요청을 다시 받으면 이전 처리 기록과 현재 단계가 일치할 때만 그대로 반환합니다.
3. **PR**  신호의 workflow, 저장소, 현재 head, base, 실제 승인자의 리뷰를 확인합니다. 승인 후에만 PR 번호·SHA별 초안을 만듭니다. 현재 시험이 진행 중이거나 조회가 실패하면 초안에 그 사실을 표시하고 통합을 차단합니다. 리뷰 실행이 병합 예정 커밋을 가리키는 경우에도 해당 PR의 head와 base가 둘 다 현재 코드와 일치하는지 확인합니다. 후속 CI가 같은 초안을 갱신합니다. 변경된 커밋의 이전 초안은 무효 표시하고, 수동 기록은 유지합니다.
4. **개발 통합**  `merge-develop`은 같은 저장소 `sample/` 변경만 허용합니다. 신뢰하는 검토자의 최신 승인과 테스트용 병합 커밋의 두 부모, checkout 단계, 전체 시험 성공을 대조합니다. squash 결과의 부모와 파일 트리가 시험한 것과 일치한 뒤에만 Jira를 릴리스 대기로 이동합니다.
5. **선택 후보**  내부 담당자가 지정한 1~20개 티켓의 승인 범위·의존성과 squash 커밋을 확인합니다. 선행 관계가 있으면 순서를 조정하고 승인안에 적용 순서를 표시합니다. 누락·순환·충돌은 오류로 남깁니다. `release`의 현재 SHA에서 `rc/버전`을 만들고 PR과 명시적인 전체 시험을 요청합니다. 완료보고와 시험 결과가 담긴 Jira 요청을 내부 검토로 넘깁니다.
6. **최종 승인과 완료**  내부 담당자는 기술 설명을 내부 메모에서 보완합니다. 개인 승인 앱을 연결한 경우 공개용 완료·시험 문구는 검증된 값을 유지하고 반영·복구 서식에서 개요를 보완합니다. `bind-approval release`가 검증한 부분과 최종 본문을 고정합니다. 고객 승인 이후에도 기준, 후보, 선택, 승인 회차, 상태, CI 실행·시도 번호를 다시 확인합니다. Git의 예상 이전 SHA 검사와 선조 관계 확인을 함께 사용합니다. 성공한 SHA를 다시 읽은 뒤 선택된 요청과 릴리스 요청을 완료합니다.
7. **알림**  Jira의 승인된 수신 웹훅이 이벤트, 티켓, 저장소, 실행 ID와 대기 기록을 대조합니다. Jira가 Slack에 보낸 뒤 성공 여부·채널·메시지 시각·확인값을 저장해야 전송 완료입니다. 이벤트 ID는 종류·티켓·대상 SHA에 고정합니다.

## 저장과 복구

[저장소 목록](database/index.md)에 이슈 속성의 역할을 기록했습니다. 서명된 실행 의도와 통합 결과를 분리해 Git 반영 후 Jira 처리에서 멈춰도 같은 커밋을 다시 통합하지 않습니다. 외부에서 변경한 이력이나 일치하지 않는 서명은 수동 검토합니다. 여러 시스템 사이에는 단일 원자적 트랜잭션이 없습니다. 완료나 발송 결과를 확인할 수 없으면 [복구 순서](SETUP.md)에 따라 먼저 원본을 조회합니다.

## 실행·상태·중지

`node scripts/demo.mjs`는 자체 종료합니다. `node scripts/test.mjs`는 전체 시험, `node scripts/verify.mjs`는 증거를 갱신합니다. `node scripts/readiness.mjs`는 로컬 환경의 준비 상태만 출력합니다. [정책 기본값](../config/policy.json)과 [사이트 매핑](../config/jira-mapping.example.json)은 비활성 상태입니다.

`node scripts/scenario.mjs --cards`는 임시 로컬 HTTP 서버를 띄워 실제 서명 처리와 버튼 응답을 모의 서비스로 검증하고 종료합니다. `--whole-tree`를 사용하면 [승인 카드와 전체 소스](REPRODUCE.md)를 함께 검사해 네 가지 변경 조합의 Git 트리를 확인합니다. 별도 설치용 승인 서버는 비공개 설정을 사용해 127.0.0.1에 바인딩합니다. [설정 확인과 시작·종료·복구 방법](miniapp.md)을 따릅니다.

실연동 시 GitHub Actions에서 실행과 실제 커밋을 확인하고, Jira의 승인 이력과 자동화 감사 기록, Slack 채널을 대조합니다. 중지하려면 Jira 규칙과 GitHub 변수 `POC_LIVE_ENABLED`를 끄고 이미 진행 중인 실행의 Git 반영 여부를 확인합니다. 실제 권한·설치·인터페이스는 [설정 문서](SETUP.md), 검증 기준은 [재현 절차](REPRODUCE.md)를 따릅니다.
