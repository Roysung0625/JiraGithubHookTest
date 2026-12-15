// Local reproduction on all source files from an extracted source archive, with synthetic deltas.
// No remote API is configured. Only temporary file:// Git transport is allowed.
import {execFileSync} from 'node:child_process';
import {copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import assert from 'node:assert/strict';
import {GitOps} from '../../lib/git-ops.mjs';
import {GitHubFixture} from './github.mjs';
import {summarizeTap} from '../../scripts/evidence.mjs';

const sourceRoot=fileURLToPath(new URL('../../',import.meta.url));
const fixture={
 A:["export const receipt = id => '접수 완료 ' + id;",
    "const result = api.receipt('DEMO-101'); assert.equal(result, '접수 완료 DEMO-101'); assert.equal(result.split('DEMO-101').length-1,1);"],
 B:["export const priority = value => value.trim().toLowerCase();",
    "assert.equal(api.priority(' HiGh  '),'high'); assert.equal(api.priority('high'),'high');"],
 C:["export function estimate(days) { if (!Number.isInteger(days) || days < 0) throw Error('invalid'); return days + ' 영업일'; }",
    "assert.equal(api.estimate(0),'0 영업일'); assert.equal(api.estimate(2),'2 영업일'); assert.throws(()=>api.estimate(-1)); assert.throws(()=>api.estimate(1.2));"]
};
const letterList=Object.keys(fixture);
export const featureFiles=Object.fromEntries(letterList.map(l=>[l,{
  ['sample/'+l+'.mjs']:fixture[l][0]+'\n',
  ['sample/'+l+'.test.mjs']:[
   "import test from 'node:test';",
   "import assert from 'node:assert/strict';",
   "import * as api from './"+l+".mjs';",
   "test('selected feature "+l+"',()=>{ "+fixture[l][1]+" });",''
  ].join('\n')
}]));

export function inspectCandidate(paths){
 const letters=letterList.filter(l=>Object.keys(featureFiles[l]).some(f=>paths.includes(f)));
 assert(letters.length>0,'No changes');
 assert.deepEqual([...paths].sort(),letters.flatMap(l=>Object.keys(featureFiles[l])).sort());
 return letters;
}
const transcript=t=>[...t.matchAll(/^[ \t]*ok \d+ - (.+?)\r?$/gm)].map(m=>m[1]).sort();
export function runMatrix(tap,letters){
 const counts=summarizeTap(tap);
 const previous=readFileSync(join(sourceRoot,'evidence','tests.tap'),'utf8');
 const baseline=transcript(previous);
 assert.equal(baseline.length,summarizeTap(previous).tests);
 assert.equal(counts.tests,baseline.length+letters.length);
 assert.deepEqual(transcript(tap),baseline.concat(letters.map(l=>'selected feature '+l)).sort());
 return counts;
}

export class FullTreeGithub extends GitHubFixture{
 newPR(number,ref,base,diff,title){
   const pr=super.newPR(number,ref,base,diff,title);
   if(base!=='release')pr.changes=Object.keys(featureFiles[diff.letter]).map(x=>x.slice(7));
   pr.changed_files=pr.changes.length;
   return pr;
 }
}

// Copy only the published source layout. No Git metadata, system credentials,
// caches or private operator configuration should enter this temporary tree.
function snapshot(source) {
  const roots=['.env.example','.gitattributes','.gitignore','.github','.impeccable',
    'config','docs','evidence','jira','lib','miniapp','sample','scripts','test',
    'AGENTS.md','DESIGN.md','PRODUCT.md','README.md','package.json'];
  let files=0;
  function copy(path) {
    const input=join(sourceRoot,path),target=join(source,path);
    const stat=lstatSync(input);
    assert(!stat.isSymbolicLink(),'Linked paths are not supported');
    if(stat.isDirectory()) {
      mkdirSync(target);
      for(const entry of readdirSync(input))copy(join(path,entry));
    } else {
      assert(stat.isFile() && !/\.private\.json$|\.(key|token|pem)$|approval-server\.json$|operator-config\.json$/i.test(path));
      copyFileSync(input,target);
      files++;
    }
  }
  mkdirSync(source);
  for(const root of roots)copy(root);
  return files;
}

export function wholeTreeGit(policy){
 const root=mkdtempSync(join(tmpdir(),'poc-whole-'));
 const remote=join(root,'test.git'),source=join(root,'source');
 const date='2026-12-15T09:00:00Z';
 const environment={PATH:process.env.PATH,TEMP:process.env.TEMP,TMP:process.env.TMP,SystemRoot:process.env.SystemRoot,
   GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',
   GIT_AUTHOR_NAME:'Test Developer',GIT_AUTHOR_EMAIL:'dev@example.invalid',GIT_AUTHOR_DATE:date,
   GIT_COMMITTER_NAME:'Test Integrator',GIT_COMMITTER_EMAIL:'ci@example.invalid',GIT_COMMITTER_DATE:date,
   GIT_CONFIG_COUNT:'3',GIT_CONFIG_KEY_0:'core.hooksPath',GIT_CONFIG_VALUE_0:join(root,'no-hooks'),
   GIT_CONFIG_KEY_1:'core.autocrlf',GIT_CONFIG_VALUE_1:'false',GIT_CONFIG_KEY_2:'core.filemode',GIT_CONFIG_VALUE_2:'false',
   GIT_ALLOW_PROTOCOL:'file'};
 const invoke=(cwd,args,extra={})=>execFileSync('git',args,{cwd,env:{...environment,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000}).trim();
 const run=(...args)=>invoke(source,args);
 const repo=(...args)=>invoke(remote,args);
 const ref=name=>{try{return repo('rev-parse','--verify','refs/heads/'+name)}catch{return null}};
 const close=()=>{
   assert.equal(resolve(root,'..'),resolve(tmpdir()));
   assert(resolve(root).startsWith(resolve(tmpdir())+sep+'poc-whole-'));
   rmSync(root,{recursive:true,force:true});
 };
 class FileOnlyGitOps extends GitOps{
   withRepo(fn){
     const folder=mkdtempSync(join(root,'ops-'));
     const git=(args,extra)=>invoke(folder,args,extra);
     git(['init','--initial-branch=local']);git(['remote','add','origin',remote]);
     return fn(git);
   }
 }
 const ops=new FileOnlyGitOps(policy,'fixture');
 let writes=0;
 const publish=ops.publishCAS.bind(ops);
 ops.publishCAS=(...args)=>{writes++;return publish(...args)};
 let base, sourceTree, sourceFiles;
 try{
   sourceFiles=snapshot(source);
   execFileSync(process.execPath,['scripts/public-check.mjs','--archive'],{cwd:source,env:environment,stdio:'pipe',timeout:60000});
   invoke(root,['init','--bare',remote]);
   run('init','--initial-branch=develop');run('remote','add','origin',remote);
   run('add','--force','--all','.');
   sourceTree=run('write-tree');
   run('commit','-m','Local copy of the complete synthetic application');
   run('branch','main');run('branch','release');run('push','origin','main','develop','release');
   base=ref('release');
   assert.equal(repo('ls-tree','-r','--name-only',base).split('\n').length,sourceFiles);
 }catch(e){close();throw e}
 const delta=sha=>{
   const entries=repo('diff','--name-status','--no-renames',base,sha).split('\n');
   assert(entries.every(s=>s.startsWith('A\t')),'Expected additions only');
   const paths=entries.map(x=>x.slice(2));
   const letters=inspectCandidate(paths);
   for(const letter of letters)for(const [file,content] of Object.entries(featureFiles[letter])){
    assert.equal(repo('show',sha+':'+file),content.trim());
   }
   return {letters,paths};
 };
 const matrix=[],treeCount=new Map();
 function check(sha){
   const {letters,paths}=delta(sha),tree=repo('rev-parse',sha+'^{tree}');
   if(!treeCount.has(tree)){
     const checkout=mkdtempSync(join(root,'ci-'));
     const ci=(...args)=>invoke(checkout,args);
     ci('init','--initial-branch=local');ci('remote','add','origin',remote);
     ci('fetch','--no-tags','origin',sha);ci('checkout','--detach',sha);
     assert.equal(ci('rev-parse','HEAD'),sha);
     assert.equal(ci('rev-parse','HEAD^{tree}'),tree);
     const testFiles=['test','sample'].flatMap(dir=>readdirSync(join(checkout,dir)).filter(n=>n.endsWith('.test.mjs')).map(n=>dir+'/'+n));
     let tap;
     try{
      tap=execFileSync(process.execPath,['--test','--test-reporter=tap',...testFiles],{
       cwd:checkout,env:{PATH:process.env.PATH,TEMP:process.env.TEMP,TMP:process.env.TMP,SystemRoot:process.env.SystemRoot},
       encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:300000,maxBuffer:4194304});
     }catch(error){
      console.error((error.stdout||'').split(/\r?\n/).filter(l=>/^not ok|^ +error:|^# fail/.test(l)).slice(0,12));
      throw Error('Full test invocation failed for '+letters.join(','));
     }
     const counts=runMatrix(tap,letters);
     assert.equal(ci('status','--porcelain'),'');
     const result={sha,tree,letters,paths,sourceFiles,trackedFiles:sourceFiles+paths.length,originalTestNamesMatched:counts.tests-letters.length,...counts};
     matrix.push(result);treeCount.set(tree,result);
     console.error('Local complete tree '+letters.join('+')+' passed '+counts.pass+'/'+counts.tests);
   }
   return letters.map(l=>l+'.mjs');
 }
 return {
  ops,ref,repo,close,check,writes:()=>writes,files:sha=>delta(sha).paths.map(p=>p.slice(7)),
  create(branch,sha){repo('update-ref','refs/heads/'+branch,sha,'0'.repeat(40))},
  develop(branch,letter){
    const start=ref(branch);run('switch','-c',branch,start);
    for(const [name,content] of Object.entries(featureFiles[letter]))writeFileSync(join(source,name),content,{flag:'wx'});
    run('add','sample');run('commit','-m','Add synthetic change and tests '+letter);run('push','origin',branch);
    const head=ref(branch);run('switch','--detach',start);
    run('merge','--no-ff',head,'-m','Simulated candidate merge '+letter);
    const merge=run('rev-parse','HEAD');run('push','origin',merge+':refs/test/'+letter);
    return {base:start,head,merge};
  },
  squash(head,parent,letter){
    run('switch','develop');assert.equal(run('rev-parse','HEAD'),parent);
    run('merge','--squash',head);run('commit','-m','Synthetic squash '+letter);
    assert(treeCount.has(run('rev-parse','HEAD^{tree}')),'Squash tree did not pass complete tests');
    run('push','origin','develop');return ref('develop');
  },
  evidence(){
    assert.deepEqual(matrix.map(m=>m.letters.join('')),['A','AB','ABC','AC']);
    assert.equal(matrix[3].sha,ref('release'));assert.equal(ref('release'),ref('rc/0.1.0'));
    assert.equal(matrix[2].tree,repo('rev-parse',ref('develop')+'^{tree}'));
    assert.deepEqual(delta(ref('release')).paths.sort(),Object.keys(featureFiles.A).concat(Object.keys(featureFiles.C)).sort());
    return {sourceTree,sourceFiles,checks:matrix,
      releaseChanges:delta(ref('release')).paths,developChanges:delta(ref('develop')).paths,
      fullTestedReleaseSha:ref('release'),sameTestedCandidate:true,externalNetworkCalls:0};
  }
 };
}
