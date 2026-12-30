// 2.169: the three-sides build squares itself to the part's flat walls. It took the mean of all upright walls as the
// part's axes; a sloping or faceted wall pulls that mean a few degrees off the flat walls (the Prusa heatbed cable
// clip: 2.2 degrees, from the facets of its dome), and then every wall of the part is drawn askew: stairs along the
// walls, outlines that follow the scan. oak_skin.maps already knew the way most flat walls stand (2.131, 'alt_turn');
// _build_sides now draws the sides square to it.
// Here: a block with a pocket open to one side and one end cut at 25 degrees in plan, which pulls the mean off.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t169_side_walls_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't169-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
d = ${JSON.stringify(dir)}
part = (cq.Workplane('XY').polyline([(0, 0), (50, 0), (38.8, 24), (0, 24)]).close().extrude(12)        # one end at 25 degrees in plan
        .cut(cq.Workplane('XZ', origin=(0, 0, 0)).rect(14, 8, centered=False).extrude(-10).translate((8, 0, 4))))   # a pocket open to the front
cq.exporters.export(part, os.path.join(d, 'in.stl'), tolerance=0.01, angularTolerance=0.05)
out = {'true': part.val().Volume()}
for name, off in (('with', ''), ('without', 'sidewalls')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_sides(os.path.join(d, 'in.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append, design=os.path.join(d, name + '.py'))
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    nz = [f.normalAt() for f in b.Faces() if f.geomType() == 'PLANE'] if b else []
    askew = sum(1 for v in nz if abs(v.z) < 0.1 and min(abs(v.x), abs(v.y)) > 0.01 and abs(abs(math.degrees(math.atan2(v.y, v.x))) % 180 - 25.0) > 1.5 and abs(abs(math.degrees(math.atan2(v.y, v.x))) % 180 - 155.0) > 1.5)
    out[name] = {'err': info.get('err'), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0, 'askew': askew,
                 'walls': [l for l in log if 'square to the part' in l], 'log': [l for l in log if l.startswith('sides')][:3]}
# a bolt head's round seat that breaks through the edge of a step: most of its wall in the high part, the rest in the low one
seat = (cq.Workplane('XY').box(40, 24, 10, centered=False).union(cq.Workplane('XY').box(40, 12, 18, centered=False).translate((0, 12, 0)))
        .cut(cq.Workplane('XY').circle(4).extrude(20).translate((20, 15, 6))).cut(cq.Workplane('XY').circle(1.7).extrude(20).translate((20, 15, -1)))
        .cut(cq.Workplane('XZ', origin=(0, 0, 0)).rect(8, 4, centered=False).extrude(-6).translate((3, 0, 3))))
cq.exporters.export(seat, os.path.join(d, 'seat-in.stl'), tolerance=0.01, angularTolerance=0.05)
for name, off in (('seat', ''), ('seatoff', 'sidecircle')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_sides(os.path.join(d, 'seat-in.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append, design=os.path.join(d, name + '.py'))
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    out[name] = {'err': info.get('err'), 'true': seat.val().Volume(), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0,
                 'round': sorted(round(f.Area(), 1) for f in b.Faces() if f.geomType() == 'CYLINDER') if b else [], 'on': [l for l in log if 'closes the round' in l], 'log': [l for l in log if 'not made' in l or 'along the cells' in l]}
os.environ['OAK_OFF'] = ''
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T169_LOG) console.log(JSON.stringify(r, null, 1));
const w = r.with, o = r.without, v = r.true;
ok(!w.err && w.valid && w.walls.length === 1, 'the sides are squared to the flat walls: ' + (w.err || '') + JSON.stringify(w.walls) + JSON.stringify(w.log));
ok(w.askew === 0, `no upright wall stands askew (${w.askew})`);
ok(Math.abs(w.volume - v) < 0.01 * v, `the part's volume within one percent (${w.volume.toFixed(0)} against ${v.toFixed(0)})`);
ok(w.faces <= 14, `few faces (${w.faces})`);
ok(!o.walls.length && (o.err || o.askew > 0 || o.faces > w.faces || Math.abs(o.volume - v) > Math.abs(w.volume - v)), `without the step the part is worse (${o.err || ''} ${o.faces} faces, ${o.askew} askew, ${(o.volume - v).toFixed(0)} mm3 off)`);
const e = r.seat, f = r.seatoff;
ok(!e.err && e.valid && e.on.length >= 1, 'the short piece of the seat\'s outline is drawn on the circle of the long one: ' + (e.err || '') + JSON.stringify(e.on) + JSON.stringify(e.log));
ok(Math.abs(e.volume - e.true) < 0.01 * e.true && e.round.length === 2, `the part's volume within one percent, the seat's wall one cylinder (${e.volume.toFixed(0)} against ${e.true.toFixed(0)}, round faces ${e.round})`);
ok(f.err || f.round.length > e.round.length, `without the step the seat's wall is in two pieces (${f.err || f.round})`);
console.log(`t169_side_walls_unit: ${n} passed`);
