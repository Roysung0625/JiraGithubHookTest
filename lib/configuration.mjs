import { requireThat } from './policy.mjs';

// Public templates contain placeholders. Values are supplied only by the protected
// controller environment; this function never reads credential files or networks.
export function runtimePolicy(template, mapping, env) {
  const result = { ...template, jiraMapping: mapping };
  for (const [field, variable] of [['repository', 'POC_REPOSITORY'], ['jiraOrigin', 'JIRA_BASE_URL']]) {
    if (env[variable]) result[field] = env[variable];
  }
  for (const [field, variable] of [['reviewers', 'POC_REVIEWERS_JSON'], ['planApprovers', 'POC_PLAN_APPROVERS_JSON'], ['customerApprovers', 'POC_CUSTOMER_APPROVERS_JSON'], ['dispatchActors', 'POC_DISPATCH_ACTORS_JSON']]) {
    if (!env[variable]) continue;
    let values; try { values = JSON.parse(env[variable]); } catch { throw new Error('ACTOR_CONFIGURATION_INVALID'); }
    requireThat(Array.isArray(values) && values.every(v => typeof v === 'string' && v.length > 0), 'ACTOR_CONFIGURATION_INVALID');
    result[field] = values;
  }
  return result;
}
