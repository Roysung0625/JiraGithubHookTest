import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { automationTemplate, sampleTarget } from '../lib/automation.mjs';
import { reconcileManual } from '../lib/manual-rules.mjs';

const target={...sampleTarget,repository:'trial/JiraGithubHookTest',actor:'actual-runner',manualInitiator:'planner',
  jiraOrigin:'https://trial'+'.atlassian.net',cloudId:'00000000-0000-0000-0000-000000000001'};
const ids=[3,9].map(n=>'00000000-0000-0000-0000-00000000000'+n);
const options={target,email:'owner',token:'not-a-real-token'};
function fixture(){
  const rules=automationTemplate(target).rules.filter(r=>r.trigger.type==='jira.manual.trigger.issue').map((r,i)=>{
    const {id,ruleScope,projects,billingType,tags,actor,...rest}=r;
    rest.components.splice(1,1);
    return {...rest,actor:{actor:actor.value,type:actor.type},uuid:ids[i],updated:1,created:0,ruleScopeARIs:ruleScope.resources};
  });
  const requests=[],writes=[];
  const send=async(url,o)=>{
    assert.equal(url.origin,'https://api.atlassian.com');
    assert.equal(o.redirect,'error');
    assert.ok(o.headers.Authorization.startsWith('Basic '));
    assert.ok(url.pathname.startsWith('/automation/public/jira/'+target.cloudId+'/rest/v1/rule/'));
    requests.push([o.method,url.pathname.split('/').at(-1)]);
    const id=requests.at(-1)[1];
    if(id==='summary'){
      const query=JSON.parse(o.body);
      assert.equal(query.scope,rules[0].ruleScopeARIs[0]);
      assert.equal(o.method,'POST');
      const i=query.cursor?1:0;
      const {uuid,name,state,ruleScopeARIs}=rules[i];
      return Response.json({data:[{uuid,name,state,ruleScopeARIs}],links:i?{}:{next:'?cursor=second'}});
    }
    const row=rules.find(r=>r.uuid===id);
    if(o.method==='GET') return Response.json({rule:row,connections:[]});
    assert.equal(o.method,'PUT');
    const body=JSON.parse(o.body);writes.push(body);
    assert.equal(body.rule.state,'DISABLED');
    for(const field of ['updated','created','uuid']) assert.ok(!(field in body.rule));
    assert.equal(body.rule.components[1].id,undefined);
    row.components=body.rule.components;
    row.components[1].id='301';
    row.updated++;
    return Response.json({ruleUuid:row.uuid});
  };
  return {rules,requests,writes,send};
}
test('project-only summary pagination and default preview leave disabled Jira rules unchanged',async()=>{
  const f=fixture();
  const result=await reconcileManual(options,f.send);
  assert.deepEqual(result.rules,[{number:'03',result:'CHANGE_NEEDED'},{number:'09',result:'CHANGE_NEEDED'}]);
  assert.equal(f.writes.length,0);
  assert.equal(f.requests.length,4);
  assert.doesNotMatch(JSON.stringify(result),/actual-runner|planner|not-a-real|000000/);
});
test('only the missing manual condition is added in place, read back and safely rerunnable',async()=>{
  const f=fixture();
  const stored=f.rules.map(r=>structuredClone(r.components));
  const result=await reconcileManual({...options,apply:true},f.send);
  assert.deepEqual(result.rules.map(x=>x.result),['UPDATED_DISABLED','UPDATED_DISABLED']);
  assert.equal(f.writes.length,2);
  for(const [i,rule] of f.rules.entries()){
    const components=structuredClone(rule.components);
    const [added]=components.splice(1,1);
    assert.deepEqual(added.value,{first:'{{initiator.accountId}}',operator:'EQUALS',second:'planner'});
    assert.deepEqual(components,stored[i]);
  }
  const again=await reconcileManual({...options,apply:true},f.send);
  assert.deepEqual(again.rules.map(x=>x.result),['ALREADY_GUARDED','ALREADY_GUARDED']);
  assert.equal(f.writes.length,2);
});
test('unexpected second rule or hidden header blocks both updates',async()=>{
  for(const edit of [
    r=>r.state='ENABLED',r=>r.ruleScopeARIs.push('other'),r=>r.actor.actor='wrong',
    r=>r.components[2].value.headers[1].value='redacted',r=>r.components[2].value.url+='-other',
    r=>r.components[1].value+=' OR 1',r=>r.components[1].children.push({}),r=>r.components.push({}),
    r=>r.components[2].value.customBody='{}',r=>r.trigger.value.groups.push('external'),
    r=>r.components[2].value.headers[1].headerSecure=false, r=>r.uuid=ids[0]
  ]){
    const f=fixture();edit(f.rules[1]);
    await assert.rejects(reconcileManual({...options,apply:true},f.send),/MANUAL_/);
    assert.equal(f.writes.length,0);
  }
});
test('rechecks before writes and rejects changed or incomplete remote evidence',async()=>{
  for(const after of [false,true]){
    const f=fixture();let gets=0;
    const send=async(url,o)=>{
      if (o.method==='GET' && ++gets===3 && !after) f.rules[0].updated++;
      const res=await f.send(url,o);
      if(after && o.method==='PUT') f.rules[0].components.splice(1,1);
      return res;
    };
    await assert.rejects(reconcileManual({...options,apply:true},send),/MANUAL_/);
    assert.equal(f.writes.length,after?1:0);
  }
});
test('explicit planner can differ from rule actor and must be a safe identifier',()=>{
  const rules=automationTemplate(target).rules.filter(r=>r.trigger.type==='jira.manual.trigger.issue');
  assert.ok(rules.every(r=>r.components[1].value.second==='planner'&&r.actor.value==='actual-runner'));
  assert.throws(()=>automationTemplate({...target,manualInitiator:'{{unsafe}}'}));
});
test('manual maintenance CLI requires explicit configuration and will not run under Actions',()=>{
  for(const args of [[],['--apply-disabled'],['--enable']]){
    const run=spawnSync(process.execPath,['scripts/guard-manual.mjs',...args],{encoding:'utf8',
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,GITHUB_ACTIONS:'true',JIRA_API_TOKEN:'test-secret'}});
    assert.notEqual(run.status,0);
    assert.match(run.stderr,/MANUAL_/);
    assert.doesNotMatch(run.stderr,/test-secret/);
  }
});
