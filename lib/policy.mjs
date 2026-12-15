import { createHash } from 'node:crypto';

export class Blocked extends Error {
  constructor(code) { super(code); this.name = 'Blocked'; this.code = code; }
}
export function requireThat(value, code) { if (!value) throw new Blocked(code); }
export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}
export const digest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
export const validSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
export const validKey = value => typeof value === 'string' && /^POC-[1-9][0-9]*$/.test(value);
export function validateTicket(ticket, policy) {
  requireThat(validKey(ticket.key) && ticket.project === policy.project, 'WRONG_PROJECT_OR_KEY');
  requireThat(ticket.synthetic === true && ticket.scope?.synthetic === true, 'SYNTHETIC_ONLY');
  requireThat(typeof ticket.scope.request === 'string' && ticket.scope.request.length > 0 && ticket.scope.request.length < 2000, 'REQUEST_REQUIRED');
  requireThat(typeof ticket.scope.acceptance === 'string' && ticket.scope.acceptance.length > 0, 'ACCEPTANCE_REQUIRED');
  requireThat(Array.isArray(ticket.scope.dependencies) && ticket.scope.dependencies.every(validKey), 'DEPENDENCIES_INVALID');
  requireThat(!ticket.scope.dependencies.includes(ticket.key), 'SELF_DEPENDENCY');
  return digest({ key: ticket.key, scope: ticket.scope });
}
export function approval(evidence, binding, actors, policy, now = Date.now()) {
  requireThat(evidence?.source === 'jira-native' && evidence.decision === 'approved', 'NATIVE_APPROVAL_REQUIRED');
  requireThat(evidence.binding === binding && evidence.id, 'STALE_APPROVAL_CONTEXT');
  requireThat(Array.isArray(evidence.approvers) && evidence.approvers.length > 0, 'APPROVERS_MISSING');
  requireThat(evidence.approvers.every(a => actors.includes(a)), 'UNAUTHORIZED_APPROVER');
  const at = Date.parse(evidence.at);
  requireThat(Number.isFinite(at) && at <= now && now - at <= policy.approvalMaxAgeHours * 3600000, 'APPROVAL_EXPIRED');
  return evidence;
}
export function reviewApproval(pr, reviews, reviewers) {
  const latest = new Map();
  for (const r of [...reviews].sort((a, b) => a.id - b.id)) {
    // A comment is not a dismissal. A later CHANGES_REQUESTED/DISMISSED invalidates approval.
    if (r.state !== 'COMMENTED' && r.state !== 'PENDING') latest.set(r.user, r);
  }
  requireThat(![...latest.values()].some(r => r.state === 'CHANGES_REQUESTED'), 'CHANGES_REQUESTED');
  const approved = [...latest.values()].filter(r => r.state === 'APPROVED' && r.commit === pr.head && r.user !== pr.author && reviewers.includes(r.user));
  requireThat(approved.length > 0, 'INDEPENDENT_CURRENT_SHA_REVIEW_REQUIRED');
  return approved.sort((a, b) => b.id - a.id)[0];
}
export function validatePR(pr, policy, base = 'develop') {
  requireThat(pr.repository === policy.repository && pr.headRepository === policy.repository, 'WRONG_REPOSITORY');
  requireThat(pr.base === base && base !== 'main' && validSha(pr.head) && validSha(pr.baseSha), 'INVALID_PR_BASE');
  requireThat(!pr.draft && pr.state === 'open' && !pr.merged, 'PR_NOT_OPEN');
  if (base === policy.trustedBranch) {
    requireThat(/^feature\/POC-[1-9][0-9]*$/.test(pr.branch), 'INVALID_FEATURE_BRANCH');
    requireThat(pr.files.length > 0 && pr.files.every(f => policy.allowedFeaturePrefixes.some(p => f.path.startsWith(p)) && (!f.previousPath || policy.allowedFeaturePrefixes.some(p => f.previousPath.startsWith(p)))), 'TRUSTED_CODE_CHANGE_FORBIDDEN');
  } else requireThat(/^rc\/[0-9]+\.[0-9]+\.[0-9]+$/.test(pr.branch), 'INVALID_RC_BRANCH');
}
export function candidateTestsVerified(tests, sha, baseSha) {
  return tests?.head === sha && tests.base === baseSha && tests.conclusion === 'success' &&
    tests.trusted === true && tests.wholeCandidate === true && Number.isSafeInteger(tests.runId) && tests.runId > 0;
}
export function testsPassed(tests, sha, baseSha) {
  requireThat(candidateTestsVerified(tests, sha, baseSha), 'EXACT_CANDIDATE_TESTS_REQUIRED');
}
export function validateSelection(selected, tickets, released = []) {
  requireThat(Array.isArray(selected) && selected.length > 0 && selected.length <= 20 && selected.every(validKey) && new Set(selected).size === selected.length, 'SELECTION_INVALID');
  for (const key of selected) {
    const ticket = tickets.find(t => t.key === key);
    requireThat(ticket && validSha(ticket.squashSha), 'DEVELOP_INTEGRATION_MISSING');
    const missing = ticket.scope.dependencies.filter(dep => !selected.includes(dep) && !released.includes(dep));
    requireThat(missing.length === 0, `EXPLICIT_DEPENDENCY_REQUIRED:${key}:${missing.join(',')}`);
  }
  // Preserve explicit user order; never add B when only A/C were requested.
  const order = [];
  const pending = [...selected];
  while (pending.length) {
    const index = pending.findIndex(key => tickets.find(t => t.key === key).scope.dependencies.every(dep => released.includes(dep) || order.includes(dep)));
    requireThat(index >= 0, 'CYCLIC_DEPENDENCY');
    order.push(pending.splice(index, 1)[0]);
  }
  return order;
}
export function releaseBinding(candidate) {
  requireThat(candidate && typeof candidate === 'object', 'CANDIDATE_MISSING');
  return digest({ version: candidate.version, base: candidate.base, sha: candidate.sha, selected: candidate.selected, commits: candidate.commits, reports: candidate.reports, scopeDigests: candidate.scopeDigests, branch: candidate.branch, planEvidence: candidate.planEvidence });
}
export function validateEvent(event, policy) {
  requireThat(event && Object.keys(event).sort().join(',') === 'event,eventId,issueKey,project,repository,runId,sha,synthetic', 'EVENT_SCHEMA');
  requireThat(['request.received', 'branch.created', 'release.succeeded', 'hook.smoke'].includes(event.event), 'EVENT_NOT_ALLOWED');
  requireThat(event.project === policy.project && validKey(event.issueKey) && event.repository === policy.repository && event.synthetic === true, 'EVENT_TARGET');
  requireThat((event.event === 'request.received' ? event.sha === null : validSha(event.sha)) && /^[0-9]+$/.test(String(event.runId)), 'EVENT_EVIDENCE');
  requireThat(event.eventId === digest({ event: event.event, issueKey: event.issueKey, sha: event.sha }), 'EVENT_ID');
  return event;
}
export function notification(event, issueKey, sha, policy, runId) {
  return validateEvent({ event, issueKey, sha, project: policy.project, repository: policy.repository, runId: String(runId), synthetic: true, eventId: digest({ event, issueKey, sha }) }, policy);
}
