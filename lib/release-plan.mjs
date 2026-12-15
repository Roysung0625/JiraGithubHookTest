import { digest, requireThat, validSha } from './policy.mjs';
import { excerpt } from './report.mjs';

export function validateSnapshot(report, commit) {
  requireThat(report?.key === commit.key && Number.isSafeInteger(commit.pr) && commit.pr > 0 &&
    validSha(commit.head) && report.pr === commit.pr && report.approval?.sha === commit.head &&
    report.testVerified === true && report.marker === `poc:pr:${commit.pr}:sha:${commit.head}` &&
    digest(report) === commit.reportDigest, 'RELEASE_REPORT_SNAPSHOT_MISMATCH');
  return report;
}

export function testReference(tests) {
  return { runId: tests.runId, attempt: tests.attempt ?? 1, head: tests.head, base: tests.base };
}

// Report snapshots are stored separately to keep the bundle below Jira's property limit.
export function planSummary(candidate, reports, repository, tests, pr) {
  const root = `https://github.com/${repository}`;
  const items = candidate.commits.map(commit => {
    const r = validateSnapshot(reports[commit.key], commit);
    return [
      `${commit.key} · ${excerpt(r.title || r.request, 160)}`,
      `  완료 조건  ${excerpt(r.scope.acceptance, 250)}`,
      `  변경  ${excerpt(r.description || r.request, 240)}`,
      `  검토  ${root}/pull/${commit.pr} · ${r.approval.reviewer} · ${r.approval.at}`,
      `  승인 SHA  ${commit.head}`,
      `  develop squash  ${commit.sha}`,
      `  개별 시험  ${root}/actions/runs/${r.test.runId}`
    ].join('\n');
  });
  return {
    report: [`릴리스 승인안 ${candidate.version} · PR #${pr}`, `${root}/pull/${pr}`,
      `선택 범위  ${candidate.selected.join(', ')}`, `적용 순서  ${candidate.commits.map(c => c.key).join(' → ')}`,
      `후보  ${candidate.branch} · ${candidate.sha}`, `기준 release  ${candidate.base}`, ...items,
      '담당자는 각 요청의 인수 결과와 변경 범위를 검토해 주세요. 승인 대상은 위 후보의 코드 통합까지입니다.'].join('\n\n'),
    tests: `전체 시험 통과 · 시도 ${tests.attempt ?? 1}\n${root}/actions/runs/${tests.runId}\n시험 SHA  ${candidate.sha}`
  };
}

export function planComment(candidate, summary, recovery, completed = false) {
  return {
    marker: `poc:release:${candidate.version}`,
    planText: [summary.report, summary.tests, `반영 및 복구 계획\n${excerpt(recovery, 2500)}`,
      completed ? `release 통합 확인 · ${candidate.sha}` : '내부 검토 및 고객 승인 후 release 통합 대기'].join('\n\n')
  };
}
