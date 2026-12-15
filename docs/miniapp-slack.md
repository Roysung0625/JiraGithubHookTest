# Slack에서 개발계획과 최종 반영 승인하기

지정된 고객 승인자가 Slack 앱의 개인 메시지에서 고객용 개요·영향·일정·응답 기한을 보고 **승인하시겠습니까?**에 **예** 또는 **아니오**로 답합니다. 개발계획과 최종 반영은 별개의 승인 요청입니다. 클릭 뒤 처리 중 또는 승인 결과가 같은 메시지에 표시됩니다. [Slack 앱 개인 대화](https://docs.slack.dev/reference/methods/chat.postMessage/#begin-a-conversation-in-a-users-app-home) · [Block Kit 버튼](https://docs.slack.dev/reference/block-kit/block-elements/button-element/)

## 앱 설치 및 서버 연결

1. 패키지의 Slack 매니페스트를 사용해 승인자가 속한 시험 워크스페이스에 앱을 설치합니다. OAuth Bot Token Scope는 `chat:write`를 사용합니다. 조직 전체 설치에서는 Slack이 콜백의 `team`을 `null`로 보낼 수 있으므로 워크스페이스 단위 설치를 사용합니다. [매니페스트 필드](https://docs.slack.dev/reference/app-manifest/) · [버튼 콜백 구조](https://docs.slack.dev/reference/interaction-payloads/block_actions-payload/)
2. 앱의 App Home에서 Messages 탭을 활성화합니다. Interactivity를 켜고 Request URL에 승인 서버의 `https://<host>/slack/actions`를 설정합니다. 이 URL은 Slack에서 HTTPS로 접근할 수 있어야 합니다. [App Home](https://docs.slack.dev/surfaces/app-home/) · [상호작용 URL](https://docs.slack.dev/interactivity/handling-user-interaction/)
3. 같은 앱과 워크스페이스의 설치 값으로 Slack 설정을 채웁니다. 해당 워크스페이스에서 기존 고객 승인자의 회원 ID를 확인하고, 두 단계 모두 그 고객을 지정합니다. Signing Secret과 Bot User OAuth Token은 서버의 비공개 비밀 저장소에 둡니다.

| `createSlack` 설정 | 설치 시 확인할 값 |
| --- | --- |
| `teamId` | 설치한 Slack 워크스페이스 ID |
| `appId` | Slack 앱의 App ID |
| `signingSecret` | Basic Information의 Signing Secret |
| `botToken` | OAuth & Permissions의 Bot User OAuth Token |
| `approverId` | 이 워크스페이스에서 지정한 고객의 회원 ID |

메시지를 보내거나 갱신하기 전 [auth.test](https://docs.slack.dev/reference/methods/auth.test/)로 워크스페이스 ID와 봇 ID의 존재를 확인합니다. 올바른 앱의 토큰과 서명 비밀값이 한 쌍인지 설치 담당자가 대조합니다. 콜백의 앱 ID도 검사합니다.

서버가 이 설정으로 `chat.postMessage`의 `channel`에 승인자 회원 ID를 지정하면 Slack이 앱과 해당 회원의 1:1 대화를 엽니다. 서버는 성공 응답의 `D` 채널 ID와 `ts`를 수신증으로 보관합니다. `chat.update`는 수신증이 가리키는 카드의 상태를 갱신합니다. 상호작용 요청의 원본 본문과 인증 헤더, 환경 설정 및 외부 API 응답 원문은 공개 로그와 실습 기록에서 제외합니다. [개인 메시지 전송](https://docs.slack.dev/reference/methods/chat.postMessage/) · [메시지 갱신](https://docs.slack.dev/reference/methods/chat.update/)

## 버튼 처리 흐름

1. 서버는 발신이 승인된 고객용 제목·개요·영향·일정만 카드에 넘깁니다. 카드의 버튼 값은 추측하기 어려운 43자 토큰입니다. 업무 레코드 식별자와 승인 대상의 버전은 서버에서 관리합니다.
2. Slack은 `application/x-www-form-urlencoded` 요청으로 `payload`를 보냅니다. 승인 서버는 원본 바이트를 유지한 채 Slack 어댑터에 전달합니다. 어댑터는 요청 시각이 5분 이내인지 확인하고 `v0:시각:원본 본문`의 HMAC-SHA256을 상수 시간 비교합니다. 서명이 일치한 뒤에만 양식을 해석합니다. [Slack 서명 검증](https://docs.slack.dev/authentication/verifying-requests-from-slack/)
3. 어댑터는 워크스페이스·앱·승인자·개인 메시지와 버튼을 확인합니다. 서버는 토큰과 메시지 ID·채널 ID를 발신 수신증에 대조하고 두 플랫폼의 승인 경합 및 만료를 처리합니다. 승인·반려 결정은 서버에서 한 번만 처리합니다. Slack은 유효한 상호작용에 3초 이내의 HTTP 200 응답을 요구합니다. [상호작용 응답](https://docs.slack.dev/interactivity/handling-user-interaction/#acknowledgment-response)
4. 한국·일본 시간으로 표시한 응답 기한을 사용하고 서버가 기록한 상태로 개인 메시지를 갱신합니다. 처리 중·승인·반려·만료·대상 변경·확인 필요 상태에서는 버튼이 사라집니다. Web API 요청은 Slack의 고정 주소로 보내며 발신 결과가 불명확하면 수신 여부를 확인한 후 재발신을 판단합니다.

## 로컬 실습

저장소 루트에서 다음을 실행합니다. Slack 계정과 토큰 없이 합성 카드, 합성 HMAC 서명, 모의 Web API 응답으로 시험합니다.

~~~powershell
node --test test/mini-slack.test.mjs
~~~

- 두 단계의 표현과 **예 / 아니오** 버튼 값, 추가 내부 필드의 누락, 모든 후속 상태의 버튼 제거를 확인합니다.
- 다른 팀·앱·회원·메시지의 서명된 요청, 변경된 본문과 오래되거나 미래 시각의 서명, 알 수 없는 버튼을 거절하는지 확인합니다.
- 지정한 승인자에게만 발신하는 요청, 수신증과 일치한 DM 갱신, 실패 시 고정 오류를 확인합니다. [어댑터](../miniapp/slack.mjs) · [시험](../test/mini-slack.test.mjs)

실제 워크스페이스 앱 설치, DM 수신, 버튼 클릭, 공개 HTTPS 콜백의 응답 시간과 실제 카드 갱신은 `NOT_RUN`입니다. 사전 검증에서는 합성 요청을 사용해 두 단계의 DM 수신과 예·아니오 처리 결과를 대조합니다.
