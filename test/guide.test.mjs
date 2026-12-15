import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { automationTemplate } from '../lib/automation.mjs';
import { dispatch } from '../lib/events.mjs';
import { P } from './fixture.mjs';

const read = path => readFileSync(path,'utf8').replace(/\r\n/g,'\n');
test('public rule artifact is a reproducible disabled export with no authorization values', () => {
  assert.deepEqual(JSON.parse(read('jira/automation.template.json')),automationTemplate());
});
test('every documented Jira hook sample can enter the strict dispatch parser', () => {
  const commands = JSON.parse(read('jira/commands.example.json'));
  const policy = {...P,dispatchActors:['operator']};
  const rules = automationTemplate().rules.filter(r=>r.trigger.type!=='jira.incoming.webhook');
  const pairs = [];
  for(const e of commands.examples) {
    const d=dispatch('repository_dispatch',{...e,action:e.event_type,repository:{full_name:P.repository,private:false},
      sender:{login:'operator'}},policy);
    pairs.push([d.action,d.phase]);
    assert.match(d.key,/^POC-10[14]$/);
  }
  assert.deepEqual(pairs,rules.map(r=>{
    const b=JSON.parse(r.components.at(-1).value.customBody);
    return [b.client_payload.action,b.client_payload.phase];
  }));
});
test('the guide checks exact link casing, guidelines and the empty DB inventory, including from an archive',()=>{
  const audit=spawnSync(process.execPath,['scripts/check-docs.mjs'],{encoding:'utf8'});
  assert.equal(audit.status,0,audit.stdout+audit.stderr);
  const v=JSON.parse(audit.stdout);
  assert.equal(v.databaseTables,0);assert.ok(v.documents>=12 && v.internalLinks>30);
  assert.deepEqual(v.errors,[]);
  assert.ok(readdirSync('docs').includes('architecture.md'));
  assert.match(read('AGENTS.md'),/docs\/project-guidelines.md/);
  const guide=read('docs/SETUP.md');
  const control=read('.github/workflows/control.yml');
  const example=read('.env.example');
  for(const [,v] of control.matchAll(/\$\{\{ (?:secrets|vars)\.([A-Z_]+) \}\}/g)) {
    assert.ok(guide.includes(v),v+' missing from setup');
    assert.ok(example.includes(v+'='),v+' missing from environment example');
  }
});
test('public check excludes private inputs and supports an explicit archive-only scan',()=>{
  const check=spawnSync(process.execPath,['scripts/public-check.mjs','--archive'],{encoding:'utf8'});
  assert.equal(check.status,0,check.stdout+check.stderr);
  const result=JSON.parse(check.stdout);
  assert.equal(result.mode,'archive');
  assert.ok(result.files>76);
  assert.deepEqual(result.findings,[]);
});
