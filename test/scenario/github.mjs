import assert from 'node:assert/strict';

export class GitHubFixture {
  constructor(policy, local) {
    this.policy = policy; this.git = local; this.repo = { full_name: policy.repository, private: !!policy.privateCode, visibility: policy.privateCode?'private':'public' };
    this.prs = new Map(); this.reviews = new Map(); this.runs = new Map(); this.checks = new Map();
    this.signals = new Map(); this.statuses = []; this.merges = 0;
  }
  newPR(number, ref, base, diff, title) {
    const release = base === 'release';
    const changes = release ? this.git.files(ref) : [diff.letter + '.mjs'];
    const pr = { number, user: { login: 'developer' }, draft: false, state: 'open', merged: false,
      title, body: release ? '선택 후보 확인' : '변경한 기능과 경계값을 시험했습니다.', changed_files: changes.length,
      head: { ref, sha: diff.head, repo: this.repo }, base: { ref: base, sha: diff.base, repo: this.repo },
      merge_commit_sha: diff.merge, changes, letter: diff.letter };
    this.prs.set(number,pr); this.reviews.set(number,[]);
    return pr;
  }
  ci(pr) {
    const release = pr.base.ref === 'release';
    const sha = release ? pr.head.sha : pr.merge_commit_sha;
    const tested = this.git.check(sha);
    if (release) assert.deepEqual(tested, ['A.mjs','C.mjs']);
    const id = 500 + pr.number;
    this.runs.set(pr.head.sha, { id, repository:this.repo, head_repository:this.repo, head_branch:pr.head.ref, head_sha:pr.head.sha,
      run_attempt:1, conclusion:'success', event:release ? 'workflow_dispatch' : 'pull_request', pull_requests:release ? [] : [pr] });
    this.checks.set(id,{ total_count:1, jobs:[{name:'candidate-tests', conclusion:'success', steps:[
      {name:'Verify checked-out SHA ' + sha, conclusion:'success'},
      {name:'Test whole candidate merge tree without secrets', conclusion:'success'}
    ]}] });
  }
  running(pr) {
    const id = 500 + pr.number;
    this.runs.set(pr.head.sha, {id,repository:this.repo,head_repository:this.repo,head_branch:pr.head.ref,
      head_sha:pr.head.sha,run_attempt:1,conclusion:null,event:'pull_request',pull_requests:[pr]});
    this.checks.set(id,{total_count:1,jobs:[{name:'candidate-tests',conclusion:null,steps:[]}]});
  }
  signal(pr, review) {
    const id = 800 + this.signals.size;
    const name = review ? 'PoC Review Signal' : 'PoC PR Signal';
    const run = { id, name, repository:this.repo, head_repository:this.repo, status:'completed', conclusion:'success',
      path:'.github/workflows/' + (review ? 'review-signal' : 'pr-signal') + '.yml', workflow_id:review ? 3 : 2,
      event: review ? 'pull_request_review' : 'pull_request', head_sha:pr.head.sha, pull_requests:[pr] };
    if (review==='ci') Object.assign(run,{name:'PoC CI',path:'.github/workflows/ci.yml',workflow_id:1,event:'pull_request'});
    this.signals.set(id,run);
    return { action:'completed', repository:this.repo, workflow_run: { id, name:run.name } };
  }
  request(url, method, body) {
    const path = decodeURIComponent(url.pathname).replace('/repos/' + this.policy.repository, '');
    const json = data => Response.json(data);
    if (path.startsWith('/app/installations/')) return json({token:'synthetic-installation'});
    if (path === '/installation/token') return new Response(null,{status:204});
    if (path === '') return json({ ...this.repo, default_branch:'main', allow_squash_merge:true, owner:{type:'User'} });
    if (path==='/collaborators/demo-customer/permission') return json({user:{login:'demo-customer'},permission:'none',role_name:'none'});
    if (path.endsWith('/protection')) {
      const branch = path.split('/')[2];
      return json({ required_status_checks: { strict:true, checks:[{context:'candidate-tests',app_id:15368},
        {context:'jira/'+branch+'-approved',app_id:this.policy.appId}] }, enforce_admins:{enabled:true},
        required_pull_request_reviews:{ required_approving_review_count:1, dismiss_stale_reviews:true } });
    }
    if (path.endsWith('/poc-control')) return json({deployment_branch_policy:{custom_branch_policies:true}});
    if (path.endsWith('/deployment-branch-policies')) return json({ total_count:1, branch_policies:[{name:'main',type:'branch'}] });
    if (path.startsWith('/statuses/')) { this.statuses.push({ ...body, sha:path.split('/').at(-1) }); return json(body); }
    if (path.startsWith('/git/ref/heads/')) {
      const sha = this.git.ref(path.slice('/git/ref/heads/'.length));
      return sha ? json({ object:{sha} }) : new Response(null, {status:404});
    }
    if (path === '/git/refs') { this.git.create(body.ref.slice('refs/heads/'.length),body.sha); return json(body); }
    if (path === '/pulls') {
      if (method === 'GET') return json([...this.prs.values()].filter(pr=>pr.base.ref === 'release'));
      return json(this.newPR(4,body.head,body.base,{head:this.git.ref(body.head),base:this.git.ref(body.base)}, body.title));
    }
    if (path.startsWith('/pulls/')) {
      const n = Number(path.split('/')[2]);
      const pr = this.prs.get(n);
      if (path.endsWith('/reviews')) return json(this.reviews.get(n));
      if (path.endsWith('/merge')) {
        assert.equal(body.sha, pr.head.sha); assert.equal(body.merge_method,'squash');
        assert.ok(this.statuses.some(s=>s.context==='jira/develop-approved' && s.sha===body.sha && s.state==='success'));
        pr.merge_commit_sha = this.git.squash(pr.head.sha,pr.base.sha,pr.letter);
        this.merges++; pr.merged=true; pr.state='closed';
        return json({ merged:true, sha:pr.merge_commit_sha });
      }
      return json(pr);
    }
    if (path.startsWith('/compare/')) {
      const [base, head] = path.slice(9).split('...');
      const pr = [...this.prs.values()].find(p=>p.head.sha === head);
      return json({base_commit:{sha:base}, status:'ahead', files:pr.changes.map(f=>({filename:'sample/'+f,status:'added'}))});
    }
    if (path.startsWith('/git/commits/')) {
      const sha = path.split('/').at(-1);
      const parents = this.git.repo('show','-s','--format=%P',sha).split(' ').map(parent=>({sha:parent}));
      return json({sha,parents,tree:{sha:this.git.repo('show','-s','--format=%T',sha)}});
    }
    if (path.endsWith('/dispatches')) {
      const pr = this.prs.get(4); assert.equal(pr.head.ref,body.ref); this.ci(pr);
      return new Response(null,{status:204});
    }
    if (path.endsWith('/runs')) return json({ workflow_runs:[this.runs.get(url.searchParams.get('head_sha'))].filter(Boolean) });
    if (path.includes('/actions/workflows/')) return json({id: { 'pr-signal.yml':2, 'review-signal.yml':3, 'ci.yml':1 }[path.split('/').at(-1)]});
    if (path.endsWith('/jobs')) return json(this.checks.get(Number(path.split('/')[3])));
    if (path.startsWith('/actions/runs/')) return json(this.signals.get(Number(path.split('/')[3])));
    throw new Error('unmapped mock path ' + path);
  }
}
