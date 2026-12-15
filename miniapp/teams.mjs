import { cardDeadline } from './deadline.mjs';
import { createPublicKey, verify as verifySignature } from 'node:crypto';

const issuer = 'https://api.botframework.com';
const metadataUrl = 'https://login.botframework.com/v1/.well-known/openidconfiguration';
const keysUrl = 'https://login.botframework.com/v1/.well-known/keys';
const cardContentType = 'application/vnd.microsoft.card.adaptive';
const publicTeamsService = /^https:\/\/smba\.trafficmanager\.net(?:\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*){1,3}\/?$/i;
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const connectorId = /^[a-z0-9][a-z0-9:_.!@-]{0,511}$/i;
const nonce = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const clockSkewSeconds = 300;

const phases = { development: '개발계획 승인', release: '최종 반영 승인' };
const messages = {
  pending: '승인하시겠습니까?', processing: '응답을 처리 중입니다.', approved: '승인되었습니다.',
  declined: '반려되었습니다.', expired: '승인 요청이 만료되었습니다.',
  stale: '승인 대상이 변경되었습니다.', review: '담당자가 확인 중입니다.'
};
const textBlock = (text, options) => ({ type: 'TextBlock', text, wrap: true, ...options });
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const asBaseUrl = value => value.endsWith('/') ? value : `${value}/`;
const invalid = () => new Error('Teams 승인 요청을 확인할 수 없습니다.');

export function teamsCard({ phase, title, summary, impact, schedule, expiresAt, token, status }) {
  if (!Object.hasOwn(phases, phase) || !Object.hasOwn(messages, status) ||
      ![title, summary, impact, schedule, expiresAt].every(value => typeof value === 'string') ||
      (status === 'pending' && !matches(nonce, token))) throw new Error('Teams 카드 개요가 올바르지 않습니다.');

  const card = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard', version: '1.4', lang: 'ko',
    body: [
      textBlock(phases[phase], { weight: 'Bolder' }), textBlock(title, { size: 'Medium', weight: 'Bolder' }),
      textBlock(summary), textBlock(`영향 ${impact}`), textBlock(`예정 ${schedule}`),
      textBlock(`응답 기한 ${cardDeadline(expiresAt)}`, { isSubtle: true }), textBlock(messages[status], { weight: 'Bolder' })
    ]
  };
  if (status === 'pending') card.actions = [
    { type: 'Action.Execute', title: '예', verb: 'approve', associatedInputs: 'none', data: { token } },
    { type: 'Action.Execute', title: '아니오', verb: 'decline', associatedInputs: 'none', data: { token } }
  ];
  return card;
}

function jwtParts(authorization) {
  const match = typeof authorization === 'string' && authorization.length <= 8192 &&
    /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/i.exec(authorization);
  if (!match) throw invalid();
  const [, header, payload, signature] = match;
  const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  try {
    return {
      header: decode(header), claims: decode(payload),
      signed: Buffer.from(`${header}.${payload}`), signature: Buffer.from(signature, 'base64url')
    };
  } catch {
    throw invalid();
  }
}

export function createTeams(config, { fetcher = fetch, now = Date.now } = {}) {
  const { tenantId, appId, appSecret, approverId, conversationId, serviceUrl } = config;
  if (![tenantId, appId, approverId].every(value => matches(guid, value)) ||
      typeof appSecret !== 'string' || !appSecret.trim() || !matches(connectorId, conversationId) ||
      !matches(publicTeamsService, serviceUrl)) throw new Error('Teams 연결 설정이 올바르지 않습니다.');

  const baseUrl = asBaseUrl(serviceUrl);
  const botId = `28:${appId}`;
  const chatUrl = `${baseUrl}v3/conversations/${encodeURIComponent(conversationId)}`;
  const activitiesUrl = chatUrl + '/activities';
  const tokenUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
  const sameGuid = (value, expected) => matches(guid, value) && value.toLowerCase() === expected.toLowerCase();

  let keys = [];
  let keysLoadedAt = -Infinity;
  let keysRequest;
  let oauth;
  let oauthRequest;

  async function request(url, options, readJson = true) {
    try {
      const response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      if (readJson) return await response.json();
    } catch {
      throw new Error('Teams 서비스 요청에 실패했습니다.');
    }
  }

  async function loadKeys() {
    const metadata = await request(metadataUrl, { method: 'GET' });
    if (metadata?.issuer !== issuer || metadata.jwks_uri !== keysUrl ||
        !Array.isArray(metadata.id_token_signing_alg_values_supported) ||
        !metadata.id_token_signing_alg_values_supported.includes('RS256')) throw invalid();
    const jwks = await request(keysUrl, { method: 'GET' });
    if (!Array.isArray(jwks?.keys)) throw invalid();
    keys = jwks.keys;
    keysLoadedAt = now();
  }

  async function signingKey(kid) {
    const findKey = () => keys.find(key => key?.kid === kid);
    const age = now() - keysLoadedAt;
    if (age >= 60 * 60_000 || (age >= 60_000 && !findKey())) {
      keysRequest ??= loadKeys().finally(() => { keysRequest = undefined; });
      await keysRequest;
    }
    const key = findKey();
    if (key?.kty !== 'RSA' || (key.use !== undefined && key.use !== 'sig') ||
        (key.alg !== undefined && key.alg !== 'RS256') ||
        !Array.isArray(key.endorsements) || !key.endorsements.includes('msteams')) throw invalid();
    return createPublicKey({ key, format: 'jwk' });
  }

  async function verify(raw, headers) {
    if (!Buffer.isBuffer(raw) || raw.length > 64 * 1024) throw invalid();
    let activity;
    try {
      activity = JSON.parse(raw.toString('utf8'));
    } catch {
      throw invalid();
    }
    const conversation = activity?.conversation;
    const channelTenant = activity?.channelData?.tenant?.id;
    const recipientId = activity?.recipient?.id;
    const { action, trigger } = activity?.value ?? {};
    const messageId = activity?.replyToId;
    if (activity?.type !== 'invoke' || activity.name !== 'adaptiveCard/action' || activity.channelId !== 'msteams' ||
        !matches(publicTeamsService, activity.serviceUrl) || asBaseUrl(activity.serviceUrl) !== baseUrl ||
        conversation?.conversationType !== 'personal' || conversation.id !== conversationId ||
        (conversation.isGroup !== undefined && conversation.isGroup !== false) ||
        !sameGuid(conversation.tenantId ?? channelTenant, tenantId) ||
        (channelTenant !== undefined && !sameGuid(channelTenant, tenantId)) ||
        !sameGuid(activity.from?.aadObjectId, approverId) ||
        typeof recipientId !== 'string' || recipientId.toLowerCase() !== botId.toLowerCase() ||
        (messageId !== undefined && !matches(connectorId, messageId)) || trigger !== 'manual' ||
        action?.type !== 'Action.Execute' || !['approve', 'decline'].includes(action.verb) ||
        !matches(nonce, action.data?.token) || Object.keys(action.data).length !== 1) throw invalid();

    const { header, claims, signed, signature } = jwtParts(headers?.authorization);
    const seconds = Math.floor(now() / 1000);
    if (header?.alg !== 'RS256' || !matches(/^[A-Za-z0-9_-]{1,256}$/, header.kid) ||
        header.crit !== undefined || (header.typ !== undefined && header.typ !== 'JWT') ||
        claims?.iss !== issuer || !sameGuid(claims.aud, appId) || claims.serviceurl !== activity.serviceUrl ||
        !Number.isFinite(claims.exp) || !Number.isFinite(claims.nbf) || claims.exp <= claims.nbf ||
        claims.exp <= seconds - clockSkewSeconds || claims.nbf > seconds + clockSkewSeconds) throw invalid();
    const key = await signingKey(header.kid);
    if (!verifySignature('RSA-SHA256', signed, key, signature)) throw invalid();

    return { token: action.data.token, decision: action.verb, userId: approverId, messageId: messageId ?? null, conversationId };
  }

  async function accessToken() {
    if (oauth && now() < oauth.expiresAt) return oauth.token;
    oauthRequest ??= (async () => {
      const result = await request(tokenUrl, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials', scope: `${issuer}/.default`, client_id: appId, client_secret: appSecret
        })
      });
      if (!matches(/^[A-Za-z0-9_.~-]+$/, result?.access_token) || !/^bearer$/i.test(result?.token_type) ||
          !Number.isFinite(result.expires_in) || result.expires_in <= 0) throw new Error('Teams 서비스 토큰을 확인할 수 없습니다.');
      oauth = { token: result.access_token, expiresAt: now() + (result.expires_in - 60) * 1000 };
      return oauth.token;
    })().finally(() => { oauthRequest = undefined; });
    return oauthRequest;
  }

  async function writeCard(view, messageId) {
    const bearer = 'Bearer ' + await accessToken();
    const page = await request(chatUrl + '/pagedmembers?pageSize=50', {
      method: 'GET', headers: { authorization: bearer }
    });
    const recipients = Array.isArray(page?.members) ? page.members.filter(m => m?.id !== botId) : [];
    if (page?.continuationToken || recipients.length !== 1 || !sameGuid(recipients[0]?.aadObjectId, approverId) ||
      (recipients[0].tenantId !== undefined && !sameGuid(recipients[0].tenantId, tenantId))) throw invalid();
    const body = {
      type: 'message', channelId: 'msteams', from: { id: botId },
      conversation: { id: conversationId, conversationType: 'personal', tenantId },
      attachments: [{ contentType: cardContentType, content: teamsCard(view) }]
    };
    const edit = messageId !== undefined;
    if (edit) body.id = messageId;
    return request(edit ? `${activitiesUrl}/${encodeURIComponent(messageId)}` : activitiesUrl, {
      method: edit ? 'PUT' : 'POST',
      headers: { authorization: bearer, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }, !edit);
  }

  return {
    verify,
    async send(view) {
      const result = await writeCard(view);
      if (!matches(connectorId, result?.id)) throw new Error('Teams 카드 메시지 ID를 확인할 수 없습니다.');
      return { messageId: result.id, conversationId };
    },
    async update(view, receipt) {
      if (receipt?.conversationId !== conversationId || !matches(connectorId, receipt.messageId)) {
        throw new Error('Teams 카드 수신 기록을 확인할 수 없습니다.');
      }
      await writeCard(view, receipt.messageId);
    },
    ack(state) {
      const value=typeof state==='string' && state!=='pending' && Object.hasOwn(messages,state)
        ? messages[state] : '요청을 받았습니다.';
      return { status: 200, body: { statusCode: 200, type: 'application/vnd.microsoft.activity.message', value } };
    }
  };
}
