import assert from 'node:assert/strict';
import { adfText } from '../../lib/report.mjs';
import { automationTemplate, sampleTarget } from '../../lib/automation.mjs';

const customer = 'customer';
export class JiraFixture {
  constructor(policy, time) {
    this.policy = policy; this.time = time;
    this.issues = new Map(); this.slack = []; this.id = 0;
    this.rules = automationTemplate({ ...sampleTarget, repository: policy.repository, channel: policy.slackChannel }).rules;
  }
  intake(key, summary, criteria) {
    const release = !!Array.isArray(criteria);
    const fields = { project: { key: 'POC' }, issuetype: { id: release ? '10015' : '10014' },
      labels: ['synthetic-poc'], summary, status: { id: release ? '10024' : '10028', statusCategory: {key:'new'} } };
    if (release) Object.assign(fields, {
      customfield_10059: '0.1.0', customfield_10060: adfText(JSON.stringify(criteria)),
      customfield_10061: 'PENDING', customfield_10062: 'PENDING',
      customfield_10063: adfText('PENDING'), customfield_10064: adfText('PENDING'),
      customfield_10065: adfText('선택 범위와 시험 기록을 확인합니다. 문제가 생기면 반영을 멈추고 이전 상태로 되돌리는 PR을 새로 검토합니다.')
    });
    else Object.assign(fields, {customfield_10054: adfText('현재 동작 개선 필요'), customfield_10055: adfText(criteria)});
    const approvers = this.policy.jiraMapping.approverFields;
    if (!release) fields[approvers.plan] = [{accountId:'planner'}];
    fields[release ? approvers.release : approvers.development] = [{accountId:customer}];
    const issue = { key, fields, plans: [], props: new Map(), approvals: [], comments: [] };
    this.issues.set(key, issue);
    return issue;
  }
  decide(key, phase, decision = 'approved') {
    const issue = this.issues.get(key);
    assert.equal(issue.fields.status.id,{plan:this.policy.jiraMapping.transitions.planReview.targetStatusId,development:'10029',release:'10026'}[phase]);
    const created = this.time(), completed = this.time();
    issue.approvals.push({ id: String(++this.id), name: this.policy.nativeStages[phase], finalDecision: decision,
      createdDate: { epochMillis: created }, completedDate: { epochMillis: completed },
      approvers: [{ approverDecision: decision, approver: { accountId: phase === 'plan' ? 'planner' : customer } }] });
    issue.fields.status.id = decision === 'declined' ? (phase === 'release' ? '10022' : '10034') :
      { plan: this.policy.jiraMapping.transitions.requestDevelopment.fromStatusIds[0], development: '10031', release: '10023' }[phase];
  }
  // This miniature rule executor only evaluates the comparators and smart values
  // in the exported callback. It does not emulate Atlassian's import or permissions.
  callback(data, opts) {
    assert.equal(opts.headers['X-Automation-Webhook-Token'], 'fixture-only');
    const issue = this.issues.get(data.issueKey);
    const ctx = { issue: { key: issue.key, project: issue.fields.project, properties: Object.fromEntries(issue.props) }, webhookData: data };
    const expand = str => str.replace(/\{\{([\w.]+)\}\}/g, (_, path) => path.split('.').reduce((obj, key) => obj?.[key], ctx) ?? '');
    const rule = this.rules.find(r => r.trigger.type === 'jira.incoming.webhook');
    for (const node of rule.components) {
      const v = node.value;
      if (node.type === 'jira.comparator.condition') {
        const matches = expand(v.first) === expand(v.second);
        assert.equal(matches, v.operator === 'EQUALS', 'callback rejected ' + v.first);
      } else if (v.url === 'https://slack.com/api/chat.postMessage') {
        const post = JSON.parse(expand(v.customBody));
        assert.equal(post.channel, this.policy.slackChannel);
        const step = { 'request.received': 2, 'branch.created': 4, 'release.succeeded': 10 }[data.event];
        assert.ok(step);
        this.slack.push({ step, key: issue.key, text: post.text });
        ctx.webResponse = { status: 200, body: { ok: true, channel: post.channel, ts: `1797336000.00000${this.slack.length}` } };
      } else {
        assert.equal(v.method, 'PUT');
        assert.ok(expand(v.url).endsWith('/' + issue.key + '/properties/pocSlackLast'));
        issue.props.set('pocSlackLast', JSON.parse(expand(v.customBody)));
      }
    }
    return Response.json({ accepted: true });
  }
  request(url, method, body) {
    const parts = url.pathname.split('/').slice(1);
    if (parts.at(-1) === 'myself') return Response.json({accountId:'agent'});
    const jsm = parts[1] === 'servicedeskapi';
    const [key, kind, id] = parts.slice(jsm ? 3 : 4);
    const issue = this.issues.get(key);
    assert.ok(issue, url.pathname);
    const { fields, props, approvals, comments } = issue;
    if (jsm) {
      if (kind === 'approval') return Response.json(id ? approvals.find(a=>a.id === id) : { values: approvals, isLastPage: true });
      if (kind === 'comment' && method === 'POST') {
        assert.equal(body.public, false);
        assert.match(body.body, /^poc-draft-[a-f0-9]{64}$/);
        comments.push({ id: String(++this.id), author: {accountId:'agent'}, body:adfText(body.body) });
        return Response.json({id:comments.at(-1).id, public:false});
      }
      if (kind === 'comment') return Response.json(id ? { public:false } : {values:issue.plans.filter(note=>String(note.public)===url.searchParams.get('public')),isLastPage:true});
      return Response.json({ issueKey: key, requestTypeId: fields.issuetype.id, serviceDeskId: '1' });
    }
    if (kind === 'remotelink') {
      const links = issue.links ??= new Map();
      if (method === 'POST') { links.set(body.globalId, body); return Response.json({id:++this.id}); }
      const link = links.get(url.searchParams.get('globalId'));
      return link ? Response.json(link) : new Response(null, {status:404});
    }
    if (kind === 'properties') {
      if (method === 'PUT') { props.set(id, body); return new Response(null, {status:204}); }
      return props.has(id) ? Response.json({value:props.get(id)}) : new Response(null,{status:404});
    }
    if (kind === 'comment') {
      assert.notEqual(method,'POST');
      const plan=issue.plans.find(p=>p.id===id && p.public===true);
      if (plan && method==='GET' && !comments.some(c=>c.id===id)) return Response.json({
        id:plan.wrongId?'9999':id,author:plan.otherAuthor?{accountId:'other'}:plan.author,
        body:plan.adf??adfText(plan.body)
      });
      const current = comments.find(c=>c.id === id);
      if (method === 'PUT') current.body = body.body;
      return Response.json(id ? current : { comments, total:comments.length });
    }
    if (kind === 'transitions') {
      const mapping = this.policy.jiraMapping;
      // Jira can reuse a transition ID on another request type.
      const release = fields.issuetype.id === mapping.requestTypes.release.issueTypeId;
      const transitions = Object.entries(mapping.transitions)
        .filter(([name]) => ['reviewCandidate','requestRelease','releaseDone'].includes(name) === release)
        .map(([,transition]) => transition)
        .filter(t=>t.fromStatusIds.includes(fields.status.id))
        .map(t=>({id:t.id,to:{id:t.targetStatusId, statusCategory:{key:t.targetStatusId === '10007' ? 'done' : 'indeterminate'}}}));
      if (method === 'POST') {
        const selected = transitions.find(t => t.id === body.transition.id);
        assert.ok(selected); fields.status = selected.to;
        return new Response(null, {status:204});
      }
      return Response.json({ transitions });
    }
    assert.ok(!kind);
    if (method === 'PUT') Object.assign(fields, body.fields);
    return Response.json({ key, fields });
  }
}
