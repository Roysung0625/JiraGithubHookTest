import { requireThat } from './policy.mjs';
export const paragraph = text => ({
  type: 'paragraph',
  content: text.split(/\r\n?|\n/).flatMap((line,i) => [
    ...(i ? [{ type:'hardBreak' }] : []), ...(line ? [{ type:'text', text:line }] : [])
  ])
});
export const adfText = text => ({ type: 'doc', version: 1, content: text.split('\n').map(line => line ? paragraph(line) : { type: 'paragraph', content: [] }) });
export function plain(node) {
  if (node?.type === 'hardBreak') return '\n';
  if (typeof node?.text === 'string') return node.text;
  return (node?.content ?? []).map(plain).join(['paragraph', 'heading'].includes(node?.type) ? '' : '\n');
}
export function invalidateReport(document, pr, currentHead, reason) {
  const start = document.content.findIndex(n => plain(n).startsWith(`[poc:pr:${pr}:sha:`) && plain(n).endsWith(':auto:start]'));
  if (start < 0) return null;
  const marker = plain(document.content[start]).slice(1, -':auto:start]'.length);
  if (currentHead && marker === `poc:pr:${pr}:sha:${currentHead}`) return null;
  const end = document.content.findIndex(n => plain(n) === `[${marker}:auto:end]`);
  requireThat(end > start, 'REPORT_MARKERS_CHANGED');
  return { ...document, content: [...document.content.slice(0, start + 1), paragraph(`INVALIDATED: ${reason}`), ...document.content.slice(start + 1, end).filter(n => !plain(n).startsWith('INVALIDATED: ')), ...document.content.slice(end)] };
}
// Untrusted PR text stays plain inside a single ADF paragraph. It cannot create
// new marker nodes, links with arbitrary protocols or privileged actions.
export function excerpt(value, size) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return text.length > size ? text.slice(0, size) + '… (원문 참조)' : text;
}
export function reportText(r) {
  if (r.planText) return r.planText;
  const status = r.testVerified ? '전체 시험 통과' : '시험 증거 미확인';
  const files = r.files.map(f => `${f.status} ${f.previousPath ? f.previousPath + ' → ' : ''}${f.path}`);
  const tests = r.test ?? {};
  const result = tests.conclusion === 'unavailable' ? '조회 실패' :
    tests.conclusion === 'not_run' ? '실행 기록 없음' : tests.conclusion || '진행 중';
  return [
    `완료보고 초안 · ${r.key} · PR #${r.pr}`,
    `요청 사항  ${r.request}`,
    `작업 범위  ${r.scope.plan || r.request}`,
    '완료 조건별 인수 결과 · 아래 수동 기록란에 실제 결과를 추가해 주세요.',
    ...r.scope.acceptance.split(/\r?\n/).filter(x => x.trim()).map(line => `  미확인 · ${line}`),
    `변경 요약  ${r.title || '제목 없음'}`,
    `PR 링크  ${r.prUrl}`,
    `작성자 설명 (자동 검증 대상 외)\n${(r.description || '기재 없음').split('\n').map(line => '  │ ' + line).join('\n')}`,
    `변경 파일 ${r.fileCount ?? files.length}개  ${excerpt(files.join(', '), 3000)}`,
    `PR 승인  ${r.approval.reviewer} · ${r.approval.at} · review #${r.approval.id}`,
    `승인 SHA  ${r.approval.sha}`,
    `시험 결과  ${r.ciJob ?? 'candidate-tests'} · ${status} (${result})`,
    `시험 기준  ${tests.testedMerge ?? '병합 커밋 미확인'} · base ${tests.base ?? '미확인'}`,
    `시험 기록  ${r.runUrl ?? '아직 없음'}`,
    `통합 상태  ${r.integration}`,
    `남은 작업  ${r.remaining.join(' → ') || '없음'}`
  ].join('\n');
}
export function renderReport(report, existing) {
  const start = `[${report.marker}:auto:start]`;
  const end = `[${report.marker}:auto:end]`;
  if (!existing) return { type: 'doc', version: 1, content: [paragraph(start), paragraph(reportText(report)), paragraph(end), paragraph('수동 기록란 · 이 아래 내용은 자동 갱신 시 유지됩니다.')] };
  requireThat(existing.type === 'doc' && Array.isArray(existing.content), 'REPORT_FORMAT_CHANGED');
  const starts = existing.content.map((n, i) => plain(n) === start ? i : -1).filter(i => i >= 0);
  const ends = existing.content.map((n, i) => plain(n) === end ? i : -1).filter(i => i >= 0);
  requireThat(starts.length === 1 && ends.length === 1 && starts[0] < ends[0], 'REPORT_MARKERS_CHANGED');
  return { ...existing, content: [...existing.content.slice(0, starts[0] + 1), paragraph(reportText(report)), ...existing.content.slice(ends[0])] };
}
