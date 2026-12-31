// 2.74: CadQuery as a second CAD program. Always: the tool-list entry and the steps for the model. With CQ_PY=<python
// that has CadQuery> also the server itself (core/cad/oak_cq.py): SolidCraft's commands, named sizes, a rebuild after a
// change, rounds picked by a point, a refused round that names a size that builds, files only in the allowed folder,
// and the saved script that builds the same part on its own.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { spawn, execFileSync } = require('child_process');
const TB = require('../app/core/lib/toolbox.js'), BP = require('../addons/scan-to-cad/lib/bestpart.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const t = TB.CATALOG.find(x => x.id === 'cadquery');
ok(t && t.kind === 'uvx' && t.needs.includes('uv') && t.parts, 'CadQuery is in the tool list, set up with uv');
const c = t.connector('/tools/cadquery/2.8.0', { partsDir: '/parts' });
ok(c.name === 'CadQuery' && c.args.includes('--allow-path') && c.args.includes('/parts') && /oak_cq\.py$/.test(c.args[0]), 'connector runs oak_cq.py, writing only in Parts');
ok(c.ask === 'changes' && c.readOnly.includes('inspect_design'), 'asks before changes; looking is free');
ok(/^Using CadQuery/.test(TB.CADQUERY_STEPS) && !/SolidCraft 0\.65|timeline|skill reference/.test(TB.CADQUERY_STEPS), 'steps name CadQuery and nothing it lacks');
ok(TB.CADQUERY_STEPS.length <= TB.SOLIDCRAFT_STEPS.length, `steps cost no more than SolidCraft's (${TB.CADQUERY_STEPS.length} vs ${TB.SOLIDCRAFT_STEPS.length} chars)`);

(async () => {
  const PY = process.env.CQ_PY;
  if (!PY) { console.log(`t74_cadquery_unit: ${n} passed (server part skipped: set CQ_PY to a python with CadQuery)`); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't74-'));
  const p = spawn(PY, [path.join(__dirname, '..', 'app', 'core', 'cad', 'oak_cq.py'), '--allow-path', dir], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', id = 0; const pend = new Map();
  p.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) { const m = JSON.parse(l); pend.get(m.id)(m); pend.delete(m.id); } });
  const rpc = (method, params) => new Promise(r => { const i = ++id; pend.set(i, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  const call = async (cmd, params) => { const m = await rpc('tools/call', { name: 'call_command', arguments: { id: cmd, params } }); return { ok: !m.result.isError, text: m.result.content[0].text }; };
  await rpc('initialize', { protocolVersion: '2025-06-18' });
  const tools = (await rpc('tools/list', {})).result.tools.map(x => x.name);
  ok(['call_command', 'batch', 'find_commands', 'inspect_design'].every(x => tools.includes(x)), 'MCP tools listed');
  // a 40 x 20 x 5 plate with two holes (named), as bestpart.commands makes it
  const data = { plane: 'XY', levels: [{ from: 0, to: 5, outlines: [{ points: [[-20, -10], [20, -10], [20, 10], [-20, 10]] }] }], cuts: [{ through: true, circle: true, centre: [-15, 0], d: 5 }, { through: true, circle: true, centre: [15, 0], d: 5 }] };
  const cmds = BP.commands(data, { named: true });
  await call('file.new', {});
  const r = await BP.run(call, cmds);
  ok(r.failed.length === 0, 'plate builds: ' + JSON.stringify(r.failed));
  const vol = () => call('inspect.measure', {}).then(x => JSON.parse(x.text).total.volume_mm3);
  const v0 = await vol(), want = 40 * 20 * 5 - 2 * Math.PI * 2.5 * 2.5 * 5;
  ok(Math.abs(v0 - want) < 0.5, `volume ${v0} ~ ${want.toFixed(1)}`);
  const k = await BP.checks(call, null, cmds);
  ok(k.bodies === 1 && k.flex && k.flex.ok, 'checks: one body, a named height rebuilds');
  ok(Math.abs(await vol() - v0) < 1e-6, 'and is set back');
  // rounds: an outer upright edge by a point, then one far too big (refused, names a size that builds)
  const e1 = await call('solid.fillet', { edges: [[20, 10, 2.5]], radius: 2 });
  ok(e1.ok && (await vol()) < v0, 'round by a point on its edge');
  const e2 = await call('solid.fillet', { edges: [[-20, -10, 2.5]], radius: 4 });
  ok(e2.ok, 'a 4 mm round on a 20 mm wide plate corner builds');
  const e3 = await call('solid.fillet', { edges: [[0, -10, 5]], radius: 6 });
  ok(!e3.ok && /could not be built/.test(e3.text) && BP.failed(e3), 'a 6 mm round on a 5 mm thick plate is refused: ' + e3.text.slice(0, 160));
  ok(/builds at a radius of 4\.5 mm/.test(e3.text), 'and names a smaller size that builds');
  ok(BP.retries({ command: 'solid.fillet', params: { edges: [[0, -10, 5]], radius: 4 } }, 'It builds at a radius of 3 mm').some(q => q.radius === 3), 'Oakbloom retries at the size named');
  const e4 = await call('solid.fillet', { edges: [[5, 5, 9]], radius: 1 });
  ok(!e4.ok && /no edge at/.test(e4.text), 'a point on no edge is refused');
  // files
  const step = path.join(dir, 'p.step'), stl = path.join(dir, 'p.stl');
  ok((await call('file.export_step', { path: step })).ok && fs.statSync(step).size > 1000, 'STEP written');
  ok((await call('file.export_stl', { path: stl })).ok && fs.statSync(stl).size > 1000, 'STL written');
  ok(!(await call('file.export_step', { path: path.join(os.tmpdir(), 'outside.step') })).ok, 'outside the allowed folder refused');
  const sv = await call('file.save_as', { path: path.join(dir, 'p.sc') });
  const py = JSON.parse(sv.text).path;
  ok(sv.ok && /p\.py$/.test(py), 'design saved as a .py script');
  const src = fs.readFileSync(py, 'utf8');
  ok(/^h1 = 0\b/m.test(src) && /^hole1_dia = 5\b/m.test(src) && /d\.fillet\(/.test(src), 'script has the named sizes and the rounds');
  const v1 = await vol();
  execFileSync(PY, ['-I', py], { cwd: dir });
  const v2 = Number(execFileSync(PY, ['-c', `import cadquery as cq; print(cq.importers.importStep(${JSON.stringify(path.join(dir, 'p.step'))}).val().Volume())`]).toString());
  ok(Math.abs(v1 - v2) < 0.01, `the script builds the same part (${v1} vs ${v2})`);
  // a named size changed in the script
  fs.writeFileSync(py, src.replace(/^hole1_dia = 5\b.*$/m, 'hole1_dia = 6'));
  execFileSync(PY, ['-I', py], { cwd: dir });
  const v3 = Number(execFileSync(PY, ['-c', `import cadquery as cq; print(cq.importers.importStep(${JSON.stringify(path.join(dir, 'p.step'))}).val().Volume())`]).toString());
  ok(v3 < v2 - 10, 'changing hole1_dia in the script makes bigger holes');
  // batch + an unknown command
  const b = await rpc('tools/call', { name: 'batch', arguments: { commands: [{ command: 'file.new', params: {} }, { command: 'sketch.create', params: { name: 's', plane: 'XZ', offset: 2 } }, { command: 'sketch.rectangle.center', params: { sketch: 's', center: [0, 0], corner: [5, 5] } }, { command: 'solid.extrude', params: { sketch: 's', distance: 3, operation: 'new' } }] } });
  ok(!b.result.isError, 'batch');
  const bb = JSON.parse((await call('inspect.measure', {})).text).bodies[0].bbox_mm;
  ok(Math.abs(bb[0][1] - 2) < 1e-6 && Math.abs(bb[1][1] - 5) < 1e-6 && Math.abs(bb[1][2] - 5) < 1e-6, 'XZ sketch at offset 2 extrudes to +Y (y = -Z in the sketch): ' + JSON.stringify(bb));
  // 2.77: a ramp (plan kept within a side view): a 20 x 10 plan within a triangle seen from the front = half the block
  await call('file.new', {});
  await call('sketch.create', { name: 'rp', plane: 'XY', offset: 0 });
  await call('sketch.line', { sketch: 'rp', points: [[0, 0], [20, 0], [20, 10], [0, 10]], closed: true });
  await call('sketch.create', { name: 'rs', plane: 'XZ', offset: 0 });
  await call('sketch.line', { sketch: 'rs', points: [[0, 0], [20, 0], [0, -10]], closed: true });
  const rr = await call('solid.extrude', { sketch: 'rp', distance: 10, operation: 'new', within: { sketch: 'rs', distance: 10 } });
  ok(rr.ok && Math.abs((await vol()) - 1000) < 1e-3, 'ramp: plan within side view (' + rr.text.slice(0, 80) + ')');
  // 2.77: a zone: what is in the box replaced by plan within side view (a 20 x 20 x 10 block, its x 10..20 half made a wedge)
  await call('file.new', {});
  await call('sketch.create', { name: 'zb', plane: 'XY', offset: 0 });
  await call('sketch.line', { sketch: 'zb', points: [[0, 0], [20, 0], [20, 20], [0, 20]], closed: true });
  await call('solid.extrude', { sketch: 'zb', distance: 10, operation: 'new' });
  await call('sketch.create', { name: 'zp', plane: 'XY', offset: 0 });
  await call('sketch.line', { sketch: 'zp', points: [[10, 0], [20, 0], [20, 20], [10, 20]], closed: true });
  await call('sketch.create', { name: 'zs', plane: 'XZ', offset: 0 });
  await call('sketch.line', { sketch: 'zs', points: [[10, 0], [20, 0], [10, -10]], closed: true });
  const zr = await call('solid.zone', { plan: 'zp', plan_distance: 10, side: 'zs', side_distance: 20, box: [[10, 0, 0], [20, 20, 10]] });
  ok(zr.ok && Math.abs((await vol()) - 3000) < 1e-3, 'zone: box rebuilt as plan within side view (' + zr.text.slice(0, 80) + ')');
  // 2.77: a round by hand (the cross-section swept along the edge) is the kernel's round, outside and inside
  const hand = execFileSync(PY, ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'app', 'core', 'cad'))})
import cadquery as cq, oak_cq_design as D
b = cq.Workplane().box(20, 20, 10).val(); e = min(b.Edges(), key=lambda x: x.distance(cq.Vertex.makeVertex(10, 0, 5)))
L = cq.Workplane().box(20, 20, 10).union(cq.Workplane().box(20, 5, 20).translate((0, -7.5, 5))).val(); f = min(L.Edges(), key=lambda x: x.distance(cq.Vertex.makeVertex(0, -5, 5)))
print(abs(D._swept(b, 'round', 2, e).Volume() - b.fillet(2, [e]).Volume()) < 1e-6, abs(D._swept(L, 'round', 2, f).Volume() - L.fillet(2, [f]).Volume()) < 1e-6, D._swept(b, 'round', 12, e) is None)`]).toString().trim();
  ok(hand === 'True True True', 'hand-built rounds match the kernel, and one too big is refused: ' + hand);
  // 2.200: the box of a real chat, 10 x 10 x 50 with two crossing 3 mm holes. A small model put a hole outside the part, and was told "done".
  const batch = async commands => { const m = await rpc('tools/call', { name: 'batch', arguments: { commands: commands.map(([command, params]) => ({ command, params })) } }); return { ok: !m.result.isError, text: m.result.content[0].text }; };
  const box = [['file.new', {}], ['sketch.create', { name: 'b', plane: 'XY' }], ['sketch.rectangle.center', { sketch: 'b', center: [0, 0], corner: [5, 5] }], ['solid.extrude', { sketch: 'b', distance: 50, operation: 'new' }]];
  const drill = (name, plane, y, more) => [['sketch.create', { name, plane }], ['sketch.circle.center', { sketch: name, center: [0, y], diameter: 3 }], ['solid.extrude', { sketch: name, operation: 'cut', through_all: true, direction: 'symmetric', name, ...more }]];
  const full = 5000 - 2 * Math.PI * 2.25 * 10 + 16 / 3 * 1.5 ** 3;
  let q = await batch([...box, ...drill('hx', 'YZ', 25), ...drill('hy', 'XZ', 25)]);
  ok(!q.ok && /step 10 \(solid\.extrude\) failed: this step removes nothing: it misses the part/.test(q.text) && /z -26\.5 to -23\.5; the part is .*z 0 to 50 \(on XZ/.test(q.text), 'a cut that misses is an error that says where: ' + q.text);
  q = await batch(drill('hy2', 'XZ', -25)); ok(q.ok && !/notes/.test(q.text) && Math.abs(await vol() - full) < 0.01, `both holes: ${await vol()} ~ ${full.toFixed(2)}`);
  q = await batch([...box, ...drill('hx', 'YZ', 25, { direction: 'negative' })]); ok(q.ok && /goes one way only/.test(q.text), 'a hole half through is said: ' + q.text);
  q = await batch([...box, ...drill('hx', 'YZ', 25).slice(0, 2), ['sketch.circle.center', { sketch: 'hx', center: [0, 80], diameter: 3 }], ['solid.extrude', { sketch: 'hx', operation: 'cut', through_all: true, direction: 'symmetric' }]]); ok(q.ok && /1 of the 2 outlines of this cut miss/.test(q.text), q.text);
  const lump = (x, z, d) => [['sketch.create', { name: 'l', plane: 'XY', offset: z }], ['sketch.circle.center', { sketch: 'l', center: [x, 0], diameter: 4 }], ['solid.extrude', { sketch: 'l', distance: d, operation: 'join' }]];
  q = await batch([...box, ...lump(30, 0, 5)]); ok(q.ok && /does not touch the part/.test(q.text), q.text);
  q = await batch([...box, ...lump(0, 50, 5)]); ok(q.ok && !/step \d+ \(solid/.test(q.text), 'a boss on the top face is one part: ' + q.text);
  q = await batch([...box, ...lump(0, 10, 5)]); ok(!q.ok && /adds nothing/.test(q.text), q.text);
  // 2.204: a cut that ends inside the part says how deep it is; one that comes out does not. Several named sizes at once.
  const pit = (distance, direction) => [['sketch.create', { name: 'pit', plane: 'XY' }], ['sketch.circle.center', { sketch: 'pit', center: [0, 0], diameter: 3 }], ['solid.extrude', { sketch: 'pit', operation: 'cut', distance, ...(direction ? { direction } : {}) }]];
  q = await batch([...box, ...pit(50, 'symmetric')]); ok(q.ok && /this cut is 25 mm deep and does not go through the part/.test(q.text), q.text);
  q = await batch([...box, ...pit(10)]); ok(q.ok && /this cut is 10 mm deep and does not go/.test(q.text), q.text);
  for (const [d, w] of [[50], [60], [100, 'symmetric']]) { q = await batch([...box, ...pit(d, w)]); ok(q.ok && !/step \d+ \(solid/.test(q.text), `${d} ${w}: ${q.text}`); }
  q = await batch([...box, ...drill('low', 'YZ', 0)]); ok(q.ok && /hangs over the side of the part, .*z -1\.5 to 1\.5/.test(q.text), q.text);
  q = await batch([...box, ...drill('in', 'YZ', 1.5)]); ok(q.ok && !/hangs over/.test(q.text), q.text);
  q = await batch([...box, ['parameters.add', { changes: { a: '10 mm', b: 'a / 2' } }]]); ok(q.ok, q.text); ok(/"b"[^}]*5/.test((await call('parameters.list', {})).text), 'both are there');
  q = await call('parameters.add', { changes: { c: '3 mm', d: 'nothing + 1' } }); ok(!q.ok && !/"c"/.test((await call('parameters.list', {})).text), 'all or none: ' + q.text);
  // Oakbloom's own build goes on as before; a changed size that leaves a hole outside is told
  await batch([...box, ['sketch.create', { name: 'far', plane: 'YZ' }], ['sketch.circle.center', { sketch: 'far', center: [0, 90], diameter: 3 }]]);
  const own = await rpc('tools/call', { name: 'call_command', arguments: { id: 'solid.extrude', params: { sketch: 'far', operation: 'cut', through_all: true, direction: 'symmetric' }, own: true } }); ok(!own.result.isError, 'own steps: no error');
  await batch([['parameters.add', { name: 'at', expression: '25' }], ['sketch.create', { name: 'h', plane: 'YZ' }], ['sketch.circle.center', { sketch: 'h', center: [0, 'at'], diameter: 3 }], ['solid.extrude', { sketch: 'h', operation: 'cut', through_all: true, direction: 'symmetric', name: 'hole' }]]);
  let ch = JSON.parse((await call('parameters.change', { changes: { at: '30' } })).text); ok(ch.errors.length === 0, 'a size that fits, with an own step that never cut: ' + ch.errors);
  ch = JSON.parse((await call('parameters.change', { changes: { at: '70' } })).text); ok(ch.errors.length === 1 && /hole: with these sizes this step does nothing/.test(ch.errors[0]), 'told: ' + ch.errors);
  // 2.203: a point as its place in the part, on every plane; the volume is told after each step; the saved script has the sketch's own points
  const at = (name, plane, center) => [['sketch.create', { name, plane }], ['sketch.circle.center', { sketch: name, center, diameter: 3 }], ['solid.extrude', { sketch: name, operation: 'cut', through_all: true, direction: 'symmetric', name }]];
  q = await batch([...box, ...at('px', 'YZ', [0, 0, 25])]); ok(q.ok && /volume": "4929\.\d+ mm3/.test(q.text), q.text);
  q = await batch(at('py', 'XZ', [0, 0, 25])); ok(q.ok && /volume": "4876\.\d+ mm3/.test(q.text), 'both in the middle: ' + q.text);
  q = await batch([['sketch.create', { name: 'ln', plane: 'XZ' }], ['sketch.line', { sketch: 'ln', points: [[-2, 0, 40], [2, 0, 40], [2, 0, 44], [-2, 0, 44]], closed: true }], ['solid.extrude', { sketch: 'ln', operation: 'cut', through_all: true, direction: 'symmetric' }]]); ok(q.ok && /volume": "4716\.\d+ mm3/.test(q.text), q.text);
  q = await batch([...box, ...at('far2', 'XZ', [0, 25])]); ok(!q.ok && /a point as \[x, y, z\] is its place in the part/.test(q.text), q.text);
  // 2.201: a shape with no size is an error, and a step says what it came to (seen: "corner" read as a size, a 10 x 90 plate and one of no width, both "ok")
  await call('file.new', {}); await call('sketch.create', { name: 'r', plane: 'XY' });
  let z = await call('sketch.rectangle.center', { sketch: 'r', center: [5, 5], corner: [5, 25] }); ok(!z.ok && /would be 0 x 40 mm.*not a size.*\[5 \+ w\/2, 5 \+ h\/2\]/.test(z.text), z.text);
  z = await call('solid.extrude', { sketch: 'r', distance: 10 }); ok(!z.ok && /sketch is empty/.test(z.text), 'and nothing was drawn: ' + z.text);
  z = await call('sketch.line', { sketch: 'r', points: [[0, 0], [5, 5], [9, 9]], closed: true }); ok(!z.ok && /no width/.test(z.text), z.text);
  await call('sketch.create', { name: 'f', plane: 'XY' }); await call('sketch.line', { sketch: 'f', points: [[0, 0], [9, 0]] }); await call('sketch.line', { sketch: 'f', points: [[9, 0], [0, 0]] });
  z = await call('solid.extrude', { sketch: 'f', distance: 10 }); ok(!z.ok, 'open lines there and back: ' + z.text);
  z = await call('sketch.rectangle.center', { sketch: 'r', center: [5, 5], corner: [10, 50] }); ok(z.ok && JSON.parse(z.text).drawn === '10 x 90 mm: x 0 to 10, y -40 to 50', z.text);
  z = await call('solid.extrude', { sketch: 'r', distance: 10 }); ok(z.ok && JSON.parse(z.text).part === '10 x 90 x 10 mm: x 0 to 10, y -40 to 50, z 0 to 10', z.text);
  await call('sketch.create', { name: 'all', plane: 'XY' }); await call('sketch.circle.center', { sketch: 'all', center: [0, 0], diameter: 300 });
  z = await call('solid.extrude', { sketch: 'all', distance: 10, operation: 'cut' }); ok(!z.ok && /removed the whole part, so it was not done.*x -150 to 150.*the part is x 0 to 10/.test(z.text), z.text);
  z = await batch(box); ok(z.ok && JSON.parse(z.text).part === '10 x 10 x 50 mm: x -5 to 5, y -5 to 5, z 0 to 50', 'a batch says it once: ' + z.text);
  z = await batch(box.slice(0, 3)); ok(z.ok && /"drawn": "10 x 10 mm/.test(z.text), z.text);
  await batch([['file.new', {}], ['parameters.add', { name: 'w', expression: '5' }], ['sketch.create', { name: 'b', plane: 'XY' }], ['sketch.rectangle.center', { sketch: 'b', center: [0, 0], corner: ['w', 5] }], ['solid.extrude', { sketch: 'b', distance: 50 }]]);
  z = JSON.parse((await call('parameters.change', { changes: { w: '8' } })).text); ok(/^16 x 10 x 50 mm/.test(z.part) && !z.errors.length, 'after a changed size: ' + z.part);
  z = JSON.parse((await call('parameters.change', { changes: { w: '0' } })).text); ok(z.errors.length >= 1, 'a size of 0 is told: ' + JSON.stringify(z));
  const mine = await rpc('tools/call', { name: 'call_command', arguments: { id: 'solid.extrude', params: { sketch: 'b', distance: 5, operation: 'new' }, own: true } }); ok(!/"part"/.test(mine.result.content[0].text), "Oakbloom's own steps answer as before: " + mine.result.content[0].text);
  const u = await call('solid.revolve', {});
  ok(!u.ok && /unknown command/.test(u.text), 'unknown command lists the commands');
  p.kill();
  console.log(`t74_cadquery_unit: ${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
