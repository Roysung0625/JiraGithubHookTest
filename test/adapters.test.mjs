import test from 'node:test';
import assert from 'node:assert/strict';
import { Http } from '../lib/http.mjs';
import { Live } from '../lib/live.mjs';
import { Jira } from '../lib/jira.mjs';
import { P } from './fixture.mjs';
test('HTTP credentials cannot follow redirects or cross origins', async () => {
  let calls = 0;
  const h = new Http('https://example.invalid', {}, async (_, opts) => { calls++; assert.equal(opts.redirect, 'error'); return new Response('{}'); });
  await assert.rejects(h.request('https://attacker.invalid/'), /ORIGIN/); assert.equal(calls, 0); await h.request('/allowed'); assert.equal(calls, 1);
});
test('HTTP failure excludes raw body and secrets from error', async () => {
  const h = new Http('https://example.invalid', {}, async () => new Response('sensitive raw body', { status: 403 }));
  await assert.rejects(h.request('/allowed'), error => error.message === 'HTTP_403_GET_RECONCILE');
});
test('live integration defaults disabled before any network request', async () => {
  let calls = 0; const io = new Live(P, {}, async () => { calls++; }); await assert.rejects(io.preflight(), /LIVE_DISABLED/); assert.equal(calls, 0);
});
test('live privilege cannot run from an integration or PR branch', async () => {
  for (const ref of ['develop', 'feature/POC-1']) {
    const p = { ...P, liveEnabled: true }; const io = new Live(p, { POC_LIVE_ENABLED: 'true', GITHUB_REPOSITORY: P.repository, GITHUB_REF: `refs/heads/${ref}` }); await assert.rejects(io.preflight(), /TRUSTED_DEFAULT/);
  }
});
test('Jira property write is scoped to POC and fixed property keys', async () => {
  let calls = 0; const j = new Jira(P, 'fictional', 'fictional', async () => { calls++; return new Response(null, { status: 204 }); });
  await assert.rejects(j.save('OTHER-1', 'scope', {}), /KEY/); await assert.rejects(j.save('POC-1', '../../escape', {}), /PROPERTY/); assert.equal(calls, 0);
});
