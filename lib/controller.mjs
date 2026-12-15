import { customerOverview, portalRelease } from './customer-overview.mjs';
import { handleEvent } from './events.mjs';
import { approval, digest, requireThat, reviewApproval, validatePR, validateTicket, candidateTestsVerified, testsPassed, validateSelection, releaseBinding, notification, validSha, validKey } from './policy.mjs';

import { validateSnapshot, testReference, planSummary, planComment } from './release-plan.mjs';
import { excerpt } from './report.mjs';

export class Controller {
  constructor(io, policy, now = () => Date.now()) { this.io = io; this.policy = policy; this.now = now; }
  handle(name, event) { return handleEvent(this, name, event); }
  async ticket(key) { const t = await this.io.ticket(key); validateTicket(t, this.policy); return t; }
  developmentBinding(t) {
    const scope = validateTicket(t, this.policy);
    if (!this.policy.nativeApprovalsVerified || !t.scope.form) return scope;
    requireThat(t.customerPlan?.id && t.customerPlan?.text, 'CUSTOMER_PLAN_REQUIRED');
    return digest({scope, customerPlan:t.customerPlan, planApproval:t.planApproval?.id});
  }
  approvedScope(t) {
    if (!this.policy.nativeApprovalsVerified || !t.scope.form) return validateTicket(t, this.policy);
    return digest({development:this.developmentBinding(t),customer:this.policy.customerApprovers,
      customerDecision:t.developmentApproval,internalDecision:t.planApproval});
  }
  async bindApproval(key, phase) {
    requireThat(['plan', 'development', 'release'].includes(phase), 'APPROVAL_PHASE_INVALID');
    const t = await this.ticket(key);
    if (t.scope.form) {
      requireThat(phase === 'release' ? t.scope.form.kind === 'release' : t.scope.form.kind === 'improvement', 'APPROVAL_KIND_INVALID');
      if (phase === 'plan') requireThat(t.scope.plan?.text, 'INTERNAL_PLAN_REQUIRED');
      if (phase === 'development') {
        await this.checkBranch(t);
        approval(t.planApproval, validateTicket(t, this.policy), this.policy.planApprovers, this.policy, this.now());
      }
    }
    const candidate = phase === 'release' ? await this.io.record(key, 'candidate') : null;
    if (phase === 'release') requireThat(candidate?.binding === releaseBinding(candidate), 'CANDIDATE_INVALID');
    if (phase === 'release') {
      requireThat(candidate.planEvidence, 'RELEASE_PLAN_REQUIRED');
      requireThat(validateTicket(t, this.policy) === candidate.planEvidence.scopeDigest, 'RELEASE_PLAN_CHANGED');
      await this.io.assertReleaseFields?.(key, candidate);
    }
    if (this.policy.privateCode && phase !== 'plan') customerOverview(t,phase,this.policy,candidate);
    const context = { issueKey: key, phase, binding: candidate?.binding ?? (phase === 'development' ? this.developmentBinding(t) : validateTicket(t, this.policy)), boundAt: new Date(this.now()).toISOString() };
    const previous = await this.io.record(key, `${phase}-pending-context`);
    if (phase === 'development') {
      context.planApprovalId = t.planApproval?.id;
      if (t.developmentApproval?.decision === 'declined') {
        requireThat(previous && previous.planApprovalId !== context.planApprovalId, 'REAPPROVE_PLAN_REQUIRED');
      }
    }
    const state = {plan:'planReview', development:'requestDevelopment', release:'requestRelease'}[phase];
    const move = this.policy.nativeApprovalsVerified && t.scope.form && this.policy.jiraMapping?.enabled;
    const source = move && this.policy.jiraMapping.transitions[state].fromStatusIds;
    const same = previous?.binding === context.binding;
    const decision = t[`${phase}Approval`]?.decision;
    if (same && phase === 'plan' && move && source.includes(t.statusId) &&
        t.developmentApproval?.decision === 'declined' && decision === 'approved') {
      throw new Error('REVISED_PLAN_REQUIRED');
    }
    if (same && decision !== 'declined') {
      if (move && source.includes(t.statusId) && !decision) {
        await this.io.checkApproverField?.(key, phase);
        await this.io.transitionState(key, state);
      }
      if (move && phase!=='plan' && (!decision || decision==='pending')) await this.io.requestCustomerDecision?.(previous);
      return previous;
    }
    if (move) requireThat(!source.length || source.includes(t.statusId), 'APPROVAL_SOURCE_STATUS');
    if (this.policy.nativeApprovalsVerified) await this.io.checkApproverField?.(key,phase);
    await this.io.save(key, `${phase}-pending-context`, context);
    if (move) await this.io.transitionState(key, state);
    if (move && phase!=='plan') await this.io.requestCustomerDecision?.(context);
    return context;
  }
  async emit(event, key, sha) {
    const payload = notification(event, key, sha, this.policy, this.io.runId);
    // HTTP acceptance is not completion. Receipt and downstream evidence are separate.
    const receipt = await this.io.notificationReceipt(key, payload.eventId);
    if (receipt?.eventId === payload.eventId && receipt.applied === true) return receipt;
    await this.io.sendNotification(payload);
    for (const delay of [0, 500, 1000, 2000, 4000, 8000]) {
      if (delay) await this.io.wait?.(delay);
      const after = await this.io.notificationReceipt(key, payload.eventId);
      if (after?.eventId === payload.eventId && after.applied === true) return after;
    }
    requireThat(false, 'WEBHOOK_UNCONFIRMED_RECONCILE_BEFORE_RESEND');
  }
  async checkBranch(t) {
    requireThat(t.status !== 'done', 'TICKET_ALREADY_DONE');
    if (!t.scope.form) return;
    const branch = await this.io.record(t.key, 'branch');
    requireThat(branch?.phase === 'created' && branch.branch === `feature/${t.key}` &&
      branch.binding === validateTicket(t, this.policy) && branch.approvalId === t.planApproval?.id, 'BRANCH_RECEIPT_REQUIRED');
  }
  async developmentGate(t) {
    await this.checkBranch(t);
    const binding = validateTicket(t, this.policy);
    approval(t.planApproval, binding, this.policy.planApprovers, this.policy, this.now());
    approval(t.developmentApproval, this.developmentBinding(t), this.policy.customerApprovers, this.policy, this.now());
    if (t.scope.form && this.policy.nativeApprovalsVerified) {
      const states = this.policy.jiraMapping.statusExamples.improvement;
      requireThat([states.developing, states.codeReview].includes(t.statusId), 'DEVELOPMENT_STATUS_REQUIRED');
    }
    return binding;
  }
  async prepare(key) {
    const t = await this.ticket(key);
    const binding = validateTicket(t, this.policy);
    approval(t.planApproval, binding, this.policy.planApprovers, this.policy, this.now());
    requireThat(t.status !== 'done', 'TICKET_ALREADY_DONE');
    if (t.scope.form) requireThat(t.scope.form.kind === 'improvement' && t.scope.plan?.text, 'INTERNAL_PLAN_REQUIRED');
    const base = await this.io.branch(this.policy.trustedBranch);
    requireThat(validSha(base), 'BASE_MISSING');
    const branch = `feature/${key}`;
    const previous = await this.io.record(key, 'branch');
    const existing = await this.io.branch(branch);
    const allowed = this.policy.jiraMapping?.transitions?.requestDevelopment?.fromStatusIds;
    if (t.scope.form && this.policy.nativeApprovalsVerified && allowed?.length && !allowed.includes(t.statusId)) {
      // Duplicate delivery after the handoff is a read-only check of the existing result.
      requireThat(existing && previous?.phase === 'created' && previous.binding === binding &&
        previous.approvalId === t.planApproval.id && previous.branch === branch, 'BRANCH_PREPARATION_REQUIRED');
      return { branch, base: previous.base };
    }
    // Persist intent first; a retry must not replace the original base with today's develop.
    requireThat(previous || !existing, 'BRANCH_NAME_COLLISION');
    requireThat(previous?.phase !== 'created' || existing, 'BRANCH_DISAPPEARED');
    const intent = { ...(previous ?? { branch, base, phase: 'intent' }), binding, approvalId: t.planApproval.id };
    if (previous && (previous.binding !== binding || previous.approvalId !== t.planApproval.id)) {
      requireThat(t.developmentApproval?.decision === 'declined' && previous.phase === 'created' &&
        previous.approvalId !== t.planApproval.id && existing === previous.base &&
        !await this.io.record(key,'develop-intent'), 'BRANCH_SCOPE_CHANGED_REPLAN_REQUIRED');
    }
    if (!previous) await this.io.save(key, 'branch', intent);
    if (!existing) await this.io.createBranch(branch, intent.base);
    const created = await this.io.branch(branch);
    requireThat(created === intent.base || (previous?.phase === 'created'), 'BRANCH_NAME_COLLISION');
    await this.io.save(key, 'branch', { ...intent, phase: 'created' });
    await this.io.link?.(key, 'branch', 'tree/' + branch);
    await this.emit('branch.created', key, intent.base);
    return { branch, base: intent.base };
  }
  async syncPR(prNumber) {
    const pr = await this.io.pr(prNumber);
    const key = pr.branch?.slice('feature/'.length);
    try {
      validatePR({ ...pr, draft: false, state: 'open', merged: false }, this.policy, this.policy.trustedBranch);
    } catch (error) {
      if (error.code === 'TRUSTED_CODE_CHANGE_FORBIDDEN' && !pr.merged) {
        await this.ticket(key);
        await this.io.invalidateReports(key, prNumber, null, 'Files outside approved scope. Reapproval required.');
      }
      throw error;
    }
    const ticket = await this.ticket(key);
    if (pr.merged && await this.io.record(key, 'develop-intent')) return this.mergeDevelop(prNumber);
    await this.io.invalidateReports(key, prNumber, pr.state === 'open' && !pr.draft ? pr.head : null, 'PR head/state changed; current approval must be revalidated.');
    const report = { pr: pr.number, state: pr.state, integration: pr.merged ? 'untracked merge observed' : 'no integration performed' };
    if (pr.state === 'open' && !pr.draft && this.policy.nativeApprovalsVerified) {
      await this.developmentGate(ticket);
      await this.io.link?.(key, 'pr', 'pull/' + pr.number);
      await this.io.transitionState?.(key, 'codeReview');
    }
    return report;
  }
  async reviewed(prNumber) {
    const pr = await this.io.pr(prNumber);
    requireThat(pr.repository === this.policy.repository && pr.headRepository === this.policy.repository && /^feature\/POC-[1-9][0-9]*$/.test(pr.branch), 'WRONG_REPOSITORY_OR_FEATURE');
    const key = pr.branch.slice('feature/'.length);
    let t, review, tests;
    try {
      validatePR(pr, this.policy, this.policy.trustedBranch);
      t = await this.ticket(key);
      await this.developmentGate(t);
      const integrated = await this.io.record(key, 'develop');
      const intent = await this.io.record(key, 'develop-intent');
      requireThat(!integrated && (!intent || intent.pr === prNumber), 'ONE_PR_PER_REQUEST');
      review = reviewApproval(pr, await this.io.reviews(prNumber), this.policy.reviewers);
      // A missing check must not prevent an independent review being recorded.
      // No CI lookup failure can authorize merging.
      try { tests = await this.io.tests(pr); }
      catch {
        tests = { head:pr.head, base:pr.baseSha, conclusion:'unavailable',trusted:false,wholeCandidate:false };
      }
      const current = await this.io.pr(prNumber);
      validatePR(current, this.policy, this.policy.trustedBranch);
      requireThat(current.head === pr.head && current.baseSha === pr.baseSha && current.branch === pr.branch &&
        current.author === pr.author && current.title === pr.title && current.description === pr.description, 'PR_CHANGED_DURING_GATE');
      review = reviewApproval(current, await this.io.reviews(prNumber), this.policy.reviewers);
    } catch (error) {
      if (!pr.merged) await this.io.invalidateReports(key, prNumber, null, 'Approval no longer authorizes the current PR. Reapproval required.');
      throw error;
    }
    await this.io.invalidateReports(key, prNumber, pr.head, 'Superseded SHA. This historical report no longer authorizes integration.');
    const root = `https://github.com/${this.policy.repository}`;
    const testVerified = candidateTestsVerified(tests, pr.head, pr.baseSha);
    const report = {
      marker: `poc:pr:${pr.number}:sha:${pr.head}`, key,
      request: t.scope.request, scope: { acceptance: t.scope.acceptance, plan: excerpt(t.scope.plan?.text, 1800) },
      pr: pr.number, ciJob: this.policy.ciJob,
      title: excerpt(pr.title, 240), description: excerpt(pr.description, 2000), prUrl: `${root}/pull/${pr.number}`,
      files: pr.files, fileCount: pr.files.length, test: tests, testVerified,
      runUrl: Number.isSafeInteger(tests?.runId) ? `${root}/actions/runs/${tests.runId}` : null,
      approval: { reviewer: review.user, at: review.at, sha: review.commit, id: review.id },
      integration: 'PR 승인 완료 / 통합 대기 · develop 통합 대기',
      remaining: [...(testVerified ? [] : ['현재 코드 시험 확인']), 'develop 통합', '선택 후보 시험', '고객 릴리스 승인', 'release 반영']
    };
    if (this.policy.nativeApprovalsVerified && t.scope.form &&
        t.statusId === this.policy.jiraMapping.statusExamples.improvement.developing) {
      await this.io.transitionState(key,'codeReview');
    }
    await this.io.link?.(key, 'pr', 'pull/' + pr.number);
    await this.io.upsertReport(key, report);
    return { pr, t, review, tests, report };
  }
  async authorizedWrite(branch, head, execute) {
    try {
      await this.io.setApprovalStatus?.(branch, head, 'success');
      return await execute();
    } catch (error) {
      // An uncertain remote outcome is reconciled from immutable Git history next time.
      await this.io.setApprovalStatus?.(branch, head, 'failure');
      throw error;
    }
  }
  async mergeDevelop(prNumber) {
    // Recovery after successful merge followed by a network/Jira failure does not merge again.
    const current = await this.io.pr(prNumber);
    const key = current.branch.slice('feature/'.length);
    requireThat(/^POC-[1-9][0-9]*$/.test(key), 'INVALID_FEATURE_BRANCH');
    const intent = await this.io.record(key, 'develop-intent');
    if (current.merged) {
      requireThat(intent && intent.pr === prNumber && current.head === intent.head && current.base === this.policy.trustedBranch && current.repository === this.policy.repository && current.headRepository === this.policy.repository && validSha(current.mergeSha), 'UNTRACKED_MERGE');
      await this.io.verifySquash?.(intent, current);
      const prior = await this.io.record(key, 'develop');
      if (prior && await this.io.record(key, 'release')) {
        requireThat(prior.pr === prNumber && prior.head === current.head, 'RELEASED_PR_MISMATCH');
        return prior;
      }
      const receipt = { pr: prNumber, head: current.head, squashSha: current.mergeSha, scopeDigest: intent.scopeDigest, report: intent.report, phase: 'merged' };
      await this.io.save(key, 'develop', receipt);
      await this.io.upsertReport(key, { ...intent.report, integration: `develop merged: ${receipt.squashSha}`, remaining: ['선택 후보 시험', '고객 릴리스 승인', 'release 반영'] });
      await this.io.link?.(key, 'develop', 'commit/' + receipt.squashSha);
      await this.io.transitionState?.(key, 'releaseWaiting');
      return receipt;
    }
    const initial = await this.reviewed(prNumber);
    testsPassed(initial.tests, initial.pr.head, initial.pr.baseSha);
    const final = await this.reviewed(prNumber); // Re-fetch all current approval/review/test evidence.
    requireThat(final.pr.head === initial.pr.head && final.pr.baseSha === initial.pr.baseSha, 'PR_CHANGED_DURING_GATE');
    testsPassed(final.tests, final.pr.head, final.pr.baseSha);
    requireThat(await this.io.branch(this.policy.trustedBranch) === final.pr.baseSha, 'BASE_MOVED');
    const checkStatus = ticket => {
      if (this.policy.nativeApprovalsVerified && ticket.scope.form) {
        requireThat(ticket.statusId === this.policy.jiraMapping.statusExamples.improvement.codeReview, 'CODE_REVIEW_REQUIRED');
      }
    };
    checkStatus(final.t);
    const scopeDigest = this.approvedScope(final.t);
    await this.io.save(key, 'develop-intent', { pr: prNumber, head: final.pr.head, base: final.pr.baseSha, scopeDigest, report: final.report });
    // Re-read once more after writing intent. Jira writes and GitHub reviews are not atomic.
    const last = await this.io.pr(prNumber);
    validatePR(last, this.policy, this.policy.trustedBranch);
    requireThat(last.head === final.pr.head && last.baseSha === final.pr.baseSha && last.branch === final.pr.branch &&
      last.author === final.pr.author && last.title === final.pr.title && last.description === final.pr.description, 'PR_CHANGED_DURING_GATE');
    const lastTicket = await this.ticket(key);
    await this.developmentGate(lastTicket);
    checkStatus(lastTicket);
    requireThat(this.approvedScope(lastTicket) === scopeDigest, 'SCOPE_CHANGED_DURING_GATE');
    const currentReview = reviewApproval(last, await this.io.reviews(prNumber), this.policy.reviewers);
    requireThat(currentReview.id === final.review.id, 'REVIEW_CHANGED_DURING_GATE');
    testsPassed(await this.io.tests(last), last.head, last.baseSha);
    // Adapter requires strict branch protection and server-side expected head SHA.
    const merged = await this.authorizedWrite('develop', final.pr.head, async () => {
      const result = await this.io.squashMerge(prNumber, final.pr.head);
      requireThat(result.merged === true && validSha(result.sha), 'DEVELOP_MERGE_NOT_CONFIRMED');
      return result;
    });
    const readback = await this.io.pr(prNumber);
    requireThat(readback.merged && readback.mergeSha === merged.sha, 'DEVELOP_READBACK_MISMATCH');
    return this.mergeDevelop(prNumber);
  }
  async buildCandidate(releaseKey, version, selected) {
    requireThat(typeof version === 'string' && /^[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}$/.test(version), 'VERSION_INVALID');
    requireThat(Array.isArray(selected) && selected.length > 0 && selected.length <= 20 &&
      selected.every(k => validKey(k) && k !== releaseKey) && new Set(selected).size === selected.length, 'SELECTION_INVALID');
    const release = await this.ticket(releaseKey);
    const form = release.scope.form;
    if (form) {
      requireThat(form.kind === 'release' && form.values.version === version &&
        digest(JSON.parse(form.values.selected)) === digest(selected), 'RELEASE_FORM_SELECTION_CHANGED');
    }
    const old = await this.io.record(releaseKey, 'candidate');
    if (form && this.policy.jiraMapping?.enabled && !old?.planEvidence) {
      requireThat(release.statusId === this.policy.jiraMapping.statusExamples.release.candidateVerification,
        'RELEASE_CANDIDATE_STATUS_REQUIRED');
    }
    const tickets = [];
    for (const key of selected) {
      const t = await this.ticket(key);
      this.checkReleaseStatus(t, 'improvement');
      requireThat(!await this.io.record(key, 'release'), 'ALREADY_RELEASED');
      const record = await this.io.record(key, 'develop');
      requireThat(record?.scopeDigest === this.approvedScope(t), 'SCOPE_CHANGED_AFTER_DEVELOP');
      requireThat(record.phase === 'merged' && record.report, 'INTEGRATED_REPORT_REQUIRED');
      tickets.push({ ...t, squashSha: record.squashSha, record });
    }
    const order = validateSelection(selected, tickets, await this.io.releasedKeys());
    const base = await this.io.branch(this.policy.releaseBranch);
    requireThat(validSha(base), 'RELEASE_BASE_MISSING');
    const commits = order.map(key => {
      const { record } = tickets.find(t => t.key === key);
      const item = { key, sha: record.squashSha, pr: record.pr, head: record.head, reportDigest: digest(record.report) };
      validateSnapshot(record.report, item);
      return item;
    });
    const scopeDigests = Object.fromEntries(tickets.map(t => [t.key, this.approvedScope(t)]));
    const plan = { version, selected: [...selected], base, commits, scopeDigests, branch: `rc/${version}` };
    if (old) {
      requireThat(old.binding === releaseBinding(old) && old.planDigest === digest(plan), 'CANDIDATE_CHANGED_NEW_VERSION_REQUIRED');
      requireThat(await this.io.branch(plan.branch) === old.sha, 'RC_MOVED');
      return old;
    }
    const sha = await this.io.cherryPick(plan);
    requireThat(validSha(sha) && await this.io.branch(plan.branch) === sha, 'CANDIDATE_BUILD_FAILED');
    const candidate = { ...plan, sha, planDigest: digest(plan) };
    candidate.binding = releaseBinding(candidate);
    for (const { key, record } of tickets) {
      const snapshot = `snapshot-${sha}`;
      const previous = await this.io.record(key, snapshot);
      if (previous) requireThat(digest(previous) === digest(record.report), 'SNAPSHOT_COLLISION');
      else await this.io.save(key, snapshot, record.report);
    }
    await this.io.save(releaseKey, 'candidate', candidate);
    return candidate;
  }
  async snapshots(candidate, recheck = true) {
    const result = {};
    for (const commit of candidate.commits) {
      const key = commit.key;
      if (recheck) {
        const ticket = await this.ticket(key);
        this.checkReleaseStatus(ticket, 'improvement');
        requireThat(this.approvedScope(ticket) === candidate.scopeDigests[key], 'RELEASE_SCOPE_CHANGED');
        requireThat(!await this.io.record(key, 'release'), 'ALREADY_RELEASED');
      }
      result[key] = validateSnapshot(await this.io.record(key, `snapshot-${candidate.sha}`), commit);
    }
    return result;
  }
  async validateCandidatePR(candidate, prNumber) {
    const pr = await this.io.pr(prNumber);
    validatePR(pr, this.policy, this.policy.releaseBranch);
    requireThat(pr.number === prNumber && pr.head === candidate.sha && pr.baseSha === candidate.base && pr.branch === candidate.branch, 'RELEASE_PR_MISMATCH');
    requireThat(await this.io.branch(candidate.branch) === candidate.sha, 'APPROVED_SHA_MOVED');
    requireThat(await this.io.branch(this.policy.releaseBranch) === candidate.base, 'RELEASE_BASE_MOVED_REAPPROVAL_REQUIRED');
    return pr;
  }
  async draftRelease(key, prNumber) {
    const candidate = await this.io.record(key, 'candidate');
    requireThat(candidate && candidate.binding === releaseBinding(candidate), 'CANDIDATE_INVALID');
    const pr = await this.validateCandidatePR(candidate, prNumber);
    const tests = await this.io.tests(pr);
    testsPassed(tests, candidate.sha, candidate.base);
    const reports = await this.snapshots(candidate);
    const summary = planSummary(candidate, reports, this.policy.repository, tests, prNumber);
    const original = await this.ticket(key);
    const recovery = original.scope.form?.values.recoveryPlan ?? original.scope.recoveryPlan;
    requireThat(typeof recovery === 'string' && recovery.trim().length > 0, 'RECOVERY_PLAN_REQUIRED');
    if (original.scope.form && this.policy.jiraMapping?.enabled && !candidate.planEvidence) {
      requireThat(original.statusId === this.policy.jiraMapping.statusExamples.release.candidateVerification,
        'RELEASE_CANDIDATE_STATUS_REQUIRED');
    }
    const portal = portalRelease(candidate);
    if (!candidate.planEvidence) await this.io.writeReleasePlan?.(key, candidate, portal);
    const updated = await this.ticket(key);
    await this.io.assertReleaseFields?.(key, candidate, portal);
    requireThat(recovery === (updated.scope.form?.values.recoveryPlan ?? updated.scope.recoveryPlan), 'RELEASE_PLAN_CHANGED');
    const planEvidence = { pr: prNumber, tests: testReference(tests), scopeDigest: validateTicket(updated, this.policy), summaryDigest: digest(summary) };
    if (candidate.planEvidence) requireThat(digest(candidate.planEvidence) === digest(planEvidence), 'RELEASE_PLAN_CHANGED');
    await this.io.link?.(key, 'candidate', 'pull/' + prNumber);
    await this.io.upsertReport(key, planComment(candidate, summary, recovery));
    const finalized = { ...candidate, planEvidence };
    finalized.binding = releaseBinding(finalized);
    await this.io.save(key, 'candidate', finalized);
    if (this.policy.nativeApprovalsVerified && updated.scope.form &&
        updated.statusId === this.policy.jiraMapping.statusExamples.release.candidateVerification) {
      await this.io.transitionState(key,'reviewCandidate');
    }
    return finalized;
  }
  async confirmRelease(key) {
    const candidate = await this.io.record(key,'candidate');
    const plan = candidate?.planEvidence;
    requireThat(plan && candidate.binding === releaseBinding(candidate), 'RELEASE_PLAN_REQUIRED');
    requireThat(!await this.io.record(key,'release-intent'), 'RELEASE_IN_PROGRESS');
    const ticket = await this.ticket(key);
    const pr = await this.validateCandidatePR(candidate, plan.pr);
    const tests = await this.io.tests(pr);
    testsPassed(tests, candidate.sha, candidate.base);
    requireThat(digest(testReference(tests)) === digest(plan.tests), 'RELEASE_PLAN_CHANGED');
    const reports = await this.snapshots(candidate);
    const summary = planSummary(candidate, reports, this.policy.repository, tests, plan.pr);
    requireThat(digest(summary) === plan.summaryDigest, 'RELEASE_PLAN_CHANGED');
    await this.io.assertReleaseFields?.(key, candidate);
    const form = ticket.scope.form?.values;
    if (form) {
      const states = this.policy.jiraMapping.statusExamples.release;
      if (ticket.statusId !== states.internalReview) {
        const prior = await this.io.record(key, 'release-pending-context');
        const waiting = ticket.statusId === states.customerApproval;
        requireThat((waiting || ticket.statusId === states.integrationPending) &&
          prior?.issueKey === key && prior.phase === 'release' && prior.binding === candidate.binding,
          'RELEASE_INTERNAL_REVIEW_REQUIRED');
        requireThat(validateTicket(ticket, this.policy) === plan.scopeDigest, 'RELEASE_PLAN_CHANGED');
        if (waiting) {
          requireThat(!ticket.releaseApproval || (ticket.releaseApproval.decision === 'pending' &&
            ticket.releaseApproval.binding === candidate.binding), 'RELEASE_APPROVAL_CONTEXT');
          await this.io.checkApproverField?.(key,'release');
        } else {
          approval(ticket.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
        }
        return candidate;
      }
      const portal = portalRelease(candidate);
      requireThat((form.report === portal.report || form.report.startsWith(portal.report + '\n')) &&
        form.tests === portal.tests, 'RELEASE_RETAIN_VERIFIED_REPORT');
    }
    const recovery = form?.recoveryPlan ?? ticket.scope.recoveryPlan;
    requireThat(typeof recovery === 'string' && recovery.trim(), 'RECOVERY_PLAN_REQUIRED');
    const updated = { ...candidate, planEvidence: { ...plan, scopeDigest: validateTicket(ticket, this.policy) } };
    updated.binding = releaseBinding(updated);
    await this.io.upsertReport(key, planComment(updated, summary, recovery));
    await this.io.save(key,'candidate',updated);
    return updated;
  }
  checkReleaseStatus(ticket, kind) {
    const map = this.policy.jiraMapping;
    if (map?.enabled && (ticket.statusId || ticket.scope.form)) {
      const expected = kind === 'release' ? map.statusExamples.release.integrationPending : map.statusExamples.improvement.releaseWaiting;
      requireThat(ticket.statusId === expected, 'RELEASE_STATUS_INVALID');
    }
  }
  async publishRelease(releaseKey, prNumber) {
    const ticket = await this.ticket(releaseKey);
    const candidate = await this.io.record(releaseKey, 'candidate');
    requireThat(candidate?.binding === releaseBinding(candidate) && validSha(candidate?.sha), 'CANDIDATE_INVALID');
    const plan = candidate.planEvidence;
    requireThat(plan, 'RELEASE_PLAN_REQUIRED');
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
    requireThat(plan.pr === prNumber && plan.scopeDigest === validateTicket(ticket, this.policy), 'RELEASE_PLAN_CHANGED');
    await this.io.assertReleaseFields?.(releaseKey, candidate);
    approval(ticket.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
    this.checkReleaseStatus(ticket, 'release');
    const pr = await this.validateCandidatePR(candidate, prNumber);
    const tests = await this.io.tests(pr);
    testsPassed(tests, candidate.sha, candidate.base);
    requireThat(digest(testReference(tests)) === digest(plan.tests), 'RELEASE_PLAN_CHANGED');
    await this.snapshots(candidate);
    const latest = await this.ticket(releaseKey);
    requireThat(plan.scopeDigest === validateTicket(latest, this.policy), 'RELEASE_PLAN_CHANGED');
    approval(latest.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
    this.checkReleaseStatus(latest, 'release');
    const latestCandidate = await this.io.record(releaseKey, 'candidate');
    requireThat(latestCandidate && digest(latestCandidate) === digest(candidate), 'CANDIDATE_CHANGED_REAPPROVAL_REQUIRED');
    await this.io.assertReleaseFields?.(releaseKey, candidate);
    requireThat(await this.io.branch(candidate.branch) === candidate.sha, 'APPROVED_SHA_MOVED');
    requireThat(await this.io.branch(this.policy.releaseBranch) === candidate.base, 'RELEASE_BASE_MOVED_REAPPROVAL_REQUIRED');
    await this.validateCandidatePR(candidate, prNumber);
    await this.io.save(releaseKey, 'release-intent', { binding: candidate.binding, pr: prNumber });
    const finalCandidate = await this.io.record(releaseKey, 'candidate');
    requireThat(digest(finalCandidate) === digest(candidate), 'CANDIDATE_CHANGED_REAPPROVAL_REQUIRED');
    const finalTicket = await this.ticket(releaseKey);
    requireThat(plan.scopeDigest === validateTicket(finalTicket, this.policy), 'RELEASE_PLAN_CHANGED');
    approval(finalTicket.releaseApproval, candidate.binding, this.policy.customerApprovers, this.policy, this.now());
    this.checkReleaseStatus(finalTicket, 'release');
    await this.snapshots(candidate);
    const finalTests = await this.io.tests(pr);
    testsPassed(finalTests, candidate.sha, candidate.base);
    requireThat(digest(testReference(finalTests)) === digest(plan.tests), 'RELEASE_PLAN_CHANGED');
    await this.authorizedWrite('release', candidate.sha, () => this.io.publishCAS(candidate.base, candidate.sha, candidate.branch));
    requireThat(await this.io.branch(this.policy.releaseBranch) === candidate.sha, 'RELEASE_INTEGRATION_UNCONFIRMED');
    await this.io.save(releaseKey, 'release-integrated', { binding: candidate.binding, sha: candidate.sha, pr: prNumber });
    return this.completeRelease(releaseKey, candidate);
  }
  async completeRelease(releaseKey, candidate) {
    const integrated = await this.io.record(releaseKey, 'release-integrated');
    requireThat(integrated?.binding === candidate.binding && integrated.sha === candidate.sha, 'RELEASE_RECEIPT_REQUIRED');
    const current = await this.io.branch(this.policy.releaseBranch);
    requireThat(current === candidate.sha || await this.io.isAncestor(candidate.sha, current), 'RELEASE_HISTORY_CHANGED_RECONCILE');
    const completed = await this.io.record(releaseKey, 'release');
    if (completed?.binding === candidate.binding && completed.phase === 'complete') {
      return { sha: candidate.sha, selected: candidate.selected, phase: 'complete' };
    }
    const currentTicket = await this.ticket(releaseKey);
    const { planEvidence } = candidate;
    requireThat(validateTicket(currentTicket, this.policy) === planEvidence.scopeDigest, 'RELEASE_PLAN_CHANGED');
    const reports = await this.snapshots(candidate, false);
    const summary = planSummary(candidate, reports, this.policy.repository, planEvidence.tests, planEvidence.pr);
    requireThat(digest(summary) === planEvidence.summaryDigest, 'RELEASE_PLAN_CHANGED');
    // Individual ticket receipts allow retry after a partial failure without closing unselected B.
    for (const key of candidate.selected) {
      const done = await this.io.record(key, 'release');
      if (done?.binding !== candidate.binding) {
        requireThat(this.approvedScope(await this.ticket(key)) === candidate.scopeDigests[key], 'SCOPE_CHANGED_BEFORE_COMPLETION');
        requireThat(!done, 'ALREADY_RELEASED');
        await this.io.upsertReport(key, { ...reports[key], integration: `release ${candidate.version} integrated: ${candidate.sha}`, remaining: [] });
        await this.io.link?.(key, 'release', 'commit/' + candidate.sha);
        await this.io.closeTicket(key, candidate, 'improvement');
        await this.io.save(key, 'release', { binding: candidate.binding, sha: candidate.sha, version: candidate.version });
      }
    }
    const recovery = currentTicket.scope.form?.values.recoveryPlan ?? currentTicket.scope.recoveryPlan;
    await this.io.upsertReport(releaseKey, planComment(candidate, summary, recovery, true));
    await this.io.link?.(releaseKey, 'release', 'commit/' + candidate.sha);
    await this.io.closeTicket(releaseKey, candidate, 'release');
    await this.emit('release.succeeded', releaseKey, candidate.sha);
    await this.io.save(releaseKey, 'release', { binding: candidate.binding, sha: candidate.sha, selected: candidate.selected, phase: 'complete' });
    return { sha: candidate.sha, selected: candidate.selected, phase: 'complete' };
  }
}
