// 2.62 unit test: what the pieces miss (a slope across the slicing direction) as thin slabs (lib/fill.js), and the
// commands that build them (bestpart.fillCommands). node test-setup/t62_fill_unit.js
'use strict';
const path = require('path'), assert = require('assert');
const F = require('../addons/scan-to-cad/lib/fill.js'), BP = require('../addons/scan-to-cad/lib/bestpart.js'), p3 = require('../app/core/lib/parts3d.js');

// A closed mesh from quads and triangles (outward faces), as a flat list of numbers like readMesh gives.
const T = [];
const tri = (a, b, c) => T.push(...a, ...b, ...c);
const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
function box([x0, y0, z0], [x1, y1, z1]) {
  const p = (i, j, k) => [[x0, x1][i], [y0, y1][j], [z0, z1][k]];
  quad(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)); quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1));
  quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)); quad(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0));
  quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)); quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1));
}
// A plate 60 x 40 x 5, and on it a ramp 10 wide rising from z 5 to 15 over x -20..10 (a slope across z).
box([-30, -20, 0], [30, 20, 5]);
const A = [-20, -5, 5], B = [10, -5, 5], C = [10, -5, 15], A2 = [-20, 5, 5], B2 = [10, 5, 5], C2 = [10, 5, 15];
tri(A, C, B); tri(A2, B2, C2); quad(A, B, B2, A2); quad(B, C, C2, B2); quad(A, A2, C2, C);
const mesh = Float32Array.from(T), bx = p3.boxOf(mesh);

// The pieces part_sketches would give along z: the plate only (the ramp changes its outline at every height).
const d = { levels: [{ from: 0, to: 5, outlines: [{ points: [[-30, -20], [30, -20], [30, 20], [-30, 20]] }] }], cuts: [] };
const R = F.slabs(mesh, 2, d, bx, { cell: 0.5, step: 2 });
assert.strictEqual(R.lumps.length, 1, JSON.stringify(R.lumps));
assert.strictEqual(R.lumps[0].along, 'y', 'the ramp is exact in slabs along y: its side view is the slope itself');
assert(Math.abs(R.resid - 1500) < 200, `ramp volume ~1500 mm³: ${R.resid}`);
assert(R.covered > 0.85 * R.resid && R.outside < 0.05 * R.resid, JSON.stringify(R));
for (const s of R.slabs) {
  assert.strictEqual(s.plane, 'XZ');
  for (const L of s.loops) for (const [u, v] of L) { assert(u > -21 && u < 11, `x ${u}`); assert(-v > 4 && -v < 16, `z ${-v}`); }   // XZ: sketch y = minus z
}
const total = R.slabs.reduce((n, s) => n + s.distance, 0);
assert(Math.abs(total - 10) < 1.1, `slabs span the ramp's 10 mm width: ${total}`);
// Nothing to fill on the plate alone; a gear is left alone.
T.length = 0; box([-30, -20, 0], [30, 20, 5]);
const plate = Float32Array.from(T);
assert.strictEqual(F.slabs(plate, 2, d, p3.boxOf(plate), { cell: 0.5 }).slabs.length, 0);
assert.strictEqual(F.slabs(mesh, 2, { levels: [{ from: 0, to: 5, outlines: [{ teeth: 16 }] }], cuts: [] }, bx).slabs.length, 0);

// The commands: one sketch per slab at its offset, its loops, one join extrude toward + by its thickness.
const C2s = BP.fillCommands(R.slabs);
assert.strictEqual(C2s.filter(c => c.command === 'solid.extrude').length, R.slabs.length);
assert.deepStrictEqual(C2s[0].params, { name: 's1', plane: 'XZ', offset: R.slabs[0].offset });
assert(C2s.filter(c => c.command === 'solid.extrude').every(c => c.params.operation === 'join' && c.params.distance > 0));
assert.deepStrictEqual(BP.fillCommands([]), []);

// 2.63: lofts: one per lump, sections at the slabs' middles plus both ends, each with the same number of points.
const LF = F.lofts(R.slabs, 24);
assert.strictEqual(LF.length, 1);
assert.strictEqual(LF[0].sections.length, R.slabs.length + 2);
assert(LF[0].sections.every(sc => sc.loop.length === 24));
assert.strictEqual(LF[0].sections[0].offset, R.slabs[0].offset);
const ends = LF[0].sections.map(sc => sc.offset); assert(ends.every((v, i) => !i || v > ends[i - 1]), 'sections in order');
const LC = BP.loftCommands(LF);
const n = LF[0].sections.length;
assert.strictEqual(LC.filter(c => c.command === 'solid.loft').length, n - 1, 'one loft per pair of neighbouring sections');
assert.deepStrictEqual(LC[LC.length - 1], { command: 'solid.loft', params: { sections: [{ sketch: `l1s${n - 1}` }, { sketch: `l1s${n}` }], operation: 'join' } });
// resample: a square as 8 points, counter-clockwise, starting furthest along +u
const sq = F.resample([[0, 0], [0, 2], [2, 2], [2, 0]], 8);
assert.strictEqual(sq.length, 8);
assert(sq[0][0] === 2, JSON.stringify(sq));
// trace + simplify: a 4 x 3 block of cells is one rectangle.
const m = new Uint8Array(4 * 3).fill(1), L = F.simplify(F.trace(m, 4, 3, 0, 0, 1)[0], 0.1);
assert.strictEqual(L.length, 4, JSON.stringify(L));
// 2.77: a sharp plate has no rounded faces; the ramp (only missing, no stairs) makes no zone
assert.deepStrictEqual(F.endRounds(plate, 2, d.levels, p3.boxOf(plate)), [{ from: 0, to: 0, sides: [] }]);
assert(!R.slabs.some(s => s.kind === 'zone'), 'no zone where the pieces only miss');
// 2.80: a slab with two outlines (walls on both sides of a hole) is followed outline by outline: one block, then two
// walls, then one block again make 4 lofts (one slab long ones too), none crossing the hole; holes in outlines are not sections
const sqr = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const sl = (o, loops) => ({ lump: 0, plane: 'XZ', offset: o, distance: 2, loops });
const LF2 = F.lofts([sl(0, [sqr(0, 0, 10, 4)]), sl(2, [sqr(0, 0, 3, 4), sqr(7, 0, 10, 4)]), sl(4, [sqr(0, 0, 3, 4), sqr(7, 0, 10, 4)]), sl(6, [sqr(0, 0, 10, 4), sqr(4, 1, 6, 3).reverse()])], 8);
assert.strictEqual(LF2.length, 4, JSON.stringify(LF2.map(l => l.sections.map(s => s.offset))));
const sideOf = lf => lf.sections.every(sc => sc.loop.every(q => q[0] <= 3.01)) ? 'a' : lf.sections.every(sc => sc.loop.every(q => q[0] >= 6.99)) ? 'b' : 'whole';
assert.deepStrictEqual(LF2.map(sideOf).sort(), ['a', 'b', 'whole', 'whole']);
assert.deepStrictEqual(LF2.map(l => [l.sections[0].offset, l.sections[l.sections.length - 1].offset]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0, 2], [2, 6], [2, 6], [6, 8]], 'no gaps between the chains');
// 2.80: the pieces' hole cuts are cut again after the lofts (only when there are lofts)
const RC = BP.recuts([{ command: 'solid.extrude', params: { sketch: 'p1', distance: 3, operation: 'new' } }, { command: 'solid.extrude', params: { sketch: 'c2', distance: 3, operation: 'cut' } }, { command: 'solid.extrude', params: { sketch: 'g1', distance: 3, operation: 'cut' } }]);
assert.deepStrictEqual(RC, [{ command: 'solid.extrude', params: { sketch: 'c2', distance: 3, operation: 'cut' } }]);
assert.deepStrictEqual(BP.loftCommands(LF2, RC).slice(-1), RC.map(c => ({ ...c, tail: true })));
// 2.81: lofts stop at their time or when far off, the cuts after them still run
(async () => {
  const seen = [], call = async c => { seen.push(c); return { ok: true, text: '{}' }; };
  const cmds = [{ command: 'a', params: {} }, { command: 'b', params: {} }, { command: 'c', params: {}, tail: true }];
  const r1 = await BP.run(call, cmds, null, { until: Date.now() - 1 });
  assert.deepStrictEqual([seen.join(','), r1.late, r1.done.length], ['c', 2, 1]);
  seen.length = 0;
  const r2 = await BP.run(call, cmds, null, { check: { after: -1, ok: async () => false } });
  assert.deepStrictEqual([seen.join(','), r2.late, r2.stopped], ['c', 2, true]);
  assert.ok(BP.farWorse({ w05: 1, b05: 50 }, { w05: 79, b05: 75 }) && !BP.farWorse({ w05: 75, b05: 70 }, { w05: 79, b05: 75 }));
  console.log('T62 RUN LIMITS PASSED');
})();
assert.deepStrictEqual(BP.loftCommands([], RC), []);
console.log('T62 FILL TESTS PASSED');
