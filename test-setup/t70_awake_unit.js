// 2.70 unit test: Oakbloom keeps the model awake while it builds a part itself (GET /slots?model=, the only request
// that restarts llama.cpp's idle timer, round 270), and only then.
'use strict';
const http = require('http'), assert = require('assert');
const { makeClient } = require('../app/core/lib/llama.js');
(async () => {
  const hits = [];
  const srv = http.createServer((q, r) => { hits.push(q.url); r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('[]'); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const c = makeClient(`http://127.0.0.1:${srv.address().port}`);
  await c.keepAwake('Qwen4 35B/A3B');
  assert.deepStrictEqual(hits, ['/slots?model=Qwen4%2035B%2FA3B']);
  srv.close();
  await makeClient('http://127.0.0.1:1').keepAwake('x');   // no engine: no error
  // the agent sends it on a timer only around its own build
  const src = require('fs').readFileSync(require('path').join(__dirname, '../addons/scan-to-cad/lib/build.js'), 'utf8');
  // (2.202: not while the PC's memory is nearly full, and the build's own status clock is stopped with it)
  assert.ok(/llama\.keepAwake\(model\);\n    \}, 90000\)/.test(src) && /BP\.memoryTight\(os\.freemem\(\), os\.totalmem\(\)\)/.test(src) && /finally \{ if \(awake\) clearInterval\(awake\); clearInterval\(jobTick\);/.test(src));
  // rounds of one size go in one call; a refused group is split in halves down to the bad edge
  const BP = require('../addons/scan-to-cad/lib/bestpart.js');
  const pts = Array.from({ length: 8 }, (_, i) => [i, 0, 0]);
  const cmds = BP.edgeCommands([{ kind: 'round', size: 2, by: 'edges', at: pts }, { kind: 'round', size: 1, by: 'edges', at: [[50, 0, 0]] }], { named: true });
  let calls = 0;
  const call = async (c, p) => { if (c === 'parameters.add') return { ok: true, text: '{}' }; calls++; return p.edges.some(e => e[0] === 5) ? { ok: false, text: 'Error: the fillet is larger than the faces beside its edges allow' } : { ok: true, text: '{}' }; };
  const r = await BP.runEdges(call, cmds, null, { retry: false, groups: true });
  assert.deepStrictEqual([r.tried, r.built], [9, 8]);
  assert.ok(calls <= 8, `8 same-size edges with one bad: ${calls} calls (one per edge would be 9 with the other size)`);
  calls = 0; const r2 = await BP.runEdges(call, cmds, null, { retry: false });
  assert.deepStrictEqual([r2.built, calls], [8, 9], 'groups off by default (round 270: slower): one call per edge');
  console.log('t70 awake unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
