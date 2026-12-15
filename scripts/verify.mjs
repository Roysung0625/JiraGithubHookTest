import { buildPreview } from '../miniapp/preview.mjs';
import { summarizeTap, scenarioSummary, verifyCardScenario } from './evidence.mjs';
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const files = ['test', 'sample'].flatMap(dir => readdirSync(dir).filter(f => f.endsWith('.test.mjs')).map(f => `${dir}/${f}`));
const run = spawnSync(process.execPath, [...process.execArgv, '--test', '--test-reporter=tap', ...files], { encoding: 'utf8', maxBuffer: 4194304, timeout: 300000 });
mkdirSync('evidence', { recursive: true });
let tap = run.stdout + run.stderr;
for (const path of [process.cwd().replaceAll('\\', '\\\\'), process.cwd(), process.cwd().replaceAll('\\', '/')]) tap = tap.split(path).join('<WORKSPACE>');
writeFileSync('evidence/tests.tap', tap);
assert.equal(run.status, 0, 'Local test suite failed. See evidence/tests.tap');
const counts = summarizeTap(tap);
const workflows = readdirSync('.github/workflows').map(f => readFileSync(`.github/workflows/${f}`, 'utf8'));
for (const workflow of workflows) {
  assert.ok(!workflow.includes('self-hosted'));
  assert.ok(workflow.includes('runs-on: ubuntu-latest'));
  assert.ok(workflow.includes('timeout-minutes:'));
  assert.ok(!workflow.includes('pull_request_target:'));
  assert.ok(!workflow.includes('schedule:'));
}
const control = readFileSync('.github/workflows/control.yml', 'utf8');
assert.ok(control.includes('ref: ${{ github.workflow_sha }}'));
assert.ok(control.includes('environment: poc-control'));
assert.ok(!readFileSync('.github/workflows/ci.yml', 'utf8').includes('secrets.'));
assert.ok(!readFileSync('.github/workflows/review-signal.yml', 'utf8').includes('secrets.'));
const policy = JSON.parse(readFileSync('config/policy.json'));
assert.equal(policy.liveEnabled, false);
assert.equal(policy.nativeApprovalsVerified, false);
const demo = spawnSync(process.execPath, [...process.execArgv, 'scripts/demo.mjs'], { encoding: 'utf8', timeout: 180000 });
assert.equal(demo.status, 0, demo.stderr);
const scenario = JSON.parse(demo.stdout);
const report = scenarioSummary(scenario);
writeFileSync('evidence/demo.json', JSON.stringify(scenario,null,2)+'\n');
writeFileSync('evidence/approval-example.md',report);
const simulated = spawnSync(process.execPath,[...process.execArgv,'scripts/scenario.mjs','--cards'],
  {encoding:'utf8',timeout:180000});
assert.equal(simulated.status,0,simulated.stderr);
const second=JSON.parse(simulated.stdout);
verifyCardScenario(second);
assert.equal(second.releaseHead,scenario.releaseHead);
writeFileSync('evidence/approval-cards.json',JSON.stringify({mode:second.mode,externalRequests:second.externalRequests,
  ...second.cards,developFiles:second.developFiles,releaseFiles:second.releaseFiles,
  candidate:second.candidate,releaseHead:second.releaseHead,duplicateMergeCount:second.duplicateMergeCount},null,2)+'\n');
writeFileSync('evidence/approval-preview.html',buildPreview());
const summary = {
  checkedAt: new Date().toISOString(), scope: 'OFFLINE_ONLY', node: process.version, platform: process.platform, ...counts,
  workflowStaticChecks: 'PASS', localGit: 'PASS', serviceDoubles:'PASS', networkRequests: scenario.networkRequests,
  simulatedSteps:scenario.stages.length, selected:scenario.selected, releaseFiles:scenario.releaseFiles,
  approvalDraft: 'SIMULATED', actualIndependentApproval:'NOT_RUN', actualHooks:'NOT_RUN',
  approvalCards:'LOCAL_LOOPBACK_ONLY',installedApps:'NOT_RUN',externalCustomerDecision:'NOT_RUN',
  jiraToSlack:'NOT_RUN', deployment:'OUT_OF_SCOPE'
};
writeFileSync('evidence/verification.json',JSON.stringify(summary,null,2)+'\n');
await import('./report.mjs');
console.log(JSON.stringify(summary,null,2));
