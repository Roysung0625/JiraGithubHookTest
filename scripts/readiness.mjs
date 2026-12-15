import { auditSettings } from '../lib/readiness.mjs';
import { readFileSync } from 'node:fs';

const load = name => JSON.parse(readFileSync(new URL('../config/' + name + '.json',import.meta.url)));
const result = auditSettings(load('policy'),load('jira-mapping.example'),process.env);
console.log(JSON.stringify(result,null,2));
if (!result.readyForRemoteCheck) process.exitCode = 2;
