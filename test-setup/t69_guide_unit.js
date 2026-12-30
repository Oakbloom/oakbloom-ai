// 2.69 unit test: ideas from the scan-to-CAD guide.
// - bestpart.runEdges(): a refused round gets a second try (the radius the program names, only the picked edge, the
//   largest that fits), and none when retry is off
// - bestpart.checks() / checksNote(): one body, volume against the scan, a named height that still rebuilds
// - parts3d.meshVolume(): a closed mesh's volume
// - part_sketches' text keeps hole sizes as measured (no "round to common drills")
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const BP = require('../addons/scan-to-cad/lib/bestpart.js');
const p3 = require('../app/core/lib/parts3d.js');
const { stl } = require('./meshmaker.js');

(async () => {
  // ---- 1. second try for refused edges ----
  const cmds = BP.edgeCommands([{ kind: 'round', size: 2, by: 'edges', at: [[1, 2, 3], [4, 5, 6]] }, { kind: 'chamfer', size: 1, by: 'edges', at: [[7, 8, 9]] }], { named: true });
  const seen = [];
  const call = async (c, p) => {
    seen.push([c, p]);
    if (c === 'parameters.add') return { ok: true, text: '{}' };
    const at = JSON.stringify((p.edges || [])[0]);
    if (at === '[1,2,3]') return p.radius <= 1.537 ? { ok: true, text: '{}' } : { ok: false, text: 'Error: the fillet is larger than the faces allow; it builds at a radius of 1.537 mm' };
    if (at === '[4,5,6]') return { ok: false, text: 'Error: the rolling ball does not fit' };
    return { ok: false, text: 'Error: no' };
  };
  const r = await BP.runEdges(call, cmds, null);
  assert.deepStrictEqual([r.tried, r.built, r.rescued], [3, 1, 1], 'a refused edge with a named size that builds is built on a second try; the others stay out');
  assert.ok(!seen.some(([, p]) => 'tangent_chain' in p), '2.80: no tangent_chain retry (CadQuery has no such option)');
  assert.ok(!seen.some(([, p]) => p.fit), 'no fit: reduce (it shrank rounds to almost nothing)');
  assert.ok(seen.some(([c, p]) => c === 'solid.fillet' && p.radius === 1.53), 'the radius the program named, rounded down');
  assert.ok(!seen.some(([c, p]) => c === 'solid.chamfer' && p.fit), 'no fit option on a chamfer');
  assert.ok(!seen.some(([c, p]) => c === 'solid.fillet' && p.radius === 2 && !p.tangent_chain && JSON.stringify(p.edges) === '[[1,2,3]]'), '2.70: a round refused as too big is not tried again as the same plain number');
  // a name the program did not take: the plain number is tried
  const seen2 = [];
  const r3 = await BP.runEdges(async (c, p) => { seen2.push(p); if (c === 'parameters.add') return { ok: true, text: '{}' }; return typeof p.radius === 'string' ? { ok: false, text: 'Error: unknown parameter round1_r' } : { ok: true, text: '{}' }; }, BP.edgeCommands([{ kind: 'round', size: 2, by: 'edges', at: [[1, 1, 1]] }], { named: true }), null);
  assert.deepStrictEqual([r3.built, r3.rescued, seen2[seen2.length - 1].radius], [1, 0, 2]);
  seen.length = 0;
  const r2 = await BP.runEdges(call, cmds, null, { retry: false });
  assert.deepStrictEqual([r2.built, r2.rescued], [0, 0], 'retry off: refused edges stay out');
  assert.deepStrictEqual(BP.retries({ command: 'solid.fillet', params: { edges: [[0, 0, 0]], radius: 4 } }, 'builds at a radius of 0.9 mm').map(p => p.radius), [], 'a named radius under half the measured one is not used');

  // ---- 2. meshVolume and the checks ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't69-')), scan = path.join(dir, 'box.stl');
  // a closed box 20 x 10 x 4 (12 triangles sharing their corners)
  const V = [[-10, -5, 0], [10, -5, 0], [10, 5, 0], [-10, 5, 0], [-10, -5, 4], [10, -5, 4], [10, 5, 4], [-10, 5, 4]];
  const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  stl(scan, F.flatMap(f => f.flatMap(i => V[i])));
  const mv = p3.meshVolume(p3.readMesh(scan));
  assert.ok(Math.abs(mv.volume - 800) < 0.05 && mv.open === 0, `box volume 800, closed (got ${mv.volume}, ${mv.open})`);
  let h2 = 4;
  const cad = async (c, p) => {
    if (c === 'inspect.measure') return { ok: true, text: JSON.stringify({ bodies: [{ name: 'Body1', closed: true, volume_mm3: 200 * h2 }], body_count: 1, total: { volume_mm3: 200 * h2 } }, null, 2) + '\nNote: this is a headless session because the SolidCraft app was not found; {the user} cannot see this work.' };
    if (c === 'parameters.change') { h2 = parseFloat(p.changes.h2); return { ok: true, text: '{}' }; }
    return { ok: false, text: 'Error: unknown' };
  };
  const built = [{ command: 'parameters.add', params: { name: 'h1', expression: '0 mm' } }, { command: 'parameters.add', params: { name: 'h2', expression: '4 mm' } }];
  const k = await BP.checks(cad, scan, built);
  assert.ok(Math.abs(k.scanVolume - 800) < 0.05); k.scanVolume = 800;
  assert.deepStrictEqual(k, { bodies: 1, volume: 800, closed: true, scanVolume: 800, flex: { name: 'h2', ok: true } });
  assert.strictEqual(h2, 4, 'the height is set back');
  assert.strictEqual(BP.checksNote(k), 'Checks: one solid body; volume 800 mm³ (scan 800 mm³, +0.0 %); changing h2 rebuilds the part.');
  assert.ok(/rebuilds the pieces \(the rounded edges and lofts added after them may not follow a change\)/.test(BP.checksNote({ ...k, extras: true })));
  assert.strictEqual(BP.checksNote({ bodies: 2, flex: { name: 'h3', ok: false } }), 'Checks: 2 bodies (should be one solid); changing h3 did not rebuild cleanly.');
  // a change that leaves a feature failing is not a clean rebuild
  const cad2 = async (c, p) => (c === 'parameters.change' && parseFloat(p.changes.h2) !== 4 ? { ok: true, text: JSON.stringify({ changed: p.changes, errors: ['Fillet15: the reference was lost'] }) } : cad(c, p));
  assert.deepStrictEqual((await BP.checks(cad2, scan, built)).flex, { name: 'h2', ok: false });
  const none = await BP.checks(async () => ({ ok: false, text: 'Error: no such command' }), scan, []);
  assert.deepStrictEqual(Object.keys(none), ['scanVolume'], 'a program without inspect.measure: only the scan is read');

  // ---- 3. curved edges (lib/curves.js) and how they are drawn ----
  const CV = require('../addons/scan-to-cad/lib/curves.js');
  // a 40 x 20 outline whose top side bulges up by 3 mm (an arc), drawn as a plain rectangle
  const loop = [];
  for (let x = 0; x <= 40; x += 0.25) loop.push([x, 0]);
  for (let y = 0; y <= 20; y += 0.25) loop.push([40, y]);
  for (let x = 40; x >= 0; x -= 0.25) loop.push([x, 20 + 3 * Math.sin(Math.PI * x / 40)]);
  for (let y = 20; y >= 0; y -= 0.25) loop.push([0, y]);
  const Q = [[0, 0], [40, 0], [40, 20], [0, 20]];
  const ce = CV.curvedEdges(Q, loop, { thr: 0.2 });
  assert.deepStrictEqual(Object.keys(ce), ['2'], 'only the bulging side is curved');
  assert.deepStrictEqual(ce[2][0], [40, 20]); assert.deepStrictEqual(ce[2][ce[2].length - 1], [0, 20], 'the curve ends on the drawn corners');
  assert.ok(ce[2].some(p => p[1] > 22.9), 'and runs through the top of the bulge');
  const D = { along: 'z', plane: 'XY', levels: [{ from: 0, to: 5, outlines: [{ points: Q, curves: ce }] }], cuts: [] };
  const C2 = BP.commands(D, { named: true });
  assert.deepStrictEqual(C2.filter(c => /^sketch\.(line|spline)/.test(c.command)).map(c => c.command), ['sketch.line', 'sketch.spline.fit_tolerance', 'sketch.line'], 'lines, the curve, lines');
  assert.deepStrictEqual(C2.find(c => c.command === 'sketch.line').params.points, [[0, 0], [40, 0], [40, 20]]);
  assert.ok(!C2.some(c => c.command === 'parameters.add' && /p1_len/.test(c.params.name)), 'no rectangle names for a curved outline');
  const C3 = BP.commands(D, { named: true, curves: false });
  assert.ok(!C3.some(c => c.command === 'sketch.spline.fit_tolerance'), 'curves off: straight lines only');

  // ---- 4. mirrored round pieces and holes: one mirror line, one gap per pair, one size per pair ----
  const M = { along: 'z', plane: 'XY', levels: [{ from: 0, to: 5, outlines: [{ points: [[-50, -50], [50, -50], [50, 50], [-50, 50]] }] },
    { from: 5, to: 9, outlines: [{ circle: true, centre: [30, 40.05], d: 21.03 }, { circle: true, centre: [30.02, -39.95], d: 20.97 }, { circle: true, centre: [-30, 0], d: 12 }] }],
    cuts: [{ through: true, circle: true, centre: [-20, 22.1], d: 9.3 }, { through: true, circle: true, centre: [-20.05, -21.9], d: 9.2 }, { through: true, circle: true, centre: [10, 10], d: 5 }] };
  const before = JSON.stringify(M);
  const CM = BP.commands(M, { named: true });
  assert.strictEqual(JSON.stringify(M), before, 'the data is not changed');
  const par = Object.fromEntries(CM.filter(c => c.command === 'parameters.add').map(c => [c.params.name, c.params.expression]));
  assert.deepStrictEqual([par.mirror_y, par.pair1_gap, par.pair2_gap, par.p2_dia, par.p3_dia, par.hole1_dia], ['0.07 mm', '80 mm', '44 mm', '21 mm', undefined, '9.25 mm'], JSON.stringify(par));
  const cc = CM.filter(c => c.command === 'sketch.circle.center').map(c => c.params);
  assert.deepStrictEqual(cc.map(c => c.center), [[30.01, 'mirror_y + pair1_gap/2'], [30.01, 'mirror_y - pair1_gap/2'], [-30, 0], [-20.02, 'mirror_y + pair2_gap/2'], [-20.02, 'mirror_y - pair2_gap/2'], [10, 10]]);
  assert.deepStrictEqual(cc.map(c => c.diameter), ['p2_dia', 'p2_dia', 'p4_dia', 'hole1_dia', 'hole1_dia', 'hole2_dia']);
  assert.deepStrictEqual(BP.commands(M).filter(c => c.command === 'sketch.circle.center').map(c => c.params.center)[0], [30, 40.05], 'without names: as measured');

  // ---- 5. hole sizes as measured ----
  const src = fs.readFileSync(path.join(__dirname, '../addons/scan-to-cad/lib/sketches.js'), 'utf8');
  assert.ok(!/common drills/.test(src) && /Keep hole sizes as written\./.test(src));
  console.log('t69 guide unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
