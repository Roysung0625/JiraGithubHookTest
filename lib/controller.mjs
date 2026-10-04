import { approval, digest, requireThat, reviewApproval, validatePR, validateTicket, testsPassed, validateSelection, releaseBinding, notification, validSha } from './policy.mjs';

export class Controller {
  constructor(io, policy, now = () => Date.now()) { this.io = io; this.policy = policy; this.now = now; }
  async ticket(key) { const t = await this.io.ticket(key); validateTicket(t, this.policy); return t; }
  async bindApproval(key, phase) {
    requireThat(['plan', 'development', 'release'].includes(phase), 'APPROVAL_PHASE_INVALID');
    const t = await this.ticket(key);
    const candidate = phase === 'release' ? await this.io.record(key, 'candidate') : null;
    if (phase === 'release') requireThat(candidate?.binding === releaseBinding(candidate), 'CANDIDATE_INVALID');
    const context = { issueKey: key, phase, binding: candidate?.binding ?? validateTicket(t, this.policy), boundAt: new Date(this.now()).toISOString() };
    await this.io.save(key, `${phase}-pending-context`, context);
    // This is only a binding request. The Jira rule must associate the newly created native approval ID.
    return context;
  }
  async emit(event, key, sha) {
    const payload = notification(event, key, sha, this.policy, this.io.runId);
    // HTTP acceptance is not completion. Receipt and downstream evidence are separate.
    const receipt = await this.io.notificationReceipt(key, payload.eventId);
    if (receipt?.eventId === payload.eventId && receipt.applied === true) return receipt;
    await this.io.sendNotification(payload);
    const after = await this.io.notificationReceipt(key, payload.eventId);
    requireThat(after?.eventId === payload.eventId && after.applied === true, 'WEBHOOK_UNCONFIRMED_RECONCILE_BEFORE_RESEND');
    return after;
  }
  async prepare(key) {
    const t = await this.ticket(key);
    const binding = validateTicket(t, this.policy);
    approval(t.planApproval, binding, this.policy.planApprovers, this.policy, this.now());
    const base = await this.io.branch(this.policy.trustedBranch);
    requireThat(validSha(base), 'BASE_MISSING');
    const branch = `feature/${key}`;
    const previous = await this.io.record(key, 'branch');
    const existing = await this.io.branch(branch);
    // Persist intent first; a retry must not replace the original base with today's develop.
    const intent = previous ?? { branch, base, binding, phase: 'intent' };
    requireThat(intent.binding === binding, 'BRANCH_SCOPE_CHANGED_REPLAN_REQUIRED');
    if (!previous) await this.io.save(key, 'branch', intent);
    if (!existing) await this.io.createBranch(branch, intent.base);
    const created = await this.io.branch(branch);
    requireThat(created === intent.base || (previous?.phase === 'created'), 'BRANCH_NAME_COLLISION');
    await this.io.save(key, 'branch', { ...intent, phase: 'created' });
    await this.emit('branch.created', key, intent.base);
    return { branch, base: intent.base };
  }
  async syncPR(prNumber) {
    const pr = await this.io.pr(prNumber);
    validatePR({ ...pr, draft: false, state: 'open', merged: false }, this.policy, this.policy.trustedBranch);
    const key = pr.branch.slice('feature/'.length);
    const ticket = await this.ticket(key);
    if (pr.merged && await this.io.record(key, 'develop-intent')) return this.mergeDevelop(prNumber);
    await this.io.invalidateReports(key, prNumber, pr.state === 'open' && !pr.draft ? pr.head : null, 'PR head/state changed; current approval must be revalidated.');
    const report = { marker: `poc:draft:pr:${pr.number}`, request: ticket.scope.request, scope: ticket.scope, pr: pr.number,
      files: pr.files, test: pr.state === 'open' ? await this.io.tests(pr) : { conclusion: 'not_run' }, approval: null,
      integration: pr.merged ? 'untracked merge observed; reconciliation required; no integration receipt fabricated' : `PR ${pr.state}; draft=${pr.draft}; no integration performed`,
      remaining: ['native plan/development approval', 'independent current-SHA PR review', 'verified develop receipt', 'candidate tests and customer release approval', 'release integration'] };
    await this.io.upsertReport(key, report);
    if (pr.state === 'open' && !pr.draft && this.policy.nativeApprovalsVerified) {
      const binding = validateTicket(ticket, this.policy);
      approval(ticket.planApproval, binding, this.policy.planApprovers, this.policy, this.now());
      approval(ticket.developmentApproval, binding, this.policy.customerApprovers, this.policy, this.now());
      await this.io.transitionState?.(key, 'codeReview');
    }
    return report;
  }
  async reviewed(prNumber) {
    const pr = await this.io.pr(prNumber);
    requireThat(pr.repository === this.policy.repository && pr.headRepository === this.policy.repository && /^feature\/POC-[1-9][0-9]*$/.test(pr.branch), 'WRONG_REPOSITORY_OR_FEATURE');
    const key = pr.branch.slice('feature/'.length);
    let t, review;
    try {
      validatePR(pr, this.policy, this.policy.trustedBranch);
      t = await this.ticket(key);
      const binding = validateTicket(t, this.policy);
      approval(t.planApproval, binding, this.policy.planApprovers, this.policy, this.now());
      approval(t.developmentApproval, binding, this.policy.customerApprovers, this.policy, this.now());
      review = reviewApproval(pr, await this.io.reviews(prNumber), this.policy.reviewers);
    } catch (error) {
      if (!pr.merged) await this.io.invalidateReports(key, prNumber, null, 'Approval no longer authorizes the current PR. Reapproval required.');
      throw error;
    }
    await this.io.invalidateReports(key, prNumber, pr.head, 'Superseded SHA. This historical report no longer authorizes integration.');
    const tests = await this.io.tests(pr);
    const report = {
      marker: `poc:pr:${pr.number}:sha:${pr.head}`,
      request: t.scope.request, scope: t.scope, pr: pr.number,
      files: pr.files, test: tests, approval: { reviewer: review.user, at: review.at, sha: review.commit, id: review.id },
      integration: 'pending develop integration', remaining: tests?.conclusion === 'success' ? ['customer release approval', 'release integration'] : ['passing candidate tests', 'develop integration', 'customer release approval', 'release integration']
    };
    await this.io.upsertReport(key, report);
    return { pr, t, review, tests, report };
  }
  async mergeDevelop(prNumber) {
    // Recovery after successful merge followed by a network/Jira failure does not merge again.
    const current = await this.io.pr(prNumber);
    const key = current.branch.slice('feature/'.length);
    requireThat(/^POC-[1-9][0-9]*$/.test(key), 'INVALID_FEATURE_BRANCH');
    const intent = await this.io.record(key, 'develop-intent');
    if (current.merged) {
      requireThat(intent && intent.pr === prNumber && current.head === intent.head && current.base === this.policy.trustedBranch && current.repository === this.policy.repository && current.headRepository === this.policy.repository && validSha(current.mergeSha), 'UNTRACKED_MERGE');
      const receipt = { pr: prNumber, head: current.head, squashSha: current.mergeSha, scopeDigest: intent.scopeDigest, report: intent.report, phase: 'merged' };
      await this.io.save(key, 'develop', receipt);
      await this.io.upsertReport(key, { ...intent.report, integration: `develop merged: ${receipt.squashSha}`, remaining: ['customer release approval', 'release integration'] });
      await this.io.transitionState?.(key, 'releaseWaiting');
      return receipt;
    }
    const initial = await this.reviewed(prNumber);
    testsPassed(initial.tests, initial.pr.head, initial.pr.baseSha);
    const final = await this.reviewed(prNumber); // Re-fetch all current approval/review/test evidence.
    requireThat(final.pr.head === initial.pr.head && final.pr.baseSha === initial.pr.baseSha, 'PR_CHANGED_DURING_GATE');
    testsPassed(final.tests, final.pr.head, final.pr.baseSha);
    requireThat(await this.io.branch(this.policy.trustedBranch) === final.pr.baseSha, 'BASE_MOVED');
    await this.io.save(key, 'develop-intent', { pr: prNumber, head: final.pr.head, base: final.pr.baseSha, scopeDigest: validateTicket(final.t, this.policy), report: final.report });
    // Adapter requires strict branch protection and server-side expected head SHA.
    const merged = await this.io.squashMerge(prNumber, final.pr.head);
    requireThat(merged.merged === true && validSha(merged.sha), 'DEVELOP_MERGE_NOT_CONFIRMED');
    const readback = await this.io.pr(prNumber);
    requireThat(readback.merged && readback.mergeSha === merged.sha, 'DEVELOP_READBACK_MISMATCH');
    return this.mergeDevelop(prNumber);
  }
  async buildCandidate(releaseKey, version, selected) {
    requireThat(/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version), 'VERSION_INVALID');
    await this.ticket(releaseKey);
    const tickets = [];
    for (const key of selected) {
      const t = await this.ticket(key);
      const record = await this.io.record(key, 'develop');
      requireThat(record?.scopeDigest === validateTicket(t, this.policy), 'SCOPE_CHANGED_AFTER_DEVELOP');
      tickets.push({ ...t, squashSha: record.squashSha, integratedReport: record.report ?? null, integratedPR: record.pr ?? null, integratedHead: record.head ?? null });
    }
    const released = await this.io.releasedKeys();
    const order = validateSelection(selected, tickets, released);
    const base = await this.io.branch(this.policy.releaseBranch);
    requireThat(validSha(base), 'RELEASE_BASE_MISSING');
    const commits = order.map(key => { const t = tickets.find(t => t.key === key); return { key, sha: t.squashSha, pr: t.integratedPR, head: t.integratedHead }; });
    const reports = Object.fromEntries(tickets.filter(t => t.integratedReport).map(t => [t.key, t.integratedReport]));
    const scopeDigests = Object.fromEntries(tickets.map(t => [t.key, validateTicket(t, this.policy)]));
    const plan = { version, selected: [...selected], base, commits, reports, scopeDigests, branch: `rc/${version}` };
    const old = await this.io.record(releaseKey, 'candidate');
    if (old) {
      requireThat(digest(old.plan) === digest(plan), 'CANDIDATE_CHANGED_NEW_VERSION_REQUIRED');
      requireThat(await this.io.branch(plan.branch) === old.sha, 'RC_MOVED');
      return old;
    }
    const sha = await this.io.cherryPick(plan); // starts at release base; never merges develop
    requireThat(validSha(sha), 'CANDIDATE_BUILD_FAILED');
    const candidate = { ...plan, plan, sha };
    candidate.binding = releaseBinding(candidate);
    await this.io.save(releaseKey, 'candidate', candidate);
    return candidate;
  }
  async publishRelease(releaseKey, prNumber) {
    const ticket = await this.ticket(releaseKey);
    const candidate = await this.io.record(releaseKey, 'candidate');
    requireThat(candidate?.binding === releaseBinding(candidate) && validSha(candidate?.sha), 'CANDIDATE_INVALID');
    const prior = await this.io.record(releaseKey, 'release-intent');
    const integrated = await this.io.record(releaseKey, 'release-integrated');
    const releaseHead = await this.io.branch(this.policy.releaseBranch);
    if (integrated?.binding === candidate.binding && integrated.pr === prNumber && integrated.sha === candidate.sha) {
      return this.completeRelease(releaseKey, candidate);
    }
    if (prior?.binding === candidate.binding && prior.pr === prNumber &&
      (releaseHead === candidate.sha || await this.io.isAncestor(candidate.sha, releaseHead))) {
      await this.io.save(releaseKey, 'release-integrated', { binding: candidate.binding, sha: candidate.sha, pr: prNumber });
      return this.completeRelease(releaseKey, candidate); // partial Jira/Slack recovery only
    }
    requireThat(releaseHead === candidate.base, 'RELEASE_BASE_MOVED_REAPPROVAL_REQUIRED');
    await this.io.assertReleaseFields?.(releaseKey, candidate);
    approval(ticket.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
    const pr = await this.io.pr(prNumber);
    validatePR(pr, this.policy, this.policy.releaseBranch);
    requireThat(pr.head === candidate.sha && pr.baseSha === candidate.base && pr.branch === candidate.branch, 'RELEASE_PR_MISMATCH');
    for (const key of candidate.selected) requireThat(validateTicket(await this.ticket(key), this.policy) === candidate.scopeDigests[key], 'RELEASE_SCOPE_CHANGED');
    testsPassed(await this.io.tests(pr), candidate.sha, candidate.base);
    const latest = await this.ticket(releaseKey);
    approval(latest.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
    const latestCandidate = await this.io.record(releaseKey, 'candidate');
    requireThat(latestCandidate && digest(latestCandidate) === digest(candidate), 'CANDIDATE_CHANGED_REAPPROVAL_REQUIRED');
    await this.io.assertReleaseFields?.(releaseKey, candidate);
    requireThat(await this.io.branch(candidate.branch) === candidate.sha, 'APPROVED_SHA_MOVED');
    requireThat(await this.io.branch(this.policy.releaseBranch) === candidate.base, 'RELEASE_BASE_MOVED_REAPPROVAL_REQUIRED');
    await this.io.save(releaseKey, 'release-intent', { binding: candidate.binding, pr: prNumber });
    await this.io.publishCAS(candidate.base, candidate.sha, candidate.branch);
    requireThat(await this.io.branch(this.policy.releaseBranch) === candidate.sha, 'RELEASE_INTEGRATION_UNCONFIRMED');
    await this.io.save(releaseKey, 'release-integrated', { binding: candidate.binding, sha: candidate.sha, pr: prNumber });
    return this.completeRelease(releaseKey, candidate);
  }
  async completeRelease(releaseKey, candidate) {
    const integrated = await this.io.record(releaseKey, 'release-integrated');
    requireThat(integrated?.binding === candidate.binding && integrated.sha === candidate.sha, 'RELEASE_RECEIPT_REQUIRED');
    const current = await this.io.branch(this.policy.releaseBranch);
    requireThat(current === candidate.sha || await this.io.isAncestor(candidate.sha, current), 'RELEASE_HISTORY_CHANGED_RECONCILE');
    // Individual ticket receipts allow retry after a partial failure without closing unselected B.
    for (const key of candidate.selected) {
      const done = await this.io.record(key, 'release');
      if (done?.binding !== candidate.binding) {
        requireThat(validateTicket(await this.ticket(key), this.policy) === candidate.scopeDigests[key], 'SCOPE_CHANGED_BEFORE_COMPLETION');
        await this.io.closeTicket(key, candidate);
        const report = candidate.reports?.[key];
        const commit = candidate.commits.find(item => item.key === key);
        if (report) {
          requireThat(report.pr === commit.pr && report.approval.sha === commit.head && report.marker === `poc:pr:${commit.pr}:sha:${commit.head}`, 'RELEASE_REPORT_SNAPSHOT_MISMATCH');
          await this.io.upsertReport(key, { ...report, integration: `release ${candidate.version} integrated: ${candidate.sha}`, remaining: [] });
        }
        await this.io.save(key, 'release', { binding: candidate.binding, sha: candidate.sha, version: candidate.version });
      }
    }
    await this.emit('release.succeeded', releaseKey, candidate.sha);
    await this.io.save(releaseKey, 'release', { binding: candidate.binding, sha: candidate.sha, selected: candidate.selected, phase: 'complete' });
    return { sha: candidate.sha, selected: candidate.selected, phase: 'complete' };
  }
}
