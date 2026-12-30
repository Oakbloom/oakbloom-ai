// 2.145: a sloping flat face that a build drew as a square block is cut to its plane (oak_levels.slope_cuts). The
// Voron front bed mount's ramp behind its middle boss stood up to 3.7 mm proud of the real part. Scan points that lie
// INSIDE the built body and look along none of its axes are faces of something cut off it.
// Here: a plate with a block on it whose back is a ridge of two sloping planes (the real part), against the same
// plate with the block left square (the build). And a build that is the part already: nothing is cut.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t145_slope_cuts_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't145-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_skin as S
d = ${JSON.stringify(dir)}
plate = cq.Workplane('XY').box(60, 44, 6, centered=(True, True, False)).faces('>Z').workplane().pushPoints([(-22, 0), (22, 0)]).hole(4)
square = plate.union(cq.Workplane('XY').workplane(offset=6).center(0, 5).box(30, 16, 10, centered=(True, True, False))).val()
real = square
for sx in (-1, 1):                                           # the block's back: two planes that slope 45 degrees and lean 5 degrees apart
    nrm = np.array([sx * math.sin(math.radians(5)), math.cos(math.radians(5)) * 0.7071, math.cos(math.radians(5)) * 0.7071])
    x = np.cross([0, 0, 1], nrm); x /= np.linalg.norm(x)
    half = cq.Workplane(cq.Plane(origin=(0, 5, 12), xDir=tuple(x), normal=tuple(nrm))).box(200, 200, 200, centered=(True, True, False)).val()
    real = real.cut(half.intersect(cq.Solid.makeBox(15, 100, 100, cq.Vector(-15 if sx < 0 else 0, -50, 6.0)))).clean()
cq.exporters.export(real, os.path.join(d, 'real.stl'), tolerance=0.01, angularTolerance=0.05)
T = S.read_mesh(os.path.join(d, 'real.stl')); N, A = S.normals_areas(T)
P, Np = S.sample(T, N, A, 24000, seed=11)
per = float(A.sum()) / len(P)
out = {}
for name, body in (('square', square), ('same', real)):
    log = []
    b, cuts = L.slope_cuts(body, P, Np, per, lambda q: L.near_share(q, P, 3000), log.append)
    out[name] = {'cuts': cuts, 'faces': [len(body.Faces()), len(b.Faces())], 'volume': b.Volume(), 'valid': b.isValid() and len(b.Solids()) == 1, 'near': L.near_share(b, P, 3000), 'log': log}
again = L.cut_boxes(square, [dict(slope=g['slope']) for g in out['square']['cuts']])
out['again'] = again.Volume()
out['true'] = real.Volume(); out['true_faces'] = len(real.Faces())
os.environ['OAK_OFF'] = 'slopecuts'
out['off'] = len(L.slope_cuts(square, P, Np, per, lambda q: L.near_share(q, P, 3000))[1])
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
const q = r.square;
ok(q.cuts.length === 2 && q.valid, 'the two sloping faces are found and cut: ' + JSON.stringify(q.log));
ok(Math.abs(q.volume - r.true) < 0.01 * r.true, `the part's volume: ${q.volume} against ${r.true}`);
ok(q.faces[1] <= r.true_faces + 1, `no more faces than the real part has: ${q.faces[1]} against ${r.true_faces}`);
ok(q.near > 0.99, 'the scan lies on it: ' + q.near);
const sl = q.cuts.map(c => c.slope);
ok(sl.every(c => c.axis === 0 && Math.abs(c.n[1] - c.n[2]) < 0.02 && Math.abs(Math.abs(c.n[0]) - 0.0872) < 0.02) && sl[0].n[0] * sl[1].n[0] < 0, 'each a plane sloping 45 degrees and leaning 5 degrees to its side: ' + JSON.stringify(sl));
ok(sl.some(c => Math.abs(c.lo + 16) < 1e-6) && sl.some(c => Math.abs(c.hi - 16) < 1e-6), 'their outer ends run 1 mm out through the block\'s own walls (2.196): ' + JSON.stringify(sl.map(c => [c.lo, c.hi])));
ok(sl.every(c => c.from && Math.abs(c.from['2'] - 6) < 1e-6 && Object.keys(c.from).length === 1), 'and each ends on the plate the ramp comes down onto: ' + JSON.stringify(sl.map(c => c.from)));
ok(Math.abs(r.again - q.volume) < 1e-6 * q.volume, 'the cuts as written rebuild the same part (the design script\'s way)');
ok(r.same.cuts.length === 0 && r.same.faces[0] === r.same.faces[1], 'a build that is the part already is left alone: ' + JSON.stringify(r.same.log));
ok(r.off === 0, 'OAK_OFF=slopecuts turns it off');
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t145_slope_cuts_unit: ${n} passed`);
