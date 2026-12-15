import { channelEnabled } from './approval-channel.mjs';
import { runtimePolicy, validHook } from './configuration.mjs';
import { requireThat } from './policy.mjs';

// Offline shape check. No API, file or token values are returned.
export function auditSettings(template, mapping, env) {
  const blockers = new Set();
  const required = ['POC_REPOSITORY','JIRA_BASE_URL','POC_SETUP_JSON','POC_REVIEWERS_JSON',
    'POC_DISPATCH_ACTORS_JSON','POC_PLAN_APPROVERS_JSON','POC_CUSTOMER_APPROVERS_JSON','POC_SLACK_CHANNEL',
    'POC_STATE_SIGNING_KEY','POC_APP_PRIVATE_KEY','JIRA_WEBHOOK_SECRET','JIRA_API_TOKEN','JIRA_EMAIL','JIRA_WEBHOOK_URL'];
  for (const key of required) {
    const v = env[key];
    if (!v?.trim() || v === 'USER_SECURE_INPUT_ONLY' || v === '[]') blockers.add(key);
  }
  if (!validHook(env.JIRA_WEBHOOK_URL)) blockers.add('JIRA_WEBHOOK_URL');
  if (!/^C[A-Z0-9]{6,}$/.test(env.POC_SLACK_CHANNEL ?? '')) blockers.add('POC_SLACK_CHANNEL');
  if ((env.POC_STATE_SIGNING_KEY?.trim()?.length ?? 0) < 32) blockers.add('POC_STATE_SIGNING_KEY');
  if (env.POC_SETUP_JSON) {
    try {
      const p = runtimePolicy(template,mapping,{ ...env, POC_LIVE_ENABLED:'true' });
      if (env.POC_APPROVAL_ORIGIN || env.POC_APPROVAL_KEY) {
        try {channelEnabled(p,env);} catch {blockers.add('APP_SETUP_REQUIRED');}
      }
      if (!p.nativeApprovalsVerified || !p.protectionsVerified) blockers.add('POC_SETUP_JSON');
      if (p.reviewers.length !== 1) blockers.add('POC_REVIEWERS_JSON');
      if (!p.dispatchActors.length) blockers.add('POC_DISPATCH_ACTORS_JSON');
    } catch (error) {
      const code = /^(?:SETUP|ACTOR|ROLE)_[A-Z_]+$/.test(error.message) ? error.message : 'INVALID';
      blockers.add('POC_SETUP_JSON/' + code);
    }
  }
  return { readyForRemoteCheck: blockers.size === 0, liveEnabled: env.POC_LIVE_ENABLED === 'true',
    remoteCheck:'NOT_RUN', blockers:[...blockers] };
}

export async function probeJira(jira, policy) {
  const m = policy.jiraMapping;
  requireThat(m?.enabled && m.verified && policy.project === 'POC','JIRA_MAPPING_NOT_VERIFIED');
  const get = path => jira.http.request(path);
  const actor = await get('/rest/api/3/myself');
  requireThat(actor.active === true && actor.accountId && !policy.customerApprovers.includes(actor.accountId), 'JIRA_AGENT_INVALID');
  const root = '/rest/servicedeskapi/servicedesk/' + m.serviceDeskId;
  const desk = await get(root);
  requireThat(desk.projectKey === policy.project && String(desk.id) === m.serviceDeskId, 'JSM_PROJECT_MISMATCH');
  const groups = await get('/rest/api/3/project/' + policy.project + '/statuses');
  let forms = 0;
  for (const kind of ['improvement','release']) {
    const {issueTypeId, requestTypeId} = m.requestTypes[kind];
    const path = root + '/requesttype/' + requestTypeId;
    const type = await get(path);
    requireThat(String(type.id) === requestTypeId && String(type.serviceDeskId) === m.serviceDeskId &&
      String(type.issueTypeId) === issueTypeId, 'JSM_REQUEST_TYPE_INVALID');
    const fields = (await get(path+'/field')).requestTypeFields;
    requireThat(Object.values(m.scopeFields[kind]).every(id => fields?.some(f=>f.fieldId === id)),'JSM_FORM_FIELDS_MISSING');
    const statuses = groups.find(g=>String(g.id) === issueTypeId)?.statuses;
    const expected = m.statusExamples[kind];
    const names = kind === 'improvement' ? {
      [m.transitions.planReview.targetStatusId]: policy.nativeStages.plan,
      [m.transitions.requestDevelopment.fromStatusIds[0]]: '브랜치 준비',
      [expected.customerApproval]: policy.nativeStages.development
    } : { [expected.customerApproval]: policy.nativeStages.release };
    for (const id of new Set([...Object.values(expected),...Object.keys(names)])) {
      const s = statuses?.find(s=>String(s.id)===id);
      requireThat(s && (!names[id] || names[id]===s.name) &&
        (s.statusCategory?.key === 'done') === (id === expected.done || id === expected.declined), 'JIRA_WORKFLOW_STATUS_MISMATCH');
    }
    forms++;
  }
  return { forms, statusMapping:'PASS', actualTransitions:'CHECK_AT_USE', approvals:'NOT_RUN' };
}
