import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHub } from '../lib/github.mjs';
import { Controller } from '../lib/controller.mjs';
import { P, Fake, NOW, sha } from './fixture.mjs';

test('public GitHub evidence reader makes GET-only calls, omits authorization and binds run to both PR parents', async () => {
  const calls = [];
  const repo = {full_name:P.repository};
  const read = new GitHub(P, null, async (url, options) => {
    calls.push({ path:url.pathname, options });
    if (url.pathname.endsWith('/pulls/1')) return Response.json({ number:1, user:{login:'test'}, changed_files:1, state:'open',
      head:{ref:'test',repo,sha:sha('1')}, base:{ref:'main',repo,sha:sha('2')}, merge_commit_sha:sha('3') });
    if (url.pathname.includes('/compare/')) return Response.json({ base_commit:{sha:sha('2')},files:[{filename:'sample/a',status:'added'}] });
    if (url.pathname.includes('/git/commits/')) return Response.json({ sha:sha('3'),parents:[{sha:sha('2')},{sha:sha('1')}] });
    if (url.pathname.endsWith('/ci.yml')) return Response.json({id:1});
    if (url.pathname.endsWith('/runs')) return Response.json({workflow_runs:[{id:11,repository:repo,head_repository:repo,
      run_attempt:1,head_sha:sha('1'),conclusion:'success',pull_requests:[{number:1,head:{sha:sha('1')},base:{sha:sha('2')}}]}]});
    if (url.pathname.endsWith('/jobs')) return Response.json({total_count:1,jobs:[{name:'candidate-tests',conclusion:'success',steps:[
      {name:'Verify checked-out SHA '+sha('3'),conclusion:'success'},{name:'Test whole candidate merge tree without secrets',conclusion:'success'}
    ]}]});
    if (url.pathname.endsWith('/reviews')) return Response.json([]);
    throw Error('bad fixture');
  });
  const result = await read.publicEvidence(1);
  assert.equal(result.ci.testedMerge,sha('3'));
  assert.equal(result.ci.trusted,true);
  assert.equal(result.reviews,0);
  assert.ok(calls.every(x=>x.options.method==='GET'&&!Object.hasOwn(x.options.headers,'Authorization')));
  assert.ok(!JSON.stringify(result).includes('login'));
  await assert.rejects(read.createBranch('test',sha('0')), /READ_ONLY/);
});

test('failed PR proof and a changed base must not be printed as a passed public run', async () => {
  const read = new GitHub(P, null);
  read.pr = async () => ({ headRepository:P.repository,repository:P.repository,number:1,head:sha('1'),baseSha:sha('2'),mergeSha:sha('3') });
  read.reviews = async () => [];
  read.tests = async () => ({head:sha('1'),base:sha('2'),conclusion:'success',trusted:false});
  await assert.rejects(read.publicEvidence(1), /EXACT_CANDIDATE/);
  let reads = 0;
  const original = read.pr;
  read.pr = async () => ({...await original(),baseSha:++reads===1?sha('2'):sha('a')});
  read.tests = async () => ({head:sha('1'),base:sha('2'),testedMerge:sha('3'),conclusion:'success',trusted:true,wholeCandidate:true,runId:10});
  await assert.rejects(read.publicEvidence(1), /PR_CHANGED/);
});

test('PR recovery validates the Git parent and tested tree, not just the presence of a merge sha', async () => {
  const io = new Fake();
  io.verifySquash = async () => { throw Error('SQUASH_TREE_MISMATCH'); };
  const c = new Controller(io,P,()=>NOW);
  await assert.rejects(c.mergeDevelop(1),/SQUASH_TREE_MISMATCH/);
  assert.equal(await io.record('POC-1','develop'), null);
  assert.equal(io.merges,1);
});

test('squash commit requires the original base parent, tested merge tree and a reachable develop history', async () => {
  const intent = { base:sha('a'), head:sha('b'), report: { test: {testedMerge:sha('c')} } };
  const receipt = { mergeSha:sha('d') };
  for (const changed of ['parent','tree','lineage','none']) {
    const gh = new GitHub(P,'fixture');
    gh.get = async path => path.endsWith(sha('c')) ? {sha:sha('c'),tree:{sha:sha('f')},parents:[{sha:sha('a')},{sha:sha('b')}]} :
      {sha:sha('d'),tree:{sha:changed==='tree'?sha('0'):sha('f')},parents:[{sha:changed==='parent'?sha('0'):sha('a')}]};
    gh.branch = async () => sha('e');
    gh.isAncestor = async () => changed !== 'lineage';
    if (changed === 'none') await gh.verifySquash(intent,receipt);
    else await assert.rejects(gh.verifySquash(intent,receipt), /SQUASH/);
  }
});
