import { readFileSync } from 'node:fs';
import { Live } from '../lib/live.mjs';
import { Controller } from '../lib/controller.mjs';
import { dispatch } from '../lib/events.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';

try {
  const template = JSON.parse(readFileSync(new URL('../config/policy.json', import.meta.url)));
  const mapping = JSON.parse(readFileSync(new URL('../config/jira-mapping.example.json', import.meta.url)));
  const policy = runtimePolicy(template, mapping, process.env);
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  const trigger = process.env.GITHUB_EVENT_NAME;
  const { action } = dispatch(trigger, event, policy);
  const io = new Live(policy);
  try {
    await io.preflight({ smoke: ['smoke', 'intake'].includes(action) });
    const controller = new Controller(io, policy);
    const { status } = await controller.handle(trigger, event);
    console.log(JSON.stringify({ action, status }));
  } finally {
    await io.closeApp();
  }
} catch (error) {
  // Only fixed error codes are emitted; never raw network errors or credentials.
  console.error(JSON.stringify({ status: 'blocked_or_needs_reconciliation', code: /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : 'UNEXPECTED_ERROR_REVIEW_LOCALLY' }));
  process.exitCode = 1;
}
