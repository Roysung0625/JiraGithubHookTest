import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, lstatSync } from 'node:fs';

const archive = process.argv.includes('--archive');
const inventory = (dir='.') => readdirSync(dir, { withFileTypes:true }).flatMap(item => {
  if (['.git','node_modules','.local','test-output'].includes(item.name) || item.isSymbolicLink()) return [];
  const file = dir === '.' ? item.name : dir+'/'+item.name;
  return item.isDirectory() ? inventory(file) : item.isFile() ? [file] : [];
});
const files = archive ? inventory() : execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean);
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
  if (!existsSync(file) || !lstatSync(file).isFile()) continue;
  if (/(?:^|\/)(?:approval-state\/|approval-server\.json$|operator-config\.json$)/i.test(file) || /^(?:\.env(?!\.example$)|.*\.(?:pem|token|key)$|.*\.private\.json$|jira-poc-disabled\.json$)/i.test(file)) {
    findings.push({file,category:'unexpectedPrivateFile'});
    continue;
  }
  const content = readFileSync(file, 'utf8');
  for (const [category, regex] of Object.entries(patterns)) for (const match of content.matchAll(regex)) {
    if (category === 'email' && match[0].endsWith('@example.invalid')) continue;
    findings.push({ file, category, line: content.slice(0, match.index).split('\n').length });
  }
}
console.log(JSON.stringify({ mode: archive ? 'archive' : 'git', scope: 'current files only, excludes links and local scratch folders', files: new Set(files).size, findings }, null, 2));
if (findings.length) process.exitCode = 1;
