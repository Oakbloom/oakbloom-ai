// 2.193: an arc of the outline that is a few flat walls in the scan.
// The Prusa motor plate's hook has a corner cut off in three straight steps (2.8, 1.5 and 1.4 mm, 45 degrees
// apart). In the maps' cells such a path is rounded, one circle fitted it within the outline's tolerance, and the
// build drew a round there. oak_levels.arc_flats asks the scan itself: when nearly all the wall points along an arc
// look in two to four directions 25 degrees or more apart, the arc is those straight lines. A round the file holds
// in equal short facets stays a round. Here: a plate with such a corner, a true round of r 5 and a hole.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t193_arc_flats_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't193-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
pts = [(0, 0), (35, 0), (37, 2), (37, 3.5), (38, 4.5), (40, 4.5), (40, 30), (0, 30)]
part = cq.Workplane('XY').polyline(pts).close().extrude(8).edges('|Z').edges(cq.selectors.BoxSelector((-1, 29, -1), (1, 31, 9))).fillet(5).cut(cq.Workplane('XY').circle(3).extrude(20).translate((12, 14, -1))).val()
cq.exporters.export(cq.Workplane(obj=part), 'in.stl', tolerance=0.01, angularTolerance=0.05)
out = {'true': part.Volume()}
for name, off in (('with', ''), ('without', 'polyarc')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'flat walls in the scan' in l]}
    if not info.get('err'):
        b = cq.importers.importStep(name + '.step').val()
        o.update(volume=b.Volume(), valid=bool(b.isValid()), faces=len(b.Faces()), cyls=len([f for f in b.Faces() if f.geomType() == 'CYLINDER']),
                 slant=len([f for f in b.Faces() if f.geomType() == 'PLANE' and abs(abs(f.normalAt().x) - abs(f.normalAt().y)) < 0.02 and abs(f.normalAt().z) < 0.01]))
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.length === 1 && /1 arc of the outline is a few flat walls/.test(w.log[0]), 'the stepped corner is told from a round: ' + JSON.stringify(w.log));
ok(w.cyls === 2, 'the hole and the true round stay round, nothing else is: ' + w.cyls);
ok(w.slant === 2, 'both 45 degree steps are flat faces: ' + w.slant);
ok(w.faces === 12, 'the part has its 12 real faces: ' + w.faces);
ok(Math.abs(w.volume - r.true) < 0.001 * r.true, 'and its true volume: ' + w.volume + ' against ' + r.true);
ok(!o.err && o.cyls === 3 && o.slant < 2, 'without the step the corner is drawn round: ' + o.cyls);
console.log('t193_arc_flats_unit: ' + n + ' passed');
