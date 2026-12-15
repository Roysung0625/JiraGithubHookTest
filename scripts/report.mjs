import { readFileSync,writeFileSync } from 'node:fs';
import { renderEvidence } from './render-report.mjs';
const load = name => JSON.parse(readFileSync('evidence/'+name+'.json','utf8'));
writeFileSync('evidence/report.html',renderEvidence({demo:load('demo'),local:load('verification'),github:load('github-observed'),services:load('service-checks'),cards:load('approval-cards')}));
