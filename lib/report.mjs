import { requireThat } from './policy.mjs';
export const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] });
export const plain = node => typeof node?.text === 'string' ? node.text : (node?.content ?? []).map(plain).join('\n');
export function invalidateReport(document, pr, currentHead, reason) {
  const start = document.content.findIndex(n => plain(n).startsWith(`[poc:pr:${pr}:sha:`) && plain(n).endsWith(':auto:start]'));
  if (start < 0) return null;
  const marker = plain(document.content[start]).slice(1, -':auto:start]'.length);
  if (currentHead && marker === `poc:pr:${pr}:sha:${currentHead}`) return null;
  const end = document.content.findIndex(n => plain(n) === `[${marker}:auto:end]`);
  requireThat(end > start, 'REPORT_MARKERS_CHANGED');
  return { ...document, content: [...document.content.slice(0, start + 1), paragraph(`INVALIDATED: ${reason}`), ...document.content.slice(start + 1, end).filter(n => !plain(n).startsWith('INVALIDATED: ')), ...document.content.slice(end)] };
}
export function reportText(report) {
  return [
    `Request: ${report.request}`,
    `Scope: ${JSON.stringify(report.scope)}`,
    `PR: #${report.pr}`,
    `Changed files: ${report.files.map(f => `${f.status}: ${f.path}`).join(', ')}`,
    `Actual tests: ${JSON.stringify(report.test ?? { conclusion: 'not_run' })}`,
    report.approval ? `Approval: ${report.approval.reviewer}; ${report.approval.at}; SHA ${report.approval.sha}; review ${report.approval.id}` : 'Approval: NOT VERIFIED; draft report is not an approval',
    `Integration: ${report.integration}`,
    `Remaining: ${report.remaining.join('; ')}`
  ].join('\n');
}
export function renderReport(report, existing) {
  const start = `[${report.marker}:auto:start]`;
  const end = `[${report.marker}:auto:end]`;
  if (!existing) return { type: 'doc', version: 1, content: [paragraph(start), paragraph(reportText(report)), paragraph(end), paragraph('Manual additions (preserved):')] };
  requireThat(existing.type === 'doc' && Array.isArray(existing.content), 'REPORT_FORMAT_CHANGED');
  const starts = existing.content.map((n, i) => plain(n) === start ? i : -1).filter(i => i >= 0);
  const ends = existing.content.map((n, i) => plain(n) === end ? i : -1).filter(i => i >= 0);
  requireThat(starts.length === 1 && ends.length === 1 && starts[0] < ends[0], 'REPORT_MARKERS_CHANGED');
  return { ...existing, content: [...existing.content.slice(0, starts[0] + 1), paragraph(reportText(report)), ...existing.content.slice(ends[0])] };
}
