import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Controller } from '../lib/controller.mjs';
import { plain, paragraph } from '../lib/report.mjs';
import { mappedScope } from '../lib/jira-mapping.mjs';
import { Fake, P, NOW, sha } from './fixture.mjs';

const mapping = { ...JSON.parse(readFileSync('config/jira-mapping.example.json')), enabled: true, verified: true };
const setup = () => {
  const io = new Fake();
  Object.assign(io.prs.get(1), { title: '영업일 단위 표시', description: '작업 내역과 예외 처리\n수동 테스트는 별도', url: 'https://github.com/OWNER/JiraGithubHookTest/pull/1' });
  const policy = { ...P, nativeApprovalsVerified: true };
  return { io, c: new Controller(io, policy, () => NOW) };
};

test('JSM optional fields omitted by the portal are allowed and inline ADF stays contiguous', () => {
  const fields = { summary: '문의', customfield_10054: { type: 'doc', content: [{type: 'paragraph', content: [
    { type: 'text', text: '시험' }, { type: 'text', text: '문구', marks: [{type: 'strong'}] }, { type: 'hardBreak' }, { type: 'text', text: '다음' }
  ]}] }, customfield_10055: '변경', customfield_10057: null };
  const form = mappedScope({}, fields, 'improvement', mapping).form;
  assert.equal(form.values.currentProblem, '시험문구\n다음');
  assert.equal(form.values.reproduction, null);
  assert.equal(form.values.desiredDate, null);
  assert.throws(() => mappedScope({}, { ...fields, customfield_10055: null }, 'improvement', mapping), /MAPPED_FIELD_MISSING/);
});

test('opening a PR sets review status but no completion draft exists until an independent approval', async () => {
  const { io, c } = setup();
  const changes = [];
  io.transitionState = async (k, state) => changes.push([k, state]);
  io.reviewList = [];
  await c.syncPR(1);
  assert.deepEqual(changes, [['POC-1', 'codeReview']]);
  assert.equal(io.reports.size, 0);
  await assert.rejects(c.reviewed(1), /INDEPENDENT_CURRENT_SHA/);
  assert.equal(io.reports.size, 0);
});

test('approved draft identifies PR, change, acceptance, review, tested code and work still outstanding', async () => {
  const { io, c } = setup();
  await c.reviewed(1);
  const document = [...io.reports.values()][0];
  document.content.push(paragraph('운영자 확인란'));
  await c.reviewed(1);
  const text = plain([...io.reports.values()][0]);
  for (const fragment of ['완료보고 초안', 'POC-1', '영업일 단위 표시', '작업 내역과 예외 처리', 'Synthetic checks pass',
    'https://github.com/OWNER/JiraGithubHookTest/pull/1', 'sample/a.mjs', 'reviewer', sha('c'), 'https://github.com/OWNER/JiraGithubHookTest/actions/runs/10',
    'develop 통합 대기', '미확인', '운영자 확인란']) assert.ok(text.includes(fragment), fragment);
  assert.equal(io.reports.size, 1);
  assert.equal(io.merges, 0);
});

test('a green-looking untrusted job cannot be printed as verified in the completion draft', async () => {
  const { io, c } = setup();
  io.tests = async () => ({ head: sha('c'), base: sha('a'), conclusion: 'success', trusted: false, runId: 24 });
  const { report } = await c.reviewed(1);
  assert.equal(report.testVerified, false);
  assert.match(plain([...io.reports.values()][0]), /시험 증거 미확인/);
  await assert.rejects(c.mergeDevelop(1), /EXACT_CANDIDATE/);
});

test('a new commit during the evidence read must not receive an approved report', async () => {
  const { io, c } = setup();
  const read = io.tests.bind(io);
  io.tests = async pr => { io.prs.get(1).head = sha('f'); return read(pr); };
  await assert.rejects(c.reviewed(1), /PR_CHANGED/);
  assert.equal(io.reports.size, 0);
});

test('a retracted review while tests load is not used for a draft', async () => {
  const { io, c } = setup();
  const read = io.tests.bind(io);
  io.tests = async pr => { io.reviewList[0].state = 'DISMISSED'; return read(pr); };
  await assert.rejects(c.reviewed(1), /INDEPENDENT/);
  assert.equal(io.reports.size, 0);
});
