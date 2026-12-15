import { readFileSync } from 'node:fs';
import { probePublic } from '../lib/connectivity.mjs';
const pinned=JSON.parse(readFileSync(new URL('../evidence/github-observed.json',import.meta.url)));
const [id,sha]=process.argv.slice(2);
try {
  const result=await probePublic({repository:pinned.repository,runId:id===undefined?pinned.ci.runId:Number(id),
    head:id===undefined?pinned.ci.head:sha});
  console.log(JSON.stringify(result,null,2));
} catch (err) {
  const code = err.code ?? err.cause?.code;
  console.error(/^[A-Z_0-9]+$/.test(code??'')?code:'PUBLIC_PROBE_FAILED');
  process.exitCode=1;
}
