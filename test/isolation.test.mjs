import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { gitEnvironment } from '../lib/git-ops.mjs';
import { renderReport, invalidateReport, paragraph } from '../lib/report.mjs';
import { Controller } from '../lib/controller.mjs';
import { Fake, P, NOW } from './fixture.mjs';

test('Git subprocess receives no Jira/Slack secrets or inherited Git injection variables', () => {
  const env = gitEnvironment('synthetic-temp', 'synthetic-github-token', { PATH: 'synthetic-path', SystemRoot: 'synthetic-root', TEMP: 'synthetic-temp', JIRA_API_TOKEN: 'CANARY_JIRA', JIRA_WEBHOOK_SECRET: 'CANARY_WEBHOOK', SLACK_TOKEN: 'CANARY_SLACK', GIT_CONFIG_COUNT: '99', GIT_SSH_COMMAND: 'CANARY_COMMAND', NODE_OPTIONS: 'CANARY_OPTIONS' });
  const serialized = JSON.stringify(env);
  assert.doesNotMatch(serialized, /CANARY/); assert.equal(env.GIT_CONFIG_COUNT, '3'); assert.equal(env.GIT_CONFIG_VALUE_2, ''); assert.ok(env.GIT_CONFIG_VALUE_1.endsWith('disabled-hooks'));
});
test('static privileged import guard excludes sample/PR imports including side-effect imports', () => {
  const imports = source => [...source.matchAll(/\b(?:from\s*|import\s*)['"]([^'"]+)['"]/g)].map(match => match[1]);
  assert.deepEqual(imports("import '../sample/side-effect.mjs';\nimport { x } from 'node:fs';"), ['../sample/side-effect.mjs', 'node:fs']);
  const seen = new Set(); const root = resolve('.');
  const visit = file => {
    const path = resolve(file); if (seen.has(path)) return; seen.add(path);
    const local = relative(root, path).split(sep).join('/');
    assert.ok(local === 'scripts/control.mjs' || local.startsWith('lib/'), `Untrusted import: ${local}`);
    const source = readFileSync(path, 'utf8'); assert.doesNotMatch(source, /\bimport\s*\(|\beval\s*\(|\bnew\s+Function\s*\(/);
    for (const specifier of imports(source)) {
      if (specifier.startsWith('.')) visit(resolve(dirname(path), specifier)); else assert.ok(specifier.startsWith('node:'));
    }
  };
  visit('scripts/control.mjs'); assert.ok(seen.size >= 7);
});
test('PR workflows do not reference protected secrets; controller uses pinned trusted workflow commit', () => {
  for (const name of ['ci.yml', 'review-signal.yml', 'pr-signal.yml']) {
    const source = readFileSync(`.github/workflows/${name}`, 'utf8'); assert.doesNotMatch(source, /secrets\.|environment:\s*poc-control/);
  }
  const controller = readFileSync('.github/workflows/control.yml', 'utf8');
  assert.match(controller, /ref: \$\{\{ github\.workflow_sha \}\}/); assert.match(controller, /environment: poc-control/); assert.doesNotMatch(controller, /github\.event\.pull_request\.head\.sha/);
});
test('rich manual ADF before and after generated block survives update and invalidation', async () => {
  const io = new Fake(); const c = new Controller(io, P, () => NOW); const report = (await c.reviewed(1)).report;
  const manualBefore = { type: 'paragraph', content: [{ type: 'text', text: 'Manual link', marks: [{ type: 'link', attrs: { href: 'https://example.invalid/' } }] }] };
  const manualAfter = { type: 'table', attrs: { isNumberColumnEnabled: false }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Manual table')] }] }] };
  const initial = renderReport(report); initial.content.unshift(manualBefore); initial.content.push(manualAfter);
  const updated = renderReport({ ...report, integration: 'develop updated' }, initial);
  const invalidated = invalidateReport(updated, report.pr, null, 'new commit');
  assert.deepEqual(invalidated.content[0], manualBefore); assert.deepEqual(invalidated.content.at(-1), manualAfter);
});
