// 2.52 unit test: rounded edges, chamfers and fillets between pieces (lib/rounding.js, EDGES lines of part_sketches)
// on made-up parts whose rounding is known. Run: node test-setup/t52_rounding_unit.js
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const S = require('../addons/scan-to-cad/lib/sketches.js'), R = require('../addons/scan-to-cad/lib/rounding.js');
const { rect, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't52-'));
const N = 24;
const run = (name, tris) => { const f = path.join(D, name + '.stl'); stl(f, tris); const r = S.find(f, { noise: 0.02, along: 'z', edges: true }); if (process.env.SHOW) console.log(`--- ${name}\n${r.text}\n`); return r; };

// 1. the fit itself
const t = R.STEPS.filter(s => s <= 4.5);
let f = R.fit(t, t.map(x => (x >= 2 ? 0 : 2 - Math.sqrt(4 - (2 - x) ** 2))), 0.02); assert(f && f.kind === 'round' && Math.abs(f.size - 2) < 0.1, JSON.stringify(f));
f = R.fit(t, t.map(x => Math.max(0, 1.5 - x)), 0.02); assert(f && f.kind === 'chamfer' && Math.abs(f.size - 1.5) < 0.1, JSON.stringify(f));
f = R.fit(t, t.map(x => -(x >= 3 ? 0 : 3 - Math.sqrt(9 - (3 - x) ** 2))), 0.02); assert(f && f.kind === 'fillet' && Math.abs(f.size - 3) < 0.15, JSON.stringify(f));
assert.strictEqual(R.fit(t, t.map(() => 0.03), 0.02), null, 'a sharp edge has no rounding');
assert.strictEqual(R.fit(t, t.map((x, i) => (i % 2 ? 0.05 : -0.05)), 0.02), null, 'ripple is not a rounding');

// 2. a block 40 x 20 x 10: bottom edge chamfered 1, top edge rounded 2, all round
let tris = [];
const layer = (d, z0, z1) => tris.push(...move(extrude(rect(-20 + d, -10 + d, 20 - d, 10 - d, 2), [], z1 - z0, 2), [0, 0, z0]));
for (let i = 0; i < 10; i++) layer(1 - (i + 0.5) / 10, i / 10, (i + 1) / 10);
layer(0, 1, 8);
for (let i = 0; i < N; i++) { const z0 = 8 + 2 * i / N, z1 = 8 + 2 * (i + 1) / N, x = 10 - (z0 + z1) / 2; layer(2 - Math.sqrt(4 - (2 - x) ** 2), z0, z1); }
let r = run('block', tris), e = r.data.edges;
assert.strictEqual(e.length, 2, JSON.stringify(e));
const ch = e.find(x => x.kind === 'chamfer'), ro = e.find(x => x.kind === 'round');
assert(ch && ch.size === 1 && ch.by === 'faces' && Math.abs(ch.at[0][2]) < 0.05, JSON.stringify(ch));
assert(ro && ro.size === 2 && ro.by === 'faces' && Math.abs(ro.at[0][2] - 10) < 0.05, JSON.stringify(ro));
assert(/EDGES \(do these last/.test(r.text) && /- round 2: faces \[\[/.test(r.text) && /- chamfer 1: faces \[\[/.test(r.text), r.text);

// 3. a plate with a wall standing on it, fillet 3 at the foot on both long sides: named by a point on each edge
tris = []; tris.push(...extrude(rect(-30, -20, 30, 20, 2), [], 5, 2));
for (let i = 0; i < N; i++) { const z0 = 5 + 3 * i / N, z1 = 5 + 3 * (i + 1) / N, x = (z0 + z1) / 2 - 5, g = 3 - Math.sqrt(9 - (3 - x) ** 2); tris.push(...move(extrude(rect(-5 - g, -20, 5 + g, 20, 2), [], z1 - z0, 2), [0, 0, z0])); }
tris.push(...move(extrude(rect(-5, -20, 5, 20, 2), [], 22, 2), [0, 0, 8]));
r = run('wall', tris); e = r.data.edges;
const fi = e.find(x => x.kind === 'fillet');
// (the piece's end is found a little above the plate here, inside the fillet, so the size reads half a millimetre small)
assert(fi && Math.abs(fi.size - 3) <= 0.5 && fi.by === 'edges' && fi.at.length === 2, JSON.stringify(e));
assert(fi.at.every(p => Math.abs(Math.abs(p[0]) - 5) < 0.2 && Math.abs(p[2] - 6.37) < 0.1), 'points on the two foot edges: ' + JSON.stringify(fi.at));
assert(!e.some(x => x.kind !== 'fillet'), 'nothing else is rounded: ' + JSON.stringify(e));

// (and without asking, no EDGES section: the model does not get these lines yet)
assert(!/EDGES/.test(S.find(path.join(D, 'wall.stl'), { noise: 0.02, along: 'z' }).text));
// 4. a plain sharp plate: no EDGES section, the answer is as before
tris = extrude(rect(-20, -10, 20, 10, 2), [], 6, 2);
r = run('sharp', tris);
assert(!/EDGES/.test(r.text) && r.data.edges.length === 0, r.text);

// 5. a radius never goes past what the piece's thickness allows: a 4 thick plate with its top "rounded 3"
tris = []; tris.push(...extrude(rect(-20, -10, 20, 10, 2), [], 1, 2));
for (let i = 0; i < N; i++) { const z0 = 1 + 3 * i / N, z1 = 1 + 3 * (i + 1) / N, x = 4 - (z0 + z1) / 2; tris.push(...move(extrude(rect(-20 + (3 - Math.sqrt(9 - (3 - x) ** 2)), -10 + (3 - Math.sqrt(9 - (3 - x) ** 2)), 20 - (3 - Math.sqrt(9 - (3 - x) ** 2)), 10 - (3 - Math.sqrt(9 - (3 - x) ** 2)), 2), [], z1 - z0, 2), [0, 0, z0])); }
r = run('thin', tris);
assert(r.data.edges.every(x => x.size <= 0.45 * 4 + 1e-9), 'capped: ' + JSON.stringify(r.data.edges));

// 6. a piece's end moves onto the flat face the scan has there (the cuts find the outermost point, past a rounded edge)
{
  const sq = [[-10, -10], [10, -10], [10, 10], [-10, 10]], T = [];
  const face = (z, x0, x1) => { for (let x = x0; x < x1; x += 2) for (let y = -9; y < 9; y += 2) T.push(x, y, z, x + 2, y, z, x, y + 2, z); };
  face(5, -9, 9);          // the real top face at z = 5
  face(4.2, -3, 1);        // a small pocket floor near it
  face(0, -9, 9);          // the bottom at 0
  const levels = [{ from: -0.02, to: 5.45, outer: [sq] }], cuts = [{ from: 4.2, to: 5.45 }];
  S.trueEnds(Float64Array.from(T), 2, S.PLANES[2], levels, cuts);
  assert(Math.abs(levels[0].to - 5) < 0.03 && Math.abs(levels[0].from) < 0.03, JSON.stringify(levels[0].from + ' ' + levels[0].to));
  assert(Math.abs(cuts[0].to - 5) < 0.03 && cuts[0].from === 4.2, 'a cut that shared the end follows it: ' + JSON.stringify(cuts));
}
console.log('T52 ROUNDING TEST PASSED');
