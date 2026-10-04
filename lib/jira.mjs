import { Http } from './http.mjs';
import { requireThat, validKey } from './policy.mjs';
import { plain, renderReport, invalidateReport } from './report.mjs';
import { mappedScope, mappedFieldIds, assertReleaseFields } from './jira-mapping.mjs';

export class Jira {
  constructor(policy, email, token, fetcher) {
    this.policy = policy;
    this.http = new Http(policy.jiraOrigin, { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` }, fetcher);
  }
  issue(key) { requireThat(validKey(key), 'JIRA_KEY_INVALID'); return `/rest/api/3/issue/${key}`; }
  async record(key, name) {
    requireThat(/^[a-z-]+$/.test(name), 'PROPERTY_INVALID');
    return (await this.http.request(`${this.issue(key)}/properties/poc.${name}`, { allow404: true }))?.value ?? null;
  }
  async save(key, name, value) {
    requireThat(/^[a-z-]+$/.test(name), 'PROPERTY_INVALID');
    await this.http.request(`${this.issue(key)}/properties/poc.${name}`, { method: 'PUT', body: value });
  }
  async nativeApproval(key, phase) {
    // Context is captured by the protected Jira rule when entering the approval stage.
    // Reject labels/statuses/manual booleans and re-read the native JSM approval resource.
    const context = await this.record(key, `${phase}-context`);
    if (!context) return null;
    requireThat(/^[0-9]+$/.test(String(context.approvalId)), 'NATIVE_APPROVAL_ID_REQUIRED');
    const a = await this.http.request(`/rest/servicedeskapi/request/${key}/approval/${context.approvalId}`);
    requireThat(a.name === this.policy.nativeStages[phase], 'NATIVE_APPROVAL_STAGE_MISMATCH');
    let approvals = [];
    for (let start = 0; ; start += 50) {
      const page = await this.http.request(`/rest/servicedeskapi/request/${key}/approval?start=${start}&limit=50`);
      approvals.push(...page.values);
      if (page.isLastPage) break;
      requireThat(start < 1000 && page.values.length > 0, 'APPROVAL_PAGINATION_LIMIT');
    }
    const latest = approvals.filter(item => item.name === a.name).sort((x, y) => y.createdDate.epochMillis - x.createdDate.epochMillis || Number(y.id) - Number(x.id))[0];
    requireThat(latest && String(latest.id) === String(a.id), 'SUPERSEDED_NATIVE_APPROVAL');
    const created = a.createdDate?.epochMillis;
    const completed = a.completedDate?.epochMillis;
    requireThat(context.phase === phase && context.issueKey === key, 'APPROVAL_CONTEXT_MISMATCH');
    if (a.finalDecision !== 'approved') return { source: 'jira-native', decision: a.finalDecision ?? 'pending', id: String(a.id), binding: context.binding };
    requireThat(Number.isFinite(created) && Number.isFinite(completed) && created >= Date.parse(context.boundAt) && completed >= created, 'APPROVAL_CONTEXT_ORDER_INVALID');
    const all = a.approvers ?? [];
    requireThat(!all.some(x => x.approverDecision === 'declined'), 'JIRA_APPROVAL_DECLINED');
    requireThat(all.length > 0 && all.every(x => x.approverDecision === 'approved'), 'ALL_ASSIGNED_APPROVERS_REQUIRED');
    return { id: String(a.id), source: 'jira-native', binding: context.binding, decision: a.finalDecision,
      approvers: all.filter(x => x.approverDecision === 'approved').map(x => x.approver.accountId), at: new Date(completed).toISOString() };
  }
  async ticket(key) {
    const ids = mappedFieldIds(this.policy.jiraMapping);
    const issue = await this.http.request(`${this.issue(key)}?fields=${['project', 'labels', 'status', ...ids].join(',')}`);
    let scope = await this.record(key, 'scope');
    if (this.policy.jiraMapping?.enabled) scope = mappedScope(scope, issue.fields, await this.record(key, 'form-kind'), this.policy.jiraMapping);
    return { key: issue.key, project: issue.fields.project.key, synthetic: issue.fields.labels.includes('synthetic-poc'), scope,
      status: issue.fields.status.statusCategory.key,
      planApproval: await this.nativeApproval(key, 'plan'), developmentApproval: await this.nativeApproval(key, 'development'), releaseApproval: await this.nativeApproval(key, 'release') };
  }
  async assertReleaseFields(key, candidate) {
    if (!this.policy.jiraMapping?.enabled) return;
    const fields = mappedFieldIds(this.policy.jiraMapping);
    const issue = await this.http.request(`${this.issue(key)}?fields=${fields.join(',')}`);
    assertReleaseFields(issue.fields, candidate, this.policy.jiraMapping);
  }
  async transitionState(key, state) {
    const mapping = this.policy.jiraMapping;
    if (!mapping?.enabled) return { state: 'mapping-disabled' };
    requireThat(mapping.verified === true && ['codeReview', 'releaseWaiting'].includes(state), 'JIRA_MAPPING_NOT_VERIFIED');
    const configured = mapping.transitions[state];
    requireThat(configured?.id && /^[0-9]+$/.test(configured.id) && configured.targetStatusId && Array.isArray(configured.fromStatusIds), 'STATE_TRANSITION_NOT_CONFIGURED');
    const current = await this.http.request(`${this.issue(key)}?fields=status`);
    if (current.fields.status.id === configured.targetStatusId) return { state: 'already-applied' };
    requireThat(configured.fromStatusIds.includes(current.fields.status.id) && current.fields.status.statusCategory.key !== 'done', 'STATE_TRANSITION_SOURCE_MISMATCH');
    const available = await this.http.request(`${this.issue(key)}/transitions`);
    requireThat(available.transitions.some(t => t.id === configured.id && t.to.id === configured.targetStatusId && t.to.statusCategory.key !== 'done'), 'STATE_TRANSITION_TARGET_MISMATCH');
    await this.http.request(`${this.issue(key)}/transitions`, { method: 'POST', body: { transition: { id: configured.id } } });
    const check = await this.http.request(`${this.issue(key)}?fields=status`);
    requireThat(check.fields.status.id === configured.targetStatusId, 'STATE_TRANSITION_UNCONFIRMED');
    return { state: 'applied' };
  }
  async upsertReport(key, report) {
    let comments = [];
    for (let start = 0; ; start += 100) {
      const page = await this.http.request(`${this.issue(key)}/comment?startAt=${start}&maxResults=100`);
      comments.push(...page.comments);
      if (start + page.comments.length >= page.total) break;
      requireThat(start < 10000 && page.comments.length > 0, 'COMMENT_PAGINATION_LIMIT');
    }
    const marker = `[${report.marker}:auto:start]`;
    const matches = comments.filter(c => c.body?.content?.some(n => plain(n) === marker));
    requireThat(matches.length <= 1, 'DUPLICATE_REPORT_RECONCILE');
    if (matches.length) {
      // Fresh read immediately before preserving manual ADF nodes.
      const current = await this.http.request(`${this.issue(key)}/comment/${matches[0].id}`);
      await this.http.request(`${this.issue(key)}/comment/${current.id}`, { method: 'PUT', body: { body: renderReport(report, current.body) } });
    } else {
      await this.http.request(`${this.issue(key)}/comment`, { method: 'POST', body: { body: renderReport(report), properties: [{ key: 'sd.public.comment', value: { internal: true } }] } });
    }
  }
  async invalidateReports(key, pr, currentHead, reason) {
    for (let start = 0; ; start += 100) {
      const page = await this.http.request(`${this.issue(key)}/comment?startAt=${start}&maxResults=100`);
      for (const comment of page.comments) {
        if (!comment.body?.content?.some(n => plain(n).startsWith(`[poc:pr:${pr}:sha:`))) continue;
        const current = await this.http.request(`${this.issue(key)}/comment/${comment.id}`);
        const updated = invalidateReport(current.body, pr, currentHead, reason);
        if (updated) await this.http.request(`${this.issue(key)}/comment/${comment.id}`, { method: 'PUT', body: { body: updated } });
      }
      if (start + page.comments.length >= page.total) break;
      requireThat(start < 10000 && page.comments.length > 0, 'COMMENT_PAGINATION_LIMIT');
    }
  }
  async closeTicket(key, candidate) {
    requireThat(this.policy.doneTransitionId, 'DONE_TRANSITION_NOT_CONFIGURED');
    const issue = await this.http.request(`${this.issue(key)}?fields=status`);
    if (issue.fields.status.statusCategory.key === 'done') return;
    await this.http.request(`${this.issue(key)}/transitions`, { method: 'POST', body: { transition: { id: this.policy.doneTransitionId } } });
    const check = await this.http.request(`${this.issue(key)}?fields=status`);
    requireThat(check.fields.status.statusCategory.key === 'done', 'JIRA_COMPLETION_NOT_CONFIRMED');
  }
  async notificationReceipt(key, eventId) {
    const r = await this.record(key, 'notification-receipts');
    return r?.[eventId] ?? null;
  }
}
