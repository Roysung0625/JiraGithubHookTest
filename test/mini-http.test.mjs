import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../lib/policy.mjs';
import { signStart } from '../lib/approval-channel.mjs';
import { startServer } from '../miniapp/server.mjs';
import { ApprovalHub, openLedger } from '../miniapp/engine.mjs';
import { syntheticChannels } from './scenario/cards.mjs';

const overview={title:'접수 확인 안내',summary:'요청 번호가 한 번만 표시됩니다.',impact:'접수 완료 문구가 바뀝니다.',schedule:'승인한 다음 날에 착수합니다.'};
async function lab(t) {
  const folder=mkdtempSync(join(tmpdir(),'approval-http-'));
  const store=openLedger(folder,randomBytes(32).toString('hex'));
  const key=randomBytes(32).toString('hex');
  const wire=syntheticChannels(Date.now);
  const request={issueKey:'POC-19',phase:'development',approvalId:'4',boundAt:new Date().toISOString(),fingerprint:digest('simulation')};
  const posts=[];
  let status='pending';
  const source={inspect:async()=>({status,overview}),async answer(req,decision){
    assert.deepEqual(req,request);
    posts.push(decision);
    await wire.allow;
    status=decision+'d';
  }};
  const hub=new ApprovalHub({store,source,channels:wire.channels,users:wire.users});
  const server=await startServer({hub,key,port:0});
  t.after(async()=>{wire.release?.();await server.stop();store.close();rmSync(folder,{recursive:true,force:true});});
  const send=async(path,signed)=>fetch(server.origin+path,{method:'POST',...signed});
  const start=async()=>{const result=await send('/approvals/start',signStart(request,key,Date.now()));assert.equal(result.status,202);return result;};
  return {wire,hub,server,request,key,send,start,posts};
}
for(const [provider,decision] of [['teams','approve'],['slack','decline']]) {
  test(provider+' signed button returns early, opposite button cannot override, and receipts lose their buttons',async t=>{
    const {wire,hub,server,send,start,posts}=await lab(t);
    await start();await start();
    assert.equal(wire.history.length,2);
    wire.allow=new Promise(resolve=>{wire.release=resolve;});
    const [path,init]=wire.callback(provider,decision);
    const before=Date.now();
    const res=await send(path,{...init,signal:AbortSignal.timeout(2950)});
    assert.ok(Date.now()-before<3000);
    assert.equal(res.status,200);
    if(provider==='teams')assert.equal((await res.json()).statusCode,200);
    else assert.equal(await res.text(),'');
    const [otherPath,other]=wire.callback(provider==='teams'?'slack':'teams',decision==='approve'?'decline':'approve');
    assert.equal((await send(otherPath,other)).status,200);
    wire.release();
    await hub.drain();
    assert.deepEqual(posts,[decision]);
    assert.equal(wire.history.length,4);
    const done=wire.history.slice(-2);
    for(const entry of done) {
      const body=JSON.stringify(entry.card);
      assert.match(body, decision==='approve'?/승인되었습니다/:/반려되었습니다/);
      assert.doesNotMatch(body,/승인하시겠습니까|Action.Execute|poc_approve|poc_decline|token/);
    }
    const reply=await send(path,init);
    assert.equal(reply.status,200);
    assert.deepEqual(posts,[decision]);
    const health=await (await fetch(server.origin+'/healthz')).json();
    assert.deepEqual(health,{ready:true});
    assert.doesNotMatch(JSON.stringify(wire.history),/POC-19|fingerprint|github|atlassian|\.mjs|SAMPLE_PRIVATE/);
  });
}
test('invalid signed inputs receive fixed errors without disclosing content or creating decisions',async t=>{
  const {wire,hub,server,key,request,send,start,posts}=await lab(t);
  const first=signStart(request,key,Date.now());
  const bad=await send('/approvals/start',{...first,body:first.body+'SAMPLE_PRIVATE'});
  assert.equal(bad.status,403);
  assert.doesNotMatch(await bad.text(),/SAMPLE_PRIVATE|POC-19|APP_|fingerprint/);
  assert.equal(wire.history.length,0);
  for(const path of ['/slack/actions','/api/messages','/approvals/start']){
    assert.equal((await send(path,{body:'x'.repeat(140000)})).status,413);
    assert.equal((await send(path,{body:'{}'})).status,415);
    assert.equal((await fetch(server.origin+path)).status,405);
    assert.equal((await send(path+'?token=secret',{})).status,404);
  }
  assert.equal((await fetch(server.origin+'/admin')).status,404);
  await start();
  for(const provider of ['slack','teams']){
    const [path,init]=wire.callback(provider,'approve');
    const headers={...init.headers};
    headers[provider==='slack'?'x-slack-signature':'authorization']='bad';
    assert.equal((await send(path,{body:init.body,headers})).status,403);
  }
  await hub.drain();
  assert.equal(posts.length,0);
});
