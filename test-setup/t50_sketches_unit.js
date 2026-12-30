// 2.50 unit test: part_sketches (lib/sketches.js) on made-up parts and, when it is there, a real gear scan.
// node t50_sketches_unit.js
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const S = require('../addons/scan-to-cad/lib/sketches.js');
const { circ, rect, inside, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'oak50-'));
const run = (name, tris, opts) => { const f = path.join(D, name + '.stl'); stl(f, tris); const r = S.find(f, opts); if (process.env.SHOW) console.log(`--- ${name}: ${r.summary}\n${r.text}\n`); return r; };
const same = (P, Q, tol = 0.02) => P.length === Q.length && P.every(p => Q.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol));
// turn a part that was made thick along z so that its thickness lies along y (a real turn, so the faces still point out)
const alongY = (tris, len) => tris.map((v, i, a) => { const k = i % 3, b = i - k; return k === 1 ? len - a[b + 2] : k === 2 ? a[b + 1] : v; });

// 1. a plate with one hole: one level, a four-point outline, the hole as a circle
let r = run('plate', extrude(rect(-20, -10, 20, 10, 2), [circ(15, 0, 2.5, 32)], 5, 2));
assert.strictEqual(r.data.along, 'z'); assert.strictEqual(r.data.levels.length, 1);
let lv = r.data.levels[0];
assert(Math.abs(lv.from) < 0.01 && Math.abs(lv.to - 5) < 0.01);
assert(same(lv.outlines[0].points, [[-20, -10], [20, -10], [20, 10], [-20, 10]]), JSON.stringify(lv.outlines));
let cu = r.data.cuts;
assert(cu.length === 1 && cu[0].through && Math.abs(cu[0].d - 5) < 0.05 && Math.hypot(cu[0].centre[0] - 15, cu[0].centre[1]) < 0.02, JSON.stringify(cu));
assert(/outline, 4 points/.test(r.text) && /through the whole part: circle Ø5 at \[15,0\]/.test(r.text), r.text);

// 2. an L-bracket (one L outline made 30 thick along y): sliced along y it is ONE six-point outline, drawn on XZ with
//    sketch y = minus z, so the wall that stands up has negative sketch y
const Lshape = [[0, 0], [50, 0], [50, 4], [4, 4], [4, 30], [0, 30]];
const dense = P => P.flatMap((p, i) => { const q = P[(i + 1) % P.length], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.5); return Array.from({ length: n }, (_, s) => [p[0] + (q[0] - p[0]) * s / n, p[1] + (q[1] - p[1]) * s / n]); });
const bracket = alongY(extrude(dense(Lshape), [], 30, 2.5), 30);
r = run('bracket-y', bracket, { along: 'y' });
assert.strictEqual(r.data.plane, 'XZ'); assert.strictEqual(r.data.levels.length, 1);
assert(same(r.data.levels[0].outlines[0].points, [[0, 0], [50, 0], [50, -4], [4, -4], [4, -30], [0, -30]]), JSON.stringify(r.data.levels[0].outlines));
assert(/sketch y = MINUS part z/.test(r.text));
r = run('bracket-z', bracket, { along: 'z' });   // along z: the base, then the wall
assert.strictEqual(r.data.levels.length, 2);
assert(same(r.data.levels[0].outlines[0].points, [[0, 0], [50, 0], [50, 30], [0, 30]]) && same(r.data.levels[1].outlines[0].points, [[0, 0], [4, 0], [4, 30], [0, 30]]));
assert(Math.abs(r.data.levels[1].from - 4) < 0.01 && Math.abs(r.data.levels[1].to - 30) < 0.01);

// 3. a flange with a hub: two levels, everything round
const holes4 = [0, 1, 2, 3].map(i => circ(22.5 * Math.cos(i * Math.PI / 2), 22.5 * Math.sin(i * Math.PI / 2), 3.3, 32));
r = run('flange', [...extrude(circ(0, 0, 30, 96), [circ(0, 0, 10), ...holes4], 8), ...move(extrude(circ(0, 0, 15, 64), [circ(0, 0, 10)], 12), [0, 0, 8])]);
assert.strictEqual(r.data.levels.length, 2);
assert(r.data.levels[0].outlines[0].circle && Math.abs(r.data.levels[0].outlines[0].d - 60) < 0.1 && r.data.cuts.length === 5);
assert(r.data.levels[1].outlines[0].circle && Math.abs(r.data.levels[1].outlines[0].d - 30) < 0.1);
assert(/z from 0 to 8 \(8 deep\): 4 circles Ø6.6 at/.test(r.text) && /through the whole part: circle Ø20 at \[0,0\]/.test(r.text), r.text);

// 4. a gear: 16 teeth with slanted sides, a bore with a keyway. The outline comes as ONE gap; a disc at the tip
//    diameter with that gap cut 16 times is the gear's outline again.
const N = 16, tipR = 40, rootR = 34, gearPts = [];
for (let i = 0; i < N; i++) { const a = 2 * Math.PI * i / N, p = 2 * Math.PI / N, at = (rr, f) => [rr * Math.cos(a + f * p), rr * Math.sin(a + f * p)];
  for (const [rr, f0, f1] of [[tipR, -0.2, 0.2], [null, 0.2, 0.32], [rootR, 0.32, 0.68], [null, 0.68, 0.8]]) for (let s = 0; s < 4; s++) { const f = f0 + (f1 - f0) * s / 4, q = rr === null ? (f0 < 0.5 ? tipR + (rootR - tipR) * s / 4 : rootR + (tipR - rootR) * s / 4) : rr; gearPts.push(at(q, f)); } }
const bore = circ(0, 0, 7, 64).filter(p => !(p[0] > 0 && Math.abs(p[1]) < 1.6)), key = [[6.8, -1.55], [10.5, -1.55], [10.5, 1.55], [6.8, 1.55]];
const keyed = [...bore.filter(p => Math.atan2(p[1], p[0]) > 0), ...bore.filter(p => Math.atan2(p[1], p[0]) <= 0)];   // from just above the keyway round to just below it
const keyedLoop = [...keyed, ...dense(key.slice(0, 2)).slice(1), ...dense(key.slice(1, 3)), ...dense(key.slice(2, 4))];
r = run('gear', extrude(gearPts, [keyedLoop], 14, 2));
lv = r.data.levels[0];
const g = lv.outlines[0];
assert.strictEqual(g.teeth, 16); assert(Math.abs(g.tip - tipR) < 0.1 && Math.abs(g.root - rootR) < 0.15, `tip ${g.tip} root ${g.root}`);
assert(g.gap.length >= 6 && g.gap.length <= 24, 'a handful of points: ' + g.gap.length);
const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
let off = 0, all = 0;
for (let x = -41; x <= 41; x += 0.5) for (let y = -41; y <= 41; y += 0.5) {
  const want = inside(gearPts, [x, y]); let got = Math.hypot(x, y) <= g.tip;
  for (let i = 0; got && i < N; i++) if (inside(g.gap, rot([x, y], -2 * Math.PI * i / N))) got = false;
  if (want || got) { all++; if (want !== got) off++; }
}
assert(off / all < 0.012, `disc minus 16 gaps differs from the gear outline on ${(100 * off / all).toFixed(2)} % of its area`);
assert(/16 teeth around \[0,0\]/.test(r.text) && /repeat the cut 16 times/.test(r.text));
const kw = r.data.cuts.find(h => h.cuts);
assert(kw && Math.abs(kw.d - 14) < 0.15 && kw.cuts.length === 1, JSON.stringify(lv.holes));
assert(kw.cuts[0].some(p => p[0] > 10.3) && kw.cuts[0].some(p => Math.hypot(p[0], p[1]) < 6.5), 'the keyway line reaches its bottom and overlaps the bore');
assert(!/These pieces and cuts are about/.test(r.text), 'no note about left-out shape on a part of straight pieces');
assert(/with a keyway: /.test(r.text) && kw.cuts[0].length === 4, 'a keyway comes as a four-point slot');
assert(r.text.length < 2500, 'the whole answer stays short: ' + r.text.length);

// 5. a real gear scan (lies turned in its file, open on one face, rough)
const scan = process.env.OAK_GEAR_SCAN || '/tmp/gear-scan.stl';
if (fs.existsSync(scan)) {
  r = S.find(scan); if (process.env.SHOW) console.log(r.text);
  assert.strictEqual(r.data.levels.length, 2);
  const [hub, body] = r.data.levels;
  assert(hub.outlines[0].circle && Math.abs(hub.outlines[0].d - 30.4) < 0.2 && r.data.cuts.some(c => c.through && c.cuts), 'hub, and the keyed bore through everything');
  assert(body.outlines[0].teeth === 16 && Math.abs(2 * body.outlines[0].tip - 80) < 0.3 && Math.abs(2 * body.outlines[0].root - 68) < 1, JSON.stringify([body.outlines[0].tip, body.outlines[0].root]));
  assert.strictEqual(r.data.cuts.filter(h => !h.through && h.circle && Math.abs(h.d - 9.5) < 0.2 && Math.abs(h.from - body.from) < 0.01 && h.to === body.to).length, 5, 'five holes through the body, not the hub');
  assert(Math.abs((body.to - body.from) - 13.9) < 0.6, 'the gear is about 13.9 thick, not as far as the stray bits reach: ' + (body.to - body.from));
  assert(r.text.length < 3000, String(r.text.length));
}

// 6. Like a real scan: rippled by up to 0.06 mm, with places the scanner missed (a strip of a side wall, a patch of
//    the rim, the whole underside). The outline is bridged across the gaps and the levels still come out.
const hash = (x, y, z) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };
const scanLike = (tris, amp, miss) => {
  const out = [];
  for (let t = 0; t < tris.length; t += 9) {
    const c = [0, 1, 2].map(q => (tris[t + q] + tris[t + 3 + q] + tris[t + 6 + q]) / 3);
    if (miss(c)) continue;
    for (let v = 0; v < 9; v += 3) { const x = tris[t + v], y = tris[t + v + 1], z = tris[t + v + 2]; out.push(x + amp * (hash(x, y, z) - 0.5) * 2, y + amp * (hash(y, z, x) - 0.5) * 2, z + amp * (hash(z, x, y) - 0.5) * 2); }
  }
  return out;
};
r = run('plate-scan', scanLike(extrude(rect(-20, -10, 20, 10, 1), [circ(15, 0, 2.5, 32), circ(-15, 0, 2.5, 32)], 3.4, 0.7), 0.06,
  c => (c[1] < -9.8 && c[0] > -13.6 && c[0] < -10) || c[2] < 0.05));
assert.strictEqual(r.data.along, 'z'); assert.strictEqual(r.data.levels.length, 1, r.text);
lv = r.data.levels[0];
assert(same(lv.outlines[0].points, [[-20, -10], [20, -10], [20, 10], [-20, 10]], 0.15), JSON.stringify(lv.outlines));
assert(Math.abs(lv.to - lv.from - 3.4) < 0.2, `thickness ${lv.to - lv.from}`);
assert(r.data.cuts.length === 2 && r.data.cuts.every(c => c.through && Math.abs(c.d - 5) < 0.15), JSON.stringify(r.data.cuts));

r = run('flange-scan', scanLike([...extrude(circ(0, 0, 30, 120), [circ(0, 0, 10, 48), ...holes4], 8, 1), ...move(extrude(circ(0, 0, 15, 64), [circ(0, 0, 10, 48)], 12, 1), [0, 0, 8])], 0.05,
  c => (Math.hypot(c[0], c[1]) > 29.5 && Math.abs(Math.atan2(c[1], c[0]) - 0.6) < 0.08) || c[2] < 0.05));
assert.strictEqual(r.data.levels.length, 2, r.text);
assert(r.data.levels[0].outlines.length === 1 && r.data.levels[0].outlines[0].circle && Math.abs(r.data.levels[0].outlines[0].d - 60) < 0.3, JSON.stringify(r.data.levels[0].outlines));
assert(r.data.cuts.filter(c => !c.through && Math.abs(c.d - 6.6) < 0.2).length === 4 && r.data.cuts.some(c => c.through && Math.abs(c.d - 20) < 0.2), JSON.stringify(r.data.cuts.map(c => [c.d, c.from, c.to])));

r = run('bracket-scan', scanLike(alongY(extrude(dense(Lshape), [], 30, 1), 30), 0.06, c => c[2] < 0.05 && c[0] > 20 && c[0] < 23), { along: 'y' });
assert.strictEqual(r.data.levels.length, 1, r.text);
assert(same(r.data.levels[0].outlines[0].points, [[0, 0], [50, 0], [50, -4], [4, -4], [4, -30], [0, -30]], 0.15), JSON.stringify(r.data.levels[0].outlines));
assert(Math.abs(r.data.levels[0].to - r.data.levels[0].from - 30) < 0.3);
// 2.130.1: a rough round hole in a scan is a circle, so its size gets a name; an octagon, an oval and a clean CAD mesh's polygon are not
{
  const ringOf = f => Array.from({ length: 160 }, (_, i) => { const t = 2 * Math.PI * i / 160, q = f(t); return [58.5 + q * Math.cos(t), 44.6 + q * Math.sin(t)]; });
  const octagon = t => 4.5 * Math.cos(Math.PI / 8) / Math.cos((t % (Math.PI / 4)) - Math.PI / 8);
  const rough = S.shape(ringOf(t => 4.45 + 0.09 * Math.sin(3 * t) + 0.08 * Math.sin(5 * t + 1)), 0.022, 1);
  assert(rough.circle && Math.abs(rough.r - 4.45) < 0.03, JSON.stringify(rough));
  assert(!S.shape(ringOf(octagon), 0.022, 1).circle);
  assert(!S.shape(ringOf(t => 4.45 + 0.3 * Math.cos(2 * t)), 0.022, 1).circle);
  assert(!S.shape(ringOf(t => 4.45 + 0.09 * Math.sin(3 * t) + 0.08 * Math.sin(5 * t + 1)), 0, 1).circle);
}
fs.rmSync(D, { recursive: true, force: true });
console.log('T50 SKETCHES TEST PASSED');
