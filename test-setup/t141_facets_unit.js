// 2.141: a face made of several sloping flat faces (facets) that meet in ridges AND valleys. No rule held it: it came
// out as stairs or as one free-form face. Now each flat face is found as its own plane, the border between two of
// them is drawn as the planes' own cut line, and the whole is built as one body: plane faces with straight creases.
// The design script must give the same part again. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t141_facets_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't141-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const code = `
import sys, json, math, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeHalfSpace
from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
def beyond(n, p):
    n = np.array(n, float) / np.linalg.norm(n)
    f = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(*p), gp_Dir(*n))).Face()
    return cq.Shape.cast(BRepPrimAPI_MakeHalfSpace(f, gp_Pnt(*(np.array(p, float) + 10 * n))).Solid())
# a block whose top is a ridge along y crossed by a valley along x, z = min(10 - 0.3 |x|, 7 + 0.4 |y|), a flat ear
# beside it and a hole through one of the sloping faces
b = cq.Workplane('XY').box(40, 30, 16, centered=(True, True, False)).val()
for sx in (1, -1):
    b = b.cut(beyond((0.3 * sx, 0, 1), (0, 0, 10)))
wedge = cq.Workplane('YZ').polyline([(-15.01, 7 + 0.4 * 15.01), (0, 7), (15.01, 7 + 0.4 * 15.01), (15.01, 30), (-15.01, 30)]).close().extrude(25, both=True).val()
b = b.cut(wedge).fuse(cq.Solid.makeBox(12, 30, 3, cq.Vector(19, -15, 0))).clean()
b = b.cut(cq.Solid.makeCylinder(2.5, 30, cq.Vector(10, 6, -5)))
v, f = b.tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.3), math.sin(0.3)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [10, 20, -5])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('facets.stl', T)
notes = []
info = L.build_levels('facets.stl', 'f.step', 'f.stl', None, lambda s: notes.append(str(s)), 'f.py')
out = {'true_volume': b.Volume(), 'true_faces': len(b.Faces()), 'notes': notes}
out.update({k: info.get(k) for k in ('err', 'axis', 'faces', 'valid', 'volume')})
if not info.get('err'):
    w = cq.importers.importStep('f.step').val()
    out['kinds'] = sorted({q.geomType() for q in w.Faces()})
    out['small'] = sum(1 for q in w.Faces() if q.Area() < 1.0)
    out['script'] = subprocess.run([sys.executable, 'f.py'], capture_output=True, text=True).stdout.strip().split('\\n')[-1]
print(json.dumps(out))
`;
const run = env => JSON.parse(execFileSync(PY, ['-c', code], { cwd: dir, maxBuffer: 1 << 26, env: Object.assign({}, process.env, env || {}) }).toString().trim().split('\n').pop());
const r = run();
const note = re => r.notes.find(s => re.test(s)) || '';
ok(!r.err && r.valid === true, 'the faceted block builds as a valid solid' + (r.err ? ': ' + r.err : ''));
ok(/a face of 4 flat faces \(facets\)/.test(note(/facets\)/)), 'its top is read as four flat faces: ' + note(/facets\)/));
ok(/drawn as the cut line of the two planes/.test(note(/cut line/)), 'their borders are the planes\' own cut lines: ' + note(/cut line of/));
ok(/one body of \d+ faces/.test(note(/one body of/)), 'the faceted regions are built as one body: ' + note(/one body of/));
ok(r.faces <= r.true_faces + 2, `as few faces as the part itself: ${r.faces} (the part has ${r.true_faces})`);
ok(r.kinds.join() === 'CYLINDER,PLANE' && r.small === 0, `flat faces and the hole only, no slivers (${r.kinds.join()}, ${r.small} under 1 mm2)`);
ok(Math.abs(r.volume - r.true_volume) < 0.01 * r.true_volume, `the volume as designed within 1 %: ${r.volume} (${r.true_volume.toFixed(1)})`);
const m = /valid True, (\d+) faces, volume (\d+)/.exec(r.script || '');
ok(m && +m[1] === r.faces && Math.abs(+m[2] - r.volume) < 1.5, 'the design script gives the same part again: ' + r.script);
const off = run({ OAK_OFF: 'facets' });
ok(off.err || off.faces > r.faces || !/facets\)/.test(off.notes.join(' ')), `OAK_OFF=facets switches it off (${off.err || off.faces + ' faces'})`);
console.log(`t141_facets_unit: ${n} passed`);
