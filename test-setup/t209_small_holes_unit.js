// 2.210: small blind holes that the levels lose or draw to the wrong depth. A screw hole in the top of a post has a
// floor of a few mm2: at a height where no other face of the part lies it got no level of its own, so the hole was
// left out (every hole in a post that stands in a pocket's corner), or its floor took the nearest level of the part
// (2 mm too deep or too shallow). oak_levels.small_holes reads the finished part against the scan: walls that look
// at one axis all the way round where the part is solid are cut as a blind hole down to the scan's floor, and a small
// blind hole whose floor lies elsewhere in the scan is closed and cut again to that depth. And whole round holes share
// one size only when their radii agree within 0.1 mm (it was 0.3: holes of d 2.2 and d 2.6 became five of d 2.52).
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t209_small_holes_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't209h-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})

def deep(s, x, y, top, d):                                 # how far down from the top the part is open at (x, y); -1: not open
    if s.isInside(cq.Vector(x, y, top - 0.2), 1e-6):
        return -1
    z = top - 0.2
    while z > -1 and not s.isInside(cq.Vector(x, y, z), 1e-6):
        z -= 0.1
    return round(top - z - 0.05, 1)

def built(stl, name, off, holes, top):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(stl, name + '.step', name + '.stl', None, log.append, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err'), 'new': sum(1 for l in log if 'that the scan shows and the part did not have: cut' in l), 'depth': sum(1 for l in log if 'deep in the scan: cut so' in l),
         'said': [info.get('small_holes'), info.get('hole_depths')], 'list': bool(info.get('features'))}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), deep=[deep(s, x, y, top, d) for x, y, d, dp in holes],
                 size=sorted(round(2 * f._geomAdaptor().Cylinder().Radius(), 2) for f in s.Faces() if f.geomType() == 'CYLINDER' and f._geomAdaptor().Cylinder().Radius() < 2.2))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=900).stdout.strip().split('\\n')[-1]
        if info.get('features'):
            f = json.load(open(name + '-features.json'))
            o['check'] = info['features'].get('check')
            o['names'] = sorted(c['params'].get('name', '') for c in f.get('commands', []) if str(c['params'].get('name')).endswith('Fill'))
    return o

out = {}
# a block 64 x 36 x 18 with a pocket whose floor lies at 7, and blind holes from the top: two pairs with their floors on
# a level of their own (7, the pocket's, and 13.5), one of d 2.2 that is 7 deep (no level there), and two of d 2.6 that
# are 9 and 13 deep, 2 mm off the pocket's floor each way
b = cq.Workplane('XY').rect(64, 36).extrude(18).edges('|Z').fillet(5)
b = b.cut(cq.Workplane('XY').workplane(offset=7).center(-14, 0).rect(22, 20).extrude(11))
H = [(10, 9, 2.6, 11), (19, 9, 3.4, 11), (10, -9, 2.6, 4.5), (19, -9, 3.4, 4.5), (25, -10, 2.2, 7), (-14, 13.5, 2.6, 9), (-14, -13.5, 2.6, 13)]
for x, y, d, dp in H:
    b = b.cut(cq.Workplane('XY').workplane(offset=18 - dp).center(x, y).circle(d / 2).extrude(dp))
b = b.cut(cq.Workplane('XY').center(27, 4).circle(2.5).extrude(18))
cq.exporters.export(b, 'block_in.stl', tolerance=0.01, angularTolerance=0.1)
out['block_true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces()), 'deep': [dp for x, y, d, dp in H]}
out['block'] = built('block_in.stl', 'block', '', H, 18)
out['block_off'] = built('block_in.stl', 'block_off', 'smallholes', H, 18)
out['block_nodepth'] = built('block_in.stl', 'block_nodepth', 'holedepth', H, 18)
out['block_fam'] = built('block_in.stl', 'block_fam', 'holefam', H, 18)
# a pocket under a lip with a round screw post of r 5.5 in each corner; each post has a blind hole of d 2.8 from the top
b = cq.Workplane('XY').rect(104, 48).extrude(24).edges('|Z').fillet(13)
b = b.cut(cq.Workplane('XY').workplane(offset=7).center(-30, 0).rect(33, 33).extrude(13))
b = b.cut(cq.Workplane('XY').workplane(offset=20).center(-30, 0).rect(27, 27).extrude(4))
P4 = []
for sx in (-1, 1):
    for sy in (-1, 1):
        b = b.union(cq.Workplane('XY').workplane(offset=7).center(-30 + sx * 16.5, sy * 16.5).circle(5.5).extrude(17))
        P4.append((-30 + sx * 16.5, sy * 16.5, 2.8, 11))
for x, y, d, dp in P4:
    b = b.cut(cq.Workplane('XY').workplane(offset=24 - dp).center(x, y).circle(d / 2).extrude(dp))
b = b.cut(cq.Workplane('XY').workplane(offset=15).center(28, 3).circle(14).extrude(9))
b = b.union(cq.Workplane('XY').workplane(offset=15).center(28, 3).circle(6).extrude(6))
for x, y in ((0, 15), (44, -14), (-5, -17), (28, 3), (4, -6), (44, 13)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.5).extrude(24))
cq.exporters.export(b, 'posts_in.stl', tolerance=0.01, angularTolerance=0.1)
out['posts_true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}
out['posts'] = built('posts_in.stl', 'posts', '', P4, 24)
out['posts_off'] = built('posts_in.stl', 'posts_off', 'smallholes', P4, 24)
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 2400000 }).trim().split('\n').pop());
const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.16);
{ const g = r.block, f = r.block_off, d = r.block_nodepth, m = r.block_fam, t = r.block_true;
  ok(!g.err && g.valid, 'the block with blind holes builds: ' + g.err);
  ok(near(g.deep, t.deep), 'every blind hole is there, as deep as in the scan: ' + JSON.stringify(g.deep) + ' against ' + JSON.stringify(t.deep));
  ok(g.new + g.depth === 3, `three holes were cut or set to their depth afterwards (${g.new} cut, ${g.depth} set)`);
  ok(g.faces === t.faces, `the part has the real part's number of faces (${g.faces} against ${t.faces})`);
  ok(Math.abs(g.volume - t.volume) < 0.002 * t.volume, `and its volume (${g.volume.toFixed(1)} against ${t.volume.toFixed(1)})`);
  ok(g.size.filter(x => Math.abs(x - 2.2) < 0.05).length >= 1 && g.size.filter(x => Math.abs(x - 2.6) < 0.05).length >= 4, 'the holes keep their measured sizes: ' + JSON.stringify(g.size));
  ok((g.said[0] || 0) + (g.said[1] || 0) === 3, 'the answer is told what was cut afterwards: ' + JSON.stringify(g.said));
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 1, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(g.list && g.check && g.check.same && g.names.length === g.depth, 'the feature list builds the same part, with each of those holes closed and drilled again: ' + JSON.stringify([g.check, g.names]));
  ok(!f.err && Math.abs(f.deep[4] - 7) > 1 && Math.abs(f.deep[5] - 11) < 0.16 && Math.abs(f.deep[6] - 11) < 0.16, 'without the rule one hole is lost or too shallow and two stand at the pocket floor: ' + JSON.stringify(f.deep));
  ok(!d.err && d.depth === 0 && Math.abs(d.deep[5] - 11) < 0.16, 'the depth rule has a switch of its own: ' + JSON.stringify(d.deep));
  ok(!m.err && !m.size.some(x => Math.abs(x - 2.2) < 0.05), 'without the size rule the hole of d 2.2 takes a size shared with those of d 2.6: ' + JSON.stringify(m.size)); }
{ const g = r.posts, f = r.posts_off, t = r.posts_true;
  ok(!g.err && g.valid, 'the pocket with screw posts builds: ' + g.err);
  ok(near(g.deep, [11, 11, 11, 11]) && g.new === 4, 'each post has its screw hole, 11 deep: ' + JSON.stringify(g.deep));
  ok(g.size.filter(x => Math.abs(x - 2.8) < 0.05).length >= 4, 'of d 2.8: ' + JSON.stringify(g.size));
  ok(g.faces <= t.faces + 6, `few more faces than the real part (${g.faces} against ${t.faces})`);
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 3, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(!f.err && f.deep.every(x => x === -1), 'without the rule the posts have no holes: ' + JSON.stringify(f.deep)); }
console.log('t209_small_holes_unit: ' + n + ' passed');
