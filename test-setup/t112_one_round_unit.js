// 2.112.4: one face per round boss, and the kernel taken at its word less often. Three helpers of the clean build:
// unkink (two long straight pieces with a hair of a bend between them are one wall), _merged (faces on one surface
// that the kernel would not merge in the solid as built are merged in the solid as its STEP file holds it: a design
// script holds its numbers to 7 places, so two pieces of one circle are circles a millionth apart) and _tidy (the
// kernel's merge kept only when it leaves a valid solid). Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t112_one_round_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't112-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_levels as L
def line(a, b):
    a, b = np.array(a, float), np.array(b, float); d = b - a; n = float(np.hypot(*d))
    return {'kind': 'line', 'p': (a + b) / 2, 'd': d / n, 'len': n, 'v0': a, 'v1': b}
hair = [{'closed': False, 'prims': [line((0, 0), (14, 0.3)), line((14, 0.3), (17, 0.0))]}]
bend = [{'closed': False, 'prims': [line((0, 0), (14, 0.0)), line((14, 0), (24, 2.2))]}]
short = [{'closed': False, 'prims': [line((0, 0), (14, 0.3)), line((14, 0.3), (15.5, 0.25))]}]
out = {'hair': L.unkink(hair), 'hair_n': len(hair[0]['prims']), 'hair_len': hair[0]['prims'][0]['len'],
       'bend': L.unkink(bend), 'short': L.unkink(short)}
# a round boss on a plate, its wall in two pieces whose circles are a millionth apart
def half(x0, y0, x1, y1, xm, ym):
    w = cq.Wire.assembleEdges([cq.Edge.makeThreePointArc(cq.Vector(x0, y0, 0), cq.Vector(xm, ym, 0), cq.Vector(x1, y1, 0)), cq.Edge.makeLine(cq.Vector(x1, y1, 0), cq.Vector(x0, y0, 0))])
    return cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 0, 8))
a = half(0, -10, 0, 10, 10, 0)
b = half(0, 10, 0, -10, -10.000001, 0)
body = a.fuse(b)
plain = body.clean()
m = L._merged(body)
out.update(faces0=len(body.Faces()), plain=len(plain.Faces()), merged=len(m.Faces()), valid=bool(m.isValid()), vol0=body.Volume(), vol=m.Volume(),
           cyl=sum(1 for f in m.Faces() if f.geomType() == 'CYLINDER'))
t = L._tidy(body)
out.update(tidy_valid=bool(t.isValid()), tidy_faces=len(t.Faces()))
f = L._fresh(body)
out.update(fresh_valid=bool(f.isValid()), fresh_vol=f.Volume())
print(json.dumps(out))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
ok(r.hair === 1 && r.hair_n === 1 && Math.abs(r.hair_len - 17) < 0.01, `a wall in two pieces with a 0.3 mm bend is one line of 17 mm: ${r.hair_n} piece(s), ${r.hair_len}`);
ok(r.bend === 0, 'a real bend of 12 degrees stays');
ok(r.short === 0, 'a piece under 3 mm is left to the corner rules');
ok(r.valid && Math.abs(r.vol - r.vol0) < 1e-3 * r.vol0, `the merged solid is valid and as big: ${r.vol} against ${r.vol0}`);
ok(r.cyl === 1 && r.merged < r.faces0, `the boss's wall is one round face: ${r.cyl} (faces ${r.faces0} -> ${r.merged}; the kernel's own merge: ${r.plain})`);
ok(r.tidy_valid && r.tidy_faces <= r.faces0, `the kernel's merge only when it leaves a valid solid: ${r.tidy_faces} faces`);
ok(r.fresh_valid && Math.abs(r.fresh_vol - r.vol0) < 1e-3 * r.vol0, 'the solid as its STEP file holds it is the same solid');
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true });
console.log(`t112_one_round_unit: ${n} passed`);
