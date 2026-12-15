import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { customerOverview, portalRelease } from '../lib/customer-overview.mjs';

const check=(...args)=>spawnSync(process.execPath,['miniapp/check-plan.mjs',...args],{encoding:'utf8'});
const example=phase=>'config/approval-'+phase+'.example.txt';

for(const phase of ['development','release']){
  test(phase+' example passes the local pre-publication check and the real customer projection',()=>{
    const path=example(phase);
    const text=readFileSync(path,'utf8').trimEnd();
    const run=check(phase,path);
    assert.equal(run.status,0,run.stderr);
    assert.deepEqual(JSON.parse(run.stdout),{phase,format:'PASS',published:false});
    const candidate={selected:['POC-1','POC-3']};
    const ticket=phase==='development'?{scope:{form:{kind:'improvement'}},customerPlan:{text,author:'planner'}}:
      {scope:{form:{kind:'release',values:{...portalRelease(candidate),recoveryPlan:text}}}};
    const projection=customerOverview(ticket,phase,{planApprovers:['planner']},candidate);
    assert.match(projection.title,/접수 번호/);
    assert.equal(check(phase==='development'?'release':'development',path).status,1);
  });
}
test('local plan validator handles Windows text and never logs confidential input, file names or paths',t=>{
  const dir=mkdtempSync(join(tmpdir(),'private-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'do-not-echo.txt');
  const text=readFileSync(example('development'),'utf8').trimEnd().replace(/\r?\n/g,'\r\n');
  writeFileSync(path,'\uFEFF'+text+'\r\n');
  assert.equal(check('development',path).status,0);
  for(const value of [text+' https://example.invalid/pull/1',text+'\r\n\r\n',text+'d'.repeat(8200)]){
    writeFileSync(path,value);
    const run=check('development',path);
    assert.equal(run.status,1);
    assert.doesNotMatch(run.stdout+run.stderr,/private-check-|do-not-echo|example.invalid|접수 번호/);
    assert.match(run.stderr,/OVERVIEW_/);
  }
  for(const args of [[],['plan',path],['development',path+'-missing'],['development',dir]]){
    const run=check(...args);
    assert.equal(run.status,1);
    assert.doesNotMatch(run.stdout+run.stderr,/private-check-|do-not-echo/);
  }
});
