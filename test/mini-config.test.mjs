import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { configure } from '../miniapp/server.mjs';

const sampleFile=resolve('config/approval-server.example.json');
const guid='12345678-1234-4321-8123-123456789000';
const hex=()=>randomBytes(32).toString('hex');
function example(t) {
  const folder=mkdtempSync(join(tmpdir(),'mini-config-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const token=join(folder,'grant.token');
  writeFileSync(token,'local-customer-canary');
  const sample=JSON.parse(readFileSync(sampleFile));
  const setup={...sample.setup,repository:'example/JiraGithubHookTest',jiraOrigin:'https://synthetic'+'.atlassian.net',
    nativeApprovalsVerified:true,secretEnvironmentVerified:true,slackTargetVerified:true,protectionsVerified:true,
    mappingVerified:true,appId:321,installationId:123,customerPortalOnlyVerified:true,customerGithubLogin:'client',
    ...JSON.parse(readFileSync('evidence/service-checks.json')).jira.controller};
  const config={...sample,enabled:true,startKey:hex(),ledgerKey:hex(),customer:'customer',planner:'planner',setup,
    jira:{...sample.jira,cloudId:guid,readerToken:'offline-read-secret',customerTokenFile:token},
    slack:{teamId:'TDEMO001',appId:'ADEMO001',approverId:'UDEMO001',botToken:'bot-test-only',signingSecret:hex()},
    teams:{...sample.teams,tenantId:guid,appId:guid,appSecret:'bot-canary',approverId:'11111111-1111-4111-8111-111111111111',conversationId:'a:offline'}};
  return {folder,config};
}
test('personal approval server ships disabled, refuses in-repo config, and never prints keys',()=>{
  const template=readFileSync(sampleFile,'utf8');
  assert.equal(JSON.parse(template).enabled,false);
  assert.throws(()=>configure(JSON.parse(template)),/DISABLED/);
  const res=spawnSync(process.execPath,['miniapp/server.mjs',sampleFile],{encoding:'utf8',timeout:5000});
  assert.equal(res.status,1);
  assert.match(res.stderr,/APP_NOT_STARTED/);
  assert.ok(!res.stderr.includes(sampleFile));
});
test('operator can check complete settings offline without listening or reading a real credential',t=>{
  const {folder,config}=example(t);
  const setup=configure(config);
  assert.equal(setup.users.customer,config.customer);
  assert.ok(setup.channels.teams && setup.channels.slack);
  const file=join(folder,'server.private.json');
  writeFileSync(file,JSON.stringify(config));
  const check=spawnSync(process.execPath,['miniapp/server.mjs','--check',file],{encoding:'utf8',timeout:5000});
  assert.equal(check.status,0,check.stderr);
  assert.deepEqual(JSON.parse(check.stdout),{configuration:'PASS',remoteCheck:'NOT_RUN',listening:false});
  assert.doesNotMatch(check.stdout+check.stderr,/canary|customer|secret|token|POC-|https|UDEMO/);
});
test('operator validation rejects mixed keys, unverified access, wrong roles and mismatched settings',t=>{
  const {config}=example(t);
  for (const overrides of [{customer:'planner'},{customer:''},{planner:'   '},{startKey:config.ledgerKey},{ledgerKey:config.slack.signingSecret},
    {startKey:config.slack.signingSecret},{enabled:false},{synthetic:false},{port:88888},{port:80},{port:'1234'},
    {setup:{...config.setup,privateCode:false}},{setup:{...config.setup,customerPortalOnlyVerified:false}},
    {setup:{...config.setup,customerGithubLogin:undefined}},{setup:{...config.setup,nativeApprovalsVerified:false}},
    {jira:{...config.jira,customerTokenFile:sampleFile}},{jira:{...config.jira,readerToken:'local-customer-canary'}},
    {jira:{...config.jira,customerTokenFile:'relative.token'}},{jira:{...config.jira,readerToken:null}},
    {teams:{...config.teams,serviceUrl:'http://example.invalid/'}}]) {
    assert.throws(()=>configure({...config,...overrides}));
  }
});
