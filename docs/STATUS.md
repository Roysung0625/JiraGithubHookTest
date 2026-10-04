# 현재 상태와 남은 작업

Jira UI 실측 기준은 **2026-10-04 15:11 JST**입니다. 이후 코드·문서와 합성 CI는 각각 로컬 검증 파일과 해당 원격 commit의 Actions 결과로 판단합니다.

| 항목 | 확인된 상태 | 경계 |
|---|---|---|
| 승인·보고·선택 릴리스·복구 코드 | 로컬 구현 및 시험 통과 | 실제 서비스의 권한 강제와 별개 |
| 로컬 Git A/C 선택·경쟁·충돌 | 실제 Git 명령 시험 통과 | 가상 로컬 bare remote |
| JSM/CSM | Free, 3 agents UI 확인 | 기존 Jira Premium 체험과 별개 제품; 새 체험 신청 없음 |
| Automation PoC / POC | team-managed, 한국어 portal 생성 | 기존 프로젝트 공개 전환 없음 |
| 두 양식/workflow | 저장 및 portal 확인 | REST mapping·adapter 연결 미검증 |
| native Jira 승인·반려 | 실제 합성 요청 3건 성공 | 한 계정 시험; 독립 고객/reviewer 분리 검증 아님 |
| 릴리스 승인 후 | 반영대기, 완료 0건 | 승인만으로 Done 전환하지 않음 |
| Automation 소비 | 15:02 기준 steps 0, Rovo 0, 실행 flow 없음 | 월 1,250 steps 안내는 당시 해당 계정 관찰 |
| Jira→GitHub / Actions→Jira hook | 코드·blueprint 준비 | 실제 인증·전달·receipt 미검증 |
| PR 생성/승인/merge→Jira | 신호·초안·승인 보고·복구 구현 | 실제 PR 이벤트·독립 approve 미검증 |
| Jira→Slack 접수/branch/release | payload·멱등·설정 계약 준비 | workspace/channel 미확정, 실제 알림 0건 |
| 실제 develop/release 통합·배포 | 미실행 | 자동 실행 스위치 모두 false |

## 다음 확인

1. 공개 소스와 합성 CI를 확인합니다. 게시 승인은 실연동 활성화와 별개입니다.
2. JIRA_BASE_URL과 repo를 보호된 환경에 지정하고, REST에서 request type·native approval stage·accountId·transition ID를 조회합니다. UI 예시 ID를 REST ID로 가정하지 않습니다.
3. 내부 계획 승인도 controller가 요구하는 native context로 연결해야 합니다. 현재 UI의 내부검토 상태만으로 planApproval을 충족했다고 판정하지 않습니다.
4. Jira Automation과 GitHub 사이의 인증·webhook secret을 사용자 보안 입력으로 설정합니다. 환경·branch 보호·OAuth/App 권한은 실제 대상과 범위를 확인 후 적용합니다.
5. Slack 본인 시험 workspace/channel과 전송 대상을 확인합니다. 다인 채널에는 대상 확인 없이 전송하지 않습니다.
6. 한 계정 smoke에서 run→Jira audit→applied receipt→Slack 메시지를 확인한 뒤 별도 reviewer로 PR 승인 흐름을 시험합니다.

## 제한

Jira property/comment에는 외부 동시 작성자 사이의 원자적 갱신이 없습니다. Controller concurrency와 멱등 키는 중복 위험을 줄이지만 cross-service exactly-once를 보장하지 않습니다. 불명확한 전달은 audit와 채널을 확인하기 전 재전송하지 않습니다.

이전 release의 의존 티켓 ledger reader는 아직 없습니다. 현재 후보는 의존성을 명시적으로 포함해야 하며 A가 제외된 B에 의존하면 거부합니다. B를 자동 추가하지 않습니다.

Free native UI 성공을 확인했어도 nativeApprovalsVerified=false를 유지합니다. 이 플래그는 REST 승인·context binding까지 연결한 controller 검증 완료를 뜻합니다.
