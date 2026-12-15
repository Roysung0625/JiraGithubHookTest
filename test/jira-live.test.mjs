import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Jira } from '../lib/jira.mjs';
import { Controller } from '../lib/controller.mjs';
import { paragraph, plain } from '../lib/report.mjs';
import { Fake, NOW, P, sha } from './fixture.mjs';
const mapping = { ...JSON.parse(readFileSync('config/jira-mapping.example.json')), enabled: true, verified: true };
const policy = { ...P, jiraMapping: mapping };
const key = 'POC-1';
const document = s => ({ type: 'doc', version: 1, content: [paragraph(s)] });
function setup(router = null, p = policy) {
  const props = new Map(), calls = [];
  const jira = new Jira(p, 'fixture', 'fixture', async (url, options) => {
    const path = new URL(url).pathname, body = options.body && JSON.parse(options.body);
    calls.push([options.method, path, body]);
    if (path.includes('/properties/')) {
      if (options.method === 'PUT') { props.set(path, body); return new Response(null, { status: 204 }); }
      if (!props.has(path)) return new Response(null, { status: 404 });
      return Response.json({ value: props.get(path) });
    }
    const v = await router?.(path, options.method, body, new URL(url).search);
    if (!v) throw Error('missing fixture');
    return Response.json(v);
  }, 'fixture-key-material'.repeat(3));
  return { props, calls, jira };
}

test('edited or cross-ticket Jira records cannot authorize a release', async () => {
  const { jira, props } = setup();
  const receipt = { binding: 'A', sha: sha('a') };
  await jira.save(key, 'release-integrated', receipt);
  assert.deepEqual(await jira.record(key, 'release-integrated'), receipt);
  const [path, stored] = [...props][0];
  props.set(path.replace(key, 'POC-2'), stored);
  await assert.rejects(jira.record('POC-2', 'release-integrated'), /SIGNATURE/);
  props.set(path, receipt);
  await assert.rejects(jira.record(key, 'release-integrated'), /SIGNATURE/);
  props.set(path, { ...stored, value: { ...receipt, sha: sha('f') } });
  await assert.rejects(jira.record(key, 'release-integrated'), /SIGNATURE/);
});

test('oversize evidence fails locally before PUT and snapshot names are bound to ticket, SHA and property', async () => {
  const { jira, calls } = setup();
  await assert.rejects(jira.save(key, 'candidate', { data: '길'.repeat(32769) }), /PROPERTY_TOO_LARGE/);
  assert.equal(calls.length, 0);
  await jira.save(key, 'snapshot-' + sha('c'), { id: 5 });
  assert.deepEqual(await jira.record(key, 'snapshot-' + sha('c')), { id: 5 });
});

test('JSM request and actual Jira issue type identify the form without pre-seeding synthetic scope', async () => {
  const { jira } = setup(path => path.includes('/servicedeskapi/') ? { requestTypeId: '10014', serviceDeskId: '1', issueKey: key } :
    { key, fields: { summary: '접수 문구', customfield_10054: document('번호 누락'), customfield_10055: document('번호 표시'),
      labels: ['synthetic-poc'], issuetype: { id: '10014' }, project: { key: 'POC' }, status: { id: '10028', statusCategory: { key: 'new' } } } });
  const t = await jira.ticket(key);
  assert.equal(t.scope.request, '접수 문구');
  assert.equal(t.scope.acceptance, '번호 표시');
  assert.equal(t.scope.form.values.currentProblem, '번호 누락');
  assert.equal(t.statusId, '10028');
  assert.equal(t.scope.synthetic, true);
  assert.deepEqual(t.scope.dependencies, []);
  assert.equal(t.developmentApproval, null);
});

test('a signed pre-approval context matches exactly one subsequent JSM approval, excluding an older decision', async () => {
  const entry = (id, offset) => ({ id, name: policy.nativeStages.development, createdDate: { epochMillis: NOW + offset },
    completedDate: { epochMillis: NOW + offset + 10 }, finalDecision: 'approved', approvers: [{ approverDecision: 'approved', approver: { accountId: 'customer' } }] });
  const values = [entry('5', -200)];
  const { jira } = setup(path => path.endsWith('/approval') ? { isLastPage: true, values } : values.at(-1));
  await jira.save(key, 'development-pending-context', { issueKey: key, phase: 'development', binding: 'B', boundAt: new Date(NOW).toISOString() });
  assert.equal(await jira.nativeApproval(key, 'development'), null);
  values.push(entry('6', 80));
  assert.equal((await jira.nativeApproval(key, 'development')).id, '6');
  values.push(entry('7', 100));
  await assert.rejects(jira.nativeApproval(key, 'development'), /SUPERSEDED_NATIVE_APPROVAL/);
});

test('release plan populates only machine-owned fields and preserves operator recovery instructions', async () => {
  const evidence = { version: '0.1.0', selected: ['POC-2'], sha: sha('a'), base: sha('b') };
  const fields = { customfield_10059: '0.1.0', customfield_10060: document('["POC-2"]'), customfield_10061: 'PENDING',
    customfield_10062: 'PENDING', customfield_10063: document('PENDING'), customfield_10064: document('PENDING'), customfield_10065: document('검토한 계획') };
  const { jira, calls } = setup((p, method, data) => { if (method === 'PUT') Object.assign(fields, data.fields); return { fields }; });
  const summary = { report: '검증한 보고서', tests: '후보 시험 완료' };
  await jira.writeReleasePlan(key, evidence, summary);
  await jira.writeReleasePlan(key, evidence, summary);
  assert.equal(calls.filter(([m]) => m === 'PUT').length, 1);
  assert.equal(fields.customfield_10061, '반영 대상 확정');
  assert.equal(plain(fields.customfield_10063), '선택한 개선 사항 1건의 개발과 내부 검토를 마쳤습니다.');
  assert.equal(plain(fields.customfield_10065), '검토한 계획');
  fields.customfield_10063 = document('수동 변경');
  await assert.rejects(jira.writeReleasePlan(key, evidence, summary), /MANUAL_EDIT/);
  await assert.rejects(jira.assertReleaseFields(key, evidence, summary), /SUMMARY_CHANGED/);
});

test('distinct Done transitions require correct source, available id and confirmed target even on retry', async () => {
  for (const [kind, source, id] of [['improvement', '10033', '61'], ['release', '10023', '62']]) {
    let status = '10027', writes = 0;
    const target = { id: '10007', statusCategory: { key: 'done' } };
    const m = { ...mapping, transitions: { improvementDone: { id: '61', fromStatusIds: ['10033'], targetStatusId: '10007' },
      releaseDone: { id: '62', fromStatusIds: ['10023'], targetStatusId: '10007' } } };
    const { jira } = setup((path, method, body) => {
      if (method === 'POST') { assert.equal(body.transition.id, id); writes++; status = target.id; return {}; }
      return path.endsWith('/transitions') ? { transitions: [{ id, to: target }] } :
        { fields: { status: status === target.id ? target : { id: status, statusCategory: { key: 'indeterminate' } } } };
    }, { ...P, jiraMapping: m });
    await assert.rejects(jira.closeTicket(key, {}, kind), /SOURCE_MISMATCH/);
    status = source; await jira.closeTicket(key, {}, kind); await jira.closeTicket(key, {}, kind);
    assert.equal(writes, 1);
  }
});

test('another author or a public JSM comment with copied report markers cannot receive internal text', async () => {
  const io = new Fake();
  const { report } = await new Controller(io, P, () => NOW).reviewed(1);
  for (const [author, visible] of [['user',false], ['agent',true]]) {
    const comment = { id: '7', author: { accountId: author }, body: [...io.reports.values()][0] };
    const { jira, calls } = setup(path => {
      if (path.endsWith('/myself')) return { accountId: 'agent' };
      if (path.includes('/servicedeskapi/')) return { public: visible };
      if (path.endsWith('/comment')) return { comments: [comment], total: 1 };
      return comment;
    });
    await assert.rejects(jira.upsertReport(key, report), /REPORT_DESTINATION_UNSAFE/);
    await assert.rejects(jira.invalidateReports(key, 1, null, 'changed'), /REPORT_DESTINATION_UNSAFE/);
    assert.ok(calls.every(([method]) => method === 'GET'));
  }
});
