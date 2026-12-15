import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { createSlack, slackCard } from '../miniapp/slack.mjs';

const config = {
  teamId: 'T000000001',
  appId: 'A000000001',
  signingSecret: 'synthetic-signing-secret',
  botToken: 'synthetic-bot-token',
  approverId: 'U000000001',
};
const now = () => Date.parse('2026-12-16T10:00:00.000Z');
const token = 'a'.repeat(43);
const receipt = { messageId: '1797415199.123456', conversationId: 'D000000001' };
const view = {
  phase: 'development',
  title: '신청 화면 개선',
  summary: '신청 상태를 확인할 수 있습니다.',
  impact: '신청 진행 중인 업무에 적용합니다.',
  schedule: '다음 작업 시간에 착수합니다.',
  expiresAt: '2026-12-17T10:00:00.000Z',
  status: 'pending',
  token,
};

function interaction(decision = 'approve') {
  const { conversationId, messageId } = receipt;
  return {
    type: 'block_actions',
    team: { id: config.teamId },
    api_app_id: config.appId,
    user: { id: config.approverId, team_id: config.teamId },
    channel: { id: conversationId },
    container: { type: 'message', channel_id: conversationId, message_ts: messageId, is_ephemeral: false },
    message: { type: 'message', ts: messageId, app_id: config.appId },
    actions: [{ type: 'button', action_id: `poc_${decision}`, block_id: 'poc_approval', value: token }],
    response_url: 'https://example.invalid/ignore-this',
  };
}

function signedRequest(payload, timestamp = String(now() / 1000)) {
  const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(new URLSearchParams({ payload: JSON.stringify(payload) }).toString());
  const signature = createHmac('sha256', config.signingSecret).update(`v0:${timestamp}:`).update(raw).digest('hex');
  const headers = {
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'x-slack-request-timestamp': timestamp,
    'x-slack-signature': `v0=${signature}`,
  };
  return { raw, headers };
}

const error = code => ({ message: code, code });

test('development and release approval cards use plain text and opaque button values only', () => {
  for (const phase of ['development', 'release']) {
    const card = slackCard({ ...view, phase, pr: 'https://example.invalid/internal', sha: 'synthetic-internal-sha', jira: 'SAMPLE-123', filename: 'internal.mjs', email: 'private@example.invalid', raw: 'internal raw record' });
    assert.match(card.text, new RegExp(phase === 'development' ? '개발계획' : '최종 반영'));
    for (const field of ['title', 'summary', 'impact', 'schedule']) assert.ok(card.text.includes(view[field]));
    assert.match(card.text, /2026-12-17 19:00:00/);
    assert.match(card.text, /승인하시겠습니까\?/);
    assert.equal(card.mrkdwn, false);
    assert.equal(card.unfurl_links, false);
    assert.equal(card.unfurl_media, false);
    assert.deepEqual(card.blocks.flatMap(block => block.elements ?? []).map(button => [button.text.text, button.action_id, button.value]), [
      ['예', 'poc_approve', token],
      ['아니오', 'poc_decline', token],
    ]);
    const wire = JSON.stringify(card);
    assert.doesNotMatch(wire, /internal|SAMPLE-123|private@example\.invalid|"type":"mrkdwn"|"url":/);
  }
});

test('processing and completed cards omit interactive actions and the opaque token', () => {
  for (const status of ['processing', 'approved', 'declined', 'expired', 'stale', 'review']) {
    const card = slackCard({ ...view, token: undefined, status });
    assert.ok(card.blocks.every(block => block.type !== 'actions'));
    assert.doesNotMatch(JSON.stringify(card), /승인하시겠습니까|poc_approval|poc_approve|poc_decline/);
  }
});

test('invalid card data fails with a fixed error without echoing values', () => {
  for (const change of [{ token: 'private' }, { phase: 'private' }, { status: 'constructor' }, { expiresAt: 'private' }, { title: 'x'.repeat(151) }, { schedule: '\u0000' }, { impact: '  ' }]) {
    assert.throws(() => slackCard({ ...view, ...change }), error('SLACK_INVALID_CARD'));
  }
});

test('a workspace bot token sends only to the configured member and updates the saved DM message', async () => {
  const calls = [];
  const adapter = createSlack(config, { now, fetcher: async (url, request) => {
    if (url.endsWith('auth.test')) return Response.json({ok:true,team_id:config.teamId,bot_id:'BTEST'});
    calls.push([url, request]);
    return Response.json({ ok: true, ts: receipt.messageId, channel: receipt.conversationId });
  } });
  const result = await adapter.send({ ...view, channel: 'C000000001' });
  assert.deepEqual(result, receipt);
  assert.equal(await adapter.update({ ...view, status: 'approved' }, { ...result, response_url: 'https://example.invalid/ignore' }), undefined);
  assert.equal(calls.length, 2);
  const [[postUrl, post], [updateUrl, update]] = calls;
  assert.equal(postUrl, 'https://slack.com/api/chat.postMessage');
  assert.equal(updateUrl, 'https://slack.com/api/chat.update');
  for (const request of [post, update]) {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.authorization, `Bearer ${config.botToken}`);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
  }
  assert.deepEqual(JSON.parse(post.body), { ...slackCard(view), channel: config.approverId });
  const updateBody = JSON.parse(update.body);
  assert.equal(updateBody.channel, receipt.conversationId);
  assert.equal(updateBody.ts, receipt.messageId);
  assert.ok(updateBody.blocks.every(block => block.type !== 'actions'));
  assert.doesNotMatch(update.body, /response_url|example.invalid/);
});

test('invalid configuration and update receipts cannot cause a request', async () => {
  const fetcher = async () => assert.fail('unexpected Web API request');
  for (const invalid of [{ approverId: 'C000000001' }, { signingSecret: '' }, { botToken: 'a\r\nb' }, { appId: 'U000000001' }]) {
    assert.throws(() => createSlack({ ...config, ...invalid }, { now, fetcher }), error('SLACK_INVALID_CONFIG'));
  }
  const adapter = createSlack(config, { now, fetcher });
  await assert.rejects(adapter.update(view, { ...receipt, conversationId: 'C000000001' }), error('SLACK_INVALID_RECEIPT'));
  await assert.rejects(adapter.update(view, { ...receipt, messageId: Number(receipt.messageId) }), error('SLACK_INVALID_RECEIPT'));
});

test('Web API transport errors, non-OK content and invalid receipt results are fixed errors', async () => {
  const responses = [
    () => { throw new Error('private signing value'); },
    () => new Response('private network response', { status: 503 }),
    () => new Response('{invalid json'),
    () => Response.json({ ok: false, error: 'private upstream error' }),
    () => Response.json({ ok: true, ts: receipt.messageId, channel: 'C000000001' }),
    () => Response.json({ ok: true, ts: 'private-invalid-ts', channel: receipt.conversationId }),
  ];
  for (const [index, fetcher] of responses.entries()) {
    const adapter = createSlack(config, { now, fetcher:url=>url.endsWith('auth.test')?Response.json({ok:true,team_id:config.teamId,bot_id:'BTEST'}):fetcher(url) });
    await assert.rejects(adapter.send(view), error(index < 4 ? 'SLACK_API_FAILED' : 'SLACK_INVALID_RECEIPT'));
  }
  const adapter = createSlack(config, { now, fetcher: async () => Response.json({ ok: true, team_id:config.teamId,bot_id:'BTEST', ts: '1797415198.654321', channel: receipt.conversationId }) });
  await assert.rejects(adapter.update(view, receipt), error('SLACK_INVALID_RECEIPT'));
});

test('signed form actions return only the fixed decision, actor, token and DM receipt', async () => {
  const adapter = createSlack(config, { now, fetcher: async () => assert.fail('verify must not fetch') });
  for (const decision of ['approve', 'decline']) {
    const { raw, headers } = signedRequest(interaction(decision));
    assert.deepEqual(await adapter.verify(raw, headers), { token, decision, userId: config.approverId, ...receipt });
  }
  const minimal = { ...interaction(), channel: undefined, message: undefined };
  const { raw, headers } = signedRequest(minimal);
  assert.deepEqual(await adapter.verify(raw, headers), { token, decision: 'approve', userId: config.approverId, ...receipt });
});

test('missing, stale, future, and modified signature inputs fail before interpreting the form', async () => {
  const adapter = createSlack(config, { now });
  const { raw, headers } = signedRequest(interaction());
  const modified = Buffer.concat([raw, Buffer.from('&extra=1')]);
  await assert.rejects(adapter.verify(modified, headers), error('SLACK_SIGNATURE_INVALID'));
  await assert.rejects(adapter.verify(raw, { ...headers, 'x-slack-signature': 'private' }), error('SLACK_SIGNATURE_INVALID'));
  for (const offset of [-301, 301]) {
    const request = signedRequest(interaction(), String(now() / 1000 + offset));
    await assert.rejects(adapter.verify(request.raw, request.headers), error('SLACK_SIGNATURE_INVALID'));
  }
  await assert.rejects(adapter.verify(raw.toString(), headers), error('SLACK_INVALID_REQUEST'));
});

test('valid signatures do not authorize a different workspace, installation, member or message context', async () => {
  const adapter = createSlack(config, { now });
  const original = interaction();
  const invalid = [
    { team: { id: 'T000000002' } }, { team: null }, { api_app_id: 'A000000002' },
    { user: { id: 'U000000002' } }, { user: { ...original.user, team_id: 'T000000002' } },
    { channel: { id: 'C000000002' } }, { channel: { id: 'D000000002' } },
    { container: { ...original.container, type: 'view' } },
    { container: { ...original.container, is_ephemeral: true } },
    { container: { ...original.container, is_app_unfurl: true } },
    { message: { ...original.message, ts: '1797415198.123456' } },
    { message: { ...original.message, app_id: 'A000000002' } },
  ];
  for (const change of invalid) {
    const { raw, headers } = signedRequest({ ...original, ...change });
    await assert.rejects(adapter.verify(raw, headers), error('SLACK_ACTION_INVALID'));
  }
});

test('valid signatures do not authorize malformed forms, unknown or multiple buttons', async () => {
  const adapter = createSlack(config, { now });
  const original = interaction();
  const action = original.actions[0];
  for (const actions of [null, [], [action, action], [{ ...action, type: 'select' }], [{ ...action, action_id: 'unknown' }], [{ ...action, block_id: 'another' }], [{ ...action, value: 'short' }]]) {
    const { raw, headers } = signedRequest({ ...original, actions });
    await assert.rejects(adapter.verify(raw, headers), error('SLACK_ACTION_INVALID'));
  }
  for (const body of ['payload=%ZZ', 'payload=%7B', 'payload=null&payload=null', 'no_payload=1']) {
    const { raw, headers } = signedRequest(Buffer.from(body));
    await assert.rejects(adapter.verify(raw, headers), error('SLACK_INVALID_REQUEST'));
  }
  const { raw, headers } = signedRequest(original);
  await assert.rejects(adapter.verify(raw, { ...headers, 'content-type': 'application/json' }), error('SLACK_INVALID_REQUEST'));
});
test('outbound workspace and bot ownership are checked before delivering a customer overview',async()=>{
  for (const upstream of [{ok:true,team_id:'TOTHER',bot_id:'BTEST'},{ok:true,team_id:config.teamId},{ok:false}]) {
    const paths=[];
    const adapter=createSlack(config,{now,fetcher:async url=>{paths.push(url);return Response.json(upstream);}});
    await assert.rejects(adapter.send(view));
    assert.deepEqual(paths,['https://slack.com/api/auth.test']);
  }
});
