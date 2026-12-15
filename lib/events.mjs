import { requireThat, validKey, validSha } from './policy.mjs';

const signals = new Map([
  ['PoC CI', ['ci.yml', 'pull_request']],
  ['PoC PR Signal', ['pr-signal.yml', 'pull_request']],
  ['PoC Review Signal', ['review-signal.yml', 'pull_request_review']]
]);
const keys = new Map([
  ['preflight', []], ['smoke', []], ['intake', []], ['bind-approval', ['phase']], ['prepare', []],
  ['sync-pr', ['pr']], ['report', ['pr']], ['merge-develop', ['pr']],
  ['build-rc', ['version', 'selected']], ['draft-release', ['pr']], ['publish-release', ['pr']]
]);
const prNumber = value => {
  requireThat(/^[1-9]\d{0,9}$/.test(String(value)), 'DISPATCH_PR_INVALID');
  return Number(value);
};

export function dispatch(name, event, policy) {
  requireThat(event.repository?.full_name === policy.repository && event.repository.private === (policy.privateCode === true), 'REPOSITORY_MISMATCH');
  requireThat(['workflow_dispatch', 'repository_dispatch', 'workflow_run'].includes(name), 'TRIGGER_NOT_ALLOWED');
  if (name === 'workflow_run') {
    requireThat(event.action === 'completed' && Number.isSafeInteger(event.workflow_run?.id) &&
      signals.has(event.workflow_run.name), 'UNTRUSTED_RUN');
    return { action: 'signal', signal: event.workflow_run };
  }
  requireThat(policy.dispatchActors.includes(event.sender?.login), 'DISPATCH_ACTOR_NOT_ALLOWED');
  const manual = name === 'workflow_dispatch';
  const input = manual ? event.inputs : event.client_payload;
  requireThat(keys.has(input?.action), 'ACTION_NOT_ALLOWED');
  const { action, issueKey: key } = input;
  if (!manual) {
    requireThat(action !== 'preflight', 'MANUAL_PREFLIGHT_REQUIRED');
    const allowed = ['action','repository','project','issueKey','synthetic', ...keys.get(action)];
    requireThat(event.action === 'poc-command' && input.project === policy.project && input.repository === policy.repository &&
      input.synthetic === true && Object.keys(input).every(k => allowed.includes(k)), 'DISPATCH_SCOPE');
  }
  if (!['preflight', 'sync-pr', 'report', 'merge-develop'].includes(action)) requireThat(validKey(key), 'DISPATCH_ISSUE_REQUIRED');
  return { action, key, phase: input.phase, version: input.version, selected: input.selected,
    pr: input.pr ? prNumber(input.pr) : undefined };
}

async function signal(c, ref) {
  const { io, policy } = c;
  const run = await io.github.get(`/actions/runs/${ref.id}`);
  const [file, event] = signals.get(ref.name);
  requireThat(run.id === ref.id && run.name === ref.name && run.status === 'completed' &&
    run.repository?.full_name === policy.repository && run.head_repository?.full_name === policy.repository &&
    run.path === `.github/workflows/${file}` && validSha(run.head_sha), 'UNTRUSTED_RUN');
  if (file === 'ci.yml' && ['push','workflow_dispatch'].includes(run.event)) return 'ignored';
  requireThat(run.event === event && run.workflow_id === (await io.github.get(`/actions/workflows/${file}`)).id, 'UNTRUSTED_RUN');
  if (run.conclusion === 'skipped' || run.conclusion === 'cancelled') return 'ignored';
  if (file !== 'ci.yml') requireThat(run.conclusion === 'success', 'UNTRUSTED_RUN');
  const prs = run.pull_requests?.filter(p => p.base.ref === policy.trustedBranch) ?? [];
  if (prs.length === 0 && run.pull_requests?.length) return 'ignored';
  requireThat(prs.length === 1, 'RUN_PR_AMBIGUOUS_RECONCILE');
  const n = prNumber(prs[0].number);
  const pr = await io.pr(n);
  // A review signal can refer to the merge ref. Match it only when the
  // associated pull request still identifies the current head and base.
  const refMatches = pr.head === run.head_sha ||
    (event === 'pull_request_review' && pr.mergeSha === run.head_sha &&
      prs[0].head?.sha === pr.head && prs[0].base?.sha === pr.baseSha);
  if (!refMatches || pr.base !== policy.trustedBranch || !/^feature\/POC-[1-9][0-9]*$/.test(pr.branch)) return 'ignored';
  if (file === 'pr-signal.yml' || pr.merged || pr.draft || pr.state !== 'open') {
    await c.syncPR(n);
    if (pr.merged || pr.draft || pr.state !== 'open') return 'synchronized';
    // An edited PR description may require refreshing an already approved draft.
  }
  try { await c.reviewed(n); }
  catch (err) {
    if (['INDEPENDENT_CURRENT_SHA_REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(err.code)) return 'awaiting_review';
    throw err;
  }
  return 'draft_updated';
}

export async function handleEvent(c, name, event) {
  const { io } = c;
  const { action, key, signal: ref, phase, pr, version, selected } = dispatch(name, event, c.policy);
  const summary = { action, status: 'verified' };
  if (action === 'signal') return { action, status: await signal(c, ref) };
  const requirePR = () => prNumber(pr);
  switch (action) {
    case 'preflight':
      await io.probeJira();
      break;
    case 'smoke':
      await c.ticket(key);
      await c.emit('hook.smoke', key, await io.branch('develop'));
      break;
    case 'intake': {
      const ticket = await c.ticket(key);
      requireThat(!ticket.scope.form || ticket.scope.form.kind === 'improvement', 'IMPROVEMENT_REQUIRED');
      await c.emit('request.received', key, null);
      break;
    }
    case 'bind-approval':
      if (phase === 'release') await c.confirmRelease(key);
      await c.bindApproval(key, phase);
      break;
    case 'prepare':
      await c.prepare(key);
      await c.bindApproval(key, 'development');
      break;
    case 'sync-pr': await c.syncPR(requirePR()); break;
    case 'report': await c.reviewed(requirePR()); break;
    case 'merge-develop': await c.mergeDevelop(requirePR()); break;
    case 'build-rc': {
      const ticket = await c.ticket(key);
      requireThat(!ticket.scope.form || ticket.scope.form.kind === 'release','RELEASE_REQUEST_REQUIRED');
      const form = ticket.scope.form?.values;
      try {
        const list = selected ? String(selected).split(',').map(v => v.trim()) : JSON.parse(form?.selected ?? '[]');
        const candidate = await c.buildCandidate(key, version || form?.version, list);
        if (candidate.planEvidence) {
          if (form && ticket.statusId === c.policy.jiraMapping?.statusExamples.release.candidateVerification) {
            await c.draftRelease(key,candidate.planEvidence.pr);
          }
          break;
        }
        const n = await io.ensureReleasePR(candidate);
        const pull = await c.validateCandidatePR(candidate, n);
        await io.ensureCandidateTests(pull);
        await c.draftRelease(key, n);
      } catch (err) {
        const code = /^(?:RC_|GIT_|EXACT_CANDIDATE|CANDIDATE_|RELEASE_|SCOPE_)[A-Z_]+$/.test(err.message) ?
          err.message : 'CHECK_SELECTION_CONFLICT_OR_CI';
        await io.upsertReport(key, { marker:`poc:rc-failure:${io.runId}`,
          planText:`후보 검증 중단 · ${code}\n선택 목록, 충돌과 전체 시험을 검토하세요.\nhttps://github.com/${c.policy.repository}/actions/runs/${io.runId}` });
        throw err;
      }
      break;
    }
    case 'draft-release': await c.draftRelease(key, requirePR()); break;
    case 'publish-release': {
      const candidate = await io.record(key, 'candidate');
      await c.publishRelease(key, prNumber(pr ?? candidate?.planEvidence?.pr));
      break;
    }
    default: throw new Error('ACTION_NOT_ALLOWED');
  }
  return summary;
}
