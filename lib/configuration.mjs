import { checkPrivateAccess } from './customer-overview.mjs';
import { requireThat } from './policy.mjs';

export function validHook(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://api-private.atlassian.com' &&
      /^\/automation\/webhooks\/jira\/a\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+$/.test(url.pathname) &&
      !url.search && !url.hash && !url.username && !url.password;
  } catch { return false; }
}

// Public templates contain placeholders. Values are supplied only by the protected
// controller environment; this function never reads credential files or networks.
export function runtimePolicy(template, mapping, env) {
  const result = { ...template, jiraMapping: mapping, slackChannel: env.POC_SLACK_CHANNEL };
  for (const [field, variable] of [['repository', 'POC_REPOSITORY'], ['jiraOrigin', 'JIRA_BASE_URL']]) {
    if (env[variable]) result[field] = env[variable];
  }
  for (const [field, variable] of [['reviewers', 'POC_REVIEWERS_JSON'], ['planApprovers', 'POC_PLAN_APPROVERS_JSON'], ['customerApprovers', 'POC_CUSTOMER_APPROVERS_JSON'], ['dispatchActors', 'POC_DISPATCH_ACTORS_JSON']]) {
    if (!env[variable]) continue;
    let values; try { values = JSON.parse(env[variable]); } catch { throw new Error('ACTOR_CONFIGURATION_INVALID'); }
    requireThat(Array.isArray(values) && values.every(v => typeof v === 'string' && v.length > 0), 'ACTOR_CONFIGURATION_INVALID');
    result[field] = values;
  }
  if (!env.POC_SETUP_JSON || env.POC_LIVE_ENABLED !== 'true') return result;
  let input;
  try { input = JSON.parse(env.POC_SETUP_JSON); } catch { throw new Error('SETUP_JSON_INVALID'); }
  const approvals = ['secretEnvironmentVerified', 'slackTargetVerified', 'protectionsVerified', 'nativeApprovalsVerified', 'mappingVerified'];
  const privateFields = ['privateCode','customerPortalOnlyVerified','customerGithubLogin','customerHasNoGithubAccount'];
  const allowed = [...privateFields, ...approvals, 'repository', 'jiraOrigin', 'project', 'appId', 'installationId', 'transitions', 'statuses', 'planApproverField', 'nativeStages', 'ownerType'];
  requireThat(input && Object.keys(input).every(k => allowed.includes(k)) &&
    ['project', 'repository', 'jiraOrigin'].every(k => input[k] === result[k]) &&
    /^[a-zA-Z0-9-]+\/JiraGithubHookTest$/.test(result.repository) &&
    /^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(result.jiraOrigin), 'SETUP_SCOPE_INVALID');
  requireThat(['User','Organization'].includes(input.ownerType ?? 'User'), 'SETUP_OWNER_INVALID');
  requireThat(approvals.every(k => typeof input[k] === 'boolean') && input.secretEnvironmentVerified &&
    input.slackTargetVerified && input.mappingVerified, 'SETUP_ATTESTATION_REQUIRED');
  requireThat([input.appId, input.installationId].every(id => Number.isSafeInteger(id) && id > 0) &&
    input.appId !== 15368, 'SETUP_APP_REQUIRED');
  requireThat(!result.planApprovers.some(a => result.customerApprovers.includes(a)), 'ROLE_SEPARATION_REQUIRED');
  const privateCode = env.POC_PRIVATE_CODE === 'true';
  requireThat((input.privateCode ?? false) === privateCode, 'PRIVATE_CODE_MODE_MISMATCH');
  if (privateCode) {
    checkPrivateAccess(input);
    requireThat(input.nativeApprovalsVerified && input.protectionsVerified, 'PRIVATE_CODE_PROTECTION_REQUIRED');
    for (const field of privateFields) result[field] = input[field];
  } else {
    requireThat(!env.POC_APPROVAL_ORIGIN && !env.POC_APPROVAL_KEY &&
      privateFields.slice(1).every(k=>input[k]===undefined), 'PRIVATE_CODE_REQUIRED');
  }
  const transitions = structuredClone(mapping.transitions);
  const approverFields = {...mapping.approverFieldExamples, plan:input.planApproverField};
  if (input.nativeApprovalsVerified) {
    requireThat(/^customfield_[1-9]\d*$/.test(input.planApproverField ?? '') &&
      new Set(Object.values(approverFields)).size === 3, 'SETUP_APPROVER_FIELD_INVALID');
    const statuses = input.statuses ?? {};
    const known = Object.values(mapping.statusExamples).flatMap(group => Object.values(group));
    const additions = [statuses.planReview, statuses.branchReady];
    requireThat(additions[0] !== additions[1] &&
      additions.every(id => typeof id === 'string' && /^[1-9]\d*$/.test(id) && !known.includes(id)), 'SETUP_STATUSES_INVALID');
    requireThat(result.customerApprovers.length === 1 && result.planApprovers.length === 1, 'ROLE_SEPARATION_REQUIRED');
    transitions.planReview.targetStatusId = statuses.planReview;
    transitions.requestDevelopment.fromStatusIds = [statuses.branchReady];
  }
  for (const [name, transition] of Object.entries(transitions)) {
    const id = input.transitions?.[name];
    if (!input.nativeApprovalsVerified && !id) continue;
    requireThat(typeof id === 'string' && /^[1-9]\d*$/.test(id) && id !== transition.targetStatusId, 'SETUP_TRANSITION_INVALID');
    transition.id = id;
  }
  const stages = input.nativeStages ?? result.nativeStages;
  requireThat(['plan', 'development', 'release'].every(k => typeof stages[k] === 'string' && stages[k].trim()) &&
    new Set([stages.plan, stages.development, stages.release]).size === 3, 'SETUP_STAGES_INVALID');
  return { ...result, ownerType: input.ownerType ?? 'User', liveEnabled: true, secretEnvironmentVerified: true, slackTargetVerified: true,
    protectionsVerified: input.protectionsVerified, nativeApprovalsVerified: input.nativeApprovalsVerified,
    nativeStages: stages, appId: input.appId, installationId: input.installationId,
    jiraMapping: { ...mapping, transitions, approverFields, enabled: true, verified: true } };
}
