// 2.204: a round boss with a rounded foot (a hollow rounding where it meets the face it stands on). The rounding is
// too narrow for a face of its own, so the levels drew a straight slope there. oak_levels.foot_round reads the
// finished part against the scan: the sloping points round a boss's foot on one circle that touches both the boss
// and the face, all the way round, and makes the foot that rounding (a turned fill and a turned cut).
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_round_foot_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205f-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
b = cq.Workplane('XY').rect(100, 58).extrude(10)
b = b.cut(cq.Workplane('XY').workplane(offset=4).center(-30, 0).rect(24, 36).extrude(6))
b = b.union(cq.Workplane('XY').workplane(offset=-6).center(20, 2).circle(13).extrude(6))      # underneath: a boss of r 13, 6 high ...
b = b.edges(cq.selectors.BoxSelector((6, -12, -0.1), (34, 16, 0.1))).fillet(5)                 # ... with a rounded foot of r 5
for x, y in ((-44, -23), (-44, 23), (44, -23), (44, 23), (20, 2)):
    b = b.cut(cq.Workplane('XY').workplane(offset=-6).center(x, y).circle(2.3).extrude(16))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
out = {'true': b.val().Volume(), 'true_faces': len(b.val().Faces()), 'true_torus': sum(1 for f in b.val().Faces() if f.geomType() == 'TORUS')}
for name, off in (('with', ''), ('without', 'roundfoot')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'foot' in l], 'list': bool(info.get('features')), 'said': info.get('round_feet')}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), torus=[round(f._geomAdaptor().Torus().MinorRadius(), 2) for f in s.Faces() if f.geomType() == 'TORUS'],
                 cones=sum(1 for f in s.Faces() if f.geomType() == 'CONE'))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=600).stdout.strip().split('\\n')[-1]
        if info.get('features'):
            o['feat'] = [c['params'].get('name') for c in json.load(open(name + '-features.json'))['commands'] if c['command'] == 'solid.revolve']
    out[name] = o
os.environ['OAK_OFF'] = ''
# a boss that the build drew with one sloping side all the way, and a hole that opens under the rounding: the part
# as such a build leaves it, read against the real part's surface
import numpy as np, oak_skin as S
def part(foot):
    p = cq.Workplane('XY').rect(90, 60).extrude(9).intersect(cq.Workplane('XY').center(-14.25, 18.75).rect(91.5, 82.5).extrude(9).edges('|Z').fillet(9.5))   # (a rounded outer corner 14 mm from the boss's axis: no hole)
    if foot:
        p = p.union(cq.Workplane('XY').workplane(offset=-4.6).center(12, -3).circle(12).extrude(4.6))
        p = p.edges(cq.selectors.BoxSelector((-1, -16, -0.1), (25, 10, 0.1))).fillet(3.6)
    else:
        p = p.union(cq.Solid.makeCone(12.9, 11.8, 4.6, cq.Vector(12, -3, 0), cq.Vector(0, 0, -1)))
    for x, y, d in ((12, -3, 16), (27.6, -3, 16), (-36, 20, 9)):
        p = p.cut(cq.Workplane('XY').workplane(offset=-5).center(x, y).circle(2.0).extrude(d + 5))
    return p.val()
real, drawn = part(True), part(False)
v, t = real.tessellate(0.01, 0.05)
T = np.array([[q.x, q.y, q.z] for q in v])[np.array(t)]
N = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
A = 0.5 * np.linalg.norm(N, axis=1)
N = N / np.maximum(np.linalg.norm(N, axis=1), 1e-30)[:, None]
P, Nf = S.sample(T, N, A, 300000, seed=13)[:2]
for name, off in (('sloped', ''), ('sloped_off', 'bosssloped')):
    os.environ['OAK_OFF'] = off
    log = []
    nb, cuts = L.foot_round(drawn, P, Nf, float(A.sum()) / len(P), log.append)
    out[name] = {'log': log, 'cuts': len(cuts), 'holes': len((cuts[0]['foot'].get('holes') or [])) if cuts else 0, 'valid': bool(nb.isValid()), 'volume': nb.Volume(), 'faces': len(nb.Faces()),
                 'torus': [round(f._geomAdaptor().Torus().MinorRadius(), 2) for f in nb.Faces() if f.geomType() == 'TORUS'], 'cones': sum(1 for f in nb.Faces() if f.geomType() == 'CONE'),
                 'again': (lambda b2: [bool(b2.isValid()), round(b2.Volume(), 1)])(L.foot_cut(cq, drawn, cuts[0]['foot'])) if cuts else None}
out['sloped_true'] = [real.Volume(), len(real.Faces()), drawn.Volume()]
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
console.log(JSON.stringify(r));
ok(r.true_torus === 1, 'the made-up part has the rounded foot');
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.some(l => /boss of d 26\.0\d with a rounded foot of r 5\.0\d .*its foot made that rounding/.test(l)), 'the rounded foot is read: ' + JSON.stringify(w.log));
ok(w.torus.length === 1 && Math.abs(w.torus[0] - 5) < 0.06, 'the foot is one rounded face of r 5: ' + JSON.stringify(w.torus));
ok(w.cones === 0, 'no straight slope is left at the foot');
ok(Math.abs(w.volume - r.true) < 0.002 * r.true, 'the volume of the real part: ' + w.volume + ' against ' + r.true);
ok(w.faces <= r.true_faces + 2, 'and about the faces it has: ' + w.faces + ' against ' + r.true_faces);
ok(w.said === 1, 'the build says that it made one rounded foot');
ok(new RegExp(`valid True, ${w.faces} faces`).test(w.script), 'the design script builds the same part by itself: ' + w.script);
ok(w.list && JSON.stringify(w.feat) === JSON.stringify(['RoundFoot1Air', 'RoundFoot1']), 'the feature list builds the same part, the foot as two turned outlines: ' + JSON.stringify(w.feat));
ok(!o.err && o.torus.length === 0 && Math.abs(o.volume - r.true) > Math.abs(w.volume - r.true) + 50, 'without the rule the foot is steps, further from the real part: ' + JSON.stringify(o.torus) + ' ' + o.volume);
{ const g = r.sloped, f = r.sloped_off, [tv, tf, dv] = r.sloped_true;
  ok(g.cuts === 1 && g.valid && g.log.some(l => /boss of d 24\.0\d with a rounded foot of r 3\.6\d .*its foot made that rounding/.test(l)), 'a boss drawn with a sloping side all the way gets its upright side and rounded foot: ' + JSON.stringify(g.log));
  ok(g.torus.length === 1 && Math.abs(g.torus[0] - 3.6) < 0.06 && g.cones === 0, 'one rounded face, no slope left: ' + JSON.stringify(g.torus) + ' ' + g.cones);
  ok(g.holes === 1 && Math.abs(g.volume - tv) < 0.002 * tv && Math.abs(dv - tv) > 5 * Math.abs(g.volume - tv), `the hole that opens under the rounding stays open (volume ${g.volume} against ${tv}; as drawn ${dv})`);
  ok(g.faces <= tf + 3, 'about the faces of the real part: ' + g.faces + ' against ' + tf);
  ok(g.again && g.again[0] && Math.abs(g.again[1] - g.volume) < 0.5, 'the cut made again from its record is the same part: ' + JSON.stringify(g.again));
  ok(f.cuts === 0 && f.cones === 1, 'without the rule the sloping boss stays'); }
console.log('t206_round_foot_unit: ' + n + ' passed');
