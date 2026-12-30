// 2.164: a row of small holes close together (a pin header: 2 mm holes 0.54 mm apart) in a part whose levels run
// along another direction. All hidden points of such a part are one group, and the cylinder fit found every other
// hole at best (the Prusa Raspberry Pi frame: 2 of 6). The holes are now also found by where their walls' normals
// meet (oak_skin._axis_holes) and checked like every other side hole.
// (The bar below is found by the old fit too; the finder's own check is the last one.)
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t164_hole_rows_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't162-'));
const run = off => JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, numpy as np, oak_skin as S
f = os.path.join(${JSON.stringify(dir)}, 'bar.stl')
if not os.path.exists(f):
    b = cq.Workplane('XY').box(40, 8, 3, centered=False)                      # a bar with a rail on it, levels along x
    b = b.union(cq.Workplane('XY').box(40, 2, 6, centered=False))
    for i in range(4):                                                        # four 2 mm holes at 2.54 mm, down through the bar
        b = b.cut(cq.Workplane('XY').center(10 + 2.54 * i, 5.5).circle(1.0).extrude(3))
    b = b.cut(cq.Workplane('XY').center(30, 5.5).circle(1.5).extrude(3))      # and one of 3 mm on its own
    cq.exporters.export(b, f, tolerance=0.01, angularTolerance=0.1)
m = S.maps(f, axis=0)
R = np.asarray(m['R'], float)
hs = S.side_holes(m)
print(json.dumps([[round(float(v), 2) for v in (R.T @ np.asarray(h['p'], float))[:2]] + [round(h['r'], 2), bool(h['through'])] for h in hs]))
`], { encoding: 'utf8', env: { ...process.env, OAK_OFF: off } }));
const at = (hs, x, r) => hs.filter(h => Math.abs(h[0] - x) < 0.15 && Math.abs(h[1] - 5.5) < 0.15 && Math.abs(h[2] - r) < 0.1 && h[3]);
const now = run('');   // (OAK_OFF=holerows switches the finder off)
for (let i = 0; i < 4; i++) ok(at(now, 10 + 2.54 * i, 1.0).length === 1, `hole ${i + 1} of the row is found once, through, d 2`);
ok(at(now, 30, 1.5).length === 1, 'the hole on its own is found once');
ok(now.length === 5, `and nothing else is taken for a hole (${now.length})`);
// The finder itself, among many other hidden points (as on the Pi frame: 137,000 hidden points in one group).
const r2 = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, oak_skin as S
rng = np.random.default_rng(1)
P, N = [], []
cs = [(10 + 2.54 * i, 5.0) for i in range(4)] + [(30.0, 5.0), (30.0, 7.6)]
for cx, cy in cs:
    u, z = rng.uniform(0, 2 * np.pi, 1500), rng.uniform(0, 2, 1500)
    P.append(np.c_[cx + np.cos(u), cy + np.sin(u), z]); N.append(np.c_[-np.cos(u), -np.sin(u), 0 * u])
P.append(rng.uniform([0, 0, 0], [60, 30, 10], (120000, 3)))
v = rng.normal(size=(120000, 3)); N.append(v / np.linalg.norm(v, axis=1)[:, None])
P, N = np.concatenate(P), np.concatenate(N)
got = S._axis_holes(P, N, 0.008)
print(json.dumps([sum(1 for a, c, r in got[:12] if a[2] == 1 and abs(c[0] - cx) < 0.1 and abs(c[1] - cy) < 0.1 and abs(r - 1.0) < 0.08) for cx, cy in cs]))
`], { encoding: 'utf8' }));
ok(r2.every(x => x === 1), `six 2 mm holes among 120,000 other points are the finder's first answers (${r2})`);
console.log(`t164_hole_rows_unit: ${n} passed`);
