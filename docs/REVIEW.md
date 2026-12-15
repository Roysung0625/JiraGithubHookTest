# 리뷰와 수정 내역

초기 로컬 참조 8adec54의 45개 시험을 기준으로 승인·복구와 Git·secret 경계를 검토했습니다. 재현 가능한 결함을 수정하고 32개 시험을 더해 e6468ba에서 **77/77**을 확인했습니다. 이 SHA들은 로컬 개발 참조입니다.

| 재현 문제 | 수정 | 검증 파일 |
|---|---|---|
| 금지 파일을 포함한 새 head에서 이전 승인 보고가 남음 | gate 실패 시 이전 보고 무효화, 수동 내용 유지 | review-regressions.test.mjs |
| PR 정보와 /pulls/N/files가 다른 head를 볼 수 있음 | 고정 baseSHA...headSHA 비교, 불완전/300개 초과 diff 거부 | service-adapters.test.mjs |
| 성공 job 이름만으로 현재 merge SHA 시험을 추정 | 실제 checkout SHA 확인 step와 전체 시험 step의 성공 요구 | service-adapters.test.mjs |
| RC 부재 확인 뒤 생성 경쟁 | 예상 부재 lease로 생성; 경쟁 ref 덮어쓰지 않음 | git-ops.test.mjs |
| 과거 후보가 같은 티켓의 새 PR 보고를 완료 처리 | 후보에 PR/head/report snapshot 결합 | review-regressions.test.mjs |
| 마지막 승인 읽기 중 selection 변경 | 후보 전체를 재조회·비교 | review-regressions.test.mjs |
| 통합 후 Jira 실패, 이후 release 전진 시 복구 불가 | 통합 receipt 및 ancestry; receipt 실패도 일치 intent로 복구 | review-regressions.test.mjs |
| Git 환경 상속·정적 import guard 범위 | canary secret 제외, side-effect import까지 검사 | isolation.test.mjs |

GitOps 시험은 저장소 transport/setup만 로컬 가상 remote로 바꾸고 실제 production cherryPick/publishCAS 메서드를 호출했습니다. 초기 RC race 시험은 수정 전 덮어쓰기 실패를 재현했고 수정 후 통과했습니다.

## 전체 hook 게시 준비에서 추가한 내용

PR 신호와 sync-pr 초안, 승인되지 않은 외부 merge의 명시적 조정 상태, 보호 환경 placeholder 설정, Jira form snapshot·release 증빙 일치·non-Done 상태 transition/readback을 추가했습니다. Native 승인에서는 모든 assigned approver가 approved인지 검사합니다.

hooks-mapping.test.mjs의 12개와 전체 assigned 승인자 검사 1개를 더해 이번 게시 준비에서 **90/90**을 확인했습니다. controller와 develop을 분리해 main은 소스/합성 CI만 담당하고 실제 통합 대상은 develop/release로 유지합니다. 최신 재실행 수는 evidence/verification.json을 참고합니다.

## 초기 검토 범위 밖이었던 항목

실제 GitHub의 job metadata·환경 권한·branch 보호와 reviewer dismissal 경쟁, Jira REST/native context 연결, cross-service 원자성, Slack 실전달은 로컬 검토로 입증하지 않았습니다. 실제 JSM Free native UI 시험은 이후 별도로 성공했으므로 현재 상태는 [STATUS.md](STATUS.md)에서 확인합니다.

정적 import 검사와 자식 환경 canary 시험은 코드 경계의 회귀 방지 장치입니다. 임의의 사용자 코드에 대한 완전한 runtime sandbox 보장을 의미하지 않습니다.

## 2026-12-15에 추가한 회귀 검사

| 관찰한 위험 | 구현한 대책 | 근거 |
| --- | --- | --- |
| 실제 PR 승인 전에 초안 작성 | 최신 SHA의 지정된 독립 리뷰에만 반응. PR 생성은 검토 상태만 갱신 | [승인 시험](../test/approval-draft.test.mjs) |
| 다른 댓글 갱신, 등록 직후 장애 | JSM 비공개 자리 확보, 작성자·공개 범위·저장 결과 확인 후 같은 자리에서 재개 | [내부 보고](../test/internal-report.test.mjs) |
| 변경된 고객 계획 또는 반려 상태 재사용 | 고객용 문구·내부 승인 회차·담당자·첨부와 별도 승인자 필드를 대조 | [승인 수명](../test/portal-approval.test.mjs) |
| 잘못된 후보·실패한 상태 전환 | 오류 정보 제한, 저장된 후보 재검증 후 중단된 전환 재개 | [이벤트](../test/events.test.mjs) |
| Slack 발송 결과 불명 | 무작위 확인값·채널·메시지 시각이 맞을 때만 완료 | [알림](../test/automation.test.mjs) |
| 테스트 일부만 실행 | TAP 개수와 취소·건너뜀 확인, CI 요약에 합성 결과만 기록 | [증거 검사](../test/evidence.test.mjs) |
| 잘못된 상태에서 후보 작성 또는 중복 승인 요청 | 출발 상태를 확인하고 같은 대기 요청은 기록 유지, 반려 후 수정하면 새 승인에 연결 | [상태 시험](../test/stage-replay.test.mjs) |
| 설치된 수동 규칙의 실행자 제한 누락 | 계정 비교 조건을 추가하고 두 규칙을 함께 사전 검사. 실제 업데이트는 미실행 | [유지보수](../test/manual-rules.test.mjs) |
| 공개 API 연결과 업무 발송 혼동 | 별도 공개 연결 시험에는 인증·메시지 전송·Jira 실행이 없음을 기록 | [공개 응답](../test/connectivity.test.mjs) |

실서비스 관리 권한, 수동 초안 동시 편집, 다른 계정의 실제 승인과 전체 전달 성공은 각 서비스에서 따로 확인합니다.
