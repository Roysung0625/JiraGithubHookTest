import { readFileSync, readdirSync } from 'node:fs';
import { posix as path } from 'node:path';

const walk = dir => readdirSync(dir, {withFileTypes:true}).flatMap(item=>{
  if (item.isSymbolicLink() || ['.git','node_modules','.local','test-output'].includes(item.name)) return [];
  const name = path.join(dir,item.name);
  return item.isDirectory() ? walk(name) : item.isFile() ? [name] : [];
});
const files = new Set(walk('.'));
const read = f => readFileSync(f,'utf8');
const docs = [...files].filter(f=>f.endsWith('.md'));
const errors = [];
for (const f of ['AGENTS.md','README.md','docs/README.md','docs/architecture.md','docs/SETUP.md','docs/JIRA.md',
  'docs/miniapp.md','docs/miniapp-package.md','docs/miniapp-teams.md','docs/miniapp-slack.md',
  'config/approval-server.example.json','config/approval-development.example.txt','config/approval-release.example.txt',
  'docs/STATUS.md','docs/REPRODUCE.md','docs/project-guidelines.md','docs/database/index.md','docs/tutorial.md']) {
  if (!files.has(f)) errors.push('missing '+f);
}
let internalLinks = 0;
for (const doc of docs) {
  const source = read(doc).replace(/^(?: {4}|\t).*/gm,'').replace(/~~~[\s\S]*?~~~/g,'');
  for (const [,url] of source.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    if (/^(?:https?:|#)/.test(url)) continue;
    const target = path.normalize(path.join(path.dirname(doc),decodeURI(url.split('#')[0])));
    internalLinks++;
    if (target.startsWith('../') || !files.has(target)) errors.push(doc+' → '+target);
  }
}
const idFile = 'docs/project-guidelines.md';
if (files.has(idFile)) {
  const entries = read(idFile).split(/\r?\n/).filter(line=>/^\| POC-\d{3} /.test(line));
  const ids=entries.map(line=>line.split('|')[1].trim());
  if (ids.length < 5 || new Set(ids).size !== ids.length) errors.push('guideline IDs');
  if (entries.some(line=>line.split('|').length!==11)) errors.push('guideline fields');
}
// This project has no application database. New schemas, migrations or DB drivers require an inventory review.
const tables = new Set();
for (const file of files) {
  if (/\.sql$|(?:^|\/)migrations?\/|\.sqlite3?$|\.prisma$|\.db$/i.test(file)) errors.push('review database file '+file);
  if (/^(?:lib|sample|scripts|miniapp)\/.*\.mjs$/.test(file) && file!=='scripts/check-docs.mjs') {
    const src=read(file);
    for (const [,table] of src.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w.]+)/gi)) tables.add(table);
    if (/['"](?:node:sqlite|better-sqlite3|sqlite3|pg|mysql2?|prisma|sequelize|knex|mongodb)['"]/.test(src)) errors.push('review DB adapter '+file);
  }
}
const dbFile = 'docs/database/index.md';
const db = files.has(dbFile) ? read(dbFile) : '';
const indexed = [...db.matchAll(/^\| `([\w.]+)` \|/gm)].map(m=>m[1]);
const detail = docs.filter(n=>n.startsWith('docs/database/')&&!n.endsWith('/index.md')).map(n=>path.basename(n,'.md'));
if (!db.includes('대상 테이블 0개') || tables.size || indexed.length || detail.length) errors.push('database inventory mismatch');
console.log(JSON.stringify({documents:docs.length,internalLinks,databaseTables:tables.size,indexed,detail,errors},null,2));
if (errors.length) process.exitCode=1;
