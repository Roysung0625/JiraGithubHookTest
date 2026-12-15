import { readFileSync } from 'node:fs';
import { GitHub } from '../lib/github.mjs';
import { requireThat } from '../lib/policy.mjs';
const policy = JSON.parse(readFileSync(new URL('../config/policy.json', import.meta.url)));
const [number, repository = 'Roysung0625/JiraGithubHookTest'] = process.argv.slice(2);
try {
  requireThat(/^[A-Za-z0-9-]+\/JiraGithubHookTest$/.test(repository), 'TARGET_NOT_ALLOWED');
  const gh = new GitHub({ ...policy, repository }, null);
  const proof = await gh.publicEvidence(Number(number));
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), mode: 'PUBLIC_GET_ONLY', ...proof }, null, 2));
} catch (err) {
  console.error(/^[A-Z0-9_]+$/.test(err.code ?? '') ? err.code : 'GITHUB_EVIDENCE_UNAVAILABLE');
  process.exitCode = 1;
}
