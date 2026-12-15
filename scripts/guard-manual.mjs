import { reconcileManual } from '../lib/manual-rules.mjs';
import { requireThat } from '../lib/policy.mjs';
const args=process.argv.slice(2);
try {
  requireThat(!process.env.GITHUB_ACTIONS && (args.length===0 ||
    (args.length===1 && args[0]==='--apply-disabled')), 'MANUAL_LOCAL_PREVIEW_OR_DISABLED_ONLY');
  const target=JSON.parse(process.env.POC_IMPORT_TARGET_JSON||'null');
  const result=await reconcileManual({target,email:process.env.POC_AUTOMATION_EMAIL,
    token:process.env.POC_AUTOMATION_TOKEN,apply:args.length===1});
  console.log(JSON.stringify(result,null,2));
} catch (e) {
  console.error(/^(MANUAL_|AUTOMATION_|HTTP_|NETWORK_)[A-Z0-9_]+$/.test(e.code??'')?e.code:'MANUAL_CHECK_FAILED');
  process.exitCode=1;
}
