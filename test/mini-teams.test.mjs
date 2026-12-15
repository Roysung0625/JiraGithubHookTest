import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { test } from 'node:test';
import { createTeams, teamsCard } from '../miniapp/teams.mjs';

const issuer = 'https://api.botframework.com';
const metadata = 'https://login.botframework.com/v1/.well-known/openidconfiguration';
const jwks = 'https://login.botframework.com/v1/.well-known/keys';
const config = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  appId: '22222222-2222-4222-8222-222222222222',
  appSecret: 'synthetic-test-value',
  approverId: '33333333-3333-4333-8333-333333333333',
  conversationId: 'a:personal-test-conversation',
  serviceUrl: 'https://smba.trafficmanager.net/apac/'
};
const tokenEndpoint = `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`;
const activityEndpoint = `${config.serviceUrl}v3/conversations/a%3Apersonal-test-conversation/activities`;
const membersEndpoint=activityEndpoint.replace('/activities','/pagedmembers?pageSize=50');
const now = () => Date.parse('2026-12-16T00:00:00Z');
const seconds = now() / 1000;
const messageId = '1765840000123';
const view = {
  phase: 'development', title: '배송 상태 안내 개선', summary: '주문 화면에 배송 준비 상태를 표시합니다.',
  impact: '직원 문의가 줄어듭니다.', schedule: '다음 점검 시간에 적용합니다.',
  expiresAt: '2026-12-17T00:00:00.000Z', token: randomBytes(32).toString('base64url'),
  status: 'pending'
};
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic-key', use: 'sig', endorsements: ['msteams'] };

function auth(claims = {}, header = {}) {
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
  const parts = [
    encode({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header }),
    encode({ iss: issuer, aud: config.appId, nbf: seconds - 1, exp: seconds + 3600, serviceurl: config.serviceUrl, ...claims })
  ];
  return { authorization: `Bearer ${parts.join('.')}.${sign('RSA-SHA256', Buffer.from(parts.join('.')), privateKey).toString('base64url')}` };
}

function activity() {
  return {
    type: 'invoke', name: 'adaptiveCard/action', id: 'invoke-request-id', channelId: 'msteams',
    serviceUrl: config.serviceUrl, replyToId: messageId,
    from: { id: '29:synthetic-account', aadObjectId: config.approverId },
    recipient: { id: `28:${config.appId}` },
    conversation: { id: config.conversationId, conversationType: 'personal', tenantId: config.tenantId },
    channelData: { tenant: { id: config.tenantId } },
    value: { trigger: 'manual', action: { type: 'Action.Execute', verb: 'approve', data: { token: view.token } } }
  };
}

function bot({ publishedKey = key, jwksUri = jwks, clock = now, failPost = false } = {}) {
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push({ url: String(url), options });
    switch (String(url)) {
      case metadata:
        return Response.json({ issuer, jwks_uri: jwksUri, id_token_signing_alg_values_supported: ['RS256'] });
      case jwks:
        return Response.json({ keys: [publishedKey] });
      case tokenEndpoint:
        return Response.json({ access_token: 'synthetic-token', token_type: 'Bearer', expires_in: 3600 });
      case membersEndpoint:
        return Response.json({members:[{id:'29:customer',aadObjectId:config.approverId,tenantId:config.tenantId}]});
      case activityEndpoint:
        return failPost ? Response.json({ error: 'private provider text' }, { status: 503 }) : Response.json({ id: messageId });
      case `${activityEndpoint}/${messageId}`:
        return Response.json({ id: messageId });
      default:
        throw new Error('unexpected external call');
    }
  };
  return { teams: createTeams(config, { fetcher, now: clock }), requests };
}

test('the pending card only shows customer overview and the two requested buttons', () => {
  const card = teamsCard({ ...view, raw: 'forbidden-raw', ticket: 'TEST-425', sha: 'private-sha', url: 'https://example.invalid/pr' });
  assert.ok(['1.4', '1.5'].includes(card.version));
  const text = card.body.map(block => block.text).join('\n');
  for (const expected of [view.title, view.summary, view.impact, view.schedule, '2026-12-17', '승인하시겠습니까?']) {
    assert.ok(text.includes(expected));
  }
  assert.deepEqual(card.actions.map(({ type, title, verb, data }) => ({ type, title, verb, data })), [
    { type: 'Action.Execute', title: '예', verb: 'approve', data: { token: view.token } },
    { type: 'Action.Execute', title: '아니오', verb: 'decline', data: { token: view.token } }
  ]);
  assert.doesNotMatch(JSON.stringify(card), /forbidden-raw|TEST-425|private-sha|example\.invalid/);
});

test('release and nonpending cards hide the actions and nonce after a decision or expiration', () => {
  const release = teamsCard({ ...view, phase: 'release' });
  assert.match(JSON.stringify(release.body), /최종 반영/);
  for (const status of ['processing', 'approved', 'declined', 'expired', 'stale', 'review']) {
    const card = teamsCard({ ...view, status });
    assert.equal(card.actions?.length ?? 0, 0);
    assert.ok(!JSON.stringify(card).includes(view.token));
  }
});

test('Teams reports a previously decided or expired request instead of acknowledging it as a new vote',()=>{
  const {teams}=bot();
  for (const [state,phrase] of [['approved','승인되었습니다'],['declined','반려되었습니다'],['expired','만료되었습니다'],['review','확인 중'],['stale','변경되었습니다']]){
    const ack=teams.ack(state);
    assert.ok(ack.body.value.includes(phrase));
    assert.equal(ack.status,200);
    assert.equal(ack.body.statusCode,200);
  }
  assert.match(teams.ack('processing').body.value,/처리 중/);
});

test('send and update use single-tenant OAuth and the pinned connector conversation', async () => {
  const { teams, requests } = bot();
  const receipt = await teams.send(view);
  assert.deepEqual(receipt, { messageId, conversationId: config.conversationId });
  await teams.update({ ...view, status: 'approved' }, receipt);
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method, options.redirect]), [
    [tokenEndpoint, 'POST', 'error'], [membersEndpoint,'GET','error'], [activityEndpoint, 'POST', 'error'], [membersEndpoint,'GET','error'], [`${activityEndpoint}/${messageId}`, 'PUT', 'error']
  ]);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[0].options.body)), {
    grant_type: 'client_credentials', client_id: config.appId, client_secret: config.appSecret,
    scope: 'https://api.botframework.com/.default'
  });
  for (const { options } of requests.slice(1)) {
    assert.equal(options.headers.authorization, 'Bearer synthetic-token');
    if (options.method==='GET')continue;
    const payload = JSON.parse(options.body);
    assert.equal(payload.type, 'message');
    assert.equal(payload.conversation.id, config.conversationId);
    assert.equal(payload.text, undefined);
    assert.equal(payload.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
    assert.doesNotMatch(options.body, /synthetic-test-value|synthetic-token/);
  }
  assert.equal(JSON.parse(requests[2].options.body).attachments[0].content.actions.length, 2);
  assert.equal(JSON.parse(requests[4].options.body).attachments[0].content.actions?.length ?? 0, 0);
  await assert.rejects(teams.update(view, { ...receipt, conversationId: 'a:different-conversation' }));
  await assert.rejects(teams.update(view, { ...receipt, messageId: '../different-message' }));
  assert.equal(requests.length, 5);
});

test('a rejected Connector POST does not retry or expose its response text', async () => {
  const { teams, requests } = bot({ failPost: true });
  await assert.rejects(teams.send(view), error => !String(error).includes('private provider text'));
  assert.equal(requests.filter(({ url }) => url === activityEndpoint).length, 1);
});

test('a signed Microsoft Teams invoke normalizes the real card reply ID and decision', async () => {
  const { teams, requests } = bot();
  const incoming = activity();
  const expected = { token: view.token, decision: 'approve', userId: config.approverId, messageId, conversationId: config.conversationId };
  assert.deepEqual(await teams.verify(Buffer.from(JSON.stringify(incoming)), auth()), expected);
  delete incoming.replyToId;
  delete incoming.conversation.tenantId;
  incoming.value.action.verb = 'decline';
  assert.deepEqual(await teams.verify(Buffer.from(JSON.stringify(incoming)), auth()), { ...expected, decision: 'decline', messageId: null });
  assert.deepEqual(requests.map(({ url }) => url), [metadata, jwks]);
});

test('Teams verification rejects a wrong account, recipient, tenant, chat, source, action or nonce', async t => {
  const { teams } = bot();
  const changes = {
    account: incoming => { incoming.from.aadObjectId = config.appId; },
    recipient: incoming => { incoming.recipient.id = `28:${config.tenantId}`; },
    tenant: incoming => { delete incoming.channelData; delete incoming.conversation.tenantId; },
    tenantConflict: incoming => { incoming.channelData.tenant.id = config.appId; },
    chat: incoming => { incoming.conversation.id = 'a:different-conversation'; },
    group: incoming => { incoming.conversation.conversationType = 'groupChat'; },
    groupFlag: incoming => { incoming.conversation.isGroup = true; },
    channel: incoming => { incoming.channelId = 'webchat'; },
    origin: incoming => { incoming.serviceUrl = 'https://smba.trafficmanager.net/amer/'; },
    automatic: incoming => { incoming.value.trigger = 'automatic'; },
    otherActivity: incoming => { incoming.name = 'composeExtension/query'; },
    otherAction: incoming => { incoming.value.action.verb = 'confirm'; },
    wrongType: incoming => { incoming.value.action.type = 'Action.Submit'; },
    nonce: incoming => { incoming.value.action.data.token = 'invalid'; },
    nonCanonicalNonce: incoming => { incoming.value.action.data.token = 'a'.repeat(43); },
    extraData: incoming => { incoming.value.action.data.url = 'https://example.invalid/'; },
    malformedReply: incoming => { incoming.replyToId = ''; }
  };
  for (const [name, change] of Object.entries(changes)) await t.test(name, async () => {
    const incoming = activity();
    change(incoming);
    await assert.rejects(teams.verify(Buffer.from(JSON.stringify(incoming)), auth()));
  });
});

test('Teams verification rejects invalid JWTs and keys without the Teams endorsement', async t => {
  const { teams } = bot();
  const raw = Buffer.from(JSON.stringify(activity()));
  const valid = auth();
  const cases = {
    missing: {},
    wrongScheme: { authorization: valid.authorization.replace('Bearer', 'Basic') },
    issuer: auth({ iss: 'https://example.invalid/' }),
    audience: auth({ aud: config.tenantId }),
    serviceUrl: auth({ serviceurl: 'https://smba.trafficmanager.net/amer/' }),
    expired: auth({ exp: seconds - 600 }),
    early: auth({ nbf: seconds + 600 }),
    algorithm: auth({}, { alg: 'HS256' }),
    signingKey: auth({}, { kid: 'unknown-test-key' }),
    signature: { authorization: valid.authorization.replace(/\.[^.]+$/, `.${Buffer.alloc(256).toString('base64url')}`) }
  };
  for (const [name, headers] of Object.entries(cases)) await t.test(name, () => assert.rejects(teams.verify(raw, headers)));
  const unendorsed = bot({ publishedKey: { ...key, endorsements: ['webchat'] } });
  await assert.rejects(unendorsed.teams.verify(raw, valid));
});

test('a callback cannot supply a network destination and OpenID metadata cannot redirect the JWKS request', async () => {
  assert.throws(() => createTeams({ ...config, serviceUrl: 'https://smba.trafficmanager.net.example.invalid/apac/' }));
  const { teams, requests } = bot({ jwksUri: 'https://example.invalid/keys' });
  const incoming = activity();
  incoming.serviceUrl = 'https://example.invalid/api/';
  await assert.rejects(teams.verify(Buffer.from(JSON.stringify(incoming)), auth({ serviceurl: incoming.serviceUrl })));
  assert.equal(requests.length, 0);
  await assert.rejects(teams.verify(Buffer.from(JSON.stringify(activity())), auth()));
  assert.deepEqual(requests.map(({ url, options }) => [url, options.redirect]), [[metadata, 'error']]);
});

test('invoke acknowledgement is neutral and uses the Adaptive Cards response envelope', () => {
  const { teams } = bot();
  const ack = teams.ack({ token: view.token, status: 'approved' });
  assert.equal(ack.status, 200);
  assert.equal(ack.body.statusCode, 200);
  assert.equal(ack.body.type, 'application/vnd.microsoft.activity.message');
  assert.equal(typeof ack.body.value, 'string');
  assert.doesNotMatch(JSON.stringify(ack), /approved|승인 완료/);
  assert.ok(!JSON.stringify(ack).includes(view.token));
});
test('Teams blocks a copied personal chat, another tenant or a multi-user conversation before publication',async()=>{
  const recipient={id:'29:customer',aadObjectId:config.approverId,tenantId:config.tenantId};
  for (const page of [{members:[]},{members:[{...recipient,aadObjectId:config.appId}]},
    {members:[{...recipient,tenantId:config.appId}]},{members:[recipient,recipient]},
    {members:[recipient],continuationToken:'more'}]) {
    const sent=[];
    const adapter=createTeams(config,{now,fetcher:async(url,opts)=>{
      if (url===tokenEndpoint)return Response.json({access_token:'test',token_type:'Bearer',expires_in:3600});
      sent.push(opts.method);
      return Response.json(page);
    }});
    await assert.rejects(adapter.send(view));
    assert.deepEqual(sent,['GET']);
  }
});
