import { automationTemplate, sampleTarget } from '../lib/automation.mjs';
import { writeFileSync } from 'node:fs';
import { requireThat } from '../lib/policy.mjs';

const [file] = process.argv.slice(2);
const target = process.env.POC_IMPORT_TARGET_JSON ? JSON.parse(process.env.POC_IMPORT_TARGET_JSON) : sampleTarget;
const result = JSON.stringify(automationTemplate(target), null, 2) + '\n';
if (file) {
  requireThat(file.endsWith('.json'), 'OUTPUT_JSON_REQUIRED');
  writeFileSync(file, result, { flag: 'wx', mode: 0o600 });
} else {
  requireThat(target === sampleTarget, 'PRIVATE_OUTPUT_FILE_REQUIRED');
  process.stdout.write(result);
}
