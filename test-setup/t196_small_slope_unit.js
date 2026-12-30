// 2.196: a small sloping face that was drawn as a block.
// The Prusa motor plate has a low foot that is a wedge: a 45 degree slope 3 mm high along 6 mm. The levels drew it
// as a square block, and the step that cuts such blocks to their plane (2.145) never looked at it: only 14 mm2 of
// the slope lie inside the block, and it counted faces from 20 mm2. Now a face counts from 8 mm2, and the part has
// to come closer by half the face's share of the scan instead of a fixed 0.3 %. Here: a block with a hole and such
// a wedge on one side.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t196_small_slope_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't196-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
block = cq.Workplane('XY').box(40, 24, 10, centered=False).cut(cq.Workplane('XY').circle(3).extrude(20).translate((28, 12, -1)))
foot = cq.Workplane('YZ').polyline([(0, 0), (-3, 0), (0, 3)]).close().extrude(8).translate((6, 0, 0))
part = block.union(foot).val()
cq.exporters.export(cq.Workplane(obj=part), 'in.stl', tolerance=0.01, angularTolerance=0.05)
out = {'true': part.Volume()}
for name, off in (('with', ''), ('without', 'tinyramps')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'sloping flat face' in l]}
    if not info.get('err'):
        b = cq.importers.importStep(name + '.step').val()
        o.update(volume=b.Volume(), valid=bool(b.isValid()), faces=len(b.Faces()), cyls=len([f for f in b.Faces() if f.geomType() == 'CYLINDER']), ymin=b.BoundingBox().ymin,
                 slant=len([f for f in b.Faces() if f.geomType() == 'PLANE' and abs(abs(f.normalAt().y) - abs(f.normalAt().z)) < 0.02 and abs(f.normalAt().x) < 0.01]))
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.length === 1 && /cut to its plane/.test(w.log[0]), 'the wedge is cut to its plane: ' + JSON.stringify(w.log));
ok(w.slant === 1, 'one 45 degree face: ' + w.slant);
ok(w.faces <= 12, 'the part has its 10 real faces (its wall in up to three pieces): ' + w.faces);
ok(Math.abs(w.volume - r.true) < 0.001 * r.true, 'and its true volume: ' + w.volume + ' against ' + r.true);
ok(Math.abs(w.ymin + 3) < 0.1, 'the foot keeps its length: ' + w.ymin);
ok(!o.err && o.slant === 0 && o.volume > w.volume + 15, 'without the step the foot is a block: ' + o.slant + ', ' + o.volume);
console.log('t196_small_slope_unit: ' + n + ' passed');
