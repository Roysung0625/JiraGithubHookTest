# Teams 개인 대화 승인 설치와 검증

지정된 고객 한 명에게 개발계획과 최종 반영 개요가 개인 채팅 카드로 전달됩니다. 고객은 **승인하시겠습니까?** 아래에서 **예** 또는 **아니오**를 누릅니다. 카드에는 업무 제목, 요약, 영향, 일정, 응답 기한이 표시됩니다. 먼저 접수된 응답에 대한 처리 결과는 기존 카드에 반영됩니다.

## 설치

1. 조직의 Microsoft Entra 테넌트에서 Single Tenant Azure Bot을 준비합니다. 봇이 연결된 Entra 앱의 애플리케이션 ID, 테넌트 ID, 클라이언트 비밀 값이 필요합니다. 비밀 값은 서버 전용 저장소에 넣습니다. 봇의 메시징 엔드포인트를 승인 서버의 `https://<host>/api/messages`로 설정하고 Microsoft Teams 채널의 공용 클라우드 메시징을 추가합니다. [Single Tenant 봇 설정](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/authentication/auth-bot-aad) · [Microsoft Teams 채널 연결](https://learn.microsoft.com/en-us/azure/bot-service/channel-connect-teams)
2. Teams 설치용 ZIP을 만들 때 매니페스트의 `bots[].botId`를 위 애플리케이션 ID로 설정하고 `scopes`에는 `personal`만 둡니다. 조직의 사용자 지정 앱 정책에 따라 설치용 ZIP을 고객 계정의 개인 범위에 추가합니다. 이 구성은 Bot Connector의 앱 자격증명을 사용합니다. [Teams 앱 패키지와 설치](https://learn.microsoft.com/en-us/microsoftteams/platform/teams-sdk/teams/core-concepts) · [Bot Connector 자격증명](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication)
3. 같은 고객의 해당 테넌트 내 Entra 사용자 Object ID를 확인합니다. 개인 대화 ID와 서비스 URL을 아래 순서로 확인해 서버의 비공개 `teams` 설정에 기록합니다. 설치 대상은 기존 고객 승인 담당자와 동일해야 합니다. [개인 대화로 능동 메시지 보내기](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages)

| `teams` 키 | 설정값 |
| --- | --- |
| `tenantId` | 봇과 승인 대상이 속한 Entra 디렉터리 ID |
| `appId` | Azure Bot에 연결된 Entra 앱의 애플리케이션 ID |
| `appSecret` | 해당 앱의 클라이언트 비밀 **값** |
| `approverId` | 해당 테넌트에서 지정한 고객의 Entra 사용자 Object ID |
| `conversationId` | 고객과 봇의 개인 대화 Activity 또는 REST 응답의 대화 ID |
| `serviceUrl` | 같은 대화의 Bot Connector HTTPS 서비스 URL. 공용 클라우드의 `smba.trafficmanager.net` 주소를 경로까지 저장합니다. |

## 고객 개인 대화 식별

조직에 인증된 Bot Framework Activity를 조회하는 기존 수신 도구가 있다면 앱 설치 직후 `conversationUpdate` 또는 고객이 개인 채팅으로 보낸 `message`에서 대화 ID와 서비스 URL을 확인합니다. 승인 서버의 `/api/messages`는 승인 콜백만 처리하므로 설치 이벤트를 수집할 필요가 없습니다. 구성만으로 준비하려면 아래 REST를 사용합니다. [Bot Connector 대화 생성 및 구성원 조회](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference) · [설치 Activity와 서비스 URL](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages)

앱을 개인 범위에 설치한 후, 비공개 설정을 이미 불러온 PowerShell에서 `$teams`에 `tenantId`, `appId`, `appSecret`, `approverId`가 있는 상태로 실행합니다. 대화 생성 요청은 고객 한 명을 지정하며 업무 메시지를 첨부하지 않습니다. 응답의 지역별 `serviceUrl`을 사용해 구성원을 조회하고, 지정한 Entra 사용자만 있는 대화인지 확인합니다. 지역별 URL이 응답에 없으면 인증된 설치 또는 개인 메시지 Activity에서 URL을 확인한 뒤 진행합니다. [개인 대화 생성 요건](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages) · [보안 토큰 발급](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication)

```powershell
$oauthUrl = "https://login.microsoftonline.com/$($teams.tenantId)/oauth2/v2.0/token"
$oauth = Invoke-RestMethod -Method Post -Uri $oauthUrl -TimeoutSec 15 -MaximumRedirection 0 `
  -ContentType 'application/x-www-form-urlencoded' -Body @{
    grant_type = 'client_credentials'; scope = 'https://api.botframework.com/.default'
    client_id = $teams.appId; client_secret = $teams.appSecret
  }
$authorization = @{ Authorization = "Bearer $($oauth.access_token)" }
$body = @{
  isGroup = $false; tenantId = $teams.tenantId; bot = @{ id = "28:$($teams.appId)" }
  members = @(@{ id = $teams.approverId }); channelData = @{ tenant = @{ id = $teams.tenantId } }
} | ConvertTo-Json -Depth 5
$conversation = Invoke-RestMethod -Method Post -Uri 'https://smba.trafficmanager.net/teams/v3/conversations' `
  -TimeoutSec 15 -MaximumRedirection 0 -Headers $authorization -ContentType 'application/json' -Body $body
$service = $conversation.serviceUrl
if ($service -notmatch '^https://smba\.trafficmanager\.net(/[a-z0-9_-]+(\.[a-z0-9_-]+)*){1,3}/?$') {
  throw '인증된 Teams 개인 대화 Activity에서 Bot Connector 지역별 URL을 확인하세요.'
}
$chatId = [uri]::EscapeDataString($conversation.id)
$membersUrl = "$($service.TrimEnd('/'))/v3/conversations/$chatId/pagedmembers?pageSize=50"
$page = Invoke-RestMethod -Method Get -Uri $membersUrl -TimeoutSec 15 -MaximumRedirection 0 -Headers $authorization
$users = @($page.members | Where-Object { $_.id -ne "28:$($teams.appId)" })
if ($page.continuationToken -or $users.Count -ne 1 -or $users[0].aadObjectId -ne $teams.approverId) {
  throw '개인 대화의 Entra 사용자가 지정한 고객과 일치해야 합니다.'
}
$teams.conversationId = $conversation.id
$teams.serviceUrl = $service
Remove-Variable oauth, authorization
```

확인된 `conversationId`와 `serviceUrl`을 비공개 설정에 저장합니다. Azure Bot 또는 Teams 채널을 새로 등록한 경우 개인 대화를 다시 확인한 뒤 승인 요청을 보냅니다. [Teams 채널 재등록과 대화 ID](https://learn.microsoft.com/en-us/azure/bot-service/channel-connect-teams)

## 승인 처리와 검증

카드 발송과 갱신 직전에 [대화 구성원 목록](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference)을 다시 조회합니다. 봇을 제외한 대상이 한 명이고 지정한 고객의 Entra Object ID와 일치해야 합니다. 추가 페이지가 있거나 응답에 있는 테넌트 ID가 설정과 다르면 중단합니다.

카드는 `Action.Execute`에 일회용 난수만 담습니다. 콜백은 공용 Bot Framework 서명, `msteams` 채널 서명 키의 승인 범위, 토큰 유효기간 및 봇 앱·서비스 URL을 확인합니다. Activity의 고객 Object ID, 봇 수신자, 테넌트, 개인 대화도 비공개 설정과 일치해야 합니다. 요청에 원본 카드 메시지 ID(`replyToId`)가 있으면 서버가 발송 기록과 대조합니다. Teams에는 처리 중임을 먼저 알립니다. 이미 마감한 요청에는 확인한 상태를 표시하고 공통 승인 처리 뒤 저장한 메시지 ID로 기존 카드를 갱신합니다. [Bot Connector 요청 인증](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication) · [Adaptive Cards 호출과 응답](https://learn.microsoft.com/en-us/adaptive-cards/authoring-cards/universal-action-model) · [카드 갱신](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability)

2026-12-16 JST에 Microsoft 공개 [인증 메타데이터](https://login.botframework.com/v1/.well-known/openidconfiguration)와 [키 목록](https://login.botframework.com/v1/.well-known/keys)을 익명 조회했습니다. 예상 발급자, RS256 및 Teams 사용 표시가 있는 RSA 공개키 형식을 대조했습니다. 키와 개수는 바뀔 수 있으므로 코드에 키 목록을 고정하지 않습니다.

저장소 루트에서 `node --test test/mini-teams.test.mjs`를 실행하면 임시 RSA 키와 모의 HTTP 응답으로 카드 전송·갱신과 콜백 검증을 재현합니다. 실제 앱 등록, 공개 HTTPS 연결, 고객 계정 대조와 Teams 클라이언트 클릭은 `NOT_RUN`입니다.

1. 설치 후 합성 개발계획을 보내 고객의 개인 채팅에서 개요, 기한, 두 버튼을 확인합니다. 고객이 **예**를 눌러 결과가 기존 카드에 표시되는지 확인합니다.
2. 합성 최종 반영안을 보내 고객이 **아니오**를 선택합니다. 반려 상태로 바뀌면서 선택 버튼이 사라지고 다른 채널의 카드도 같은 승인 상태를 표시하는지 확인합니다.
3. 같은 요청의 기존 버튼을 다시 누른 경우와 만료된 카드를 누른 경우를 확인합니다. 보관된 승인 기록은 각 요청의 유효한 결정 한 건을 보여야 합니다.
