// 2.202: a wall is moved onto the points of its own face only.
// A rod holder clamps its rod with a 0.8 mm slit from the rod's hole out to the edge. The step that moves each
// outline piece onto the scan's wall points took every wall point within 0.8 mm that looks along the piece's
// normal, either way: both faces of the slit. One slit wall landed on the other, the outline crossed itself, the
// level's face was not valid, and the whole level, round hole and all, was drawn along the cells as a polygon.
// oak_levels._one_face keeps the points of one face, the nearer one. Here: a plate with such a hole and slit.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t203_slit_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't203-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
part = (cq.Workplane('XY').box(26, 20, 8, centered=False)
        .cut(cq.Workplane('XY').circle(4).extrude(20).translate((16, 10, -1)))
        .cut(cq.Workplane('XY').box(16, 0.8, 20, centered=False).translate((-1, 9.6, -1)))
        .cut(cq.Workplane('XY').circle(1.6).extrude(20).translate((5, 4, -1))).val())
cq.exporters.export(cq.Workplane(obj=part), 'in.stl', tolerance=0.01, angularTolerance=0.05)
out = {'true': part.Volume()}
for name, off in (('with', ''), ('without', 'nearface')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'drawn exactly along the cells' in l or 'not made' in l]}
    if not info.get('err'):
        b = cq.importers.importStep(name + '.step').val()
        big = [f for f in b.Faces() if f.geomType() == 'CYLINDER' and abs(f._geomAdaptor().Cylinder().Radius() - 4) < 0.15]
        ys = sorted(f.Center().y for f in b.Faces() if f.geomType() == 'PLANE' and abs(abs(f.normalAt().y) - 1) < 0.01 and 9 < f.Center().y < 11)
        o.update(volume=b.Volume(), valid=bool(b.isValid()), faces=len(b.Faces()), big=len(big), big_area=sum(f.Area() for f in big), slit=ys)
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.length === 0, 'no level falls back to its cells: ' + JSON.stringify(w.log));
ok(w.big === 1 && w.big_area > 0.9 * 2 * Math.PI * 4 * 8, 'the hole is one round face nearly all the way round: ' + w.big + ', ' + w.big_area);
ok(w.slit.length === 2 && Math.abs(w.slit[1] - w.slit[0] - 0.8) < 0.15, 'the slit keeps its two walls 0.8 mm apart: ' + JSON.stringify(w.slit));
ok(w.faces <= 12, 'the part has its 10 real faces (two more at most): ' + w.faces);
ok(Math.abs(w.volume - r.true) < 0.01 * r.true, 'and its true volume: ' + w.volume + ' against ' + r.true);
ok(!o.err && (o.big === 0 || o.log.length > 0 || o.slit.length < 2), 'without the step the slit closes: ' + JSON.stringify([o.big, o.log.length, o.slit]));
console.log('t203_slit_unit: ' + n + ' passed');
