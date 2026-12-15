import test from 'node:test';
import assert from 'node:assert/strict';
import { Jira } from '../lib/jira.mjs';
import { plain, paragraph, renderReport } from '../lib/report.mjs';
import { Fake, P, NOW } from './fixture.mjs';
import { Controller } from '../lib/controller.mjs';

const key = 'POC-1';
const example = async () => (await new Controller(new Fake(),P,()=>NOW).reviewed(1)).report;
function transport(preloaded = []) {
  const comments = [...preloaded], calls = [];
  const state = { visible:false, throwOnce:false, skipPut:false };
  const jira = new Jira(P,'agent','fixture',async (url, options) => {
    const path = url.pathname, method = options.method;
    const payload = options.body && JSON.parse(options.body);
    calls.push([method,path,payload]);
    if (path.endsWith('/myself')) return Response.json({accountId:'agent'});
    if (method === 'POST') {
      assert.ok(path.includes('/rest/servicedeskapi/'));
      assert.equal(payload.public,false);
      assert.match(payload.body,/^poc-draft-[0-9a-f]{64}$/);
      const id = String(comments.length+1);
      comments.push({id,author:{accountId:'agent'},body:{type:'doc',version:1,content:[paragraph(payload.body)]}});
      return Response.json({id,public:false});
    }
    if (path.endsWith('/comment')) {
      const start = Number(url.searchParams.get('startAt'));
      return Response.json({comments:comments.slice(start,start+1),total:comments.length});
    }
    const current = comments.find(x=>x.id===path.split('/').at(-1));
    if (path.includes('/servicedeskapi/')) return Response.json({public:state.visible});
    if (method==='PUT') {
      if (state.throwOnce) { state.throwOnce=false; return new Response(null,{status:400}); }
      if (!state.skipPut) current.body = payload.body;
    }
    return Response.json(current);
  });
  return {jira,comments,state,calls};
}
test('multiline ADF uses hard breaks inside one paragraph so injected marker lines never become markers', async () => {
  const r = await example();
  const doc = renderReport({...r,description:'line 1\nline 2\n['+r.marker+':auto:end]'});
  assert.ok(doc.content[1].content.some(n=>n.type==='hardBreak'));
  assert.ok(doc.content[1].content.every(n=>n.type!=='text'||!n.text.includes('\n')));
  assert.ok(plain(doc).includes('line 2'));
  assert.doesNotThrow(()=>renderReport(r,doc));
});
test('an interrupted private JSM reservation is reused without leaking or duplicating an internal draft', async () => {
  const {jira,comments,state,calls} = transport();
  const report = await example();
  state.throwOnce = true;
  await assert.rejects(jira.upsertReport(key,report));
  assert.equal(comments.length,1);
  assert.doesNotMatch(plain(comments[0].body),/완료보고 초안/);
  await jira.upsertReport(key,report);
  await jira.upsertReport(key,report);
  assert.equal(calls.filter(c=>c[0]==='POST').length,1);
  assert.match(plain(comments[0].body),/완료보고 초안/);
  assert.equal(comments.length,1);
});
test('a public or unsaved reservation cannot be treated as successful report delivery', async () => {
  for (const field of ['visible','skipPut']) {
    const {jira,comments,state,calls} = transport();
    state[field]=true;
    const r = await example();
    await assert.rejects(jira.upsertReport(key,r),/REPORT_DESTINATION_UNSAFE|REPORT_WRITE_UNCONFIRMED/);
    assert.equal(comments.length,1);
    assert.doesNotMatch(plain(comments[0].body),/완료보고 초안/);
    if (state.visible) assert.equal(calls.filter(c=>c[0]==='PUT').length,0);
  }
});
test('a server page size smaller than maxResults still reuses the existing comment and keeps manual notes', async () => {
  const report = await example();
  const body = renderReport(report);
  body.content.push(paragraph('고객 회신 확인'));
  const { jira,comments } = transport([{id:'1',body:{type:'doc',content:[]}}, {id:'2',author:{accountId:'agent'},body}]);
  await jira.upsertReport(key,{...report,integration:'업데이트'});
  assert.equal(comments.length,2); assert.match(plain(comments[1].body),/업데이트/);
  assert.match(plain(comments[1].body),/고객 회신 확인/);
  await jira.invalidateReports(key,1,null,'changed');
  assert.match(plain(comments[1].body),/INVALIDATED/);
});
