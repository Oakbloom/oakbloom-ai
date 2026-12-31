// 2.215: "a box with a lid": a drawn part that was not saved when the next was begun with file.new is put aside, and file.open brings it back.
//   CQ_PY=<python with CadQuery> node test-setup/t237_two_parts_unit.js
'use strict';
const PY = process.env.CQ_PY; if (!PY) { console.log('t237_two_parts_unit: skipped (set CQ_PY)'); process.exit(0); }
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process'), rl = require('readline');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't237-')), f = n => path.join(dir, n);
const p = spawn(PY, [path.join(__dirname, '../app/core/cad/oak_cq.py'), '--allow-path', dir], { stdio: ['pipe', 'pipe', 'ignore'] }), wait = new Map(); let n = 0;
rl.createInterface({ input: p.stdout }).on('line', l => { const m = JSON.parse(l); wait.get(m.id)(m.result); });
const call = (name, args) => new Promise(r => { wait.set(++n, x => { const t = x.content[0].text; r(x.isError ? t : JSON.parse(t)); }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } }) + '\n'); });
const cmd = (id, params = {}) => call('call_command', { id, params });
const block = (x, y, z) => [{ command: 'sketch.create', params: { name: 's', plane: 'XY' } }, { command: 'sketch.rectangle.center', params: { sketch: 's', center: [0, 0], size: [x, y] } }, { command: 'solid.extrude', params: { sketch: 's', distance: z, operation: 'new' } }];
const vol = async () => { const t = JSON.stringify(await call('inspect_design', {})); return Number((t.match(/"volume[^"]*":"?([\d.]+)/) || [0, t])[1]); };
(async () => {
  await cmd('parameters.add', { name: 'w', expression: '50 mm' });
  let r = await call('batch', { commands: [{ command: 'file.new', params: { name: 'Box' } }, ...block(60, 40, 30)] }); assert(!r.notes, 'an empty design is no loss: ' + JSON.stringify(r));
  r = await call('batch', { commands: [{ command: 'file.new', params: { name: 'Lid' } }, ...block(60, 40, 3)] });
  assert(/"Box" was not saved to a file and is put aside: file\.open with params \{path: "Box"\} brings it back/.test((r.notes || []).join()), JSON.stringify(r));
  r = await cmd('file.export_stl', { path: f('box.stl') }); assert(r.part === 'Lid' && /"Box" was not saved/.test(r.note), JSON.stringify(r));
  r = await cmd('file.export_step', { path: f('lid.step') }); assert(r.part === 'Lid' && !r.note, 'said once: ' + JSON.stringify(r));
  r = await cmd('file.open', { path: 'box' }); assert(r.part === 'Box' && !r.note, JSON.stringify(r)); assert.strictEqual(await vol(), 72000);
  r = await cmd('file.export_step', { path: f('box.step') }); assert(r.part === 'Box' && !r.note, JSON.stringify(r));
  r = await cmd('file.new', { name: 'Third' }); assert(!r.note, 'a saved part is not spoken of');
  await call('batch', { commands: block(10, 10, 10) }); r = await cmd('file.new', { name: 'third' }); assert(!r.note, 'the same part begun anew');
  await call('batch', { commands: block(10, 10, 12) }); r = await cmd('file.export_step', { path: f('third.step') }); assert(!r.note, JSON.stringify(r));
  await call('batch', { commands: [{ command: 'solid.hole', params: { position: [0, 0, 12], diameter: 3 } }] }); r = await cmd('file.new'); assert(/"third" was not saved/.test(r.note), 'changed after it was saved: ' + JSON.stringify(r));
  r = await cmd('file.open', { path: f('nothing.step') }); assert(/not a part Oakbloom built|only those/.test(r), JSON.stringify(r));
  p.kill(); console.log('t237_two_parts_unit: ok'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
