import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { buildPreview, exampleCards } from '../miniapp/preview.mjs';

test('offline teaching page has no network, workflow links, IDs or tokens and uses actual card text',()=>{
  const html=buildPreview();
  assert.ok(html.includes('lang="ko"'));
  assert.match(html,/개발계획/);assert.match(html,/최종 반영/);
  assert.match(html,/승인하시겠습니까\?/);
  assert.doesNotMatch(html,/https?:|src=|href=|fetch\(|XMLHttpRequest|localStorage|innerHTML|token|POC-|github|\.mjs|pull request|<iframe|<form/i);
  assert.match(html,/connect-src 'none'/);
  for(const phase of ['development','release']) {
    const cards=exampleCards(phase);
    assert.ok(html.includes(cards.teams.body[1].text));
    assert.ok(html.includes(cards.slack.blocks[2].text.text));
    assert.deepEqual(cards.teams.actions.map(x=>x.title),['예','아니오']);
    assert.deepEqual(cards.slack.blocks.at(-1).elements.map(x=>x.text.text),['예','아니오']);
    assert.ok(!html.includes(cards.teams.actions[0].data.token));
  }
});
test('the page mirrors both clicks, prevents a second outcome, isolates phases and resets the exercise',()=>{
  const html=buildPreview();
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(x=>x[1]);
  const nodes=new Map(ids.map(id=>[id,{id,dataset:{},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this[k]=v;},focus(){}}]));
  assert.equal(ids.length,nodes.size);
  const get=id=>nodes.get(id);
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const document={getElementById:get};
  runInNewContext(script,{document},{timeout:2000});
  assert.equal(get('release-panel').hidden,true);
  get('development-slack-yes').click();
  for(const app of ['teams','slack']) {
    assert.equal(get('development-'+app+'-buttons').hidden,true);
    assert.match(get('development-'+app+'-state').textContent,/승인되었습니다/);
  }
  get('development-teams-no').click();
  assert.match(get('decision').textContent,/Slack.*승인/);
  get('release-tab').click();
  assert.equal(get('release-panel').hidden,false);
  assert.equal(get('release-slack-buttons').hidden,false);
  get('release-teams-no').click();
  assert.match(get('decision').textContent,/Teams.*반려/);
  assert.match(get('release-slack-state').textContent,/반려되었습니다/);
  get('development-tab').click();
  assert.match(get('decision').textContent,/Slack.*승인/);
  get('reset').click();
  assert.equal(get('development-teams-buttons').hidden,false);
  assert.match(get('development-teams-state').textContent,/승인하시겠습니까/);
  get('release-tab').click();
  assert.match(get('release-teams-state').textContent,/반려되었습니다/);
});
