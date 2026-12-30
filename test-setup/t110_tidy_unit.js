// 2.109.1: blemishes the six-view sheets showed on simple parts. A made-up block 80 x 50 x 20 with a pocket (30 x 24,
// 8 deep, corners r 3), a cross hole d 8 right through the block that opens into the pocket floor as a groove, and a
// hole d 8 down through the pocket. The build must come out as designed: the pocket's outline four lines and four
// rounds (it had a V notch at each end of the groove), and the cross hole one hole (it was two, one from each side).
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t110_tidy_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't110-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const info = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(80, 50, 20, centered=(True, True, False))
b = b.cut(cq.Workplane('XY').workplane(offset=12).center(12, 0).rect(30, 24).extrude(8).edges('|Z').fillet(3))
b = b.cut(cq.Workplane(obj=cq.Solid.makeCylinder(4, 80, cq.Vector(-40, 0, 11), cq.Vector(1, 0, 0))))
b = b.cut(cq.Workplane('XY').center(12, 0).circle(4).extrude(20))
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
S.write_stl('block.stl', T)
info = L.build('block.stl', 'block-levels.step', 'block-levels.stl', design='block-levels.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
print(json.dumps(info))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim());
ok(!info.err && info.valid, 'the block builds as one valid solid: ' + JSON.stringify(info).slice(0, 300));
ok(Math.abs(info.volume - info.true_volume) < 0.005 * info.true_volume, `volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(info.side_holes.length === 1 && info.side_holes[0].through && Math.abs(info.side_holes[0].d - 8) < 0.1 && info.side_holes[0].depth > 79, 'the cross hole is one hole right through: ' + JSON.stringify(info.side_holes));
ok(info.faces <= info.true_faces, `${info.faces} faces (designed with ${info.true_faces})`);
const src = fs.readFileSync(path.join(dir, 'block-levels.py'), 'utf8');
const pocket = src.split('\n').filter(l => /'pair'/.test(l) && (l.match(/\('arc'/g) || []).length === 4 && (l.match(/\('line'/g) || []).length === 4);
ok(pocket.length >= 1, 'the pocket outline is four lines and four rounds');
ok(!src.split('\n').some(l => /'pair'/.test(l) && (l.match(/\('line'/g) || []).length > 4), 'no outline has more than four lines');
console.log(`t110_tidy_unit: ${n} passed`);
