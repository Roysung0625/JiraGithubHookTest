import test from 'node:test';
import assert from 'node:assert/strict';
import { requests, receipt, priority, estimate } from './requests.mjs';
test('A fictional receipt', () => assert.equal(receipt('POC-1'), 'Synthetic request POC-1 received'));
test('B fictional priority', () => assert.equal(priority(' NORMAL '), 'normal'));
test('C fictional estimate', () => { assert.equal(estimate(3), '3 working days'); assert.throws(() => estimate(-1)); });
test('fixture has exactly A/B/C', () => assert.deepEqual(requests.map(x => x.label), ['A', 'B', 'C']));
