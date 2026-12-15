import { Http } from './http.mjs';
import { automationTemplate, sampleTarget } from './automation.mjs';
import { digest, requireThat } from './policy.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const same = (a,b) => digest(a) === digest(b);
const check = condition => requireThat(condition,'MANUAL_RULE_MISMATCH');
const fields = ['actor','authorAccountId','canOtherRuleTrigger','collaborators','components','description',
  'labels','name','notifyOnError','ruleScopeARIs','state','trigger','writeAccessType'];

// Keep server-assigned IDs on existing components. Only ignore IDs when
// comparing with an import template generated outside this site.
function matches(actual, expected) {
  if (!actual || !expected || !/^\d+$/.test(String(actual.id))) return false;
  const normalized = node => {
    const copy = structuredClone(node);
    delete copy.id;
    for (const field of ['parentId','conditionParentId','connectionId']) if(copy[field] == null) delete copy[field];
    for (const field of ['conditions','children']) copy[field] ??= [];
    if (copy.type === 'jira.issue.outgoing.webhook') {
      if (!Array.isArray(copy.value?.headers)) return null;
      for (const h of copy.value.headers) delete h.id;
    }
    return copy;
  };
  return same(normalized(actual),normalized(expected));
}

function inspect(payload, expected, id) {
  const r=payload?.rule;
  check(r && r.uuid===id && r.state==='DISABLED' && r.name===expected.name &&
    same(r.ruleScopeARIs,expected.ruleScope.resources) && r.actor?.type==='ACCOUNT_ID' &&
    r.actor.actor===expected.actor.value && r.authorAccountId===expected.authorAccountId &&
    r.canOtherRuleTrigger===false && r.writeAccessType==='OWNER_ONLY' &&
    !r.collaborators?.length && !payload.connections?.length && Number.isFinite(r.updated) &&
    matches(r.trigger,expected.trigger) && Array.isArray(r.components));
  const guarded=r.components.length===4;
  const needed=expected.components.filter((_,i)=>guarded || i!==1);
  check(needed.length===r.components.length && r.components.every((node,i)=>matches(node,needed[i])));
  const body=structuredClone(Object.fromEntries(fields.filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])));
  if(!guarded){
    const condition=structuredClone(expected.components[1]);
    delete condition.id;
    body.components.splice(1,0,condition);
  }
  return {fingerprint:digest(r),guarded,body:{rule:body,connections:[]}};
}
async function findRules(http, root, scope, expected) {
  const list=[];
  let cursor;
  for(let i=0; i<20; i++){
    // Search is a non-mutating POST with a single project ARI, including disabled rules.
    const page=await http.request(root+'/summary',{method:'POST',body:{scope,limit:100,...(cursor?{cursor}:{})}});
    check(Array.isArray(page?.data));
    list.push(...page.data);
    if(!page.links?.next) break;
    const next = new URL(page.links.next,'https://api.atlassian.com').searchParams.get('cursor');
    check(next && next!==cursor && i<19);
    cursor=next;
  }
  const ids=expected.map(e=>{
    const items=list.filter(r=>r.name===e.name);
    check(items.length===1 && items[0].state==='DISABLED' && uuid.test(items[0].uuid) &&
      same(items[0].ruleScopeARIs,[scope]));
    return items[0].uuid;
  });
  check(new Set(ids).size===2);
  return ids;
}

// This is an optional local maintenance command. It never enables, creates,
// executes or deletes a rule. The administrator credentials stay on this host.
export async function reconcileManual({target,email,token,apply=false},fetcher=fetch) {
  requireThat(target?.cloudId && target.cloudId!==sampleTarget.cloudId && target.projectId==='10001' &&
    target.actor && target.actor!==sampleTarget.actor && target.manualInitiator && target.manualInitiator!==sampleTarget.actor &&
    target.repository && target.repository!==sampleTarget.repository && email?.trim() && token?.trim() &&
    typeof apply==='boolean','MANUAL_INPUT_REQUIRED');
  const expected=automationTemplate(target).rules.filter(r=>r.trigger.type==='jira.manual.trigger.issue');
  check(expected.length===2);
  const root='/automation/public/jira/'+target.cloudId+'/rest/v1/rule';
  const http=new Http('https://api.atlassian.com',{Authorization:'Basic '+Buffer.from(email+':'+token).toString('base64')},fetcher);
  const ids=await findRules(http,root,expected[0].ruleScope.resources[0],expected);
  const read=async i=>inspect(await http.request(root+'/'+ids[i]),expected[i],ids[i]);
  const before=await Promise.all(ids.map((_,i)=>read(i)));
  const rules=[];
  for(const [i,item] of before.entries()) {
    let result=item.guarded?'ALREADY_GUARDED':'CHANGE_NEEDED';
    if (apply && !item.guarded) {
      requireThat((await read(i)).fingerprint===item.fingerprint,'MANUAL_RULE_CHANGED');
      const updated=await http.request(root+'/'+ids[i],{method:'PUT',body:item.body});
      requireThat(updated?.ruleUuid===ids[i] && (await read(i)).guarded,'MANUAL_READBACK_REQUIRED');
      result='UPDATED_DISABLED';
    }
    rules.push({number:['03','09'][i],result});
  }
  return {mode:apply?'UPDATE_DISABLED_ONLY':'PREVIEW',rules};
}
