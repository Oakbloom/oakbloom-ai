// 2.99: a block of flat levels with openings from the side that are not round (a slot through, a window). Built along
// one direction they stayed filled until 2.131 (now what the other sides show is cut into that build); built from its
// sides they are there, and bestpart.sidesBetter lets that build take over when the one-direction build lacks them. Always: the rule. With CQ_PY=<python that has CadQuery> also both builds of a made-up block and their compare.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js')), p3 = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'parts3d.js'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
ok(BP.sidesBetter({ w05: 96, b05: 97 }, { w05: 83, b05: 96 }), 'clearly closer both ways: the sides build takes over');
ok(!BP.sidesBetter({ w05: 85, b05: 63 }, { w05: 75, b05: 58 }, { sides: 3993, levels: 141 }) && BP.sidesBetter({ w05: 100, b05: 100 }, { w05: 97, b05: 100 }, { sides: 20, levels: 14 }), 'not with many times the faces');
ok(BP.sidesWorthTrying({ w05: 83, b05: 96 }) && BP.sidesWorthTrying({ w05: 75, b05: 58 }) && !BP.sidesWorthTrying({ w05: 45, b05: 40 }) && !BP.sidesWorthTrying({ w05: 98, b05: 97 }), 'tried on a part whose levels build is not close, not on one far from flat levels');
ok(!BP.sidesBetter({ w05: 97, b05: 97 }, { w05: 96, b05: 97 }) && !BP.sidesBetter(null, { w05: 80, b05: 80 }) && !BP.sidesBetter({ w05: 90, b05: 70 }, { w05: 83, b05: 80 }), 'not for a point, not without a build, not when the part then holds much the scan does not');
const PY = process.env.CQ_PY;
if (!PY) { console.log(`t99_side_openings_unit: ${n} passed (CadQuery part skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't99-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
// block 80 x 50 x 30 with a step, a d 12 hole from above, a 24 x 8 slot through along y and a 12 x 14 x 8 window from one end
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(80, 50, 30, centered=(True, True, False))
b = b.cut(cq.Workplane('XY').box(30, 50, 12, centered=(False, True, False)).translate((10, 0, 18)))
b = b.cut(cq.Workplane('XY').center(-20, 0).circle(6).extrude(40))
b = b.cut(cq.Workplane('XZ').center(-15, 9).slot2D(24, 8).extrude(80, both=True))
b = b.cut(cq.Workplane('XY').box(12, 14, 8, centered=(False, True, False)).translate((-41, 0, 18)))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.2), math.sin(0.2)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [5, 7, 3])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('slot.stl', T)
lv = L.build('slot.stl', 'slot-levels.step', 'slot-levels.stl')
sd = L.build_sides('slot.stl', 'slot-sides.step', 'slot-sides.stl', design='slot-sides.py')
print(json.dumps({'true': b.val().Volume(), 'faces': len(b.val().Faces()), 'levels': lv, 'sides': sd}))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim());
// 2.131: the one-direction build cuts in what the other sides show (the slot as two round ends and a box, the window as a box)
ok(r.levels.valid && Math.abs(r.levels.volume / r.true - 1) < 0.004 && r.levels.faces === r.faces, `along one direction the slot and the window are cut in from the side: volume ${r.levels.volume} against the designed ${Math.round(r.true)}, ${r.levels.faces} faces against ${r.faces}`);
ok(!r.sides.err && r.sides.valid && Math.abs(r.sides.volume - r.true) < 0.02 * r.true, `from its sides they are there: volume ${r.sides.volume}`);
ok(r.sides.faces <= r.faces + 8 && Object.keys(r.sides.kinds).every(k => k === 'PLANE' || k === 'CYLINDER'), `${r.sides.faces} flat and round faces (designed with ${r.faces})`);
const a = p3.compare(path.join(dir, 'slot-levels.stl'), path.join(dir, 'slot.stl')).score, b = p3.compare(path.join(dir, 'slot-sides.stl'), path.join(dir, 'slot.stl')).score;
ok(BP.levelsDone(a) && !BP.sidesBetter(b, a), `since 2.131 the one-direction build is the part (the sides build is not needed): ${Math.round(a.w05)}/${Math.round(a.b05)} against ${Math.round(b.w05)}/${Math.round(b.b05)} % within 0.5 mm`);
const again = execFileSync(PY, [path.join(dir, 'slot-sides.py')], { cwd: dir }).toString();
ok(+(/(\d+) faces/.exec(again) || [])[1] === r.sides.faces, `the script gives the same faces as the build (round 299: 19 against 20, a hole filled): ${again.trim()}`);
ok(/valid True/.test(again) && Math.abs(+(/volume (\d+)/.exec(again) || [])[1] - r.sides.volume) < 0.002 * r.sides.volume, 'its script rebuilds it: ' + again.trim());
console.log(`t99_side_openings_unit: ${n} passed`);
