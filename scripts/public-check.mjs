import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const patterns = {
  tenantAddress: /\b[a-z0-9-]+\.atlassian\.net\b/ig,
  workspaceAddress: /\b[a-z0-9-]+\.slack\.com\b/ig,
  personalPath: /[A-Z]:[\\/](?:Users|Documents and Settings)[\\/][^\s"']+/ig,
  deviceName: /\bDESKTOP-[A-Z0-9]+\b/g,
  credentialShape: /(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/g,
  conversationMarkup: /<(?:source_thread_id|codex_delegation)>/g,
  email: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig
};
const findings = [];
for (const file of [...new Set(files)]) {
  if (!existsSync(file)) continue;
  const content = readFileSync(file, 'utf8');
  for (const [category, regex] of Object.entries(patterns)) for (const match of content.matchAll(regex)) {
    if (category === 'email' && match[0].endsWith('@example.invalid')) continue;
    findings.push({ file, category, line: content.slice(0, match.index).split('\n').length });
  }
}
console.log(JSON.stringify({ scope: 'working-tree tracked and unignored files only; does not certify historical commits', files: new Set(files).size, findings }, null, 2));
if (findings.length) process.exitCode = 1;
