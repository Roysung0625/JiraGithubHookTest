import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const files = ['test', 'sample'].flatMap(dir => readdirSync(dir).filter(f => f.endsWith('.test.mjs')).map(f => `${dir}/${f}`));
const result = spawnSync(process.execPath, [...process.execArgv, '--test', '--test-reporter=tap', ...files], { stdio: 'inherit' });
process.exitCode = result.status ?? 1;
