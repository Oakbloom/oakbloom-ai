// 2.110: with Smart App Control on, a program that does not start says so and says where the switch is; with it off,
// or when the program is simply not there, nothing is added.   node t110_appcontrol_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sac = require('../app/core/lib/appcontrol'), { client } = require('../app/core/lib/mcp');
(async () => {
  const dies = { name: 'Demo', command: process.execPath, args: ['-e', 'process.exit(3)'] };
  const fails = async c => { try { await client(c, () => {}).start(); } catch (e) { return e.message; } return 'started'; };
  process.env.OAK_TEST_SAC = 'off';
  assert.strictEqual(await sac.hint('it'), '');
  assert.match(await fails(dies), /^the program ended \(exit code 3\)$/);
  process.env.OAK_TEST_SAC = 'on';
  const m = await fails(dies);
  assert.match(m, /^the program ended \(exit code 3\) Smart App Control is on in Windows and probably stopped Demo/);
  assert.match(m, /Windows Security → App & browser control/);
  assert.ok(!/Smart App/.test(await fails({ name: 'Gone', command: path.join(os.tmpdir(), 'no-such-program-110'), args: [] })), 'a missing program is not blamed on it');
  // CadQuery: Python that does not start
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak110-'));
  const cq = require('../app/core/lib/toolbox').CATALOG.find(t => t.id === 'cadquery');
  const r = await cq.setup({ dir, version: '9.9.9', uvx: () => 'uvx', tell() {}, run: async () => ({ code: 1, out: 'os error 4551' }) });
  assert.ok(!r.ok && /os error 4551/.test(r.text) && /Smart App Control is on/.test(r.text), r.text);
  // 2.161.1: error 448 (in any language) is about how Oakbloom was started, also with the switch on: say how to get past it
  const g = await cq.setup({ dir, version: '9.9.9', uvx: () => 'uvx', tell() {}, run: async () => ({ code: 1, out: 'error: x\n  cause: Det går inte att bläddra i sökvägen eftersom den innehåller en icke betrodd monteringspunkt. (os error 448)' }) });
  assert.ok(!g.ok && /\(cause: Det går/.test(g.text) && /Run "Stop Oakbloom AI"/.test(g.text) && !/Smart App/.test(g.text), g.text);
  assert.ok(!/Stop Oakbloom/.test(await sac.hint('it', 'os error 4480')));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('T110 APP CONTROL TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
