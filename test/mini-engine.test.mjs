import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../lib/policy.mjs';
import { ApprovalHub, openLedger } from '../miniapp/engine.mjs';
import { maxLife } from '../lib/approval-channel.mjs';

function lab(t) {
  const folder=mkdtempSync(join(tmpdir(),'approval-test-'));
  const seal=randomBytes(32).toString('hex');
  const request={issueKey:'POC-20',approvalId:'51',phase:'development',boundAt:new Date().toISOString(),fingerprint:digest('synthetic')};
  const overview={title:'배송 안내',summary:'배송 단계를 표시합니다.',impact:'주문 내역에 적용합니다.',schedule:'다음 주에 진행합니다.'};
  const users={slack:'synthetic-slack',teams:'synthetic-teams'};
  const sent={},updates=[],answers=[],broken={};
  const remote={status:'pending',time:Date.parse(request.boundAt)};
  const now=()=>remote.time;
  const source={
    inspect:async req=>{
      if(broken.read)throw new Error('timeout');
      if(broken.changed)throw Object.assign(new Error(),{code:'APP_EVIDENCE_CHANGED'});
      assert.deepEqual(req,request);
      return {status:remote.status,overview:{...overview,secret:'DO_NOT_COPY',url:'https://example.invalid/pull/3'}};
    },
    async answer(req,decision) {
      assert.deepEqual(req,request); answers.push(decision);
      if(!broken.ambiguous) remote.status=decision+'d';
      if(broken.ambiguous || broken.lost)throw new Error('response lost');
    }
  };
  function channel(name) {
    return {
      async send(view) {
        assert.ok(!sent[name]);
        sent[name]=view;
        if(broken[name])throw Error('sent but unknown');
        return {messageId:'first-'+name,conversationId:name+'-dm'};
      },
      async update(view,receipt) {
        assert.equal(receipt.messageId,'first-'+name);
        assert.equal(receipt.conversationId,name+'-dm');
        if(broken.update===name)throw Error('retry later');
        updates.push({view,name});
      }
    };
  }
  let store;
  const reopen=()=>{
    store?.close();
    store=openLedger(folder,seal);
    return new ApprovalHub({store,source,channels:{slack:channel('slack'),teams:channel('teams')},users,now});
  };
  const hub=reopen();
  t.after(()=>{store.close();rmSync(folder,{recursive:true,force:true});});
  const action=(name,decision='approve')=>({token:sent[name].token,userId:users[name],decision,messageId:'first-'+name,conversationId:name+'-dm'});
  return {hub,reopen,folder,seal,request,sent,updates,answers,users,broken,remote,action,store};
}

test('a simultaneous yes and no, duplicates, and replay after restart cause one Jira POST at most',async t=>{
  const {hub,reopen,request,sent,updates,answers,action,folder}=lab(t);
  await Promise.all([hub.start(request),hub.start(request)]);
  assert.deepEqual(Object.keys(sent).sort(),['slack','teams']);
  assert.notEqual(sent.slack.token,sent.teams.token);
  for (const v of Object.values(sent)) {
    assert.match(v.token,/^[A-Za-z0-9_-]{43}$/);
    assert.doesNotMatch(JSON.stringify(v),/POC-|DO_NOT_COPY|https|pull|fingerprint|secret/);
    assert.ok(!readFileSync(join(folder,'ledger.json'),'utf8').includes(v.token));
  }
  assert.equal(hub.accept('slack',action('slack')),'processing');
  assert.equal(hub.accept('teams',action('teams','decline')),'processing');
  assert.equal(answers.length,0,'Jira is deferred until after acknowledgement');
  await hub.drain();
  assert.deepEqual(answers,['approve']);
  assert.equal(updates.length,2);
  for(const {view} of updates) {
    assert.equal(view.status,'approved');
    assert.equal(view.token,undefined);
  }
  const next=reopen();
  await next.start(request);
  assert.equal(next.accept('teams',action('teams','decline')),'approved');
  await next.drain();
  assert.equal(answers.length,1);
  assert.equal(updates.length,2);
});

test('a changed recipient cannot reuse an earlier delivery and portal declines stay final',async t=>{
  const {hub,request,users,remote,answers}=lab(t);
  await hub.start(request);
  users.teams='different';
  await assert.rejects(hub.start(request),/APP_START_CONFLICT/);
  users.teams='synthetic-teams';
  remote.status='declined';
  await hub.reconcile();
  assert.equal(hub.health().pending,0);
  assert.equal(answers.length,0);
});

test('the app refuses a delayed first approval if the recipient changes between reading Jira and delivery',async t=>{
  const {hub,request,users,sent,answers}=lab(t);
  const inspect=hub.source.inspect;
  hub.source.inspect=async input=>{
    const view=await inspect(input);
    users.teams='new-recipient';
    return view;
  };
  await assert.rejects(hub.start(request),/APP_START_CONFLICT/);
  assert.deepEqual(sent,{});
  assert.equal(answers.length,0);
});
test('Teams no with a missing optional reply ID declines the same request and closes Slack',async t=>{
  const {hub,request,updates,answers,action}=lab(t);
  await hub.start(request);
  hub.accept('teams',{...action('teams','decline'),messageId:null});
  await hub.drain();
  assert.deepEqual(answers,['decline']);
  assert.equal(hub.accept('slack',action('slack')),'declined');
  assert.deepEqual(updates.map(u=>u.view.status),['declined','declined']);
});
test('other posters, cross-channel reuse, unknown buttons, copied DMs and changed evidence cannot claim',async t=>{
  const {hub,request,answers,action,users}=lab(t);
  await hub.start(request);
  for(const diff of [{token:action('teams').token},{messageId:'copy'},{messageId:null},{userId:'other'},
    {conversationId:'another'},{decision:'yes'},{token:'invalid'}]) assert.throws(()=>hub.accept('slack',{...action('slack'),...diff}));
  assert.throws(()=>hub.accept('teams',{...action('teams'),messageId:'copy'}));
  assert.throws(()=>hub.accept('unknown',action('slack')));
  await assert.rejects(hub.start({...request,fingerprint:digest('new')}),/CONFLICT/);
  users.slack='replacement';
  assert.throws(()=>hub.accept('slack',action('slack')));
  await hub.drain(); assert.equal(answers.length,0);
});
for(const problem of ['expired','changed','already-approved','already-declined','lost','ambiguous','read']) {
  test('a '+problem+' decision never posts twice and shows confirmed results only',async t=>{
    const {hub,reopen,request,updates,answers,action,broken,remote}=lab(t);
    await hub.start(request);
    broken[problem]=true;
    if(problem==='expired')remote.time+=maxLife;
    if(problem.startsWith('already'))remote.status=problem.split('-')[1];
    hub.accept('slack',action('slack'));
    await hub.drain();
    const expected={expired:'expired',changed:'stale','already-approved':'approved','already-declined':'declined',
      lost:'approved',ambiguous:'review',read:'review'}[problem];
    assert.equal(updates.length,2);
    assert.ok(updates.every(x=>x.view.status===expected));
    assert.equal(answers.length,['lost','ambiguous'].includes(problem)?1:0);
    const restarted=reopen();
    await restarted.reconcile();
    restarted.accept('teams',action('teams'));
    await restarted.drain();
    assert.equal(answers.length,['lost','ambiguous'].includes(problem)?1:0);
    if(problem==='ambiguous') {
      remote.status='declined';
      await restarted.reconcile();
      assert.equal(updates.at(-1).view.status,'declined');
    }
  });
}
test('lost card receipts never open an unbound decision and a failed edit is repaired without resubmission',async t=>{
  const {hub,reopen,broken,request,answers,updates,action}=lab(t);
  broken.teams=true;
  const opened=await hub.start(request);
  assert.equal(opened.sent,1);
  assert.throws(()=>hub.accept('teams',action('teams')));
  broken.update='slack';
  hub.accept('slack',action('slack'));
  await hub.drain();
  assert.equal(updates.length,0);
  broken.update=null;
  const recovered=reopen();
  await recovered.reconcile();
  await recovered.start(request);
  assert.equal(updates.length,1);
  assert.equal(answers.length,1);
});
test('receipt failure on both platforms requires audit before any resend',async t=>{
  const {hub,broken,request,answers}=lab(t);
  broken.teams=broken.slack=true;
  await assert.rejects(hub.start(request),/DELIVERY/);
  broken.teams=broken.slack=false;
  await assert.rejects(hub.start(request),/DELIVERY/);
  assert.equal(answers.length,0);
});
test('a decision in the Jira portal and expiry are reconciled without incoming clicks',async t=>{
  for (const state of ['approved','declined','expired']) {
    const {hub,request,remote,answers,updates}=lab(t);
    await hub.start(request);
    if(state==='expired') remote.time+=maxLife;
    else remote.status=state;
    await hub.reconcile();
    assert.equal(answers.length,0);
    assert.deepEqual(updates.map(u=>u.view.status),[state,state]);
  }
});
test('an invalid ledger, wrong key and a competing process are refused',async t=>{
  const {hub,store,request,folder,seal}=lab(t);
  assert.throws(()=>openLedger(folder,seal));
  await hub.start(request);
  store.close();
  assert.throws(()=>openLedger(folder,randomBytes(32).toString('hex')),/INTEGRITY/);
  const path=join(folder,'ledger.json');
  writeFileSync(path,readFileSync(path,'utf8').replace('배송','변경'));
  assert.throws(()=>openLedger(folder,seal),/INTEGRITY/);
});
test('a persisted attempt is reconciled, never repeated after process interruption',async t=>{
  for (const attempted of [true,false]) {
    const {hub,reopen,request,store,updates,answers}=lab(t);
    await hub.start(request);
    const row=store.rows[0];
    row.status='processing';
    row.intent={decision:'approve',platform:'teams',at:Date.now(),attempted};
    store.flush();
    const next=reopen();
    await next.reconcile();
    assert.equal(answers.length,attempted?0:1);
    assert.equal(updates[0].view.status,attempted?'review':'approved');
  }
});
test('a click while Jira is being polled is not lost or processed twice',async t=>{
  const {hub,request,action,answers,updates}=lab(t);
  await hub.start(request);
  const read=hub.source.inspect;
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  hub.source.inspect=async req=>{await gate;return read(req);};
  const poll=hub.reconcile();
  hub.accept('teams',action('teams','decline'));
  release();
  await poll;
  await hub.drain();
  assert.deepEqual(answers,['decline']);
  assert.equal(updates.length,2);
});
