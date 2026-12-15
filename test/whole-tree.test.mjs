import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {featureFiles, inspectCandidate, runMatrix} from './scenario/whole-tree.mjs';

test('whole-tree feature pairs stay under sample/',()=>{
 const names=Object.values(featureFiles).flatMap(s=>Object.keys(s));
 assert.equal(new Set(names).size,6);
 assert(names.every(n=>/^sample\/[ABC](\.test)?\.mjs$/.test(n)));
 for(const l of 'ABC')assert.equal(Object.keys(featureFiles[l]).length,2);
});
test('candidate contains only selected deltas, rejects stray tests, deletions, unsupported paths and missing changes',()=>{
 const ac=['sample/A.mjs','sample/A.test.mjs','sample/C.mjs','sample/C.test.mjs'];
 assert.deepEqual(inspectCandidate(ac),['A','C']);
 assert.deepEqual(inspectCandidate([...ac,'sample/B.mjs','sample/B.test.mjs']),['A','B','C']);
 assert.throws(()=>inspectCandidate([...ac,'sample/B.test.mjs']));
 assert.throws(()=>inspectCandidate([...ac,'README.md']));
 assert.throws(()=>inspectCandidate([...ac,'sample/A.mjs']));
 assert.throws(()=>inspectCandidate([]));
 assert.throws(()=>inspectCandidate(['sample/C.mjs']));
});
test('accept only a complete TAP transcript for the expected sample and existing test set',()=>{
 const tap=readFileSync(new URL('../evidence/tests.tap',import.meta.url),'utf8');
 assert.throws(()=>runMatrix(tap,['A','C']));
 assert.throws(()=>runMatrix('# tests 202\n# pass 202\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n',['A','C']));
 assert.throws(()=>runMatrix(tap.replace(/^# pass \d+/m,'# pass 0'),[]));
});


test('whole-tree verification counts nested tests and checks names even when totals match',()=>{
 const tap=readFileSync(new URL('../evidence/tests.tap',import.meta.url),'utf8');
 const extra=['A','C'];
 const full=tap.replace(/^# (tests|pass) (\d+)/gm,(_,k,v)=>'# '+k+' '+(Number(v)+2))+
    '\n  ok 1 - selected feature A\n  ok 2 - selected feature C\n';
 const result=runMatrix(full,extra);
 assert.equal(result.tests,result.pass);
 assert.throws(()=>runMatrix(full.replace('selected feature C','selected feature B'),extra));
});
