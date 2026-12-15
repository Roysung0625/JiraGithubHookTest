import { channelEnabled, notifyCustomer } from './approval-channel.mjs';
import { randomBytes } from 'node:crypto';
import { validHook } from './configuration.mjs';
import { probeJira } from './readiness.mjs';
import { GitHub } from './github.mjs';
import { Jira } from './jira.mjs';
import { GitOps } from './git-ops.mjs';
import { digest, requireThat, validateEvent } from './policy.mjs';

export class Live {
  constructor(policy, env = process.env, fetcher = fetch) {
    this.policy = policy; this.env = env; this.fetcher = fetcher; this.runId = env.GITHUB_RUN_ID;
    this.github = new GitHub(policy, env.GITHUB_TOKEN, fetcher);
    this.jira = new Jira(policy, env.JIRA_EMAIL, env.JIRA_API_TOKEN, fetcher, env.POC_STATE_SIGNING_KEY);
    this.git = new GitOps(policy, env.GITHUB_TOKEN);
  }
  openApp() { return this.github.openApp(this.env.POC_APP_PRIVATE_KEY); }
  closeApp() { return this.github.closeApp(); }
  setApprovalStatus(...args) { return this.github.setApprovalStatus(...args); }
  probeJira() { return probeJira(this.jira,this.policy); }
  async preflight({ smoke = false } = {}) {
    const p = this.policy;
    requireThat(p.liveEnabled === true && this.env.POC_LIVE_ENABLED === 'true', 'LIVE_DISABLED');
    requireThat(p.controllerBranch === 'main' && this.env.GITHUB_REPOSITORY === p.repository && this.env.GITHUB_REF === `refs/heads/${p.controllerBranch}`, 'TRUSTED_DEFAULT_REF_REQUIRED');
    requireThat(this.env.GITHUB_WORKFLOW_REF === `${p.repository}/.github/workflows/control.yml@refs/heads/${p.controllerBranch}`, 'TRUSTED_WORKFLOW_REQUIRED');
    requireThat(p.repository === this.env.POC_REPOSITORY && p.jiraOrigin === this.env.JIRA_BASE_URL && /^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(p.jiraOrigin) && p.project === 'POC' && p.trustedBranch === 'develop' && p.releaseBranch === 'release', 'TARGET_NOT_ALLOWED');
    requireThat(p.secretEnvironmentVerified && p.slackTargetVerified, 'SETUP_EVIDENCE_REQUIRED');
    requireThat(this.env.GITHUB_TOKEN && this.env.JIRA_EMAIL && this.env.JIRA_API_TOKEN && this.env.JIRA_WEBHOOK_URL && this.env.JIRA_WEBHOOK_SECRET, 'SECURE_USER_INPUT_REQUIRED');
    requireThat(/^C[A-Z0-9]{6,}$/.test(p.slackChannel), 'SECURE_USER_INPUT_REQUIRED');
    requireThat(this.env.POC_APP_PRIVATE_KEY && this.env.POC_STATE_SIGNING_KEY?.length >= 32 && p.jiraMapping?.verified, 'SECURE_USER_INPUT_REQUIRED');
    if (!smoke) requireThat(p.protectionsVerified && p.nativeApprovalsVerified && p.reviewers.length === 1 && p.customerApprovers.length === 1 && p.planApprovers.length === 1 && p.dispatchActors.length, 'REAL_APPROVAL_SETUP_REQUIRED');
    requireThat(validHook(this.env.JIRA_WEBHOOK_URL),'WEBHOOK_ORIGIN_FORBIDDEN');
    channelEnabled(p,this.env);
    await this.openApp();
    await this.github.preflight({ smoke });
  }
  requestCustomerDecision(context) {
    return notifyCustomer(this.jira,this.policy,this.env,context,this.fetcher,ms=>this.wait(ms));
  }
  wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  ensureReleasePR(candidate) { return this.github.ensureReleasePR(candidate); }
  async ensureCandidateTests(pr) {
    let t = await this.tests(pr);
    if (t.conclusion === 'not_run') await this.github.dispatchTests(pr.branch, pr.head);
    for (let i = 0; i < 26; i++) {
      if (t.conclusion && t.conclusion !== 'not_run') {
        requireThat(t.conclusion === 'success' && t.trusted, 'RC_TESTS_FAILED');
        return;
      }
      await this.wait(5000);
      t = await this.tests(pr);
    }
    throw new Error('RC_TESTS_PENDING_RERUN_DRAFT_RELEASE');
  }
  checkApproverField(k, phase) { return this.jira.checkApproverField(k,phase); }
  ticket(k) { return this.jira.ticket(k); }
  record(k, n) { return this.jira.record(k, n); }
  save(k, n, v) { return this.jira.save(k, n, v); }
  branch(n) { return this.github.branch(n); }
  isAncestor(base, head) { return this.github.isAncestor(base, head); }
  createBranch(n, s) { return this.github.createBranch(n, s); }
  pr(n) { return this.github.pr(n); }
  reviews(n) { return this.github.reviews(n); }
  tests(p) { return this.github.tests(p); }
  link(key, kind, path) { return this.jira.link(key, kind, path); }
  upsertReport(k, r) { return this.jira.upsertReport(k, r); }
  invalidateReports(k, pr, head, reason) { return this.jira.invalidateReports(k, pr, head, reason); }
  verifySquash(intent, current) { return this.github.verifySquash(intent, current); }
  squashMerge(n, s) { return this.github.squashMerge(n, s); }
  cherryPick(p) { return this.git.cherryPick(p); }
  publishCAS(b, s, branch) { return this.git.publishCAS(b, s, branch); }
  closeTicket(k, c, kind) { return this.jira.closeTicket(k, c, kind); }
  transitionState(k, state) { return this.jira.transitionState(k, state); }
  writeReleasePlan(k, candidate, summary) { return this.jira.writeReleasePlan(k, candidate, summary); }
  assertReleaseFields(k, candidate, summary) { return this.jira.assertReleaseFields(k, candidate, summary); }
  notificationReceipt(k, id) { return this.jira.notificationReceipt(k, id); }
  async releasedKeys() {
    // Conservative initial PoC: dependency must be in the explicit current selection.
    // A prior-release dependency requires adding a verified release-ledger reader first.
    return [];
  }
  async sendNotification(payload) {
    validateEvent(payload, this.policy);
    requireThat(validHook(this.env.JIRA_WEBHOOK_URL), 'WEBHOOK_ORIGIN_FORBIDDEN');
    const url = new URL(this.env.JIRA_WEBHOOK_URL);
    const known = await this.jira.record(payload.issueKey, 'notification-pending');
    if (known) {
      const previous = await this.jira.notificationReceipt(payload.issueKey, known.eventId);
      if (previous && known.eventId === payload.eventId) return;
      requireThat(previous || known.retryAuthorized === true && known.eventId === payload.eventId, 'AMBIGUOUS_DELIVERY_AUDIT_REQUIRED');
    }
    const message = {
      'request.received': '개선 요청이 접수됐습니다.',
      'branch.created': `개발 브랜치 feature/${payload.issueKey} 생성 확인 · ${payload.sha}`,
      'release.succeeded': `release 통합 확인 · ${payload.sha}`,
      'hook.smoke': '연동 확인용 시험 메시지입니다.'
    }[payload.event];
    const challenge = randomBytes(32).toString('hex');
    await this.jira.save(payload.issueKey, 'notification-pending', {
      eventId: payload.eventId, event: payload.event, sha: payload.sha, runId: payload.runId, message, challengeDigest: digest(challenge),
      state: 'sending', retryAuthorized: false
    });
    let response;
    try { response = await this.fetcher(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'X-Automation-Webhook-Token': this.env.JIRA_WEBHOOK_SECRET }, body: JSON.stringify({ ...payload, challenge, message }) }); }
    catch { throw new Error('WEBHOOK_OUTCOME_UNKNOWN_AUDIT_REQUIRED'); }
    requireThat(response.ok, 'WEBHOOK_NOT_CONFIRMED_AUDIT_REQUIRED');
    // Ignore HTTP body: Jira receipt readback + audit + Slack destination are the evidence.
  }
}
