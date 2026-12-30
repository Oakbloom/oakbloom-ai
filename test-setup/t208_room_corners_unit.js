// 2.206: the corners of a pocket that is wider below its rim. The rooms under the lip were cut as plain boxes that
// stop where each hidden wall stops being flat, so a corner milled with a wide cutter (a rounding wider than the lip
// is deep) stayed filled, about 2 mm too thick, and a round screw post in a corner came out as square steps.
// oak_levels.lip_room now reads a wide rounding at a wall's end, a round post past it, and a wall that runs on lower
// under a gap, and cuts the rooms of one pocket as ONE shape (room_group). When that leaves a sliver, the rooms are
// read again the plain way. Two more rules for the outline beside such a corner: a wall whose scan points all look
// square along an axis is drawn square, and a step too short to trace where a round runs into a wall is kept.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t208_room_corners_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't208r-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})

def wrong(a, b, box, n=6000):                              # mm3 in the box that is part in one and air in the other
    import random
    rnd = random.Random(7)
    pts = [cq.Vector(*[rnd.uniform(box[i], box[i + 3]) for i in range(3)]) for _ in range(n)]
    return sum(1 for q in pts if a.isInside(q, 1e-6) != b.isInside(q, 1e-6)) / n * (box[3] - box[0]) * (box[4] - box[1]) * (box[5] - box[2])

def built(stl, name, off, real, box):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(stl, name + '.step', name + '.stl', None, log.append, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err'), 'one': [l for l in log if 'cut as one shape' in l], 'plain': sum(1 for l in log if 'the room in front of it cut' in l), 'list': bool(info.get('features'))}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        cyl = [(f._geomAdaptor().Cylinder(), f) for f in s.Faces() if f.geomType() == 'CYLINDER']
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()),
                 wrong=wrong(real, s, box),
                 hair=sum(1 for f in s.Faces() if f.Area() < 0.5 and f.Area() < 0.05 * max(f.BoundingBox().xlen, f.BoundingBox().ylen, f.BoundingBox().zlen)),
                 upright=sorted(round(c.Radius(), 2) for c, f in cyl if abs(c.Axis().Direction().Z()) > 0.999 and f.BoundingBox().zlen > 5.0),
                 slant=sum(1 for f in s.Faces() if f.geomType() == 'PLANE' and abs(f.normalAt().z) < 1e-6 and 0.002 < min(abs(f.normalAt().x), abs(f.normalAt().y))))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=900).stdout.strip().split('\\n')[-1]
        if info.get('features'):
            o['left'] = json.load(open(name + '-features.json')).get('left_out')
    return o

out = {}
# a pocket (34 x 42, from 7 to 19) with corners of r 6 and a rounding of r 2.5 along its floor, under a lip 2 mm deep;
# one wall has two gaps into a bigger opening, with a floor 3 mm above the pocket's: under them the wall runs on low
b = cq.Workplane('XY').rect(130, 50).extrude(26).edges('|Z').fillet(9)
room = cq.Workplane('XY').workplane(offset=7).center(-44, 0).rect(34, 42).extrude(12).edges('|Z').fillet(6)
b = b.cut(room.faces('<Z').edges().fillet(2.5))
b = b.cut(cq.Workplane('XY').workplane(offset=18).center(-44, 0).rect(30, 38).extrude(8).edges('|Z').fillet(4))
b = b.cut(cq.Workplane('XY').center(18, 0).rect(64, 38).extrude(26).edges('|Z').fillet(3))
for y in (-13, 13):
    b = b.cut(cq.Workplane('XY').workplane(offset=10).center(-21, y).rect(16, 5).extrude(16))
for x, y in ((-20.5, -22), (-20.5, 22), (56, 0), (-20.5, 0)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.0).extrude(26))
cq.exporters.export(b, 'wide_in.stl', tolerance=0.01, angularTolerance=0.1)
WB = (-64, -24, 6, -10, 24, 20)                            # (the pocket, its walls and the gaps)
out['wide_true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}
out['wide'] = built('wide_in.stl', 'wide', '', b.val(), WB)
out['wide_off'] = built('wide_in.stl', 'wide_off', 'roomwide', b.val(), WB)
out['wide_slant'] = built('wide_in.stl', 'wide_slant', 'walldir,cornerstub,stepstub', b.val(), WB)
# a pocket (30 x 34) with a round screw post of r 4.5 in each corner, and a rounding of r 1.2 along its floor
room = cq.Workplane('XY').workplane(offset=6).center(-33, 0).rect(30, 34).extrude(12.5)
b = cq.Workplane('XY').rect(110, 46).extrude(22).edges('|Z').fillet(14).cut(room.faces('<Z').edges().fillet(1.2))
b = b.cut(cq.Workplane('XY').workplane(offset=18.5).center(-33, 0).rect(25, 29).extrude(3.5))
for sx in (-1, 1):
    for sy in (-1, 1):
        b = b.union(cq.Workplane('XY').workplane(offset=6).center(-33 + sx * 15, sy * 17).circle(4.5).extrude(16))
b = b.cut(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(15).extrude(8))
b = b.union(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(6).extrude(6))
for x, y in ((0, 14), (46, -14), (-6, 16), (30, 4), (3, -8), (10, 15), (46, 12)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.5).extrude(22))
cq.exporters.export(b, 'posts_in.stl', tolerance=0.01, angularTolerance=0.1)
PB = (-49.5, -19.5, 5.5, -16.5, 19.5, 18)
out['posts_true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}
out['posts'] = built('posts_in.stl', 'posts', '', b.val(), PB)
out['posts_off'] = built('posts_in.stl', 'posts_off', 'roomposts', b.val(), PB)
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 2400000 }).trim().split('\n').pop());
{ const g = r.wide, f = r.wide_off, s = r.wide_slant, t = r.wide_true;
  ok(!g.err && g.valid, 'the pocket with wide corners builds: ' + g.err);
  ok(g.one.length === 1 && /[34] wide corner roundings/.test(g.one[0]), 'its rooms are cut as one shape, with their wide corner roundings: ' + JSON.stringify(g.one));
  ok(g.upright.filter(x => Math.abs(x - 6) < 0.06).length >= 4, 'the corners are roundings of r 6: ' + JSON.stringify(g.upright));
  ok(g.wrong < 60, `round the pocket the part is the real one (${g.wrong.toFixed(0)} mm3 stand wrong)`);
  ok(g.hair === 0 && g.faces <= t.faces + 8, `no sliver, and few more faces than the real part (${g.hair} slivers, ${g.faces} faces against ${t.faces})`);
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 1, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(g.slant === 0, 'every upright flat wall is square to the part: ' + g.slant + ' slanted');
  ok(!f.err && f.one.length === 0 && f.wrong > g.wrong + 150, `without the rule the corners stay filled (${f.wrong.toFixed(0)} mm3 wrong against ${g.wrong.toFixed(0)})`);
  ok(!s.err && s.slant >= 2, 'without the three outline rules the walls of the gaps are drawn slanted: ' + s.slant); }
{ const g = r.posts, f = r.posts_off, t = r.posts_true;
  ok(!g.err && g.valid, 'the pocket with posts in its corners builds: ' + g.err);
  ok(g.one.length === 1 && /4 round posts/.test(g.one[0]), 'its rooms are cut as one shape, with four round posts: ' + JSON.stringify(g.one));
  ok(g.upright.filter(x => Math.abs(x - 4.5) < 0.06).length >= 4, 'the posts are round, r 4.5: ' + JSON.stringify(g.upright));
  ok(g.wrong < 150 && g.hair === 0, `round the pocket the part is the real one, no sliver (${g.wrong.toFixed(0)} mm3 wrong, ${g.hair} slivers)`);
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 1, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(!f.err && f.one.length === 0 && f.wrong > g.wrong + 30, `without the rule the corners behind the posts stay filled (${f.wrong.toFixed(0)} mm3 wrong against ${g.wrong.toFixed(0)})`); }
console.log('t208_room_corners_unit: ' + n + ' passed');
