import test from 'node:test';
import assert from 'node:assert/strict';
import { probePublic } from '../lib/connectivity.mjs';

const input={repository:'test/JiraGithubHookTest',runId:51,head:'a'.repeat(40)};
const gh={id:input.runId,head_sha:input.head,conclusion:'success'};
const good=async url=>Response.json(url.includes('/repos/')?gh:{ok:true});
test('public probe mirrors the two empty requests and never sends a token, ticket or message',async()=>{
  const calls=[];
  const result=await probePublic(input,async(url,options)=>{
    calls.push([url,options.method]);
    assert.equal(options.redirect,'error');
    assert.equal(options.body,undefined);
    assert.equal(options.credentials,'omit');
    assert.deepEqual(options.headers,{Accept:'application/json'});
    return good(url);
  });
  assert.deepEqual(calls,[
    ['https://api.github.com/repos/test/JiraGithubHookTest/actions/runs/51','GET'],
    ['https://slack.com/api/api.test','POST']
  ]);
  assert.equal(result.mode,'LOCAL_PUBLIC_HTTP');
  assert.equal(result.slack.ok,true);
  assert.equal(result.github.head,input.head);
  assert.equal(result.jiraExecution,'NOT_RUN');
  assert.equal(result.slackMessage,'NOT_RUN');
});
test('probe stops on a different run, SHA, failed result or unsuccessful HTTP response',async()=>{
  for(const response of [{...gh,id:52},{...gh,head_sha:'f'.repeat(40)},{...gh,conclusion:'failure'},503]){
    let calls=0;
    await assert.rejects(probePublic(input,async()=>{calls++;return Response.json(response,{status:response===503?503:200});}),/GITHUB_PROBE_FAILED/);
    assert.equal(calls,1);
  }
});
test('Slack HTTP 200 with false or string ok fails and response text stays private', async()=>{
  for(const ok of [false,'true',null]) {
    await assert.rejects(probePublic(input,async url=>url.includes('/repos/')?good(url):Response.json({ok,error:'private content'})),
      e=>e.message==='SLACK_PROBE_FAILED');
  }
});
test('invalid URL inputs fail before any connection',async()=>{
  for(const overrides of [{repository:'a/../host'},{head:'main'},{runId:0},{runId:'51'}]){
    let count=0;
    await assert.rejects(probePublic({...input,...overrides},async()=>{count++;}),/INVALID/);
    assert.equal(count,0);
  }
});
