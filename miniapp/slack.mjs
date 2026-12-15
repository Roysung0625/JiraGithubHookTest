import { cardDeadline } from './deadline.mjs';
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_REQUEST_BYTES = 128 * 1024;
const SIGNATURE_WINDOW_SECONDS = 300;
const WEB_API_TIMEOUT_MS = 10_000;
const ACTION_BLOCK = 'poc_approval';
const ACTIONS = [
  { id: 'poc_approve', label: '예', decision: 'approve' },
  { id: 'poc_decline', label: '아니오', decision: 'decline' },
];
const PHASES = new Map([['development', '개발계획'], ['release', '최종 반영']]);
const STATUSES = new Map([
  ['pending', '승인하시겠습니까?'],
  ['processing', '결정을 처리하고 있습니다.'],
  ['approved', '승인되었습니다.'],
  ['declined', '반려되었습니다.'],
  ['expired', '승인 요청이 만료되었습니다.'],
  ['stale', '승인 대상이 변경되었습니다.'],
  ['review', '처리 결과 확인이 필요합니다.'],
]);

function fixedError(code) {
  return Object.assign(new Error(code), { code });
}

function matches(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}

function isToken(value) {
  return matches(value, /^[A-Za-z0-9_-]{43}$/);
}

function plainText(text) {
  return { type: 'plain_text', text, emoji: false };
}

function blockText(text) {
  return { type: 'section', text: plainText(text) };
}

export function slackCard(view) {
  const { phase, status, title, summary, impact, schedule, expiresAt, token } = view ?? {};
  const phaseLabel = PHASES.get(phase);
  const statusText = STATUSES.get(status);
  const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!phaseLabel || !statusText || !matches(expiresAt, isoDate) || !Number.isFinite(Date.parse(expiresAt)) ||
      (status === 'pending' && !isToken(token))) {
    throw fixedError('SLACK_INVALID_CARD');
  }
  if (typeof title !== 'string' || title.length > 150 || [title, summary, impact, schedule].some(value =>
    typeof value !== 'string' || !value.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))) {
    throw fixedError('SLACK_INVALID_CARD');
  }
  const heading = `${phaseLabel} 승인 요청`;
  const details = [title, `개요 · ${summary}`, `영향 · ${impact}`, `일정 · ${schedule}`, `응답 기한 · ${cardDeadline(expiresAt)}`, statusText];
  const text = [heading, ...details].join('\n').replace(/[&<>]/g, symbol => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[symbol]);
  if (text.length > 4000 || details.some(detail => detail.length > 3000)) {
    throw fixedError('SLACK_INVALID_CARD');
  }
  const blocks = [{ type: 'header', text: plainText(heading) }, ...details.map(blockText)];
  if (status === 'pending') {
    blocks.push({
      type: 'actions',
      block_id: ACTION_BLOCK,
      elements: ACTIONS.map(({ id, label }) => ({
        type: 'button', action_id: id, text: plainText(label), value: token,
      })),
    });
  }
  return { text, blocks, mrkdwn: false, parse: 'none', unfurl_links: false, unfurl_media: false };
}

function verifySignature(raw, headers, secret, now) {
  const timestamp = headers?.['x-slack-request-timestamp'];
  const signature = headers?.['x-slack-signature'];
  if (!matches(timestamp, /^\d{1,12}$/) || !matches(signature, /^v0=[a-f0-9]{64}$/) ||
      !(Math.abs(now() / 1000 - Number(timestamp)) <= SIGNATURE_WINDOW_SECONDS)) {
    throw fixedError('SLACK_SIGNATURE_INVALID');
  }
  const signed = createHmac('sha256', secret).update(`v0:${timestamp}:`).update(raw).digest();
  if (!timingSafeEqual(signed, Buffer.from(signature.slice(3), 'hex'))) {
    throw fixedError('SLACK_SIGNATURE_INVALID');
  }
}

function parseAction(raw) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    const values = new URLSearchParams(text).getAll('payload');
    if (values.length === 1) return JSON.parse(values[0]);
  } catch {
    throw fixedError('SLACK_INVALID_REQUEST');
  }
  throw fixedError('SLACK_INVALID_REQUEST');
}

function isDmReceipt(conversationId, messageId) {
  return matches(conversationId, /^D[A-Z0-9]+$/) && matches(messageId, /^\d{1,12}\.\d{6}$/);
}

export function createSlack(config, { fetcher = fetch, now = Date.now } = {}) {
  const { teamId, appId, signingSecret, botToken, approverId } = config ?? {};
  const secretText = /^[\x21-\x7e]+$/;
  if (!matches(teamId, /^T[A-Z0-9]+$/) || !matches(appId, /^A[A-Z0-9]+$/) ||
      !matches(approverId, /^[UW][A-Z0-9]+$/) || !matches(signingSecret, secretText) ||
      !matches(botToken, secretText)) {
    throw fixedError('SLACK_INVALID_CONFIG');
  }

  async function verify(raw, headers) {
    if (!Buffer.isBuffer(raw) || raw.length > MAX_REQUEST_BYTES ||
        !matches(headers?.['content-type'], /^application\/x-www-form-urlencoded\s*(?:;|$)/i)) {
      throw fixedError('SLACK_INVALID_REQUEST');
    }
    verifySignature(raw, headers, signingSecret, now);
    const { type, team, api_app_id: payloadAppId, user, container, channel, message, actions } = parseAction(raw) ?? {};
    const { channel_id: conversationId, message_ts: messageId } = container ?? {};
    if (type !== 'block_actions' || team?.id !== teamId || payloadAppId !== appId || user?.id !== approverId ||
        (user.team_id !== undefined && user.team_id !== teamId) || container?.type !== 'message' ||
        container.is_ephemeral === true || container.is_app_unfurl === true || !isDmReceipt(conversationId, messageId) ||
        (channel !== undefined && channel?.id !== conversationId) ||
        (message !== undefined && message?.ts !== messageId) ||
        (message?.app_id !== undefined && message.app_id !== appId) || !Array.isArray(actions) || actions.length !== 1) {
      throw fixedError('SLACK_ACTION_INVALID');
    }
    const action = actions[0];
    const decision = ACTIONS.find(({ id }) => id === action?.action_id)?.decision;
    if (!decision || action.block_id !== ACTION_BLOCK || action.type !== 'button' || !isToken(action.value)) {
      throw fixedError('SLACK_ACTION_INVALID');
    }
    return { token: action.value, decision, userId: approverId, messageId, conversationId };
  }

  async function call(url, body) {
    let data;
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${botToken}`, 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(WEB_API_TIMEOUT_MS),
        body: JSON.stringify(body),
      });
      if (response.ok) data = await response.json();
    } catch {
      throw fixedError('SLACK_API_FAILED');
    }
    if (data?.ok !== true) throw fixedError('SLACK_API_FAILED');
    return data;
  }

  async function request(url, body) {
    const who = await call('https://slack.com/api/auth.test', {});
    if (who.team_id !== teamId || !matches(who.bot_id, /^B[A-Z0-9]+$/)) throw fixedError('SLACK_WORKSPACE_MISMATCH');
    const { channel: conversationId, ts: messageId } = await call(url, body);
    if (!isDmReceipt(conversationId, messageId)) throw fixedError('SLACK_INVALID_RECEIPT');
    return { messageId, conversationId };
  }

  async function send(view) {
    return request('https://slack.com/api/chat.postMessage', { ...slackCard(view), channel: approverId });
  }

  async function update(view, receipt) {
    const { conversationId, messageId } = receipt ?? {};
    if (!isDmReceipt(conversationId, messageId)) throw fixedError('SLACK_INVALID_RECEIPT');
    const { text, blocks } = slackCard(view);
    const updated = await request('https://slack.com/api/chat.update', {
      text, blocks, parse: 'full', channel: conversationId, ts: messageId,
    });
    if (updated.conversationId !== conversationId || updated.messageId !== messageId) {
      throw fixedError('SLACK_INVALID_RECEIPT');
    }
  }

  return { verify, send, update };
}
