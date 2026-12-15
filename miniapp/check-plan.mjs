import { readFileSync, statSync } from 'node:fs';
import { parseOverview } from '../lib/customer-overview.mjs';
import { requireThat } from '../lib/policy.mjs';

// No network or configuration access. Validate the exact text before a planner
// publishes it. Never echo the input, including paths and unexpected errors.
try {
  const [phase,path,...extra]=process.argv.slice(2);
  requireThat(['development','release'].includes(phase) && path && !extra.length,'OVERVIEW_ARGUMENTS_REQUIRED');
  const stat=statSync(path);
  requireThat(stat.isFile() && stat.size<=8192,'OVERVIEW_FILE_INVALID');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path));
  parseOverview(text,phase);
  console.log(JSON.stringify({phase,format:'PASS',published:false}));
} catch (error) {
  console.error(/^OVERVIEW_[A-Z_]+$/.test(error.code)?error.code:'OVERVIEW_FILE_INVALID');
  process.exitCode=1;
}
