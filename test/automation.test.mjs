import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Live } from '../lib/live.mjs';
import { Controller } from '../lib/controller.mjs';
import { P, NOW, sha } from './fixture.mjs';
import { notification } from '../lib/policy.mjs';
import { dispatch } from '../lib/events.mjs';
const channel = 'CTESTONLY';
const testPolicy = { ...P, slackChannel: channel, dispatchActors: ['agent'] };
function transport() {
  const records = new Map(), messages = [];
  const env = { GITHUB_RUN_ID: '513', POC_STATE_SIGNING_KEY: 'fictional-key'.repeat(4),
    JIRA_WEBHOOK_SECRET: 'fixture-webhook', JIRA_WEBHOOK_URL: 'https://api-private.atlassian.com/automation/webhooks/jira/a/cloud-id/test-id' };
  const io = new Live(testPolicy, env, async (url, opts) => {
    if (url.hostname === 'api-private.atlassian.com') {
      messages.push({ body: JSON.parse(opts.body), headers: opts.headers, redirect: opts.redirect });
      return Response.json({ status: 'accepted' });
    }
    const prop = url.pathname.split('/').at(-1);
    if (opts.method === 'PUT') { records.set(prop, JSON.parse(opts.body)); return new Response(null, {status: 204}); }
    return records.has(prop) ? Response.json({ value: records.get(prop) }) : new Response(null, {status: 404});
  });
  io.wait = async () => {};
  return { io, records, messages, env, c: new Controller(io, testPolicy, () => NOW) };
}

test('receipt uses a per-event challenge, exact channel and Slack ts, with no auth token in Jira', async () => {
  const { io, records, messages, c } = transport();
  const key = 'POC-1';
  const p = notification('branch.created', key, sha('b'), P, '513');
  await io.sendNotification(p);
  const { body, headers, redirect } = messages[0];
  assert.equal(redirect, 'error'); assert.equal(headers['X-Automation-Webhook-Token'], 'fixture-webhook');
  assert.equal(body.eventId, p.eventId);
  assert.match(body.challenge, /^[a-f0-9]{64}$/);
  assert.equal(records.get('pocPending').value.eventId, p.eventId);
  assert.ok(!JSON.stringify([...records]).includes(body.challenge));
  const receipt = { eventId: p.eventId, applied: true, channel, ts: '1797336000.001200', challenge: body.challenge };
  for (const patch of [{ challenge: 'bogus' }, { channel: 'ELSEWHERE' }, { ts: '' }, { applied: false }]) {
    records.set('pocSlackLast', { ...receipt, ...patch });
    assert.equal(await io.notificationReceipt(key, p.eventId), null);
  }
  records.set('pocSlackLast', receipt);
  await c.emit('branch.created', key, sha('b'));
  records.delete('pocSlackLast');
  await c.emit('branch.created', key, sha('b'));
  assert.equal(messages.length, 1);
  assert.doesNotMatch(JSON.stringify([...records]), /fixture-webhook|fictional-key/);
});

test('an ambiguous delivery cannot be retried blindly, even after a different event is processed', async () => {
  const { io, messages, c } = transport();
  await assert.rejects(c.emit('request.received','POC-1', null), /UNCONFIRMED/);
  await assert.rejects(c.emit('branch.created','POC-1',sha('b')), /AMBIGUOUS/);
  await assert.rejects(c.emit('request.received','POC-1',null), /AMBIGUOUS/);
  assert.equal(messages.length, 1);
  assert.equal(await io.notificationReceipt('POC-1', messages[0].body.eventId), null);
});

test('unknown webhook path, host, explicit port or query sends no notification', async () => {
  for (const url of ['https://api-private.atlassian.com:8443/automation/webhooks/jira/a/a/b',
    'https://api-private.atlassian.com/automation/webhooks/jira/a/a/b?secret=fixture',
    'https://api-private.atlassian.com/automation/webhooks/jira/a/a/b/secret',
    'https://localhost/automation/webhooks/jira/a/a/b']) {
    const { io, messages, env } = transport(); env.JIRA_WEBHOOK_URL = url;
    await assert.rejects(io.sendNotification(notification('branch.created','POC-1',sha('a'),P, '5')), /ORIGIN_FORBIDDEN/);
    assert.equal(messages.length, 0);
  }
});

test('disabled Jira import template posts only accepted commands to known endpoints and records Slack success after readback', async () => {
  const path = 'jira/automation.template.json';
  assert.ok(existsSync(path));
  const { cloud, rules } = JSON.parse(readFileSync(path));
  assert.equal(cloud, true);
  assert.equal(rules.length, 7);
  const actions = [];
  for (const rule of rules) {
    assert.equal(rule.state, 'DISABLED');
    assert.equal(rule.writeAccessType, 'OWNER_ONLY');
    assert.ok(rule.components.some(x => x.type === 'jira.comparator.condition' && x.value.second === 'POC'));
    const calls = rule.components.filter(x => x.type === 'jira.issue.outgoing.webhook');
    for (const { value } of calls) {
      assert.ok(value.responseEnabled && !value.continueOnErrorEnabled);
      const auth = value.headers.find(h => h.name === 'Authorization');
      assert.ok(auth.headerSecure && !auth.value);
    }
    if (rule.trigger.type === 'jira.incoming.webhook') {
      assert.equal(calls.length, 2);
      const [slack, receipt] = calls;
      assert.equal(slack.value.url, 'https://slack.com/api/chat.postMessage');
      const text = JSON.parse(slack.value.customBody).text;
      assert.doesNotMatch(text, /summary|description|email/);
      const checks = JSON.stringify(rule.components.slice(rule.components.indexOf(slack)+1, rule.components.indexOf(receipt)));
      assert.match(checks, /webResponse.body.ok/); assert.match(checks, /webResponse.body.channel/);
      assert.match(receipt.value.url, /properties\/pocSlackLast$/);
      assert.match(receipt.value.customBody, /webResponse.body.ts/);
      assert.match(receipt.value.customBody, /webhookData.challenge/);
      continue;
    }
    assert.equal(calls.length, 1);
    const value = calls[0].value;
    assert.equal(value.url, 'https://api.github.com/repos/OWNER/JiraGithubHookTest/dispatches');
    const body = JSON.parse(value.customBody.replace('{{issue.key}}','POC-1'));
    const parsed = dispatch('repository_dispatch', { action: body.event_type, client_payload: body.client_payload, sender: { login: 'agent' },
      repository: { full_name: P.repository, private: false } }, testPolicy);
    actions.push([parsed.action, parsed.phase]);
  }
  assert.deepEqual(actions, [['intake', undefined], ['bind-approval','plan'], ['prepare',undefined], ['build-rc',undefined], ['bind-approval','release']].concat([['publish-release',undefined]]));
});
