# 계획 승인 앱 패키지 실습

계획 승인 앱(Plan Check)은 기존 고객 승인 담당자에게 개발계획과 최종 반영의 개요를 각각 개인 대화로 전달합니다. 이 문서에서는 Teams와 Slack에 등록할 파일을 로컬에서 만들고 확인합니다. 설치, 앱 등록, 공개 서버 연결, 버튼을 통한 실제 승인·반려는 `NOT_RUN`입니다.

## 합성 예시 만들기

저장소 루트에서 Node.js 20.20 이상을 사용합니다. 상위 폴더를 먼저 만든 뒤 아직 존재하지 않는 출력 경로를 지정합니다. `.local/`은 Git이 무시하는 경로입니다.

~~~powershell
New-Item -Path .local -ItemType Directory -Force | Out-Null
node miniapp/package.mjs .local/plan-check-example
node miniapp/package.mjs --check .local/plan-check-example
~~~

생성 명령이 `EXAMPLE_ONLY`를 출력하면 구성에 예약 호스트 `example.invalid`와 합성 UUID가 사용된 것입니다. 다음 세 파일을 확인합니다.

| 생성 파일 | 확인할 내용 |
| --- | --- |
| `teams-plan-check.zip` | ZIP 루트에 Teams v1.22 `manifest.json`, 한국어 번역 `ko-kr.json`, 원본 확인표 아이콘 `color.png`(192×192)와 `outline.png`(32×32)가 들어 있습니다. 봇 및 설치 범위는 `personal`입니다. |
| `slack-plan-check.manifest.json` | 봇의 `chat:write`, 읽기 전용 Messages 탭, `/slack/actions`의 버튼 콜백을 정의합니다. Events API 구독은 없습니다. |
| `operator-config.example.json` | 설정 JSON의 필드와 값 형식을 확인합니다. 운영 설정을 적용한 출력 폴더에도 이 예시 파일은 합성 값으로 생성됩니다. |

~~~powershell
tar -tf .local/plan-check-example/teams-plan-check.zip
node --test test/mini-package.test.mjs
~~~

`--check`는 입력값으로 메모리에서 파일 세 개를 다시 만들고 폴더의 파일과 바이트 단위로 대조합니다. 미리보기용은 `mode: example`, 같은 운영자 설정을 마지막 인수로 지정하면 `mode: configured`입니다. `PACKAGES_VERIFIED`는 파일 일치만 의미합니다. 파일이 없거나 바뀌면 종료 코드 2로 중단하고 기존 파일을 유지합니다. 생성 때와 같은 Node.js 환경을 사용하세요. 압축 라이브러리 버전이 바뀌면 같은 그림도 바이트가 달라질 수 있습니다.

로컬 시험은 ZIP의 중앙 디렉터리, 각 항목의 CRC, PNG 서명·청크·픽셀, Teams의 설치 범위와 언어, Slack의 권한과 콜백 URL, 잘못된 설정의 오류 및 기존 경로 보존을 확인합니다. 서비스 문서의 구조와 권한은 다음 자료를 참고하세요. [Teams 앱 패키지](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/apps-package), [Teams v1.22 스키마](https://developer.microsoft.com/json-schemas/teams/v1.22/MicrosoftTeams.schema.json), [Teams 앱 현지화](https://learn.microsoft.com/ko-kr/microsoftteams/platform/concepts/build-and-test/apps-localization), [Teams 아이콘](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/design/design-teams-app-icon-store-appbar), [Slack 매니페스트](https://docs.slack.dev/reference/app-manifest/).

## 운영자 설정으로 파일 만들기

`operator-config.example.json`을 `.local/operator-config.private.json`에 복사하고 설치할 환경의 값으로 교체합니다. 입력은 아래 일곱 필드를 모두 포함하는 UTF-8 JSON입니다. 도달 가능 여부, 서비스 등록 상태, 정책과 사용자 권한은 별도로 확인해야 합니다.

| 입력 | 적용 위치 |
| --- | --- |
| `publicOrigin` | 두 콜백을 제공할 공개 HTTPS 서버의 주소입니다. 호스트까지만 입력합니다. Teams의 `validDomains`에는 호스트명이 들어가고, Slack의 Request URL에는 이 주소 뒤에 `/slack/actions`가 붙습니다. |
| `developerName` | Teams에 표시되는 개발자 또는 운영 조직명입니다. 32자 이내입니다. |
| `websiteUrl` | 실제 운영자가 제공하는 공개 HTTPS 지원 페이지입니다. |
| `privacyUrl` | 실제 운영자의 개인정보처리방침을 공개한 HTTPS 주소입니다. |
| `termsOfUseUrl` | 실제 운영자의 이용약관을 공개한 HTTPS 주소입니다. |
| `teamsAppId` | Teams 앱 매니페스트의 `id`입니다. 새 앱에는 고유한 GUID를 지정하고, 기존 앱을 업데이트할 때는 등록한 앱 ID를 유지합니다. |
| `microsoftAppId` | Azure Bot 리소스에 연결된 Microsoft 앱의 ID입니다. Teams 매니페스트의 `bots[0].botId`에 들어갑니다. |

HTTPS 주소는 기본 포트를 사용하며 한정된 DNS 이름 형식을 따릅니다. 사용자 정보, 쿼리, 프래그먼트, IP 주소, 예약 예시 도메인은 허용하지 않습니다. 해당 값과 출력 폴더 절대 경로는 실행 로그에 표시되지 않습니다. Teams ZIP과 Slack JSON은 설치할 사이트와 앱 ID를 포함하므로 운영자 설정 파일과 함께 비공개로 보관합니다. Teams 자격 증명, Slack 봇 토큰·서명 비밀값, 승인자 식별자는 승인 서버의 별도 비공개 설정에서 관리합니다.

~~~powershell
node miniapp/package.mjs .local/plan-check-install .local/operator-config.private.json
node miniapp/package.mjs --check .local/plan-check-install .local/operator-config.private.json
~~~

`PACKAGES_CREATED`는 파일 생성 결과입니다. 상위 폴더가 있고 출력 경로가 없을 때 생성하며, 이전 결과를 보존하므로 다시 실행할 때는 새 출력 경로를 사용합니다.

## 서비스에 등록할 때 대조할 값

1. **Teams.** Azure Bot의 Microsoft App ID를 ZIP 매니페스트의 `botId`와 대조하고 Microsoft Teams 채널을 활성화합니다. Azure Bot의 Messaging endpoint는 `https://<host>/api/messages`입니다. Teams 테넌트의 사용자 지정 앱 정책에 따라 ZIP을 검증하고 지정된 고객 승인 담당자의 개인 범위에 설치합니다. [Azure Bot 구성](https://learn.microsoft.com/en-us/microsoftteams/platform/teams-sdk/teams/azure-configuration), [Teams 사용자 지정 앱 설치](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload).
2. **Slack.** 대상 워크스페이스에 JSON 매니페스트로 앱을 만들고 설치합니다. Interactivity의 Request URL로 `https://<host>/slack/actions`가 설정됐는지 확인합니다. 봇은 `chat:write`로 지정 승인자의 개인 대화에 메시지를 보낼 수 있습니다. [Slack 매니페스트 가져오기](https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests/), [버튼 콜백](https://docs.slack.dev/interactivity/handling-user-interaction/), [개인 메시지 전송](https://docs.slack.dev/reference/methods/chat.postMessage/).
3. 승인 서버에만 지정 고객의 Teams·Slack 사용자 매핑을 설정합니다. 실제 연결 검증에는 두 승인 시점에 해당 고객에게 개요와 예·아니오 버튼이 표시되는지, 각 버튼이 올바른 승인 회차에 기록되는지 확인하는 과정이 포함됩니다.
