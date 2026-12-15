import { createHmac, timingSafeEqual } from 'node:crypto';
import { Http } from './http.mjs';
import { requireThat, digest, stable, validKey } from './policy.mjs';
import { plain, adfText, renderReport, invalidateReport } from './report.mjs';
import { mappedScope, mappedFieldIds, assertReleaseFields } from './jira-mapping.mjs';

export class Jira {
  constructor(policy, email, token, fetcher, stateKey) {
    this.stateKey = stateKey;
    this.policy = policy;
    this.http = new Http(policy.jiraOrigin, { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` }, fetcher);
  }
  issue(key) { requireThat(validKey(key), 'JIRA_KEY_INVALID'); return `/rest/api/3/issue/${key}`; }
  signature(key, name, value) {
    return createHmac('sha256', this.stateKey).update(JSON.stringify(stable({
      version: 1, repository: this.policy.repository, site: this.policy.jiraOrigin, key, name, value
    }))).digest('hex');
  }
  property(key, name) {
    const suffix = { 'notification-pending': 'pocPending', 'slack-last': 'pocSlackLast' }[name] ?? 'poc.' + name;
    return this.issue(key) + '/properties/' + suffix;
  }
  async record(key, name) {
    requireThat(/^[a-z][a-z0-9-]{0,120}$/.test(name), 'PROPERTY_INVALID');
    const entry = (await this.http.request(this.property(key, name), { allow404: true }))?.value;
    if (entry == null) return null;
    // Request annotations and Jira's Slack acknowledgement cannot authorize Git writes.
    if (!this.stateKey || ['scope', 'slack-last'].includes(name)) return entry;
    requireThat(entry.schema === 1 && typeof entry.signature === 'string' && /^[0-9a-f]{64}$/.test(entry.signature) &&
      timingSafeEqual(Buffer.from(entry.signature, 'hex'), Buffer.from(this.signature(key, name, entry.value), 'hex')), 'STATE_SIGNATURE_INVALID');
    return entry.value;
  }
  async save(key, name, value) {
    requireThat(/^[a-z][a-z0-9-]{0,120}$/.test(name), 'PROPERTY_INVALID');
    const path = this.property(key, name);
    const body = this.stateKey && !['scope', 'slack-last'].includes(name)
      ? { schema: 1, value, signature: this.signature(key, name, value) } : value;
    requireThat(Buffer.byteLength(JSON.stringify(body)) <= 32768, 'JIRA_PROPERTY_TOO_LARGE');
    await this.http.request(path, { method: 'PUT', body });
  }
  async nativeApproval(key, phase) {
    const pending = await this.record(key, `${phase}-pending-context`);
    const context = pending ?? await this.record(key, `${phase}-context`);
    if (!context) return null;
    requireThat(context.phase === phase && context.issueKey === key && Number.isFinite(Date.parse(context.boundAt)), 'APPROVAL_CONTEXT_MISMATCH');
    const approvals = [];
    for (let start = 0; ; ) {
      const page = await this.http.request(`/rest/servicedeskapi/request/${key}/approval?start=${start}&limit=50`);
      approvals.push(...page.values);
      if (page.isLastPage) break;
      requireThat(start < 1000 && page.values.length > 0, 'APPROVAL_PAGINATION_LIMIT');
      start += page.values.length;
    }
    const stage = this.policy.nativeStages[phase];
    const relevant = approvals.filter(item => item.name === stage)
      .sort((x, y) => y.createdDate.epochMillis - x.createdDate.epochMillis || Number(y.id) - Number(x.id));
    if (pending) {
      const recent = relevant.filter(a => a.createdDate.epochMillis >= Date.parse(context.boundAt));
      if (recent.length === 0) return null;
      requireThat(recent.length === 1, 'SUPERSEDED_NATIVE_APPROVAL');
    }
    const id = pending ? relevant[0].id : context.approvalId;
    requireThat(/^[0-9]+$/.test(String(id)), 'NATIVE_APPROVAL_ID_REQUIRED');
    requireThat(relevant.length && String(relevant[0].id) === String(id), 'SUPERSEDED_NATIVE_APPROVAL');
    const a = await this.http.request(`/rest/servicedeskapi/request/${key}/approval/${id}`);
    requireThat(a.name === stage && String(a.id) === String(id), 'NATIVE_APPROVAL_STAGE_MISMATCH');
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
  async internalPlan(key) {
    requireThat(validKey(key), 'JIRA_KEY_INVALID');
    const notes = [];
    for (let start = 0; ;) {
      const page = await this.http.request(`/rest/servicedeskapi/request/${key}/comment?public=false&internal=true&start=${start}&limit=50`);
      notes.push(...page.values.filter(n => n.public === false && typeof n.body === 'string' &&
        this.policy.planApprovers.includes(n.author?.accountId) && /^(?:#{1,6}\s+|h[1-6]\.\s+)?내부 개발 계획 초안[^\n]*\n[\s\S]*\S/.test(n.body.trim())));
      if (page.isLastPage) break;
      requireThat(start < 1000 && page.values.length > 0, 'COMMENT_PAGINATION_LIMIT');
      start += page.values.length;
    }
    const latest = notes.sort((a,b) => b.created.epochMillis - a.created.epochMillis || Number(b.id) - Number(a.id))[0];
    return latest ? { id: String(latest.id), author: latest.author.accountId, text: latest.body } : null;
  }
  async ticket(key) {
    const mapping = this.policy.jiraMapping;
    const ids = mappedFieldIds(mapping);
    const issue = await this.http.request(`${this.issue(key)}?fields=${['project', 'labels', 'status', 'issuetype', ...ids].join(',')}`);
    requireThat(issue.key === key && issue.fields.project.key === this.policy.project, 'WRONG_PROJECT_OR_KEY');
    let scope = await this.record(key, 'scope');
    let kind;
    if (mapping?.enabled) {
      const request = await this.http.request(`/rest/servicedeskapi/request/${key}`);
      kind = Object.keys(mapping.requestTypes).find(k => mapping.requestTypes[k].requestTypeId === String(request.requestTypeId) &&
        mapping.requestTypes[k].issueTypeId === issue.fields.issuetype.id);
      requireThat(request.issueKey === key && request.serviceDeskId === mapping.serviceDeskId && kind, 'JSM_REQUEST_TYPE_INVALID');
      scope = mappedScope(scope, issue.fields, kind, mapping);
      const v = scope.form.values;
      scope = {
        synthetic: true, request: v.summary,
        acceptance: kind === 'improvement' ? v.desiredChange : v.recoveryPlan,
        dependencies: scope.dependencies ?? [], plan: kind === 'improvement' && this.policy.nativeApprovalsVerified ? await this.internalPlan(key) : null, form: scope.form
      };
    }
    return { key, project: issue.fields.project.key, synthetic: issue.fields.labels.includes('synthetic-poc'), scope,
      statusId: issue.fields.status.id, status: issue.fields.status.statusCategory.key,
      planApproval: kind === 'release' ? null : await this.nativeApproval(key, 'plan'),
      developmentApproval: kind === 'release' ? null : await this.nativeApproval(key, 'development'),
      releaseApproval: kind === 'improvement' ? null : await this.nativeApproval(key, 'release') };
  }
  async writeReleasePlan(key, candidate, summary) {
    const m = this.policy.jiraMapping;
    requireThat(m?.enabled && m.verified, 'JIRA_MAPPING_NOT_VERIFIED');
    const fields = mappedFieldIds(m);
    const issue = await this.http.request(`${this.issue(key)}?fields=${fields.join(',')}`);
    const f = m.scopeFields.release;
    const current = id => typeof issue.fields[id] === 'string' ? issue.fields[id] : plain(issue.fields[id]);
    requireThat(current(f.version) === candidate.version && JSON.stringify(JSON.parse(current(f.selected))) === JSON.stringify(candidate.selected), 'RELEASE_FORM_SELECTION_CHANGED');
    const updates = {};
    for (const [id, value, rich] of [[f.candidateSha, candidate.sha], [f.baseSha, candidate.base],
      [f.report, summary.report, true], [f.tests, summary.tests, true]]) {
      if (current(id) === value) continue;
      requireThat(current(id) === 'PENDING', 'RELEASE_PLAN_MANUAL_EDIT');
      updates[id] = rich ? adfText(value) : value;
    }
    if (Object.keys(updates).length) await this.http.request(this.issue(key), { method: 'PUT', body: { fields: updates } });
    await this.assertReleaseFields(key, candidate, summary);
  }
  async assertReleaseFields(key, candidate, summary) {
    if (!this.policy.jiraMapping?.enabled) return;
    const fields = mappedFieldIds(this.policy.jiraMapping);
    const issue = await this.http.request(`${this.issue(key)}?fields=${fields.join(',')}`);
    assertReleaseFields(issue.fields, candidate, this.policy.jiraMapping, summary);
  }
  async transitionState(key, state) {
    const mapping = this.policy.jiraMapping;
    if (!mapping?.enabled) return { state: 'mapping-disabled' };
    const done = ['improvementDone', 'releaseDone'].includes(state);
    requireThat(mapping.verified === true && Object.hasOwn(mapping.transitions, state), 'JIRA_MAPPING_NOT_VERIFIED');
    const configured = mapping.transitions[state];
    requireThat(configured?.id && /^[0-9]+$/.test(configured.id) && configured.targetStatusId && Array.isArray(configured.fromStatusIds), 'STATE_TRANSITION_NOT_CONFIGURED');
    const current = await this.http.request(`${this.issue(key)}?fields=status`);
    const isTarget = status => status.id === configured.targetStatusId && (status.statusCategory.key === 'done') === done;
    if (isTarget(current.fields.status)) return { state: 'already-applied' };
    requireThat(configured.fromStatusIds.includes(current.fields.status.id) && current.fields.status.statusCategory.key !== 'done', 'STATE_TRANSITION_SOURCE_MISMATCH');
    const available = await this.http.request(`${this.issue(key)}/transitions`);
    requireThat(available.transitions.some(t => t.id === configured.id && t.isAvailable !== false && isTarget(t.to)), 'STATE_TRANSITION_TARGET_MISMATCH');
    await this.http.request(`${this.issue(key)}/transitions`, { method: 'POST', body: { transition: { id: configured.id } } });
    const check = await this.http.request(`${this.issue(key)}?fields=status`);
    requireThat(isTarget(check.fields.status), 'STATE_TRANSITION_UNCONFIRMED');
    return { state: 'applied' };
  }
  async safeComment(key, id) {
    requireThat(/^[0-9]+$/.test(String(id)), 'COMMENT_ID_INVALID');
    this.agentId ??= (await this.http.request('/rest/api/3/myself')).accountId;
    const visibility = await this.http.request(`/rest/servicedeskapi/request/${key}/comment/${id}`);
    const current = await this.http.request(`${this.issue(key)}/comment/${id}`);
    requireThat(this.agentId && current.author?.accountId === this.agentId && current.id === id && visibility.public === false, 'REPORT_DESTINATION_UNSAFE');
    return current;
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
      const current = await this.safeComment(key, matches[0].id);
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
        const current = await this.safeComment(key, comment.id);
        const updated = invalidateReport(current.body, pr, currentHead, reason);
        if (updated) await this.http.request(`${this.issue(key)}/comment/${comment.id}`, { method: 'PUT', body: { body: updated } });
      }
      if (start + page.comments.length >= page.total) break;
      requireThat(start < 10000 && page.comments.length > 0, 'COMMENT_PAGINATION_LIMIT');
    }
  }
  async closeTicket(key, candidate, kind) {
    requireThat(['improvement', 'release'].includes(kind) && this.policy.jiraMapping?.enabled, 'DONE_TRANSITION_NOT_CONFIGURED');
    return this.transitionState(key, `${kind}Done`);
  }
  async notificationReceipt(key, eventId) {
    requireThat(/^[0-9a-f]{64}$/.test(eventId), 'EVENT_ID');
    const name = `receipt-${eventId}`;
    const known = await this.record(key, name);
    if (known?.eventId === eventId && known.applied && known.channel === this.policy.slackChannel) return known;
    const pending = await this.record(key, 'notification-pending');
    if (pending?.eventId !== eventId) return null;
    const reply = await this.record(key, 'slack-last');
    if (reply?.eventId !== eventId || reply.applied !== true || !this.policy.slackChannel ||
        reply.channel !== this.policy.slackChannel || !/^[0-9]{10,}\.[0-9]{6}$/.test(reply.ts) ||
        typeof reply.challenge !== 'string' || digest(reply.challenge) !== pending.challengeDigest) return null;
    const receipt = { eventId, applied: true, channel: reply.channel, ts: reply.ts };
    await this.save(key, name, receipt);
    return receipt;
  }
}
