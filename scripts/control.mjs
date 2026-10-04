import { readFileSync } from 'node:fs';
import { Live } from '../lib/live.mjs';
import { Controller } from '../lib/controller.mjs';
import { requireThat, validKey } from '../lib/policy.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';

try {
  const template = JSON.parse(readFileSync(new URL('../config/policy.json', import.meta.url)));
  const mapping = JSON.parse(readFileSync(new URL('../config/jira-mapping.example.json', import.meta.url)));
  const policy = runtimePolicy(template, mapping, process.env);
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  const action = event.inputs?.action ?? event.client_payload?.action ?? (event.workflow_run?.name === 'PoC PR Signal' ? 'sync-pr' : event.workflow_run ? 'report' : null);
  const io = new Live(policy);
  await io.preflight({ smoke: action === 'smoke' || action === 'sync-pr' });
  requireThat(['workflow_dispatch', 'repository_dispatch', 'workflow_run'].includes(process.env.GITHUB_EVENT_NAME), 'TRIGGER_NOT_ALLOWED');
  if (process.env.GITHUB_EVENT_NAME !== 'workflow_run') requireThat(policy.dispatchActors.includes(event.sender?.login), 'DISPATCH_ACTOR_NOT_ALLOWED');
  if (event.client_payload) requireThat(event.action === 'poc-command' && event.client_payload.project === policy.project && event.client_payload.repository === policy.repository && event.client_payload.synthetic === true, 'DISPATCH_SCOPE');
  const inputs = event.inputs ?? event.client_payload ?? {};
  let pr = Number(inputs.pr);
  if (event.workflow_run) {
    const run = await io.github.get(`/actions/runs/${event.workflow_run.id}`);
    requireThat(['PoC CI', 'PoC Review Signal', 'PoC PR Signal'].includes(run.name) && run.name === event.workflow_run.name && run.status === 'completed' && run.repository.full_name === policy.repository && run.head_repository.full_name === policy.repository && run.pull_requests.length === 1, 'UNTRUSTED_RUN');
    pr = run.pull_requests[0].number;
    const current = await io.pr(pr);
    requireThat(current.head === run.head_sha, 'STALE_RUN');
  }
  const c = new Controller(io, policy);
  const key = inputs.issueKey;
  let result;
  if (action === 'smoke') {
    requireThat(validKey(key), 'SMOKE_ISSUE_REQUIRED');
    await c.ticket(key);
    result = await c.emit('hook.smoke', key, await io.branch('develop'));
  } else if (action === 'prepare') result = await c.prepare(key);
  else if (action === 'sync-pr') result = await c.syncPR(pr);
  else if (action === 'report') result = (await c.reviewed(pr)).report;
  else if (action === 'merge-develop') result = await c.mergeDevelop(pr);
  else if (action === 'bind-approval') {
    result = await c.bindApproval(key, inputs.phase);
  }
  else if (action === 'build-rc') result = await c.buildCandidate(key, inputs.version, String(inputs.selected ?? '').split(',').map(v => v.trim()));
  else if (action === 'publish-release') result = await c.publishRelease(key, pr);
  else throw new Error('ACTION_NOT_ALLOWED');
  console.log(JSON.stringify({ status: 'verified', action, result }, null, 2));
} catch (error) {
  // Only fixed error codes are emitted; never raw network errors or credentials.
  console.error(JSON.stringify({ status: 'blocked_or_needs_reconciliation', code: /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : 'UNEXPECTED_ERROR_REVIEW_LOCALLY' }));
  process.exitCode = 1;
}
