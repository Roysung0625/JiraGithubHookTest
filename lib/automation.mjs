import { requireThat } from './policy.mjs';

export const sampleTarget = {
  repository: 'OWNER/JiraGithubHookTest', channel: 'CTESTONLY', jiraOrigin: 'https://jira.example.invalid',
  cloudId: '00000000-0000-0000-0000-000000000000', projectId: '10001', actor: 'ACCOUNT_ID_REQUIRED'
};

export function automationTemplate(target = sampleTarget) {
  const { repository, channel, cloudId, projectId, actor, jiraOrigin } = target;
  requireThat(/^[a-zA-Z0-9-]+\/JiraGithubHookTest$/.test(repository) && /^C[A-Z0-9]{6,}$/.test(channel) &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(cloudId) && /^[1-9][0-9]+$/.test(projectId) &&
    /^[a-zA-Z0-9:_-]+$/.test(actor) && (jiraOrigin === sampleTarget.jiraOrigin ||
    /^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(jiraOrigin)), 'AUTOMATION_TARGET_INVALID');
  const scope = `ari:cloud:jira:${cloudId}:project/${projectId}`;
  let seq = 900100;
  const node = (component, type, value, schemaVersion = 1) => ({
    id: String(++seq), component, parentId: null, conditionParentId: null, schemaVersion, type, value,
    children: [], conditions: [], connectionId: null
  });
  const compare = (first, second, operator = 'EQUALS') => node('CONDITION', 'jira.comparator.condition', { first, second, operator });
  const condition = value => node('CONDITION', 'jira.jql.condition', value);
  const rule = (name, trigger, components) => ({
    id: ++seq, name: 'POC · ' + name, state: 'DISABLED', description: '합성 시험 전용. 대상과 숨김 헤더를 현장에서 확인한 후 활성화합니다.',
    authorAccountId: actor, actor: { type: 'ACCOUNT_ID', value: actor }, trigger,
    components: [compare('{{issue.project.key}}', 'POC'), ...components], canOtherRuleTrigger: false,
    notifyOnError: 'FIRSTERROR', projects: [], labels: [], tags: [], ruleScope: { resources: [scope] },
    writeAccessType: 'OWNER_ONLY', collaborators: [], billingType: 'NORMAL'
  });
  const post = (url, body, method = 'POST') => node('ACTION', 'jira.issue.outgoing.webhook', {
    url, headers: [
      { id: '_header_' + ++seq, name: 'Content-Type', value: 'application/json', headerSecure: false },
      { id: '_header_' + ++seq, name: 'Authorization', value: '', headerSecure: true }
    ], method, sendIssue: false, contentType: 'custom', customBody: JSON.stringify(body),
    responseEnabled: true, continueOnErrorEnabled: false
  });
  const dispatch = (action, phase) => post(`https://api.github.com/repos/${repository}/dispatches`, {
    event_type: 'poc-command', client_payload: { action, issueKey: '{{issue.key}}', repository, project: 'POC', synthetic: true, ...(phase ? { phase } : {}) }
  });
  const manual = () => node('TRIGGER', 'jira.manual.trigger.issue', { inputFromUsers: false, inputPrompts: [], groups: [], jQLFilter: null });
  const transition = to => node('TRIGGER', 'jira.issue.event.trigger:transitioned', {
    eventKey: 'jira:issue_updated', issueEvent: 'issue_generic', fromStatus: [], toStatus: [{ type: 'NAME', value: to }]
  });
  const label = () => node('ACTION', 'jira.issue.edit', { operations: [{ field: { type: 'ID', value: 'labels' },
    fieldType: 'labels', type: 'ADDREMOVE', value: { ADD: [{ type: 'NAME', value: 'synthetic-poc' }], REMOVE: [] } }],
    advancedFields: null, sendNotifications: false }, 10);
  const improvement = 'project = POC AND issuetype = 10014 AND labels = synthetic-poc';
  const release = 'project = POC AND issuetype = 10015 AND labels = synthetic-poc';
  const rules = [
    rule('02 개선 요청 접수', node('TRIGGER', 'jira.issue.event.trigger:created', { eventKey: 'jira:issue_created', issueEvent: 'issue_created' }),
      [compare('{{issue.issueType.id}}', '10014'), label(), dispatch('intake')]),
    rule('03 내부 계획 승인 준비', manual(), [condition(improvement + ' AND status = 10027'), dispatch('bind-approval', 'plan')]),
    rule('04 승인된 계획의 브랜치 생성', transition('브랜치 준비'), [condition(improvement), dispatch('prepare')]),
    rule('08 선택 후보 생성과 시험', transition('후보 검증'), [compare('{{issue.issueType.id}}', '10015'), label(), dispatch('build-rc')]),
    rule('09 릴리스 승인 준비', manual(), [condition(release + ' AND status = 10027'), dispatch('bind-approval', 'release')]),
    rule('10 고객 승인 후 release 반영', transition('반영 대기'), [condition(release), dispatch('publish-release')])
  ];
  const slack = post('https://slack.com/api/chat.postMessage', {
    channel, text: `[POC] {{issue.key}} · {{webhookData.message}}\n${jiraOrigin}/browse/{{issue.key}}\n${repository} · run {{webhookData.runId}}`,
    unfurl_links: false, unfurl_media: false, mrkdwn: false
  });
  const receipt = post(`${jiraOrigin}/rest/api/3/issue/{{issue.key}}/properties/pocSlackLast`, {
    eventId: '{{webhookData.eventId}}', challenge: '{{webhookData.challenge}}', applied: true,
    channel: '{{webResponse.body.channel}}', ts: '{{webResponse.body.ts}}'
  }, 'PUT');
  rules.push(rule('02·04·10 처리 확인 후 Slack 기록',
    node('TRIGGER', 'jira.incoming.webhook', { webhookToken: '', searchOrProvide: 'search',
      jql: 'project = POC AND labels = synthetic-poc AND key = "{{webhookData.issueKey.replaceAll("[^A-Z0-9-]","")}}"' }), [
      compare('{{webhookData.project}}','POC'), compare('{{webhookData.repository}}',repository),
      compare('{{webhookData.synthetic}}','true'), compare('{{webhookData.issueKey}}','{{issue.key}}'),
      compare('{{webhookData.eventId}}','{{issue.properties.pocPending.value.eventId}}'),
      compare('{{webhookData.event}}','{{issue.properties.pocPending.value.event}}'),
      compare('{{webhookData.runId}}','{{issue.properties.pocPending.value.runId}}'),
      compare('{{webhookData.message}}','{{issue.properties.pocPending.value.message}}'),
      compare('{{webhookData.eventId}}','{{issue.properties.pocSlackLast.eventId}}','NOT_EQUALS'),
      slack, compare('{{webResponse.status}}','200'), compare('{{webResponse.body.ok}}','true'),
      compare('{{webResponse.body.channel}}',channel), receipt
    ]));
  return { cloud: true, rules };
}
