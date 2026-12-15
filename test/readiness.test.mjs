import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { auditSettings, probeJira } from '../lib/readiness.mjs';
import { P } from './fixture.mjs';
import { Jira } from '../lib/jira.mjs';

const mapping = JSON.parse(readFileSync('config/jira-mapping.example.json'));
const options = { repository:'example/JiraGithubHookTest', jiraOrigin:'https://demo' + '.atlassian.net', project:'POC',
  secretEnvironmentVerified:true, slackTargetVerified:true, protectionsVerified:true, nativeApprovalsVerified:true,
  mappingVerified:true, appId:17, installationId:42, planApproverField:'customfield_10100',statuses:{planReview:'10098',branchReady:'10099'},
  transitions:{planReview:'75',requestDevelopment:'76',reviewCandidate:'77',requestRelease:'78',codeReview:'71',releaseWaiting:'72',improvementDone:'73', releaseDone:'74'} };
const env = { POC_REPOSITORY:options.repository, JIRA_BASE_URL:options.jiraOrigin, POC_SETUP_JSON:JSON.stringify(options),
  POC_LIVE_ENABLED:'false', POC_REVIEWERS_JSON:'["reviewer"]',POC_DISPATCH_ACTORS_JSON:'["operator"]',
  POC_PLAN_APPROVERS_JSON:'["planner"]',POC_CUSTOMER_APPROVERS_JSON:'["customer"]',POC_SLACK_CHANNEL:'CTESTONLY',
  POC_STATE_SIGNING_KEY:'secret-marker'.repeat(4), POC_APP_PRIVATE_KEY:'in-memory-app',
  JIRA_WEBHOOK_SECRET:'in-memory-hook', JIRA_API_TOKEN:'in-memory-api', JIRA_EMAIL:'in-memory-email',
  JIRA_WEBHOOK_URL:'https://api-private.atlassian.com/automation/webhooks/jira/a/cloud-id/test-id' };

test('offline readiness reports missing names, never values or a claim of live verification', () => {
  const clean = auditSettings(P,mapping,env);
  assert.equal(clean.readyForRemoteCheck,true); assert.equal(clean.liveEnabled,false);
  assert.equal(clean.remoteCheck,'NOT_RUN'); assert.deepEqual(clean.blockers,[]);
  const incomplete = auditSettings(P,mapping,{...env,POC_SETUP_JSON:'in-memory-json',JIRA_API_TOKEN:'',
    JIRA_WEBHOOK_URL:'https://example.invalid/hook',POC_STATE_SIGNING_KEY:'secret-marker'});
  assert.ok(!incomplete.readyForRemoteCheck);
  for (const key of ['POC_SETUP_JSON','JIRA_API_TOKEN','JIRA_WEBHOOK_URL','POC_STATE_SIGNING_KEY']) assert.ok(incomplete.blockers.some(b=>b.includes(key)));
  assert.doesNotMatch(JSON.stringify([incomplete,clean]),/secret-marker|in-memory|https:|planner|CTESTONLY/);
});
test('ready settings require all native stages, one reviewer and identity separation', () => {
  for (const patch of [{POC_REVIEWERS_JSON:'[]'},{POC_REVIEWERS_JSON:'["a","b"]'},{POC_PLAN_APPROVERS_JSON:'["customer"]'},
    {POC_SETUP_JSON:JSON.stringify({...options,protectionsVerified:false})},{POC_SETUP_JSON:JSON.stringify({...options,nativeApprovalsVerified:false})},
    {POC_SETUP_JSON:JSON.stringify({...options,statuses:{planReview:'10033',branchReady:'10099'}})}, {POC_DISPATCH_ACTORS_JSON:'[]'},
    {JIRA_WEBHOOK_URL:env.JIRA_WEBHOOK_URL+'?extra=value'}]) assert.equal(auditSettings(P,mapping,{...env,...patch}).readyForRemoteCheck,false);
});
test('the checker defaults to an honest nonzero result with no external network and a disabled template', () => {
  const run = spawnSync(process.execPath,['scripts/readiness.mjs'],{env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot},encoding:'utf8'});
  assert.equal(run.status,2);
  const result = JSON.parse(run.stdout);
  assert.equal(result.readyForRemoteCheck,false);
  assert.ok(result.blockers.includes('POC_SETUP_JSON'));
  const template = JSON.parse(readFileSync('config/setup.example.json'));
  assert.equal(template.nativeApprovalsVerified,false);
  assert.deepEqual(Object.keys(template.transitions).sort(),Object.keys(mapping.transitions).sort());
  assert.ok(Object.values(template.transitions).every(id=>id===null));
});
test('Jira preflight uses GET only and checks both service request shapes, project mapping, stages and workflow states',async () => {
  let missing = '';
  const p = {...P, jiraMapping:{...mapping,enabled:true,verified:true},nativeApprovalsVerified:true};
  p.jiraMapping = structuredClone(p.jiraMapping);
  p.jiraMapping.transitions.planReview.targetStatusId = '10098';
  p.jiraMapping.transitions.requestDevelopment.fromStatusIds = ['10099'];
  const jira = new Jira(p,'fixture','fixture',async(url,opts)=>{
    assert.equal(opts.method,'GET');
    const path = url.pathname;
    if (path.endsWith('/myself')) return Response.json({accountId:'agent',active:true});
    if (path.endsWith('/statuses')) return Response.json(Object.keys(mapping.requestTypes).map(k=>({
      id:mapping.requestTypes[k].issueTypeId,
      statuses: Object.values({...mapping.statusExamples[k],...(k==='improvement'?options.statuses:{})}).map(id=>({
        id, name:{'10098':p.nativeStages.plan,'10029':p.nativeStages.development,'10026':p.nativeStages.release,'10099':'브랜치 준비'}[id]??'상태',
        statusCategory:{key:['10007','10022'].includes(id)?'done':'indeterminate'}
      })).filter(s=>s.id!==missing)
    })));
    if (path.endsWith('/servicedesk/1')) return Response.json({projectKey:'POC',id:'1'});
    const kind = path.includes('10014')?'improvement':'release';
    if (path.endsWith('/field')) return Response.json({requestTypeFields:
      Object.values(mapping.scopeFields[kind]).filter(id=>id!==missing).map(fieldId=>({fieldId}))});
    if (path.includes('/requesttype/')) return Response.json({...mapping.requestTypes[kind],id:mapping.requestTypes[kind].requestTypeId,serviceDeskId:'1'});
    throw Error('Unexpected route');
  });
  const result = await probeJira(jira,p);
  assert.equal(result.forms,2);
  assert.doesNotMatch(JSON.stringify(result),/agent/);
  for (missing of ['10099','10098','10029','10007','customfield_10054','customfield_10065']) await assert.rejects(probeJira(jira,p),/JSM_|JIRA_/);
});

test('manual preflight reaches the read-only Jira probe and never issues a live dispatch, comment, PR or notification',async()=>{
  const { Controller } = await import('../lib/controller.mjs');
  const { Fake } = await import('./fixture.mjs');
  const io = new Fake(), p = {...P,dispatchActors:['operator']};
  let probes = 0;
  io.probeJira = async()=>{ probes++; };
  const c = new Controller(io,p);
  const event = {repository:{full_name:P.repository,private:false},sender:{login:'operator'},inputs:{action:'preflight'}};
  await c.handle('workflow_dispatch',event);
  assert.equal(probes,1);
  assert.equal(io.merges+io.publishes+io.sent.length+io.reports.size+io.records.size,0);
  await assert.rejects(c.handle('repository_dispatch',{...event, action:'poc-command',client_payload:{
    action:'preflight',project:'POC',synthetic:true,repository:P.repository}}),/MANUAL/);
  assert.equal(probes,1);
  assert.match(readFileSync('.github/workflows/control.yml','utf8'),/options: \[preflight,/);
});

test('the optional signed channel must be configured completely and only in verified private mode',()=>{
  const privateEnv={...env,POC_PRIVATE_CODE:'true',POC_SETUP_JSON:JSON.stringify({...options,
    privateCode:true,customerHasNoGithubAccount:true,customerPortalOnlyVerified:true})};
  const configured={...privateEnv,POC_APPROVAL_ORIGIN:'https://example.invalid',POC_APPROVAL_KEY:'b'.repeat(64)};
  assert.equal(auditSettings(P,mapping,configured).readyForRemoteCheck,true);
  for(const change of [{POC_APPROVAL_ORIGIN:''},{POC_APPROVAL_KEY:''},{POC_APPROVAL_ORIGIN:'http://example.invalid'},
    {POC_APPROVAL_KEY:'bad'},{POC_PRIVATE_CODE:'false'},{POC_STATE_SIGNING_KEY:configured.POC_APPROVAL_KEY}]) {
    const result=auditSettings(P,mapping,{...configured,...change});
    assert.equal(result.readyForRemoteCheck,false);
    assert.ok(!JSON.stringify(result).includes(configured.POC_APPROVAL_KEY));
  }
});
