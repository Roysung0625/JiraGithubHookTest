import { readOnlyCheck, sampleTarget } from './automation.mjs';
import { requireThat } from './policy.mjs';

// Reproduce only the two public requests in the optional diagnostic.
// Never use an imported rule, an arbitrary URL or local authentication.
export async function probePublic({repository,runId,head}, send=fetch) {
  const {rules} = readOnlyCheck({...sampleTarget,repository},{ticket:'POC-7',runId,head});
  const requests = rules[0].components.filter(c=>c.type==='jira.issue.outgoing.webhook').map(c=>c.value);
  requireThat(requests.length===2 && requests[0].method==='GET' &&
    requests[0].url==='https://api.github.com/repos/'+repository+'/actions/runs/'+runId &&
    requests[1].method==='POST' && requests[1].url==='https://slack.com/api/api.test', 'PROBE_TARGET_INVALID');
  const invoke = async ({url,method},code) => {
    const response = await send(url, {method,headers:{Accept:'application/json'},
      credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
    requireThat(response.status===200,code);
    return response.json();
  };
  const gh = await invoke(requests[0],'GITHUB_PROBE_FAILED');
  requireThat(gh?.id===runId && gh.head_sha===head && gh.conclusion==='success','GITHUB_PROBE_FAILED');
  const slack = await invoke(requests[1],'SLACK_PROBE_FAILED');
  requireThat(slack?.ok===true,'SLACK_PROBE_FAILED');
  return {checkedAt:new Date().toISOString(),mode:'LOCAL_PUBLIC_HTTP',repository,
    github:{status:200,runId,head,conclusion:'success'},slack:{method:'api.test',status:200,ok:true},
    jiraExecution:'NOT_RUN',slackMessage:'NOT_RUN'};
}
