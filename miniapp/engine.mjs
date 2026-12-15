import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { digest, requireThat } from '../lib/policy.mjs';
import { maxLife, validateStart } from '../lib/approval-channel.mjs';

const platforms=['slack','teams'];
const idOf=({issueKey,phase,approvalId})=>digest({issueKey,phase,approvalId});
const final=value=>['approved','declined','expired','stale'].includes(value);
const mac=(key,value)=>createHmac('sha256',key).update(value).digest();
const protectedId=(key,channel,ref)=>mac(key,'button-v1.'+channel+'.'+ref).toString('base64url');

// Single writer, local disk, one installation. The lock is intentionally not
// reclaimed by guessing process liveness after a crash. Review it before restart.
export function openLedger(directory, secret) {
  requireThat(typeof secret==='string' && /^[0-9a-f]{64}$/.test(secret),'LEDGER_KEY_REQUIRED');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const lock=join(directory,'writer.lock');
  const file=join(directory,'ledger.json');
  const key=Buffer.from(secret,'hex');
  let rows=[],closed=false,failed=false;
  const fd=openSync(lock,'wx',0o600);
  const close=()=>{
    if (!closed) {
      closed=true;
      closeSync(fd);
      unlinkSync(lock);
    }
  };
  try {
    writeFileSync(fd,String(process.pid));
    if (existsSync(file)) {
      const envelope=JSON.parse(readFileSync(file,'utf8'));
      requireThat(envelope.version===1 && Array.isArray(envelope.rows) && /^[0-9a-f]{64}$/.test(envelope.seal) &&
        timingSafeEqual(mac(key,'ledger-v1.'+JSON.stringify(envelope.rows)),Buffer.from(envelope.seal,'hex')),
        'LEDGER_INTEGRITY_INVALID');
      rows=envelope.rows;
    }
  } catch (err) {close();throw err;}
  function flush(){
    requireThat(!failed && !closed,'LEDGER_CLOSED');
    const temp=join(directory,'.writing-'+randomBytes(12).toString('hex'));
    const seal=mac(key,'ledger-v1.'+JSON.stringify(rows)).toString('hex');
    try {
      const handle=openSync(temp,'wx',0o600);
      try {
        writeFileSync(handle,JSON.stringify({version:1,rows,seal}));
        fsyncSync(handle);
      } finally {closeSync(handle);}
      renameSync(temp,file);
      if (process.platform!=='win32') {
        const dir=openSync(directory,'r');
        try {fsyncSync(dir);} finally {closeSync(dir);}
      }
    } catch (err) {failed=true;throw err;}
  }
  return {rows,close,flush,button:(platform,row)=>protectedId(key,platform,row.nonce),
    ready:()=>!closed && !failed};
}

export class ApprovalHub {
  constructor({store,source,channels,users,now=Date.now}) {
    Object.assign(this,{store,source,channels,users,now});
    this.opening=new Map();
    this.running=new Map();
    this.pending=new Set();
    this.failed=false;
  }
  view(row,name) {
    const {title,summary,impact,schedule}=row.overview;
    const status=row.status;
    return {phase:row.request.phase,title,summary,impact,schedule,status,
      expiresAt:new Date(row.expires).toISOString(),
      ...(status==='pending'?{token:this.store.button(name,row)}:{})};
  }
  async start(request) {
    validateStart(request);
    const id=idOf(request);
    const audience=digest(this.users);
    const prior=this.opening.get(id);
    if (prior) {
      requireThat(prior.audience===audience && digest(prior.request)===digest(request),'APP_START_CONFLICT');
      return prior.job;
    }
    const job=this.open(request,id,audience);
    this.opening.set(id,{request,job,audience});
    try {return await job;} finally {this.opening.delete(id);}
  }
  async open(request,id,audience) {
    requireThat(this.store.ready() && !this.failed,'LEDGER_CLOSED');
    let row=this.store.rows.find(r=>r.id===id);
    if (row) {
      requireThat(row.audience===audience && digest(row.request)===digest(request),'APP_START_CONFLICT');
    } else {
      const boundAt=Date.parse(request.boundAt);
      const expires=boundAt+maxLife;
      requireThat(boundAt<=this.now()+30_000 && expires>this.now(),'APP_START_EXPIRED');
      const current=await this.source.inspect(request);
      requireThat(current.status==='pending' && expires>this.now(),'APP_APPROVAL_CLOSED');
      requireThat(audience===digest(this.users),'APP_START_CONFLICT');
      const {title,summary,impact,schedule}=current.overview;
      const overview={title,summary,impact,schedule};
      requireThat(Object.values(overview).every(v=>typeof v==='string' && v.trim()),'APP_OVERVIEW_REQUIRED');
      row={id,request,expires,overview,status:'pending',nonce:randomBytes(32).toString('hex'),
        audience,delivery:{}};
      this.store.rows.push(row);
      // Reserve both sends before network I/O. No automatic re-send on uncertain delivery.
      this.store.flush();
      await Promise.all(platforms.map(async name=>{
        let receipt;
        try {receipt=await this.channels[name].send(this.view(row,name));}
        catch {row.delivery[name]={unknown:true};this.store.flush();return;}
        const {conversationId,messageId}=receipt;
        row.delivery[name]={receipt:{conversationId,messageId},shown:'pending'};
        this.store.flush();
        if (row.status!=='pending') await this.refresh(row,name);
      }));
    }
    requireThat(audience===digest(this.users),'APP_START_CONFLICT');
    const sent=platforms.filter(n=>row.delivery[n]?.receipt).length;
    requireThat(sent>0,'APP_DELIVERY_UNCONFIRMED');
    return {sent};
  }

  // No awaits between matching a callback and flushing the first decision.
  // A transport acknowledgement is not a Jira approval.
  accept(name,action) {
    requireThat(this.store.ready() && !this.failed && platforms.includes(name) && action?.userId===this.users[name] &&
      ['approve','decline'].includes(action.decision) && /^[A-Za-z\d_-]{43}$/.test(action.token),'APP_ACTION_INVALID');
    const row=this.store.rows.find(item=>this.store.button(name,item)===action.token);
    const receipt=row?.delivery[name]?.receipt;
    requireThat(receipt && row.audience===digest(this.users) && receipt.conversationId===action.conversationId &&
      (receipt.messageId===action.messageId || (name==='teams' && action.messageId===null)), 'APP_RECEIPT_MISMATCH');
    if (row.status!=='pending') return row.status;
    row.status=this.now()>=row.expires?'expired':'processing';
    if (row.status==='processing') {
      row.intent={decision:action.decision,platform:name,at:this.now(),attempted:false};
    }
    this.store.flush();
    const job=new Promise(resolve=>setImmediate(resolve)).then(()=>this.check(row))
      .catch(()=>{this.failed=true;}).finally(()=>this.pending.delete(job));
    this.pending.add(job);
    return row.status;
  }
  async drain() {
    while (this.pending.size || this.running.size || this.opening.size) {
      await Promise.all([...this.pending,...this.running.values(),...[...this.opening.values()].map(x=>x.job.catch(()=>{}))]);
    }
  }
  async refresh(row,name) {
    const delivery=row.delivery[name];
    if (!delivery?.receipt || delivery.shown===row.status || row.audience!==digest(this.users)) return;
    const view=this.view(row,name);
    try {await this.channels[name].update(view,delivery.receipt);}
    catch {return;} // idempotent message edit can be retried after the next read
    delivery.shown=view.status;
    this.store.flush();
  }
  check(row) {
    if (this.running.has(row.id)) return this.running.get(row.id);
    const job=this.step(row).finally(()=>this.running.delete(row.id));
    this.running.set(row.id,job);
    return job;
  }
  async step(row) {
    const prior=row.status;
    let outcome=prior;
    if (!final(prior)) {
      if (row.audience!==digest(this.users)) outcome='stale';
      else if (this.now()>=row.expires && !row.intent?.attempted) outcome='expired';
      else {
        try {
          const current=await this.source.inspect(row.request);
          // A click may have arrived while the periodic check was reading Jira.
          if (prior==='pending' && row.status!==prior) return this.step(row);
          if (final(current.status)) outcome=current.status;
          else if (current.status!=='pending') outcome='review';
          else if (this.now()>=row.expires) outcome=row.intent?.attempted?'review':'expired';
          else if (prior==='processing') {
            if (!row.intent.attempted) {
              row.intent.attempted=true;
              this.store.flush();
              try {await this.source.answer(row.request,row.intent.decision);} catch { /* read back below */ }
            }
            const actual=await this.source.inspect(row.request);
            outcome=final(actual.status)?actual.status:'review';
          }
        } catch (err) {
          if (prior==='pending' && row.status!==prior) return this.step(row);
          if (err.code && /^(?:APP_.*(?:CHANGED|MISMATCH|REQUIRED)|OVERVIEW_|SUPERSEDED_|STATE_SIGNATURE|APPROVER_FIELD|STALE_|RELEASE_FORM_|APPROVAL_EXPIRED)/.test(err.code)) {
            outcome='stale';
          } else if (prior==='processing') outcome='review';
        }
      }
    }
    if (outcome!==row.status) {
      row.status=outcome;
      row.checkedAt=this.now();
      this.store.flush();
    }
    if (row.status!=='pending') await Promise.all(platforms.map(n=>this.refresh(row,n)));
  }
  async reconcile() {
    requireThat(this.store.ready() && !this.failed,'LEDGER_CLOSED');
    for (const row of this.store.rows) await this.check(row);
  }
  health() {
    return {ready:this.store.ready() && !this.failed,
      pending:this.store.rows.filter(r=>r.status==='pending').length,
      review:this.store.rows.filter(r=>r.status==='review').length,
      deliveryWarnings:this.store.rows.filter(r=>platforms.some(n=>
        !r.delivery[n]?.receipt || r.delivery[n].shown!==r.status)).length};
  }
}
