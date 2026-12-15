import { createHmac, timingSafeEqual } from 'node:crypto';
import { approval, requireThat, releaseBinding, digest, validateTicket, validKey } from './policy.mjs';
import { checkPrivateAccess, customerOverview } from './customer-overview.mjs';

const isHex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isId = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);
export const isPhase = phase => phase === 'development' || phase === 'release';
export const maxLife = 72 * 3600_000;

export function validateStart(message) {
  const {issueKey, phase, approvalId, fingerprint, boundAt} = message ?? {};
  requireThat(Object.keys(message ?? {}).length === 5 && validKey(issueKey) && issueKey.length <= 24 && isPhase(phase) &&
    isId(approvalId) && isHex(fingerprint) && typeof boundAt === 'string' && Number.isFinite(Date.parse(boundAt)) &&
    new Date(boundAt).toISOString() === boundAt, 'APP_START_INVALID');
  return message;
}

function mac(raw, key, timestamp) {
  requireThat(isHex(key), 'APP_KEY_REQUIRED');
  return createHmac('sha256', Buffer.from(key,'hex')).update('start-v1.' + timestamp + '.').update(raw).digest();
}
export function signStart(message, key, now) {
  const body = JSON.stringify(validateStart(message));
  const time = String(Math.floor(now/1000));
  return {body, headers: {'content-type':'application/json', 'x-poc-time':time, 'x-poc-signature':mac(body,key,time).toString('hex')}};
}
export function verifyStart(raw, headers, key, now) {
  const time = headers['x-poc-time'];
  const signature = headers['x-poc-signature'];
  requireThat(Buffer.isBuffer(raw) && raw.length <= 2048 && /^\d{10}$/.test(time) && typeof time === 'string' &&
    Math.abs(Math.floor(now/1000) - Number(time)) <= 300 && isHex(signature) &&
    timingSafeEqual(mac(raw,key,time),Buffer.from(signature,'hex')), 'APP_SIGNATURE_INVALID');
  return validateStart(JSON.parse(raw.toString('utf8')));
}

export function channelEnabled(policy, env) {
  if (!env.POC_APPROVAL_ORIGIN && !env.POC_APPROVAL_KEY) return false;
  checkPrivateAccess(policy);
  requireThat(policy.liveEnabled && policy.protectionsVerified && policy.nativeApprovalsVerified &&
    isHex(env.POC_APPROVAL_KEY) && env.POC_APPROVAL_KEY !== env.POC_STATE_SIGNING_KEY &&
    typeof env.POC_STATE_SIGNING_KEY === 'string' && env.POC_STATE_SIGNING_KEY.length >= 32 &&
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(env.POC_APPROVAL_ORIGIN),
    'APP_SETUP_REQUIRED');
  return true;
}

// The protected controller verifies all Jira signatures before creating this
// fingerprint. The miniapp only compares a fresh GET with the signed fingerprint.
// It doesn't need a GitHub credential or the key for writing signed Jira state.
export async function readApproval(jira, policy, key, phase, now) {
  checkPrivateAccess(policy);
  requireThat(validKey(key) && isPhase(phase) && policy.customerApprovers?.length === 1 &&
    policy.planApprovers?.length === 1 && !policy.planApprovers.includes(policy.customerApprovers[0]) &&
    policy.nativeApprovalsVerified && policy.protectionsVerified && policy.jiraMapping?.verified, 'APP_CUSTOMER_REQUIRED');
  const customer = policy.customerApprovers[0];
  const context = await jira.record(key,phase+'-pending-context');
  requireThat(context?.issueKey===key && context.phase===phase && isHex(context.binding) &&
    Number.isFinite(Date.parse(context.boundAt)), 'APP_CONTEXT_CHANGED');
  const ticket = await jira.ticket(key);
  const scope = validateTicket(ticket,policy);
  const native = ticket[phase+'Approval'];
  requireThat(ticket.key === key && native?.source==='jira-native' && isId(native.id) &&
    native.binding===context.binding && ['pending','approved','declined'].includes(native.decision), 'APP_NATIVE_REQUIRED');
  const kind = phase==='release' ? 'release' : 'improvement';
  if (native.decision==='pending') {
    requireThat(ticket.statusId===policy.jiraMapping.statusExamples[kind].customerApproval, 'APP_STAGE_CHANGED');
  }
  await jira.checkApproverField(key,phase);
  const details=await jira.http.request(`/rest/servicedeskapi/request/${key}/approval/${native.id}`);
  validateAssignee(details,policy,phase,native.id,native.decision,context.boundAt);
  const evidence=await jira.record(key,phase==='release'?'candidate':'branch');
  if (phase==='development') {
    const plan=ticket.planApproval;
    if (native.decision==='pending') approval(plan,scope,policy.planApprovers,policy,now);
    requireThat(plan?.id && context.planApprovalId===plan.id && plan.id===evidence?.approvalId &&
      evidence.phase==='created' && evidence.branch==='feature/'+key && evidence.binding===scope &&
      digest({scope,customerPlan:ticket.customerPlan,planApproval:plan.id})===context.binding, 'APP_PLAN_CHANGED');
  } else {
    requireThat(evidence?.binding===context.binding && releaseBinding(evidence)===context.binding &&
      evidence.planEvidence?.scopeDigest===scope, 'APP_SELECTION_CHANGED');
    await jira.assertReleaseFields(key,evidence);
  }
  const overview = customerOverview(ticket,phase,policy,evidence);
  const signatures=[];
  for (const [name,value] of [[phase+'-pending-context',context],[phase==='release'?'candidate':'branch',evidence]]) {
    const wrapped=(await jira.http.request(jira.property(key,name)))?.value;
    requireThat(wrapped?.schema===1 && isHex(wrapped.signature) && digest(value)===digest(wrapped.value) &&
      (!jira.stateKey || wrapped.signature===jira.signature(key,name,value)), 'APP_STATE_CHANGED');
    signatures.push(wrapped.signature);
  }
  const fingerprint=digest({signatures,repository:policy.repository,site:policy.jiraOrigin,customer,context,scope,evidence,overview,
    internal:ticket.planApproval ?? null, stage:details.name,created:details.createdDate.epochMillis});
  const request = validateStart({issueKey:key,phase,approvalId:native.id,boundAt:context.boundAt,fingerprint});
  const expiry = Date.parse(context.boundAt)+maxLife;
  return {request,overview,status:native.decision==='pending' && now>=expiry?'expired':native.decision};
}

export function validateAssignee(details,policy,phase,id,status,boundAt) {
  const assigned=details?.approvers;
  requireThat(details?.name===policy.nativeStages[phase] && String(details.id)===id &&
    Number.isFinite(details.createdDate?.epochMillis) && details.createdDate.epochMillis>=Date.parse(boundAt) &&
    (details.finalDecision??'pending')===status && Array.isArray(assigned) && assigned.length===1 &&
    assigned[0].approver?.accountId===policy.customerApprovers[0] &&
    (assigned[0].approverDecision??'pending')===status, 'APP_NATIVE_ASSIGNEE_MISMATCH');
}

export async function notifyCustomer(jira,policy,env,context,fetcher,wait) {
  if (!channelEnabled(policy,env) || !isPhase(context.phase)) return;
  const {issueKey,phase}=context;
  // Jira may expose the new approval shortly after the transition. Only poll
  // the authoritative record. Never repeat the transition or the outbound POST.
  const delays=[500,1000,2000];
  let result;
  for(let i=0; ; i++) {
    try {result=await readApproval(jira,policy,issueKey,phase,Date.now());break;}
    catch (err) {
      if (err.code!=='APP_NATIVE_REQUIRED' || i>=delays.length || !wait) throw err;
      await wait(delays[i]);
    }
  }
  requireThat(result.request.boundAt===context.boundAt,'APP_CONTEXT_CHANGED');
  if (result.status!=='pending') return;
  const data=signStart(result.request,env.POC_APPROVAL_KEY,Date.now());
  let response;
  try {
    response=await fetcher(env.POC_APPROVAL_ORIGIN+'/approvals/start',{
      ...data,method:'POST',redirect:'error',signal:AbortSignal.timeout(25_000)
    });
  } catch { throw new Error('APP_CONFIRMATION_UNKNOWN_CHECK_RECEIPTS'); }
  requireThat(response.status===202,'APP_CONFIRMATION_REQUIRED');
  const receipt=await response.json().catch(()=>null);
  requireThat(receipt?.sent!==1,'APP_PARTIAL_DELIVERY_CHECK_RECEIPTS');
  requireThat(receipt?.sent===2,'APP_CONFIRMATION_REQUIRED');
}
