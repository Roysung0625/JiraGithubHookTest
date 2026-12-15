import policy from '../config/policy.json' with { type: 'json' };
import { digest, validateTicket } from '../lib/policy.mjs';
import { renderReport, invalidateReport } from '../lib/report.mjs';
export const sha = digit => digit.repeat(40);
export const NOW = Date.parse('2026-10-04T10:00:00Z');
export const P = { ...policy, reviewers: ['reviewer'], planApprovers: ['planner'], customerApprovers: ['customer'] };
export const approve = (binding, who = 'customer') => ({ id: '1', source: 'jira-native', decision: 'approved', binding, approvers: [who], at: '2026-10-04T09:00:00Z' });
export function ticket(key) {
  const t = { key, project: 'POC', synthetic: true, scope: { synthetic: true, request: `Fictional request ${key}`, acceptance: 'Synthetic checks pass', dependencies: [] } };
  const binding = validateTicket(t, P);
  t.planApproval = approve(binding, 'planner'); t.developmentApproval = approve(binding);
  return t;
}
export class Fake {
  constructor() {
    this.runId = '101'; this.tickets = new Map(['POC-1', 'POC-2', 'POC-3', 'POC-4'].map(k => [k, ticket(k)]));
    this.tickets.get('POC-4').scope.recoveryPlan = 'Restore the previous state through a reviewed rollback.';
    this.records = new Map(); this.branches = new Map([['develop', sha('a')], ['release', sha('b')]]);
    this.prs = new Map([[1, { number: 1, author: 'developer', repository: P.repository, headRepository: P.repository, head: sha('c'), base: 'develop', baseSha: sha('a'), branch: 'feature/POC-1', draft: false, state: 'open', merged: false, files: [{ path: 'sample/a.mjs', status: 'added' }] }]]);
    this.reviewList = [{ id: 1, user: 'reviewer', state: 'APPROVED', commit: sha('c'), at: '2026-10-04T09:30:00Z' }];
    this.reports = new Map(); this.receipts = new Map(); this.sent = []; this.closed = []; this.merges = 0; this.publishes = 0; this.testConclusion = 'success';
  }
  async ticket(k) { return structuredClone(this.tickets.get(k)); }
  async record(k, n) { return structuredClone(this.records.get(`${k}/${n}`) ?? null); }
  async save(k, n, v) { this.records.set(`${k}/${n}`, structuredClone(v)); }
  async branch(n) { return this.branches.get(n) ?? null; }
  async isAncestor(base, head) { return this.ancestors?.has(`${base}/${head}`) ?? false; }
  async createBranch(n, s) { if (this.branches.has(n)) throw new Error('collision'); this.branches.set(n, s); }
  async pr(n) { return structuredClone(this.prs.get(n)); }
  async reviews() { return structuredClone(this.reviewList); }
  async tests(pr) { return { head: pr.head, base: pr.baseSha, conclusion: this.testConclusion, trusted: true, wholeCandidate: true, runId: 10 }; }
  async upsertReport(k, r) { const id = `${k}/${r.marker}`; this.reports.set(id, renderReport(r, this.reports.get(id))); }
  async invalidateReports(k, pr, head, reason) {
    for (const [id, doc] of this.reports) if (id.startsWith(`${k}/`)) { const updated = invalidateReport(doc, pr, head, reason); if (updated) this.reports.set(id, updated); }
  }
  async squashMerge(n, head) {
    const pr = this.prs.get(n); if (head !== pr.head) throw new Error('head_moved');
    this.merges++; pr.merged = true; pr.mergeSha = sha('d'); this.branches.set('develop', sha('d'));
    return { merged: true, sha: sha('d') };
  }
  async notificationReceipt(k, id) { return this.receipts.get(id); }
  async sendNotification(e) { this.sent.push(e); if (!this.noReceipt) this.receipts.set(e.eventId, { eventId: e.eventId, applied: true, slack: 'simulated' }); }
  async releasedKeys() { return []; }
  async cherryPick(plan) { this.lastPlan = structuredClone(plan); this.branches.set(plan.branch, sha('e')); return sha('e'); }
  async publishCAS(base, head) {
    if (this.branches.get('release') !== base) throw new Error('lease_failed');
    this.publishes++; this.branches.set('release', head);
  }
  async closeTicket(k) { if (this.failClose === k) throw new Error('synthetic_jira_failure'); if (!this.closed.includes(k)) this.closed.push(k); }
  async integrated(k, commit) {
    const pr = Number(k.slice(4)) + 10, head = sha('6'), scope = this.tickets.get(k).scope;
    const report = { key: k, pr, marker: `poc:pr:${pr}:sha:${head}`, files: [], request: scope.request, scope,
      testVerified: true, test: { runId: 10 }, approval: { sha: head, reviewer: 'reviewer', at: new Date(NOW).toISOString() } };
    await this.save(k, 'develop', { pr, head, squashSha: commit, report, phase: 'merged', scopeDigest: validateTicket(this.tickets.get(k), P) });
  }
  async readyRelease(c) {
    await this.integrated('POC-1', sha('1')); await this.integrated('POC-3', sha('3'));
    const candidate = await c.buildCandidate('POC-4', '0.1.0', ['POC-1', 'POC-3']);
    this.prs.set(2, { ...this.prs.get(1), number: 2, merged: false, state: 'open', base: 'release', baseSha: candidate.base, branch: candidate.branch, head: candidate.sha });
    const plan = await c.draftRelease('POC-4', 2);
    this.tickets.get('POC-4').releaseApproval = approve(plan.binding);
    return plan;
  }
}
