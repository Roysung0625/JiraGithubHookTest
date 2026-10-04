import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { mappedScope, assertReleaseFields } from '../lib/jira-mapping.mjs';
import { Controller } from '../lib/controller.mjs';
import { Jira } from '../lib/jira.mjs';
import { Live } from '../lib/live.mjs';
import { plain, paragraph } from '../lib/report.mjs';
import { Fake, P, NOW, sha } from './fixture.mjs';
const mapping = JSON.parse(readFileSync('config/jira-mapping.example.json'));
const setup = () => { const io = new Fake(); return { io, c: new Controller(io, P, () => NOW) }; };

test('PR creation/synchronization upserts a draft, preserves manual additions and never merges', async () => {
  const { io, c } = setup(); await c.syncPR(1); const id = 'POC-1/poc:draft:pr:1';
  io.reports.get(id).content.push(paragraph('Manual draft notes')); io.prs.get(1).head = sha('f'); await c.syncPR(1);
  assert.equal(io.reports.size, 1); assert.match(plain(io.reports.get(id)), /NOT VERIFIED/); assert.match(plain(io.reports.get(id)), /Manual draft notes/); assert.equal(io.merges, 0);
});
test('closing a PR invalidates the approval report without recording develop integration', async () => {
  const { io, c } = setup(); await c.reviewed(1); io.prs.get(1).state = 'closed'; await c.syncPR(1);
  assert.match(plain([...io.reports.values()][0]), /INVALIDATED/); assert.equal(await io.record('POC-1', 'develop'), null);
});
test('external merge without approved intent remains untracked and cannot complete a ticket', async () => {
  const { io, c } = setup(); Object.assign(io.prs.get(1), { merged: true, state: 'closed', mergeSha: sha('d') });
  assert.match((await c.syncPR(1)).integration, /untracked/); assert.equal(await io.record('POC-1', 'develop'), null); assert.deepEqual(io.closed, []);
});
test('merged PR hook reconciles a recorded integration without a second merge', async () => {
  const { io, c } = setup(); await c.mergeDevelop(1); await c.syncPR(1); assert.equal(io.merges, 1); assert.equal((await io.record('POC-1', 'develop')).head, sha('c'));
});
test('PR hook refuses trusted-code changes before writing Jira', async () => {
  const { io, c } = setup(); io.prs.get(1).files = [{ path: 'lib/live.mjs', status: 'modified' }];
  await assert.rejects(c.syncPR(1), /TRUSTED_CODE_CHANGE/); assert.equal(io.reports.size, 0);
});
test('mapped form changes alter the scope binding and require verified mappings', () => {
  const scope = { synthetic: true, request: 'fictional', acceptance: 'pass', dependencies: [] };
  const m = { ...mapping, enabled: true, verified: true, scopeFields: { improvement: { desiredChange: 'customfield_10055' } } };
  assert.notDeepEqual(mappedScope(scope, { customfield_10055: 'A' }, 'improvement', m), mappedScope(scope, { customfield_10055: 'B' }, 'improvement', m));
  assert.throws(() => mappedScope(scope, {}, 'improvement', { ...m, verified: false }), /NOT_VERIFIED/);
});
test('release form requires exact version, ordered selected keys, candidate SHA and base SHA', () => {
  const m = { ...mapping, enabled: true, verified: true }; const candidate = { version: '0.1.0', selected: ['POC-1', 'POC-3'], sha: sha('a'), base: sha('b') };
  const fields = { customfield_10059: '0.1.0', customfield_10060: '["POC-1","POC-3"]', customfield_10061: sha('a'), customfield_10062: sha('b') };
  assertReleaseFields(fields, candidate, m);
  assert.throws(() => assertReleaseFields({ ...fields, customfield_10060: '["POC-1","POC-2","POC-3"]' }, candidate, m), /SELECTION_CHANGED/);
  assert.throws(() => assertReleaseFields({ ...fields, customfield_10062: sha('c') }, candidate, m), /EVIDENCE_CHANGED/);
});
test('a form change at the final release check prevents integration', async () => {
  const { io, c } = setup(); await io.readyRelease(c); let reads = 0;
  io.assertReleaseFields = async () => { if (++reads === 2) throw new Error('RELEASE_FORM_EVIDENCE_CHANGED'); };
  await assert.rejects(c.publishRelease('POC-4', 2), /FORM_EVIDENCE_CHANGED/); assert.equal(io.publishes, 0);
});
test('state mapping cannot use a status ID as an unverified transition ID', async () => {
  let calls = 0; const jira = new Jira({ ...P, jiraMapping: { ...mapping, enabled: true, verified: true } }, 'fixture', 'fixture', async () => { calls++; });
  await assert.rejects(jira.transitionState('POC-1', 'codeReview'), /NOT_CONFIGURED/); assert.equal(calls, 0);
});
test('state hook checks source, available non-Done target and readback', async () => {
  let status = '10030', writes = 0;
  const m = { ...mapping, enabled: true, verified: true, transitions: { codeReview: { id: '77', fromStatusIds: ['10030'], targetStatusId: '10032' } } };
  const jira = new Jira({ ...P, jiraMapping: m }, 'fixture', 'fixture', async (url, options) => {
    if (options.method === 'POST') { writes++; status = '10032'; return new Response(null, { status: 204 }); }
    const body = new URL(url).pathname.endsWith('/transitions') ? { transitions: [{ id: '77', to: { id: '10032', statusCategory: { key: 'indeterminate' } } }] } : { fields: { status: { id: status, statusCategory: { key: 'indeterminate' } } } };
    return new Response(JSON.stringify(body));
  });
  await jira.transitionState('POC-1', 'codeReview'); await jira.transitionState('POC-1', 'codeReview'); assert.equal(writes, 1);
});
test('runtime placeholders cannot enable live operations or grant actors implicitly', async () => {
  const p = runtimePolicy(P, mapping, { POC_REPOSITORY: 'example/test', JIRA_BASE_URL: 'https://jira.example.invalid', POC_REVIEWERS_JSON: '[]' });
  let calls = 0; const live = new Live(p, { POC_LIVE_ENABLED: 'true' }, async () => { calls++; });
  await assert.rejects(live.preflight(), /LIVE_DISABLED/); assert.equal(calls, 0); assert.deepEqual(p.reviewers, []);
  assert.throws(() => runtimePolicy(P, mapping, { POC_REVIEWERS_JSON: 'invalid' }), /ACTOR_CONFIGURATION_INVALID/);
});
test('public main CI references no secrets, controller and signal jobs remain opt-in', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8'); assert.match(ci, /push:\s*\n\s*branches: \[main\]/); assert.doesNotMatch(ci, /secrets\.|environment:|scripts\/control/);
  for (const file of ['control.yml', 'pr-signal.yml', 'review-signal.yml']) assert.match(readFileSync(`.github/workflows/${file}`, 'utf8'), /vars.POC_LIVE_ENABLED == 'true'/);
});
