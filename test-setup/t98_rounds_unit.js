// 2.98: rounds last, on a part built from its sides (oak_levels.find_square_rounds / round_edges). A made-up corner
// bracket whose plate has one edge rounded with r 1.5: seen face-on by two sides, hidden from the third.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t98_rounds_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't98-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const info = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(60, 50, 8, centered=(True, True, False)).edges('|Y and >X and >Z').fillet(1.5)
b = b.union(cq.Workplane('XY').box(8, 50, 34, centered=(False, True, False)).translate((-30, 0, 0)))
b = b.union(cq.Workplane('XY').box(60, 8, 26, centered=(True, False, False)).translate((0, 17, 0)))
b = b.cut(cq.Workplane('XY').center(8, -8).circle(5).extrude(40))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.3), math.sin(0.3)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [10, 20, -5])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('rb.stl', T)
info = L.build_sides('rb.stl', 'rb-sides.step', 'rb-sides.stl', design='rb-sides.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
print(json.dumps(info))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim());
ok(!info.err && info.valid, 'the part with a round seen face-on builds as one valid solid: ' + JSON.stringify(info).slice(0, 300));
ok(Math.abs(info.volume - info.true_volume) < 0.002 * info.true_volume, `volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(info.faces <= info.true_faces + 2, `${info.faces} faces (designed with ${info.true_faces})`);
ok(info.rounds.length === 1 && Math.abs(info.rounds[0].r - 1.5) <= 0.1 && info.rounds[0].edges === 1, 'the round at its size, built: ' + JSON.stringify(info.rounds));
ok(info.rounds_seen.length === 1 && info.rounds_seen[0].built === 1 && !info.rounds_seen[0].inside && Math.abs(info.rounds_seen[0].mm - 42) < 2, JSON.stringify(info.rounds_seen));
ok(info.names.includes('round_1_r'), 'a named size: ' + info.names.join(', '));
const file = path.join(dir, 'rb-sides.py'), src = fs.readFileSync(file, 'utf8');
const run = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return execFileSync(PY, [path.join(dir, name)], { cwd: dir }).toString(); };
const vol = s => +(/volume (\d+)/.exec(s) || [])[1], faces = s => +(/(\d+) faces/.exec(s) || [])[1];
const again = run('a.py', src);
ok(/valid True/.test(again) && Math.abs(vol(again) - info.volume) < 0.002 * info.volume && faces(again) === info.faces, 'the script rebuilds the part with its round: ' + again.trim());
// a bigger radius takes more away: (1 - pi/4) (9 - 2.25) 42 = 61 mm3
const big = run('b.py', src.replace(/^round_1_r = [\d.]+/m, 'round_1_r = 3.0'));
ok(/valid True/.test(big) && Math.abs((vol(again) - vol(big)) - 61) < 20 && faces(big) === faces(again), `r 3 instead of 1.5: ${big.trim()}`);
// the round follows a changed height: the plate 3 mm thicker keeps its rounded edge (same faces, 60 x 50 x 3 more less the hole)
const tops = [...src.matchAll(/^(z_(?:top|level)_\d+) = ([\d.]+)/gm)].sort((a, b) => Math.abs(+a[2] - 8) - Math.abs(+b[2] - 8));   // the plate's top, 8 mm up
const thick = run('c.py', src.replace(tops[0][0], `${tops[0][1]} = ${(+tops[0][2] + 3).toFixed(4)}`));
const cyl = f => (fs.readFileSync(path.join(dir, f), 'utf8').match(/CYLINDRICAL_SURFACE\(/g) || []).length;
ok(/valid True/.test(thick) && cyl('c.step') === cyl('a.step') && cyl('a.step') === 2 && Math.abs(vol(thick) - vol(again) - 6316) < 60, `plate 3 mm thicker, the round moves with it: ${thick.trim()} (was ${again.trim()})`);
// 2.98.1 / 2.99: the same bracket (r 2) with a hole through each upright as well. Its sides all but coincide; no
// cross hole may be left filled (2.98.0 kept the smallest side there, and a plug joined to thin skins stayed in).
const two = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(60, 50, 8, centered=(True, True, False)).edges('|Y and >X and >Z').fillet(2)
b = b.union(cq.Workplane('XY').box(8, 50, 34, centered=(False, True, False)).translate((-30, 0, 0)))
b = b.union(cq.Workplane('XY').box(60, 8, 26, centered=(True, False, False)).translate((0, 17, 0)))
b = b.cut(cq.Workplane('XY').center(8, -8).circle(5).extrude(40))
b = b.cut(cq.Workplane('YZ').center(-8, 20).circle(4.5).extrude(80, both=True).intersect(cq.Workplane('XY').box(12, 50, 40, centered=(False, True, False)).translate((-32, 0, 0))))
b = b.cut(cq.Workplane('XZ').center(8, 17).circle(4).extrude(80, both=True).intersect(cq.Workplane('XY').box(60, 12, 40, centered=(True, False, False)).translate((0, 15, 0))))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.3), math.sin(0.3)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [10, 20, -5])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('rb3.stl', T)
info = L.build_sides('rb3.stl', 'rb3-sides.step', 'rb3-sides.stl')
info['true_volume'] = b.val().Volume()
print(json.dumps(info))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim());
ok(two.err || (two.valid && Math.abs(two.volume - two.true_volume) < 0.004 * two.true_volume), `no hole left filled: volume ${two.volume} against the designed ${Math.round(two.true_volume)}`);
// 2.99.1: at r 2 the round was drawn as a straight cut across the corner (the outline ends at a junction there); the scan's points say it is round
if (!two.err) ok(two.kinds.CYLINDER >= 4 && Math.abs(two.volume - two.true_volume) < 0.001 * two.true_volume, `the r 2 round is a round: ${JSON.stringify(two.kinds)}, volume ${two.volume} against ${Math.round(two.true_volume)}`);
console.log(`t98_rounds_unit: ${n} passed`);
