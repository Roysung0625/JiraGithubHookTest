import { Http } from '../lib/http.mjs';
import { Jira } from '../lib/jira.mjs';
import { digest, requireThat } from '../lib/policy.mjs';
import { readApproval, validateStart, validateAssignee, maxLife } from '../lib/approval-channel.mjs';

// Read the envelope but never copy the controller's signing key into the bot.
// Hash equality with the authenticated start event is mandatory before use.
class EvidenceReader extends Jira {
  async record(key, name) {
    const entry=await super.record(key,name);
    if (entry===null || name==='scope') return entry;
    requireThat(entry?.schema===1 && /^[0-9a-f]{64}$/.test(entry.signature) && entry.value,'APP_EVIDENCE_INVALID');
    return entry.value;
  }
}
export function createJiraSource({policy,cloudId,email,token,customerToken},{fetcher=fetch,now=Date.now}={}) {
  requireThat(/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(policy.jiraOrigin) &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(cloudId) &&
    email && token && typeof customerToken==='function','APP_JIRA_CONFIGURATION_REQUIRED');
  const jira=new EvidenceReader(policy,email,token,(url,opts)=>{
    requireThat(opts.method==='GET' && url.origin===policy.jiraOrigin,'APP_READ_ONLY');
    return fetcher(url,opts);
  });
  async function inspect(request) {
    validateStart(request);
    const result=await readApproval(jira,policy,request.issueKey,request.phase,now());
    requireThat(digest(result.request)===digest(request),'APP_EVIDENCE_CHANGED');
    return {overview:result.overview,status:result.status};
  }
  async function answer(request,decision) {
    validateStart(request);
    requireThat(['approve','decline'].includes(decision),'APP_DECISION_INVALID');
    const access=await customerToken();
    requireThat(typeof access==='string' && access.length>0 && access!==token && !/\s/.test(access),'APP_CUSTOMER_TOKEN_REQUIRED');
    const customer=new Http('https://api.atlassian.com',{Authorization:'Bearer '+access},fetcher);
    const profile=await customer.request('/me');
    requireThat(profile.account_id===policy.customerApprovers[0],'APP_CUSTOMER_IDENTITY_INVALID');
    const resources=await customer.request('/oauth/token/accessible-resources');
    requireThat(Array.isArray(resources) && resources.some(r=>r.id===cloudId && r.url===policy.jiraOrigin),'APP_CLOUD_MISMATCH');
    const latest=await inspect(request);
    requireThat(latest.status==='pending','APP_APPROVAL_CLOSED');
    const {issueKey,phase,approvalId,boundAt}=request;
    const path=`/ex/jira/${cloudId}/rest/servicedeskapi/request/${issueKey}/approval/${approvalId}`;
    const record=await customer.request(path);
    validateAssignee(record,policy,phase,approvalId,'pending',boundAt);
    requireThat(record.canAnswerApproval===true && now()<Date.parse(boundAt)+maxLife,'APP_ANSWER_FORBIDDEN');
    // No fallback to the agent or replay on transport error. The engine reads
    // Jira again even if this call loses its response.
    await customer.request(path,{method:'POST',body:{decision}});
  }
  return {inspect,answer};
}
