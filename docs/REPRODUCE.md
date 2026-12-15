# 재현 절차와 검증 행렬

## 1. 로컬 전체 검증

필요 도구는 기존 Node 20.20 이상과 Git입니다. npm install, 유료 API, 외부 서비스 인증이 필요하지 않습니다. 저장소 루트에서 실행합니다.

~~~sh
node scripts/verify.mjs
node scripts/public-check.mjs
~~~

제한된 Windows 경로 환경에서는 다음처럼 실행합니다.

~~~powershell
node --preserve-symlinks-main --preserve-symlinks scripts/verify.mjs
node --preserve-symlinks-main --preserve-symlinks scripts/public-check.mjs
~~~

`verify`는 test/와 sample/의 Node 시험, 문서·설정 검사, workflow 정적 검사와 합성 Git 시나리오를 실행합니다. [집계](../evidence/verification.json), [TAP 원본](../evidence/tests.tap), [데모 결과](../evidence/demo.json), [초안 예시](../evidence/approval-example.md)와 [단계별 보고서](../evidence/report.html), [카드 실습](../evidence/approval-preview.html), [모의 대화 응답](../evidence/approval-cards.json)을 갱신합니다. 테스트가 실패·취소·생략됐거나 TAP 집계가 빠지면 성공 집계를 만들지 않습니다.

ZIP으로 받은 경우 `node scripts/public-check.mjs --archive`를 실행합니다. 기본 검사는 Git에서 관리하는 파일 및 무시되지 않은 작업 파일을 대상으로 합니다. 값 자체를 출력하지 않고 파일·종류·줄 번호만 보여줍니다. 과거의 모든 커밋을 인증하지 않습니다. `node scripts/check-docs.mjs`는 상대 링크, 대소문자, 지침과 DB 목록을 대조합니다.

실연동 진입점 scripts/control.mjs는 기본 비활성 정책에서 네트워크 요청 전에 차단됩니다. .env.example은 자동으로 읽지 않습니다.

## 2. 실제 로컬 Git 선택 A/C 시험

~~~sh
node --test test/git-flow.test.mjs test/git-ops.test.mjs
~~~

시험은 임시 가상 저장소를 만들고 다음 순서로 실제 git 명령을 실행합니다.

1. develop baseline과 같은 기준의 release를 만듭니다.
2. 가상 기능 A/B/C를 각각 feature 브랜치에서 commit한 후 develop에 squash합니다.
3. release base에서 rc/0.1.0을 만들고 A와 C의 squash commit만 cherry-pick -x 합니다.
4. A.txt/C.txt는 존재하고 B.txt는 없으며 base 이후 commit 수가 2인지 검사합니다.
5. 정확한 예상 old value로 release ref를 갱신하고 오래된 base 갱신이 거부되는지 확인합니다.
6. 실제 GitOps.cherryPick/publishCAS 메서드를 로컬 bare remote에서 실행해 충돌, RC 생성 경쟁, release 전진 경쟁, 결정적 재시도를 검사합니다.
7. 시험이 만든 정확한 임시 경로만 정리합니다. 기존 사용자 저장소와 main을 수정하지 않습니다.

이 결과는 GitHub 인증·서버 보호규칙·독립 reviewer 성공의 증거가 아닙니다.

## 3. 보고·hook·Jira 매핑 시험

~~~sh
node --test test/events.test.mjs test/stage-replay.test.mjs test/approval-draft.test.mjs
node --test test/manual-rules.test.mjs test/connectivity.test.mjs
node --test test/controller.test.mjs test/review-regressions.test.mjs
node --test test/hooks-mapping.test.mjs test/service-adapters.test.mjs test/isolation.test.mjs
node scripts/demo.mjs
~~~

HTTP는 모의 응답을 사용합니다. 데모의 `LOCAL_GIT_SIMULATED_SERVICES`와 `networkRequests: 0`을 확인합니다. 실제 상태·전환 번호를 입력해도 승인과 발송은 모의입니다. `approvedDraft`는 시험 중, `testedDraft`는 같은 메모에 검증 결과를 채운 시점입니다. `approvalPlan`은 첫 반려 후 보완한 최종 승인안입니다.

## 4. 검증 행렬

| 상황 | 로컬 기대 결과 | 실제 실행 방식 |
|---|---|---|
| PR 승인 시 CI 진행 또는 조회 장애 | 초안과 확인 필요 표시, 통합 차단 | 이벤트·컨트롤러·전체 시나리오 |
| 릴리스 승인 거절·승인안 보완 | 최초 결정 재사용 금지, 새 승인 후 한 번만 반영 | 상태 검사와 임시 Git |
| 수동 승인 규칙 중 하나가 변경됨 | 두 규칙 모두 적용 전 중단 | 관리자 API 모의 응답 |
| 계획/개발 승인 누락·반려 | 브랜치/통합 차단 | controller fixture |
| 새 commit / review dismissal | 보고 무효화, 현재 SHA 재승인 요구 | controller fixture |
| A→제외된 B 의존 | 후보 구성 거부, B 자동 추가 없음 | policy/controller |
| cherry-pick 충돌 | RC 게시·release 갱신 없음 | 실제 GitOps, 로컬 bare remote |
| RC 조회 직후 경쟁 생성 | 경쟁 ref 보존 | 실제 Git lease |
| release base 전진 | CAS 거부, Jira 완료 없음 | 실제 GitOps + controller |
| checkout proof 없음/다른 SHA/시험 생략 | 성공 job 이름만으로 통합 허용하지 않음 | 실제 GitHub adapter, HTTP fixture |
| develop 성공 후 Jira 기록 실패 | 재시도 시 squash 1회 유지 | controller fault injection |
| release 성공 후 close/report/receipt 실패 | ancestry·intent 확인 후 Jira 복구, 통합 1회 유지 | controller fault injection |
| unrelated release history / intent 불일치 | 완료 복구 거부 | controller fixture |
| 새 PR로 보고서 바뀜 | 기존 후보의 PR snapshot만 release 처리 | controller fixture |
| 수동 문장·링크·표 | 자동 영역 밖 ADF 보존 | report 실제 함수 |
| PR 생성/종료/외부 수동 merge | 승인 전 초안 없음, 종료 후 무효화, 기록 없는 통합은 조정 필요 표시 | hook/controller fixture |
| field/status mapping | 검증 전 차단, 정확 selection/SHA/base 및 non-Done readback | mapper/Jira adapter fixture |
| 할당 승인자 일부 pending | 승인 완료로 인정하지 않음 | Jira adapter fixture |
| secret 격리 | Git 환경 canary 제외, trusted import·workflow 경계 확인 | 정적 검사·환경 builder |
| HTTP 200만 있는 callback | applied receipt 없으면 미확인 | webhook/controller fixture |

최근 로컬 시험의 정확한 합계는 [verification.json](../evidence/verification.json)에 있습니다.

## 5. 증거를 혼용하지 않기

- **실제 로컬 Git**은 임시 저장소에서 커밋과 참조 변경을 검증합니다.
- **모의 서비스**는 승인자·검토자와 서비스 응답을 가정하고 이벤트, 어댑터와 업무 조건을 검사합니다.
- **실제 Jira**는 [저장된 설정과 관찰 내용](JIRA.md)을 참고합니다. 현재 계정에서 가능한 다음 전환과 실제 실행을 구분합니다.
- **GitHub 호스팅 CI**는 원격 실행의 코드 버전에서 합성 시험이 통과했는지 확인합니다.
- **실제 자동 연결**은 GitHub 실행, 서비스 재조회, Jira 감사 및 응답 기록, Slack의 해당 메시지가 모두 확인될 때만 성공으로 기록합니다.

자동시험의 고정 시각은 승인 만료 분기를 결정적으로 검증하는 fixture 값입니다. 실제 사건 시각으로 사용하지 않습니다.

## 6. 원격 시험을 직접 판정하기

`node scripts/check-connectivity.mjs`는 공개 실행 하나와 Slack `api.test`만 확인합니다. [응답과 별도 관리자 진단](automation-maintenance.md)을 참고합니다.

`node scripts/check-github.mjs 1`은 시험 저장소의 PR #1을 GitHub 공개 조회로 대조합니다. 열린 PR의 현재 head와 base, 병합 예정 SHA의 두 부모, 전체 시험 단계와 동일 SHA checkout 성공을 확인합니다. 인수를 바꾸면 다른 번호의 열린 PR을 확인할 수 있습니다. 기본 대상 변경은 `node scripts/check-github.mjs 1 OWNER/JiraGithubHookTest` 형식입니다. 토큰을 읽지 않습니다. 병합 후에는 당시 실행과 저장된 [스냅샷](../evidence/github-observed.json)을 대조합니다. PR 본문이나 CI 배지 하나로 승인 성공을 표시하지 않습니다.

| 시점 | 필요한 실제 증거 | 통과를 보류할 조건 |
| --- | --- | --- |
| 연결 직후 | `preflight` 실행, 보호 조건과 Jira 업무 유형·상태 읽기 | 확인되지 않은 전환·권한·배정 |
| 2단계 | 원문과 요청 필드 일치, `intake` 실행, Jira 감사, 채널 시각과 이벤트별 응답 기록 | 직접 발송만 확인되거나 응답 기록 누락 |
| 4단계 | 지정 내부 승인자와 승인 회차, Git ref 기준 SHA, Jira 링크와 Slack 기록 | 이름만 같은 기존 브랜치, 잘못된 출발 상태 |
| 5~7단계 | 고객과 내부 담당자 분리, 반려 시 차단 및 수정 후 새 승인, 작성자 계정과 PR·상태 일치 | 미승인, 이전 승인 재사용, 직접 입력한 승인값 |
| 8단계 | 다른 계정의 최신 SHA 승인, Actions 실행, Jira 내부 초안 생성 시각, 수동 내용 보존, squash 일치 | 승인 전 작성, 현재 SHA 시험 누락, 다른 본문 갱신 |
| 9단계 | A·C만 포함된 RC, 정확한 Git 기준과 시험 시도, 내부 확정 및 동일 고객의 새 외부 승인 | B가 섞임, 이전 SHA·시험·선택을 승인한 기록 |
| 10단계 | 승인 후보와 release SHA 일치, 관련 요청과 릴리스만 완료, B 대기, Jira 발신 Slack 확인 | 승인만 있고 Git 미반영, 알림 결과 불명, 중복 통합 |

재검증 시에는 당시 소스 SHA와 GitHub 실행 ID, Jira 요청 키·상태·공개 범위, Slack은 채널과 발송 시각을 기록합니다. 고객 이름과 비공개 URL이 꼭 필요하면 접근을 제한한 인수 자료에만 둡니다. 토큰은 비밀 관리 화면에만 입력하며 문서와 로그에는 남기지 않습니다. [현재 결과](STATUS.md) · [설치 절차](SETUP.md)

## 7. 최고 승인자와 개인 대화 시험

~~~sh
node --test test/mini-plan.test.mjs test/mini-privacy.test.mjs test/mini-hook.test.mjs
node --test test/mini-slack.test.mjs test/mini-teams.test.mjs test/mini-package.test.mjs
node --test test/mini-config.test.mjs test/mini-engine.test.mjs test/mini-http.test.mjs test/mini-preview.test.mjs
node --test test/mini-end-to-end.test.mjs
node scripts/scenario.mjs --cards
~~~

- 한글 업무 개요, 링크와 숨은 서식 차단, 공개 저장소·코드 조회 권한 거부, 다른 계정과 조직 거부를 확인합니다.
- 로컬 임시 서버에 본문 서명과 임시 RSA 서명을 사용합니다. 외부 API는 모두 모의 응답입니다. 동일 회차 두 채널의 반대 응답, 변경된 계획, 뒤늦은 응답, 일부 채널 실패, 만료, 재기동과 결과 불명 시 쓰기 중복을 확인합니다.
- [고객용 파일](../evidence/approval-preview.html)은 실제 전송용 카드에서 문구를 읽어 만듭니다. 버튼 스크립트를 Node VM과 간이 화면 객체로 검증합니다. 실제 브라우저 렌더링과 Teams·Slack 클라이언트 클릭은 별도입니다.
- 패키지를 [재생성](miniapp-package.md)하고 보안 설정을 입력하기 전 등록 파일의 의미와 권한을 확인합니다. 스키마 검사는 설치 성공을 보장하지 않습니다.
- 실제 인수는 비공개 저장소, 포털 전용 고객, 이름이 다른 개인 계정간의 매핑, 승인 위임과 두 앱을 준비한 후 진행합니다. [설치 후 확인표](miniapp.md)에 따라 JSM 승인 이력과 양쪽의 최종 표시를 대조합니다.

## 8. 워크플로 정적 검사 해석

4개 YAML은 프로젝트 정적 검사와 [GitHub Actions 워크플로 스키마](https://json.schemastore.org/github-workflow.json)로 별도 확인했습니다. `actionlint` 1.7.12 원본 실행은 `control.yml`의 `concurrency.queue`를 알 수 없는 키로 한 번 보고했습니다. [GitHub의 동시 실행 문법](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)에 따라 `queue: max`를 유지합니다. 이 진단 한 건만 제외한 재검사는 통과했습니다. 실제 보호 환경에서 작업 대기를 검증한 것은 아닙니다.

## 9. 전체 소스로 선택 후보 재시험

저장된 시험 기록이 최신인 원본 또는 새로 푼 소스에서 `node scripts/scenario.mjs --whole-tree`를 실행합니다. 전달본을 풀어 사용한다면 `source` 폴더에서 실행합니다. `--cards`의 서명·승인 실습을 포함하고, 임시 저장소에 기능 파일과 기능별 시험 파일을 한 쌍씩 추가합니다.

[전체 소스 시험](../test/scenario/whole-tree.mjs)은 A, A·B, A·B·C, 최종 A·C 네 차례의 Git 트리를 각각 별도 폴더에서 검사합니다. 각 실행의 시험 이름 목록이 원래 목록과 선택된 기능 시험의 합집합인지 비교합니다. 마지막 회차에 B의 구현과 시험이 모두 제외되고 `fullTree.fullTestedReleaseSha`가 실제 로컬 release의 SHA와 같아야 합니다. 동시에 실행하는 짧은 CI 시험에는 이 명령을 중첩 호출하지 않습니다.

실행 시간은 컴퓨터 성능에 따라 수 분이 걸립니다. 외부 네트워크와 실제 승인은 사용하지 않습니다. Git 통신은 로컬 파일만 허용하며 채널 응답은 임시 HTTP 서버에서 처리합니다. `fullTree.sourceTree`는 시작 시 임시 Git에 복사한 트리입니다. 소스 파일을 바꾸거나 증거를 다시 생성하면 트리 값이 달라집니다.
