import { Fake, P, NOW } from '../test/fixture.mjs';
import { Controller } from '../lib/controller.mjs';
const io = new Fake(); const c = new Controller(io, P, () => NOW);
await c.prepare('POC-1'); await c.mergeDevelop(1); const candidate = await io.readyRelease(c); await c.publishRelease('POC-4', 2);
console.log(JSON.stringify({ mode: 'SIMULATED_ONLY', nativeApproval: 'fixture; no real approval', reviewer: 'fixture; independent-account verification NOT RUN', candidate, completed: io.closed, notifications: io.sent, networkCalls: 0 }, null, 2));
