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

verify는 test/와 sample/의 Node 기본 test runner 시험, workflow 정적 검사, 가상 demo를 수행합니다. evidence/verification.json과 tests.tap, demo.json을 갱신합니다. public-check는 값 자체를 출력하지 않고 파일·종류·줄 번호만으로 공개 제외 패턴을 검사합니다. 전체 과거 Git 이력을 인증하는 도구는 아닙니다.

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
node --test test/controller.test.mjs test/review-regressions.test.mjs
node --test test/hooks-mapping.test.mjs test/service-adapters.test.mjs test/isolation.test.mjs
node scripts/demo.mjs
~~~

HTTP adapter는 메모리 응답을 사용합니다. 가상 approver·reviewer와 반복 숫자 SHA는 실제 승인 증거가 아닙니다. demo의 SIMULATED_ONLY, networkCalls=0 표시를 유지합니다.

## 4. 검증 행렬

| 상황 | 로컬 기대 결과 | 실제 실행 방식 |
|---|---|---|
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
| PR 생성/종료/외부 수동 merge | 초안·무효화·조정 필요 표시, 승인 조작 없음 | hook/controller fixture |
| field/status mapping | 검증 전 차단, 정확 selection/SHA/base 및 non-Done readback | mapper/Jira adapter fixture |
| 할당 승인자 일부 pending | 승인 완료로 인정하지 않음 | Jira adapter fixture |
| secret 격리 | Git 환경 canary 제외, trusted import·workflow 경계 확인 | 정적 검사·환경 builder |
| HTTP 200만 있는 callback | applied receipt 없으면 미확인 | webhook/controller fixture |

초기 45개, 리뷰 후 77개가 통과했습니다. 현재 추가 hook 시험까지의 정확한 합계는 [verification.json](../evidence/verification.json)에 있습니다.

## 5. 증거를 혼용하지 않기

- **로컬 실제 Git:** Git 명령과 가상 파일·ref의 동작 확인.
- **로컬 모의 서비스:** controller와 adapter의 분기 확인. 실제 API 호환성·권한 성공 아님.
- **클라우드 실제 Jira UI:** Free·프로젝트·두 폼·native 승인/반려 3건 확인. [JIRA.md](JIRA.md) 참고.
- **GitHub 합성 CI:** 해당 원격 SHA에서 위 로컬 시험이 runner에서 실행된 결과. Jira/Slack 연동 성공 아님.
- **실연동:** run, 서비스 재조회, Jira audit/receipt, Slack 정확 대상 메시지를 모두 확인해야 별도 성공으로 기록.

자동시험의 고정 시각은 승인 만료 분기를 결정적으로 검증하는 fixture 값입니다. 실제 사건 시각으로 사용하지 않습니다.
