// 2.172: a round face with other faces grown onto it, and both in the feature list. Underneath the Prusa extruder's
// motor plate a cone runs around the opening and a channel with two sloping walls runs out of it. The cone and the
// channel were one patch that is no single face: a free-form face (no feature list can hold it), or nothing at all
// when the two touch. Now (1) the round face that holds a good share of such a patch is a patch of its own
// (oak_levels._round_share) and what is left is read again, its flat walls as planes; (2) planes in place of a
// free-form face stay when they are a little closer with no more faces; (3) the feature list writes an upright cone
// as a turned cut ("ConeN") next to the planes' cuts.
// Here: a plate with a square opening, a cone around it underneath and a channel with 45 degree walls out to one end.
// Also (4) the floor of a narrow counterbore around a hole is no rim of a rounded edge (a strip 3 mm or more below the
// face beside it), and a countersink's own points must reach the face: the motor plate's bolt hole was drawn as a funnel.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t172_cone_and_channel_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't172-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
os.chdir(${JSON.stringify(dir)})
V = cq.Vector
plate = cq.Workplane('XY').box(64, 44, 12, centered=False).cut(cq.Workplane('XY').rect(8, 8).extrude(14).translate((26, 22, -1)))
cone = cq.Solid.revolve(cq.Wire.makePolygon([V(26, 22, -1), V(41.25, 22, -1), V(26, 22, 11.2), V(26, 22, -1)]), [], 360.0, V(26, 22, 0), V(26, 22, 1))
chan = cq.Workplane('YZ').polyline([(15, 0), (19, 4), (25, 4), (29, 0), (29, -1), (15, -1)]).close().extrude(30).translate((36, 0, 0))
part = plate.cut(cq.Workplane(obj=cone)).cut(chan)
cq.exporters.export(part, 'in.stl', tolerance=0.01, angularTolerance=0.05)
out = {'true': part.val().Volume()}
for name, off in (('with', ''), ('without', 'roundshare'), ('nolist', 'conecuts')):
    os.environ['OAK_OFF'] = off
    log = []
    if name != 'nolist':
        info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    src = 'with' if name == 'nolist' else name
    b = cq.importers.importStep(src + '.step').val()
    r = F.write(src + '.py', name + '-features.json', src + '.step') or {}
    cmds = json.load(open(name + '-features.json'))['commands'] if os.path.exists(name + '-features.json') else []
    out[name] = {'err': info.get('err'), 'volume': b.Volume(), 'valid': bool(b.isValid()), 'faces': len(b.Faces()),
                 'cones': sum(1 for f in b.Faces() if f.geomType() == 'CONE'),
                 'slopes': sorted(round(abs(f.normalAt().z), 2) for f in b.Faces() if f.geomType() == 'PLANE' and 0.05 < abs(f.normalAt().z) < 0.95),
                 'other': sorted({f.geomType() for f in b.Faces()} - {'PLANE', 'CONE', 'CYLINDER'}),
                 'same': bool((r.get('check') or {}).get('same')), 'left': r.get('left_out'),
                 'names': [c['params'].get('name') for c in cmds if c['command'].startswith('solid.')],
                 'revolve': [c['params'] for c in cmds if c['command'] == 'solid.revolve'],
                 'log': [l for l in log if 'patch of its own' in l or 'facets' in l]}
# a bolt hole with a narrow counterbore that breaks through the part's edge, and a chamfered mouth at the counterbore's floor
ring = (cq.Workplane('XY').box(40, 30, 11, centered=False)
        .cut(cq.Workplane('XY').circle(1.65).extrude(13).translate((20, 2.4, -1)))
        .cut(cq.Workplane('XY').circle(2.75).extrude(5).translate((20, 2.4, 7)))
        .cut(cq.Workplane(obj=cq.Solid.makeCone(1.65, 2.0, 0.35, V(20, 2.4, 6.65), V(0, 0, 1)))))
cq.exporters.export(ring, 'ring-in.stl', tolerance=0.01, angularTolerance=0.05)
for name, off in (('ring', ''), ('ringoff', 'seatreach,seatfloor,deepstrip')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('ring-in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    b = cq.importers.importStep(name + '.step').val()
    fl = [f for f in b.Faces() if f.geomType() == 'PLANE' and f.normalAt().z > 0.99 and abs(f.Center().z - 7.0) < 0.1]
    out[name] = {'err': info.get('err'), 'true': ring.val().Volume(), 'volume': b.Volume(), 'valid': bool(b.isValid()), 'faces': len(b.Faces()), 'floor': sum(f.Area() for f in fl),
                 'cone': max([f.Area() for f in b.Faces() if f.geomType() == 'CONE'] or [0]), 'log': [l for l in log if 'a hole of' in l or 'thin strips' in l]}
os.environ['OAK_OFF'] = ''
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T172_LOG) console.log(JSON.stringify(r, null, 1));
const w = r.with, o = r.without, l = r.nolist, v = r.true;
ok(!w.err && w.valid && w.log.some(s => /a cone of \d+ mm2 in a patch of \d+ mm2/.test(s)), 'the cone is taken out of the patch as a face of its own: ' + (w.err || '') + JSON.stringify(w.log));
ok(w.log.some(s => /a face of 2 flat faces/.test(s)), 'what is left of the patch is two flat faces: ' + JSON.stringify(w.log));
ok(Math.abs(w.volume - v) < 0.01 * v, `the part's volume within one percent (${w.volume.toFixed(0)} against ${v.toFixed(0)})`);
ok(w.cones === 1 && w.slopes.length === 2 && w.slopes.every(z => Math.abs(z - 0.71) < 0.02) && !w.other.length, `one cone, two walls at 45 degrees, no free-form face (${w.cones}, ${w.slopes}, ${w.other})`);
ok(w.faces <= 26, `few faces (${w.faces})`);
ok(w.same && w.names.includes('Cone1') && w.names.filter(s => /^Facet\d+$/.test(s)).length === 2, 'the feature list holds the cone and both walls and gives the same part: ' + JSON.stringify(w.names));
ok(w.revolve.length === 1 && Math.abs(w.revolve[0].axis.dir[2]) === 1 && w.revolve[0].operation === 'cut', 'the cone is a turned cut about an upright axis');
ok(!(w.left || []).some(s => /free-form|sloping/.test(s)), 'nothing sloping is left out of the list: ' + JSON.stringify(w.left));
ok(!o.log.some(s => /patch of its own/.test(s)) && (o.cones === 0 || o.other.length > 0 || Math.abs(o.volume - v) > 2 * Math.abs(w.volume - v)), `without the step the cone or the channel is lost (${o.cones} cones, ${o.other}, ${(o.volume - v).toFixed(0)} mm3 off)`);
ok(!l.names.includes('Cone1') && !l.same, 'without the cone\'s cut the list is not the part: ' + JSON.stringify(l.names));
const g = r.ring, h = r.ringoff;
ok(!g.err && g.valid && Math.abs(g.volume - g.true) < 0.002 * g.true, `the counterbored hole at the edge: the part's volume (${g.volume.toFixed(0)} against ${g.true.toFixed(0)})`);
ok(g.floor > 8 && g.cone < 10, `the counterbore keeps its flat floor, and the chamfered mouth stays small (floor ${g.floor.toFixed(1)} mm2, cone ${g.cone.toFixed(1)} mm2)`);
ok(h.cone > 50 && h.floor < 1 && h.log.some(s => /1 thin strips/.test(s)), `without the steps the floor is taken for a rounded edge's rim and the hole becomes a funnel (cone ${h.cone.toFixed(0)} mm2): ` + JSON.stringify(h.log));
console.log(`t172_cone_and_channel_unit: ${n} passed`);
