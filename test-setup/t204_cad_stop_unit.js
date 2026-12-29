// A step of Oakbloom's own CadQuery program that was given up (time limit or Stop) must not hold the next step.
// The program does one step at a time and cannot be interrupted in one: a build given up after 20 minutes went on
// in the background and the next build waited behind it. Now the program is ended when the given-up step has not
// answered a few seconds later, and starts again with the next step. Another connector's program is never ended.
// The CadQuery program is played by a small script here (it must be named oak_cq.py to count as Oakbloom's own).
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
process.env.OAK_CAD_MS = '700'; process.env.OAK_CAD_LATE_MS = '300';
const mcp = require('../app/core/lib/mcp.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't204-'));
const prog = `
const send = m => process.stdout.write(JSON.stringify(m) + '\\n');
let busy = Promise.resolve();
const sleep = ms => { const t = Date.now() + ms; while (Date.now() < t) {} };   // busy like a CAD kernel: nothing else is read meanwhile
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'work', inputSchema: { type: 'object' } }] } });
  if (m.method === 'tools/call') { sleep(m.params.arguments.ms || 0); send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(process.pid) }] } }); }
});`;
const own = path.join(dir, 'oak_cq.py'), other = path.join(dir, 'other_cad.js');
fs.writeFileSync(own, prog); fs.writeFileSync(other, prog);
const logs = [], log = t => logs.push(t), wait = ms => new Promise(ok => setTimeout(ok, ms));
const pid = r => Number(r.content[0].text);
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

(async () => {
  const c = mcp.client({ name: 'CadQuery', command: process.execPath, args: [own] }, log);
  const p1 = pid(await c.call('work', { ms: 0 }));
  ok(p1 > 0 && c.running(), 'the program answers');

  // 1. the time limit: the step is given up, the program is ended, the next step runs in a new one at once
  let t = Date.now(), err = null;
  try { await c.call('work', { ms: 60000 }); } catch (e) { err = e; }
  ok(err && /no answer within/.test(err.message) && Date.now() - t < 2000, 'given up at the time limit: ' + (err && err.message));
  await wait(700);
  ok(!c.running(), 'the program with the given-up step is ended');
  ok(logs.some(l => /given up is still running/.test(l)), 'the log says why: ' + logs.join(' | '));
  t = Date.now();
  const p2 = pid(await c.call('work', { ms: 0 }));
  ok(p2 !== p1 && Date.now() - t < 5000, 'the next step runs in a new program without waiting behind the old one');
  let gone = false; try { process.kill(p1, 0); } catch { gone = true; }
  ok(gone, 'the old program is really gone');

  // 2. Stop: the same
  const ac = new AbortController(); err = null;
  const run = c.call('work', { ms: 60000 }, ac.signal).catch(e => { err = e; });
  await wait(100); ac.abort(); await run;
  ok(err && /stopped/.test(err.message), 'Stop gives the step up');
  await wait(700);
  ok(!c.running(), 'and the program is ended');
  const p3 = pid(await c.call('work', { ms: 0 }));
  ok(p3 !== p2, 'a new program for the next step');

  // 3. a step that answers soon after it was given up keeps the program (and what is open in it)
  const ac2 = new AbortController();
  const run2 = c.call('work', { ms: 250 }, ac2.signal).catch(() => {});
  await wait(60); ac2.abort(); await run2; await wait(700);
  ok(c.running() && pid(await c.call('work', { ms: 0 })) === p3, 'a step that ends within the wait keeps its program');
  await c.stop(true);

  // 4. another connector's program is never ended for this: it may hold the user's work
  const o = mcp.client({ name: 'Other CAD', command: process.execPath, args: [other] }, log);
  const q1 = pid(await o.call('work', { ms: 0 }));
  const ac3 = new AbortController();
  const run3 = o.call('work', { ms: 1200 }, ac3.signal).catch(() => {});
  await wait(60); ac3.abort(); await run3; await wait(700);
  ok(o.running(), 'another program goes on');
  ok(pid(await o.call('work', { ms: 0 })) === q1, 'and is the same program afterwards');
  await o.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`t204_cad_stop_unit: ${n} passed`);
})().catch(e => { console.error('t204_cad_stop_unit FAILED:', e.message); process.exit(1); });
