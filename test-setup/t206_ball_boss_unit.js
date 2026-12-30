// 2.204: a round boss whose flank is part of a ball (a domed boss with a flat end). The flank is a ring too narrow
// for a face of its own, so the boss was drawn upright with a straight chamfer round it. oak_levels.ball_boss reads
// the finished part against the scan: sloping points that lie on one ball all the way round, where the part is not
// that ball yet. The boss is cut to the ball between its flat end and the face it stands on (dome_cut), the chamfer
// drawn there goes, and the design script and the feature list (two turned outlines) build the same part.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_ball_boss_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205b-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
b = cq.Workplane('XY').rect(96, 54).extrude(12)
b = b.cut(cq.Workplane('XY').workplane(offset=5).center(-27, 0).rect(26, 34).extrude(7))
for x, y in ((-42, -21), (-42, 21), (42, -21), (42, 21), (22, 0)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.2).extrude(12))
s = cq.Workplane('XY').sphere(13).translate((22, 0, 5.5))                                 # a ball of r 13 ...
s = s.intersect(cq.Workplane('XY').workplane(offset=-4.5).center(22, 0).rect(60, 60).extrude(4.5))   # ... between the underside and a flat end 4.5 mm down
b = b.union(s)
b = b.cut(cq.Workplane('XY').workplane(offset=-4.5).center(22, 0).circle(2.2).extrude(16.5))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
out = {'true': b.val().Volume(), 'true_faces': len(b.val().Faces())}
for name, off in (('with', ''), ('without', 'ballboss')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'boss' in l], 'list': bool(info.get('features'))}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), kinds=sorted(f.geomType() for f in s.Faces() if f.BoundingBox().zmin < -0.5 and f.BoundingBox().xlen > 10),
                 ball=[round(f._geomAdaptor().Sphere().Radius(), 2) for f in s.Faces() if f.geomType() == 'SPHERE'])
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=600).stdout.strip().split('\\n')[-1]
        if info.get('features'):
            o['feat'] = [c['params'].get('name') for c in json.load(open(name + '-features.json'))['commands'] if c['command'] == 'solid.revolve']
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.some(l => /flank is a ball of r 1[23]\.\d\d .*cut to that ball over 4\.50 mm/.test(l)), 'the ball is read, from the flat end to the face the boss stands on: ' + JSON.stringify(w.log));
ok(w.ball.length === 1 && Math.abs(w.ball[0] - 13) < 0.05, 'the flank is one face of a ball of r 13: ' + JSON.stringify(w.ball));
ok(JSON.stringify(w.kinds) === JSON.stringify(['PLANE', 'SPHERE']), 'under the part there is the ball and its flat end, no chamfer and no upright wall: ' + JSON.stringify(w.kinds));
ok(Math.abs(w.volume - r.true) < 0.001 * r.true, 'the volume of the real part: ' + w.volume + ' against ' + r.true);
ok(w.faces <= r.true_faces, 'and no more faces than it has: ' + w.faces + ' against ' + r.true_faces);
ok(new RegExp(`valid True, ${w.faces} faces`).test(w.script), 'the design script builds the same part by itself: ' + w.script);
ok(w.list && JSON.stringify(w.feat) === JSON.stringify(['BallBoss1Ring', 'BallBoss1']), 'the feature list builds the same part, the boss as two turned outlines: ' + JSON.stringify(w.feat));
ok(!o.err && o.ball.length === 0 && o.kinds.includes('CONE'), 'without the rule the flank is a straight chamfer: ' + JSON.stringify(o.kinds));
console.log('t206_ball_boss_unit: ' + n + ' passed');
