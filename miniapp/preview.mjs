import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { slackCard } from './slack.mjs';
import { teamsCard } from './teams.mjs';
import { customerOverview, portalRelease } from '../lib/customer-overview.mjs';

const phases=['development','release'];
const labels={development:'개발계획',release:'최종 반영'};

export function exampleCards(phase) {
  const candidate={selected:['POC-1','POC-3']};
  if (!phases.includes(phase)) throw Error('OVERVIEW_PHASE_INVALID');
  const lines=readFileSync(new URL('../config/approval-'+phase+'.example.txt',import.meta.url),'utf8');
  const ticket=phase==='development'?{scope:{form:{kind:'improvement'}},customerPlan:{text:lines,author:'planner'}}:
    {scope:{form:{kind:'release',values:{...portalRelease(candidate),recoveryPlan:lines}}}};
  const overview=customerOverview(ticket,phase,{planApprovers:['planner']},candidate);
  const view={...overview,phase,status:'pending',expiresAt:'2026-12-19T09:00:00+09:00'};
  const sample=()=>({...view,token:randomBytes(32).toString('base64url')});
  return {slack:slackCard(sample()),teams:teamsCard(sample())};
}

// Build markup from the actual outgoing card text. Callback data never enters
// this file. The local exercise has no integration configuration or network.
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function channel(phase,name,cards) {
  const slack=name==='slack';
  const id=phase+'-'+name;
  const provider=slack?'Slack':'Microsoft Teams';
  const data=slack?cards.slack.blocks.slice(0,-1).map(x=>x.text.text):cards.teams.body.map(x=>x.text);
  const buttons=slack?cards.slack.blocks.at(-1).elements.map(b=>b.text.text):cards.teams.actions.map(b=>b.title);
  const [caption,title,description,impact,schedule,expiry,question]=data.map(escape);
  const due=expiry.replace(/^응답 기한 (· )?/,'');
  const time=due.slice(0,19).replace(' ','T')+'+09:00';
  return `<article class="${name}" aria-labelledby="${id}-heading">
    <header><h2 id="${id}-heading">${provider}</h2><span>개인 ${slack?'메시지':'대화'}</span></header>
    <div class="message">
      <div class="sender"><span class="avatar" aria-hidden="true">✓</span><strong>계획 승인</strong><small>앱</small></div>
      <div class="copy">
        <p class="eyebrow">${caption}</p>
        <h3>${title}</h3>
        <p>${description}</p>
        <dl>
          <div><dt>영향</dt><dd>${impact.replace(/^영향 (· )?/,'')}</dd></div>
          <div><dt>일정</dt><dd>${schedule.replace(/^(일정 · |예정 )/,'')}</dd></div>
          <div><dt>기한</dt><dd><time datetime="${escape(time)}">${due}</time></dd></div>
        </dl>
      </div>
      <div class="response">
        <p class="answer" id="${id}-state">${question}</p>
        <div class="buttons" id="${id}-buttons">
          <button id="${id}-yes" type="button" aria-label="${provider}에서 예, 승인">${buttons[0]}</button>
          <button id="${id}-no" type="button" aria-label="${provider}에서 아니오, 반려">${buttons[1]}</button>
        </div>
      </div>
    </div></article>`;
}
function panel(phase) {
  const cards=exampleCards(phase);
  return `<section id="${phase}-panel" aria-label="${labels[phase]} 응답" class="channels"${phase==='release'?' hidden':''}>
    ${channel(phase,'slack',cards)}
    ${channel(phase,'teams',cards)}
  </section>`;
}

function exercise() {
  const el=id=>document.getElementById(id);
  const phases=['development','release'];
  const names={slack:'Slack',teams:'Teams'};
  const decisions={development:null,release:null};
  let active='development';
  function show() {
    const choice=decisions[active];
    for (const phase of phases) {
      el(phase+'-panel').hidden=phase!==active;
      el(phase+'-tab').setAttribute('aria-pressed',String(phase===active));
    }
    for (const name of Object.keys(names)) {
      const prefix=active+'-'+name;
      const state=el(prefix+'-state');
      el(prefix+'-buttons').hidden=Boolean(choice);
      state.dataset.outcome=!choice?'pending':choice.yes?'yes':'no';
      state.textContent=!choice?'승인하시겠습니까?':choice.yes?'승인되었습니다.':'반려되었습니다.';
    }
    el('result').dataset.outcome=!choice?'pending':choice.yes?'yes':'no';
    el('decision').textContent=!choice?'응답 대기 중':names[choice.name]+'에서 '+(choice.yes?'승인':'반려')+'했습니다.';
    const next=active==='release'?(choice?.yes?'반영 대기':'반영계획 보완'):(choice?.yes?'개발 대기':'개발계획 보완');
    el('next').textContent=!choice?'한 곳에서 선택하면 두 카드에 같은 결과가 표시됩니다.':'다음 단계는 ‘'+next+'’입니다. 두 카드의 응답이 마감됐습니다.';
  }
  for (const phase of phases) {
    el(phase+'-tab').addEventListener('click',()=>{active=phase;show();});
    for (const name of Object.keys(names)) for (const value of ['yes','no']) {
      el(phase+'-'+name+'-'+value).addEventListener('click',()=>{
        if (phase!==active || decisions[phase]) return;
        decisions[phase]={name,yes:value==='yes'};
        show();
        el('decision').focus();
      });
    }
  }
  el('reset').addEventListener('click',()=>{
    decisions[active]=null;
    show();
    el(active+'-slack-yes').focus();
  });
  show();
}
const css=`
:root{color-scheme:light;--ink:#182e48;--muted:#475e73;--border:#cedbe5;--blue:#164f86;--positive:#09695a;--brown:#8c4911;--paper:#fff;--mist:#f1f6fa}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#f7f9fb;color:var(--ink);font:1rem/1.65 system-ui,"Malgun Gothic","Apple SD Gothic Neo",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main,.bound{width:min(68rem,92%);margin-inline:auto}
.mast{border-bottom:1px solid var(--border);background:white}
.bound,.sender,article header,.toolbar,.buttons,.tabstrip,.result{display:flex;align-items:center}
.bound{min-height:3.9rem;justify-content:space-between;gap:.75rem}
.brand{display:flex;align-items:center;gap:.66rem;font-weight:760;letter-spacing:-.03em;color:#173f43}
.mark,.avatar{display:inline-grid;place-items:center;border-radius:7px;background:#173f43;color:white;font-size:1.22rem;line-height:1;width:2rem;height:2rem;font-weight:800}
.bound small,.eyebrow,.sender small,.note,.result p,dt,article header span,footer{color:var(--muted)}
.bound small{font-size:.84rem}
main{padding:clamp(1.6rem,4vw,3.2rem) 0 1.6rem}
h1,h2,h3,p,dl,dd{margin:0}
h1{font-size:clamp(1.65rem,4vw,2.25rem);line-height:1.3;letter-spacing:-.044em}
.note{max-width:50rem;margin-top:.55rem}
.toolbar{margin:1.7rem 0 1.15rem;justify-content:space-between;gap:.7rem;flex-wrap:wrap}
button{cursor:pointer;min-height:44px;min-width:5.5rem;padding:.6rem 1.25rem;font:inherit;font-size:.94rem;line-height:1.25;font-weight:650;border:1px solid #9caec0;border-radius:6px;background:var(--paper);color:var(--ink);touch-action:manipulation}
button:hover{background:var(--mist);border-color:var(--blue)}
button:focus-visible,h2:focus-visible{outline:3px solid #cb6521;outline-offset:4px}
button:active{transform:translateY(1px)}
.tabstrip{padding:3px;border:1px solid var(--border);background:#eaf0f6;border-radius:8px;gap:3px}
.tabstrip button{border:0;background:transparent;min-width:8rem;color:var(--muted)}
.tabstrip button[aria-pressed=true]{background:var(--blue);color:white}
.tabstrip button:hover:not([aria-pressed=true]){color:var(--blue);background:white}
#reset{min-width:0;padding:.55rem .5rem;color:var(--blue);background:transparent;border-color:transparent}
#reset:hover{text-decoration:underline}
.channels{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(1rem,2vw,1.55rem)}
article{background:var(--paper);border:1px solid var(--border);border-radius:11px;overflow:hidden;display:flex;flex-direction:column}
.slack{--accent:#126a51}
.teams{--accent:#51499b}
article header{gap:.65rem;border-bottom:1px solid var(--border);padding:.86rem clamp(1.1rem,2.5vw,1.65rem)}
article header h2{font-size:1.06rem;letter-spacing:-.018em;display:flex;align-items:center;gap:.63rem}
article header h2::before{content:"";width:4px;height:1.12rem;border-radius:2px;background:var(--accent)}
article header span,.sender small{font-size:.8rem}
.message{padding:1.4rem clamp(1.1rem,2.8vw,1.8rem);flex:1;display:flex;flex-direction:column}
.sender{gap:.5rem}
.avatar{height:1.65rem;width:1.65rem;font-size:.98rem}
.copy{padding-top:1.15rem;flex:1}
.eyebrow{font-weight:680;font-size:.85rem;color:var(--accent)}
h3{font-size:1.31rem;line-height:1.4;letter-spacing:-.035em;margin:.18rem 0 .6rem}
dl{margin:.95rem 0 1.25rem;display:grid;gap:.45rem}
dl div{display:grid;grid-template-columns:3.1rem 1fr;font-size:.92rem}
dt{font-weight:640}
.response{border-top:1px solid #dbe4ed;padding-top:1rem}
.answer{font-weight:700}
.buttons{gap:.52rem;margin-top:.7rem}
.buttons button:first-child{background:var(--accent);color:white;border-color:var(--accent)}
.buttons button:first-child:hover{filter:brightness(.88)}
.result{margin-top:1.25rem;background:#eaf1f8;border-radius:8px;padding:1.15rem 1.4rem;gap:1.2rem}
.result h2{font-size:1rem;flex-shrink:0;letter-spacing:-.015em}
.result p{font-size:.93rem}
[data-outcome=yes]{color:var(--positive)}
[data-outcome=no]{color:var(--brown)}
.result[data-outcome=yes]{background:#e6f4ef}
.result[data-outcome=no]{background:#fff1e3}
footer{padding:1.1rem 0 .6rem;font-size:.85rem}
@media(max-width:46rem){.channels{grid-template-columns:1fr}.result{display:block}.tabstrip button{padding:.5rem .85rem;min-width:0}.result p{margin-top:.27rem}.message{padding-block:1rem}.copy{padding-top:.85rem}.toolbar{margin-top:1.2rem}.buttons button{flex:1}.bound small{font-size:.75rem}#reset{font-size:.85rem;padding:.4rem}}
@media print{body{background:white}.mast,#reset{display:none}.channels{grid-template-columns:repeat(2,minmax(0,1fr))}article{break-inside:avoid}.buttons button:first-child,.tabstrip button[aria-pressed=true]{background:white;color:black;border:1px solid black}}
`;
export function buildPreview() {
  return `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>계획 승인 실습 · Slack과 Teams</title>
<style>${css}</style></head>
<body><div class="mast"><div class="bound"><div class="brand"><span class="mark" aria-hidden="true">✓</span>계획 승인</div><small>고객 승인 담당자용 · 오프라인 실습</small></div></div>
<main>
<h1>두 채널에서 같은 안건 검토하기</h1>
<p class="note">단계를 고른 뒤 Slack이나 Teams에서 응답해 보세요. ‘예’는 승인, ‘아니오’는 반려입니다.</p>
<div class="toolbar"><div class="tabstrip" role="group" aria-label="승인 단계">
<button type="button" id="development-tab" aria-controls="development-panel" aria-pressed="true">개발계획</button>
<button type="button" id="release-tab" aria-controls="release-panel" aria-pressed="false">최종 반영</button>
</div><button id="reset" type="button">다시 선택</button></div>
${phases.map(panel).join('\n')}
<section class="result" role="status" aria-live="polite" aria-atomic="true" id="result"><h2 id="decision" tabindex="-1">응답 대기 중</h2><p id="next">한 곳에서 선택하면 두 카드에 같은 결과가 표시됩니다.</p></section>
<footer>두 단계의 선택을 각각 연습할 수 있습니다. 예시 일정은 한국·일본 시간 기준입니다. 실제 메시지를 보내거나 Jira에 결정을 기록하지 않습니다.</footer>
<noscript>응답을 연습하려면 이 파일의 자바스크립트를 허용해 주세요.</noscript>
</main>
<script>(${exercise.toString()})();</script></body></html>\n`;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv[2])writeFileSync(process.argv[2],buildPreview(),{flag:'wx'});
  else process.stdout.write(buildPreview());
}
