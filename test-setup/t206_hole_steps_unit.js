// 2.204: round holes that are wider at their ends (a counterbore for a screw head or a nut), along any axis.
// Part B, holes along the levels' own direction: one wider on top, one underneath, one at both ends. The one with both
// ends was drawn as a plain hole (oak_levels.wide_ends reads every round hole of the finished part against the scan).
// Part A, a hole from the side:
// A part drawn along z with two holes right through it along y: 4.15 mm, widened to 5.9 mm for 3 mm at both ends.
// The cuts from the other sides took one radius for the whole hole (the wider one), so the bore between the ends
// was 5.9 mm too. oak_levels._hole_steps reads the radius of the hole's wall along its length: the narrowest steady
// radius is the bore, a wider run from an end is a second, shorter hole of that radius. Both are holes of the kind the
// design script and the feature list already know.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_hole_steps_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
b = cq.Workplane('XY').box(60, 30, 14, centered=(True, True, False))
b = b.cut(cq.Workplane('XY').workplane(offset=6).rect(30, 16).extrude(8))
b = b.union(cq.Workplane('XY').workplane(offset=6).circle(4).extrude(5))
for x in (-10, 10):
    b = b.cut(cq.Workplane('XY').center(x, 0).circle(1.6).extrude(14))
b = b.cut(cq.Workplane('XY').workplane(offset=10).center(-25, 0).rect(10, 30).extrude(4))
for x in (-24, 24):
    b = b.cut(cq.Workplane('XZ').workplane(offset=-15).center(x, 5).circle(4.15 / 2).extrude(30))
    b = b.cut(cq.Workplane('XZ').workplane(offset=-15).center(x, 5).circle(5.9 / 2).extrude(3))
    b = b.cut(cq.Workplane('XZ').workplane(offset=12).center(x, 5).circle(5.9 / 2).extrude(3))
part = b.val()
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
out = {'true': part.Volume(), 'true_faces': len(part.Faces())}
# part B
c = cq.Workplane('XY').box(120, 50, 24, centered=(True, True, False))
c = c.cut(cq.Workplane('XY').workplane(offset=5).center(-35, 0).rect(30, 36).extrude(19))
c = c.cut(cq.Workplane('XY').workplane(offset=16).center(20, 0).rect(40, 50).extrude(8))
for x in (-55, 52):
    for y, top, bot in ((-19, 1, 0), (0, 0, 1), (19, 1, 1)):
        c = c.cut(cq.Workplane('XY').center(x, y).circle(1.7).extrude(24))
        if top: c = c.cut(cq.Workplane('XY').workplane(offset=20).center(x, y).circle(2.6).extrude(4))
        if bot: c = c.cut(cq.Workplane('XY').center(x, y).circle(2.6).extrude(4))
cq.exporters.export(c, 'inb.stl', tolerance=0.01, angularTolerance=0.1)
for name, off in (('zwith', ''), ('zwithout', 'wideends')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('inb.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'a counterbore' in l], 'list': bool(info.get('features')), 'true': c.val().Volume(), 'true_faces': len(c.val().Faces())}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        cyl = [f for f in s.Faces() if f.geomType() == 'CYLINDER']
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), wide=sum(1 for f in cyl if abs(f._geomAdaptor().Cylinder().Radius() - 2.6) < 0.03),
                 deep=sorted(round(f.BoundingBox().zlen, 2) for f in cyl if abs(f._geomAdaptor().Cylinder().Radius() - 2.6) < 0.03))
    out[name] = o
for name, off in (('with', ''), ('without', 'holesteps,wideends')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'wider at' in l][-2:], 'list': bool(info.get('features')), 'side_holes': info.get('side_holes')}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        cyl = [f for f in s.Faces() if f.geomType() == 'CYLINDER' and abs(f._geomAdaptor().Cylinder().Axis().Direction().Y()) > 0.99]
        rad = sorted(round(f._geomAdaptor().Cylinder().Radius(), 2) for f in cyl)
        rings = sorted(round(abs(f.Center().y), 2) for f in s.Faces() if f.geomType() == 'PLANE' and abs(abs(f.normalAt().y) - 1) < 0.01 and abs(abs(f.Center().x) - 24) < 1 and abs(f.Center().y) < 14.5 and f.Area() < 20)
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), radii=rad, rings=rings)
        src = open(name + '.py').read()
        g = {'__name__': 'design'}
        o['script_holes'] = src.count("'through': False")
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.length > 0, 'the wider ends are read: ' + JSON.stringify(w.log));
ok(JSON.stringify(w.radii) === JSON.stringify([2.08, 2.08, 2.95, 2.95, 2.95, 2.95]) || JSON.stringify(w.radii) === JSON.stringify([2.07, 2.07, 2.95, 2.95, 2.95, 2.95]), 'each hole is a 4.15 mm bore with a 5.9 mm part at both ends: ' + JSON.stringify(w.radii));
ok(w.rings.length === 4 && w.rings.every(y => Math.abs(y - 12) < 0.06), 'the wider parts end 3 mm in, on a flat ring: ' + JSON.stringify(w.rings));
ok(w.faces === r.true_faces, 'as many faces as the real part: ' + w.faces + ' against ' + r.true_faces);
ok(Math.abs(w.volume - r.true) < 0.002 * r.true, 'and its volume: ' + w.volume + ' against ' + r.true);
ok(w.script_holes === 4, 'the design script holds the four wider ends as holes of their own: ' + w.script_holes);
ok(w.list, 'the feature list builds the same part');
ok(!o.err && o.radii.length === 2, 'without the steps each hole has one size over its whole length: ' + JSON.stringify(o.radii));
const z = r.zwith, zo = r.zwithout;
ok(!z.err && z.valid && z.wide === 8, 'holes along the levels: all eight wider ends are there: ' + z.wide + ' ' + JSON.stringify(z.log));
ok(z.deep.every(d => Math.abs(d - 4) < 0.06), 'each 4 mm deep: ' + JSON.stringify(z.deep));
ok(z.faces === z.true_faces && Math.abs(z.volume - z.true) < 0.001 * z.true, 'faces and volume of the real part: ' + z.faces + '/' + z.true_faces + ', ' + z.volume + '/' + z.true);
ok(z.list, 'its feature list builds the same part');
ok(!zo.err && zo.wide === 4, 'without the step the holes that are wider at both ends are plain: ' + zo.wide);
console.log('t206_hole_steps_unit: ' + n + ' passed');
