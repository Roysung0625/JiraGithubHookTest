import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createJiraSource } from '../../miniapp/jira-source.mjs';
import { ApprovalHub,openLedger } from '../../miniapp/engine.mjs';
import { startServer } from '../../miniapp/server.mjs';
import { syntheticChannels } from './cards.mjs';
import { plain } from '../../lib/report.mjs';

// Only actual HTTP traffic here is to the temporary loopback listener. All
// external providers (including customer OAuth) terminate in JS test doubles.
export async function approvalLoopback(policy,env,jira,time) {
  const wire=syntheticChannels(Date.now);
  const customer=policy.customerApprovers[0];
  const cloudId='11111111-2222-4333-8444-555555555555';
  const grant='offline-customer-consent';
  const decisions=[];
  let jiraDecisions=0,ignoredSecondResponses=0,localCalls=0;
  function receive(url,method,body) {
    const result=jira.request(url,method,body);
    if (method==='POST' && url.pathname.endsWith('/transitions')) {
      const issue=jira.issues.get(url.pathname.split('/').at(-2));
      const phase={'10029':'development','10026':'release'}[issue.fields.status.id];
      if (phase) issue.approvals.push({id:String(++jira.id),name:policy.nativeStages[phase],finalDecision:'pending',
        createdDate:{epochMillis:time()},approvers:[{approver:{accountId:customer},approverDecision:'pending'}]});
    }
    return result;
  }
  const fetcher=async(url,options)=>{
    if (url.origin===policy.jiraOrigin) {
      assert.equal(options.method,'GET');
      assert.match(options.headers.Authorization,/^Basic /);
      return receive(url,'GET');
    }
    assert.equal(url.origin,'https://api.atlassian.com');
    assert.equal(options.headers.Authorization,'Bearer '+grant);
    if (url.pathname==='/me')return Response.json({account_id:customer});
    if (url.pathname==='/oauth/token/accessible-resources')return Response.json([{id:cloudId,url:policy.jiraOrigin}]);
    const parts=url.pathname.split('/');
    const request=parts.at(-3);
    const issue=jira.issues.get(request);
    const entry=issue.approvals.at(-1);
    assert.equal(url.pathname,`/ex/jira/${cloudId}/rest/servicedeskapi/request/${request}/approval/${entry.id}`);
    assert.equal(entry.finalDecision,'pending');
    if (options.method==='POST') {
      const {decision}=JSON.parse(options.body);
      assert.ok(['approve','decline'].includes(decision));
      const result=decision+'d';
      const release=entry.name===policy.nativeStages.release;
      assert.equal(issue.fields.status.id,release?'10026':'10029');
      entry.completedDate={epochMillis:time()};
      entry.approvers[0].approverDecision=entry.finalDecision=result;
      issue.fields.status.id=decision==='approve'?(release?'10023':'10031'):(release?'10022':'10034');
      jiraDecisions++;
    }
    return Response.json({...entry,canAnswerApproval:entry.finalDecision==='pending'});
  };
  const directory=mkdtempSync(join(tmpdir(),'poc-signed-cards-'));
  const store=openLedger(directory,randomBytes(32).toString('hex'));
  const source=createJiraSource({policy,cloudId,email:env.JIRA_EMAIL,token:env.JIRA_API_TOKEN,customerToken:()=>grant},{fetcher});
  const hub=new ApprovalHub({store,source,users:wire.users,channels:wire.channels});
  const server=await startServer({hub,key:env.POC_APPROVAL_KEY});
  async function post(path,options) {
    assert.ok(['/slack/actions','/api/messages','/approvals/start'].includes(path));
    localCalls++;
    // Synchronous Git commands may outlive an idle keep-alive timeout between
    // requests. Use a separate loopback connection for each simulated provider.
    const res=await fetch(server.origin+path,{...options,method:'POST',headers:{...options.headers,connection:'close'},
      redirect:'error',signal:AbortSignal.timeout(20000)});
    return res;
  }
  async function decide(key,phase,decision,provider) {
    const issue=jira.issues.get(key);
    const current=issue.approvals.at(-1);
    assert.equal(current.name,policy.nativeStages[phase]);
    assert.equal(current.finalDecision,'pending');
    const before=jiraDecisions;
    const opposite=provider==='teams'?'slack':'teams';
    const second=wire.callback(opposite,decision==='approve'?'decline':'approve');
    const cards=wire.history.filter(h=>!h.edit);
    assert.equal(cards.length,2*(decisions.length+1));
    const reply=await post(...wire.callback(provider,decision));
    assert.equal(reply.status,200);
    await reply.text();
    await hub.drain();
    assert.equal(current.finalDecision,decision+'d');
    const replay=await post(...second);
    assert.equal(replay.status,200);
    await replay.text();
    await hub.drain();
    assert.equal(jiraDecisions,before+1);
    ignoredSecondResponses++;
    decisions.push({phase,provider,decision});
  }
  function proof(){
    const hidden=/POC-\d|github|\.mjs|\/pull\/|commit|승인 SHA|[a-f0-9]{40}|내부 개발|담당자 수동|https:|PR #/i;
    const exposed=wire.history.filter(row=>hidden.test(JSON.stringify(row.card)));
    const portalRemoteLinks=[...jira.issues.values()].reduce((n,i)=>n+(i.links?.size??0),0);
    const portal=[...jira.issues.values()].filter(i=>i.fields.customfield_10065)
      .flatMap(i=>[61,62,63,64,65].map(n=>i.fields['customfield_100'+n])).map(v=>typeof v==='string'?v:plain(v));
    assert.equal(portal.length,5);
    const privateFieldsExposed=exposed.length+portal.filter(v=>hidden.test(v)).length;
    assert.equal(privateFieldsExposed,0);
    assert.equal(portalRemoteLinks,0);
    for (const name of ['teams','slack']) {
      const sent=wire.history.filter(m=>m.provider===name&&!m.edit);
      const edits=wire.history.filter(m=>m.provider===name&&m.edit);
      assert.equal(sent.length,6);assert.equal(edits.length,6);
      for(const card of sent) assert.equal(edits.filter(m=>m.id===card.id).length,1);
    }
    return {decisions,jiraDecisions,ignoredSecondResponses,localCalls,privateFieldsExposed,portalRemoteLinks,
      sent:wire.history.filter(m=>!m.edit).length,edited:wire.history.filter(m=>m.edit).length,
      health:hub.health(),actualInstallation:'NOT_RUN'};
  }
  async function close(){
    await server.stop();
    store.close();
    rmSync(directory,{recursive:true,force:true});
  }
  return {decide,receive,proof,close,post};
}
