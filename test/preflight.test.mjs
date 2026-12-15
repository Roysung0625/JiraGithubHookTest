import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GitHub } from '../lib/github.mjs';
import { Live } from '../lib/live.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { Controller } from '../lib/controller.mjs';
import { P, Fake, NOW, sha } from './fixture.mjs';
const mapping = JSON.parse(readFileSync('config/jira-mapping.example.json'));
const approval = {
  repository: 'example/JiraGithubHookTest', project: 'POC', jiraOrigin: 'https://demo' + '.atlassian.net',
  secretEnvironmentVerified: true, slackTargetVerified: true, protectionsVerified: true, nativeApprovalsVerified: true,
  mappingVerified: true, appId: 17, installationId: 42,
  planApproverField:'customfield_10100', statuses: { planReview:'10098', branchReady:'10099' },
  transitions: { planReview:'75', requestDevelopment:'76', reviewCandidate:'77', requestRelease:'78', codeReview: '71', releaseWaiting: '72', improvementDone: '73', releaseDone: '74' }
};
const env = { POC_REPOSITORY: approval.repository, JIRA_BASE_URL: approval.jiraOrigin, POC_LIVE_ENABLED: 'true',
  POC_SETUP_JSON: JSON.stringify(approval), POC_DISPATCH_ACTORS_JSON: '["operator"]' };
const configured = (overrides = {}) => runtimePolicy(P, mapping, { ...env, ...overrides });

test('runtime approval configuration is explicit, scoped, validates roles and keeps public defaults disabled', () => {
  const actual = configured();
  assert.equal(actual.liveEnabled, true);
  assert.equal(actual.jiraMapping.transitions.improvementDone.id, '73');
  assert.equal(actual.nativeApprovalsVerified, true);
  assert.equal(actual.appId, 17);
  assert.equal(P.liveEnabled, false);
  assert.equal(mapping.enabled, false);
  assert.equal(configured({ POC_LIVE_ENABLED: 'false' }).liveEnabled, false);
  assert.equal(configured({ POC_SETUP_JSON: '' }).liveEnabled, false);
  for (const patch of [{ repository: 'wrong/test' }, { jiraOrigin: 'https://example.invalid' }, { project: 'other' },
    { transitions: { codeReview: '10032' } }, { transitions: {} }, { statuses: {} }, {planApproverField:null}, {planApproverField:'customfield_10066'}, { statuses: {planReview:'10027',branchReady:'10099'} }, { nativeApprovalsVerified: 'yes' },
    { trustedBranch: 'unsafe' }, { appId: '17' }]) {
    assert.throws(() => configured({ POC_SETUP_JSON: JSON.stringify({ ...approval, ...patch }) }), /SETUP_/);
  }
  assert.throws(() => configured({POC_CUSTOMER_APPROVERS_JSON: '["client-a","client-b"]'}), /ROLE_SEPARATION/);
  assert.throws(() => configured({POC_CUSTOMER_APPROVERS_JSON: '["planner"]'}), /ROLE_SEPARATION/);
});

test('live preflight requires state-signing key, app key and protected main even when live flags are present', async () => {
  const p = configured();
  const current = { ...env, GITHUB_REPOSITORY: p.repository, GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: `${p.repository}/.github/workflows/control.yml@refs/heads/main`,
    GITHUB_TOKEN: 'fixture', JIRA_EMAIL: 'fixture', JIRA_API_TOKEN: 'fixture', JIRA_WEBHOOK_SECRET: 'fixture', JIRA_WEBHOOK_URL: 'fixture' };
  let calls = 0;
  const live = new Live(p, current, () => { calls++; });
  await assert.rejects(live.preflight(), /SECURE_USER_INPUT/);
  assert.equal(calls, 0);
});

test('GitHub App JWT limits the installation to this repository, provides the status and is separate from the workflow token', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const p = configured();
  const requestLog = [];
  const io = new Live(p, { ...env, GITHUB_TOKEN: 'workflow', POC_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, async (url, opts) => {
    const path = new URL(url).pathname;
    requestLog.push([path, opts.method, opts.headers.Authorization, opts.body && JSON.parse(opts.body)]);
    if (path === '/app/installations/42/access_tokens') return Response.json({ token: 'test-installation' });
    if (path.endsWith('/installation/token')) return new Response(null, { status: 204 });
    return Response.json({ state: 'success', context: 'jira/release-approved' });
  });
  await io.openApp();
  await io.github.setApprovalStatus('release', sha('3'), 'success');
  await io.closeApp();
  const [open, status, close] = requestLog;
  assert.equal(open[0], '/app/installations/42/access_tokens');
  const [h, b, s] = open[2].slice('Bearer '.length).split('.');
  assert.equal(verify('RSA-SHA256', Buffer.from(h + '.' + b), publicKey, Buffer.from(s, 'base64url')), true);
  const payload = JSON.parse(Buffer.from(b, 'base64url').toString());
  assert.equal(String(payload.iss), '17');
  assert.ok(payload.exp > payload.iat && payload.exp - payload.iat <= 600);
  assert.deepEqual(open[3].repositories, ['JiraGithubHookTest']);
  assert.deepEqual(open[3].permissions, { administration: 'read', statuses: 'write' });
  assert.equal(status[0], '/repos/example/JiraGithubHookTest/statuses/' + sha('3'));
  assert.equal(status[2], 'Bearer test-installation');
  assert.equal(status[3].context, 'jira/release-approved');
  assert.equal(close[1], 'DELETE');
});

test('branch protections must pin the approval contexts to the designated app, including guarded main', async () => {
  const p = configured();
  for (const wrong of ['main','develop','release','none']) {
    const checked = [];
    const gh = new GitHub(p, 'fixture', async url => {
      const path = new URL(url).pathname;
      if (path.includes('/branches/')) {
        const branch = path.split('/').at(-2);
        checked.push(branch);
        return Response.json({ enforce_admins: { enabled: wrong !== 'main' || branch !== 'main' },
          required_status_checks: { strict: true, contexts: [p.ciJob], checks: [
            { context: p.ciJob, app_id: 15368 },
            { context: `jira/${branch}-approved`, app_id: wrong === branch ? 99 : 17 }
          ] }, required_pull_request_reviews: { dismiss_stale_reviews: true, required_approving_review_count: 1 } });
      }
      if (path.endsWith('/deployment-branch-policies')) return Response.json({ total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] });
      if (path.endsWith('/poc-control')) return Response.json({ deployment_branch_policy: { custom_branch_policies: true } });
      return Response.json({ owner: { type: 'User' }, full_name: p.repository, private: false, default_branch: 'main', allow_squash_merge: true });
    });
    if (wrong === 'none') { await gh.preflight(); assert.deepEqual(checked.sort(), ['develop','main','release']); }
    else await assert.rejects(gh.preflight(), /PROTECTION|APPROVAL_CHECK/);
  }
});

test('publish status exists only after the gate and is revoked if atomic release push fails', async () => {
  const io = new Fake(), log = [];
  const c = new Controller(io, P, () => NOW);
  await io.readyRelease(c);
  io.setApprovalStatus = async (...args) => log.push(args);
  io.publishCAS = async () => { log.push('push'); throw Error('lease_failed'); };
  await assert.rejects(c.publishRelease('POC-4', 2), /lease_failed/);
  assert.deepEqual(log, [['release', sha('e'), 'success'], 'push', ['release', sha('e'), 'failure']]);
});

test('release approval is never set on declined request and develop status follows checks', async () => {
  const io = new Fake(), calls = [];
  const c = new Controller(io, P, () => NOW);
  io.setApprovalStatus = async (...args) => calls.push(args);
  io.testConclusion = 'failure';
  await assert.rejects(c.mergeDevelop(1), /EXACT_CANDIDATE/);
  assert.deepEqual(calls, []);
  io.testConclusion = 'success';
  await c.mergeDevelop(1);
  assert.deepEqual(calls, [['develop', sha('c'), 'success']]);
  await io.readyRelease(c);
  io.tickets.get('POC-4').releaseApproval.decision = 'declined';
  await assert.rejects(c.publishRelease('POC-4', 2), /NATIVE_APPROVAL/);
  assert.equal(calls.length, 1);
});
