import { portalRelease } from './customer-overview.mjs';
import { requireThat, stable, validKey } from './policy.mjs';
import { plain } from './report.mjs';

function value(fields, id) {
  requireThat(id === 'summary' || /^customfield_[0-9]+$/.test(id), 'JIRA_FIELD_MAPPING_INVALID');
  const v = fields[id];
  requireThat(v !== undefined && v !== null, 'JIRA_MAPPED_FIELD_MISSING');
  return typeof v === 'string' ? v : v.type === 'doc' ? plain(v) : JSON.stringify(stable(v));
}
export function mappedScope(scope, fields, kind, mapping) {
  if (!mapping?.enabled) return scope;
  requireThat(mapping.verified === true && ['improvement', 'release'].includes(kind), 'JIRA_MAPPING_NOT_VERIFIED');
  const selected = mapping.scopeFields[kind];
  requireThat(selected && Object.keys(selected).length > 0, 'JIRA_SCOPE_MAPPING_MISSING');
  const entries = Object.entries(selected).map(([name, id]) => {
    const optional = kind === 'improvement' && ['reproduction', 'desiredDate'].includes(name);
    return [name, optional && fields[id] == null ? null : value(fields, id)];
  });
  return { ...scope, form: { kind, values: Object.fromEntries(entries) } };
}
export function assertReleaseFields(fields, candidate, mapping, summary) {
  if (!mapping?.enabled) return;
  requireThat(mapping.verified === true, 'JIRA_MAPPING_NOT_VERIFIED');
  const m = mapping.releaseEvidence;
  const form = mapping.scopeFields.release;
  const portal = portalRelease(candidate);
  if (summary) requireThat(value(fields, form.report) === portal.report && value(fields, form.tests) === portal.tests, 'RELEASE_SUMMARY_CHANGED');
  let selected; try { selected = JSON.parse(value(fields, m.selected)); } catch { throw new Error('RELEASE_SELECTION_JSON_REQUIRED'); }
  requireThat(Array.isArray(selected) && selected.every(validKey) && JSON.stringify(selected) === JSON.stringify(candidate.selected), 'RELEASE_FORM_SELECTION_CHANGED');
  requireThat(value(fields, m.version) === candidate.version && value(fields, m.sha) === portal.candidateSha && value(fields, m.base) === portal.baseSha, 'RELEASE_FORM_EVIDENCE_CHANGED');
}
export function mappedFieldIds(mapping) {
  if (!mapping?.enabled) return [];
  const ids = [...Object.values(mapping.scopeFields ?? {}).flatMap(Object.values), ...Object.values(mapping.releaseEvidence ?? {})];
  requireThat(ids.every(id => id === 'summary' || /^customfield_[0-9]+$/.test(id)), 'JIRA_FIELD_MAPPING_INVALID');
  return [...new Set(ids)];
}
