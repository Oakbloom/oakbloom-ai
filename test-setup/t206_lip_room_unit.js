// 2.204: a pocket that is wider below its rim (a lip round its opening). From above only the opening shows, so the
// levels drew the pocket with the opening's size all the way down: its walls came out too thick and nothing said so.
// oak_levels.lip_room reads the finished part against the scan: flat scan walls that stand inside the body, behind a
// wall of the body that looks the same way, and cuts the room between them as plain boxes (the kind the design
// script and the feature list already know).
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_lip_room_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205l-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
b = cq.Workplane('XY').rect(110, 46).extrude(22).edges('|Z').fillet(14)
b = b.cut(cq.Workplane('XY').workplane(offset=6).center(-33, 0).rect(31, 31).extrude(12.5))      # the room: 31 x 31
b = b.cut(cq.Workplane('XY').workplane(offset=18.5).center(-33, 0).rect(26, 26).extrude(3.5))    # its opening: 26 x 26, a lip of 2.5
b = b.cut(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(15).extrude(8))
b = b.union(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(6).extrude(6))
b = b.cut(cq.Workplane('XY').workplane(offset=16).center(3, -8).circle(9).extrude(6))
for x, y in ((0, 14), (46, -14), (-6, 16), (30, 4), (3, -8), (10, 15), (46, 12)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.5).extrude(22))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
out = {'true': b.val().Volume(), 'true_faces': len(b.val().Faces())}
for name, off in (('with', ''), ('without', 'liproom')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'under a lip' in l], 'list': bool(info.get('features'))}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()),
                 under=[round(f.Area(), 1) for f in s.Faces() if f.geomType() == 'PLANE' and f.normalAt().z < -0.99 and abs(f.Center().z - 18.5) < 0.05])
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=600).stdout.strip().split('\\n')[-1]
    out[name] = o
os.environ['OAK_OFF'] = ''
# 2.204: the same room with a rounding along its floor (r 1.8) and under the lip (r 1.4): the rooms run on to where
# the roundings end, and the roundings stand in their corners
room = cq.Workplane('XY').workplane(offset=6).center(-33, 0).rect(31, 31).extrude(12.5)
room = room.faces('<Z').edges().fillet(1.8).faces('>Z').edges().fillet(1.4)
b2 = cq.Workplane('XY').rect(110, 46).extrude(22).edges('|Z').fillet(14).cut(room)
b2 = b2.cut(cq.Workplane('XY').workplane(offset=18.5).center(-33, 0).rect(26, 26).extrude(3.5))
b2 = b2.cut(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(15).extrude(8))
b2 = b2.union(cq.Workplane('XY').workplane(offset=14).center(30, 4).circle(6).extrude(6))
b2 = b2.cut(cq.Workplane('XY').workplane(offset=16).center(3, -8).circle(9).extrude(6))
for x, y in ((0, 14), (46, -14), (-6, 16), (30, 4), (3, -8), (10, 15), (46, 12)):
    b2 = b2.cut(cq.Workplane('XY').center(x, y).circle(2.5).extrude(22))
cq.exporters.export(b2, 'in2.stl', tolerance=0.01, angularTolerance=0.1)
out['round_true'] = b2.val().Volume()
for name, off in (('round', ''), ('round_off', 'roomrounds')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in2.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'rooms': sum(1 for l in log if 'the room in front of it cut' in l), 'list': bool(info.get('features'))}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), thin=sum(1 for f in s.Faces() if f.Area() < 0.5),
                 radii=sorted(round(f._geomAdaptor().Cylinder().Radius(), 2) for f in s.Faces() if f.geomType() == 'CYLINDER' and abs(f.normalAt().z) < 0.99 and f._geomAdaptor().Cylinder().Radius() < 2.2 and abs(f._geomAdaptor().Cylinder().Axis().Direction().Z()) < 0.01))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=600).stdout.strip().split('\\n')[-1]
        if info.get('features') and name == 'round':
            o['left'] = json.load(open(name + '-features.json')).get('left_out')
    out[name] = o
os.environ['OAK_OFF'] = ''
# the part as a build leaves it, one pocket wall drawn 0.06 degrees off the others (it is still the wall), read
# against the real part: a room behind each of the four walls
import numpy as np, math, oak_skin as S
real = cq.Workplane('XY').rect(84, 56).extrude(22).cut(cq.Workplane('XY').workplane(offset=19).rect(44, 24).extrude(3)).cut(cq.Workplane('XY').workplane(offset=5).rect(49, 29).extrude(14)).val()
e = 24 * math.tan(math.radians(0.06))
drawn = cq.Workplane('XY').rect(84, 56).extrude(22).cut(cq.Workplane('XY').workplane(offset=5).polyline([(-22, -12), (22, -12), (22 + e, 12), (-22, 12)]).close().extrude(17)).val()
v, t = real.tessellate(0.01, 0.05)
T = np.array([[q.x, q.y, q.z] for q in v])[np.array(t)]
N = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
A = 0.5 * np.linalg.norm(N, axis=1)
N = N / np.maximum(np.linalg.norm(N, axis=1), 1e-30)[:, None]
P, Nf = S.sample(T, N, A, 300000, seed=13)[:2]
for name, off in (('aslant', ''), ('aslant_off', 'roomaslant')):
    os.environ['OAK_OFF'] = off
    log = []
    nb, cuts = L.lip_room(drawn, P, Nf, float(A.sum()) / len(P), log.append)
    out[name] = {'cuts': len(cuts), 'valid': bool(nb.isValid()), 'volume': nb.Volume(), 'log': log}
out['aslant_true'] = real.Volume()
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
ok(!w.err && w.valid, 'the part builds: ' + w.err);
ok(w.log.filter(l => /the room in front of it cut/.test(l)).length === 4, 'the four walls hidden under the lip are read: ' + JSON.stringify(w.log));
ok(w.log.every(l => !/cut \(/.test(l) || /2\.50 mm behind/.test(l)), 'each 2.5 mm behind the wall of the opening: ' + JSON.stringify(w.log));
ok(w.under.length === 1 && Math.abs(w.under[0] - (31 * 31 - 26 * 26)) < 3, 'the lip has one flat underside all round: ' + JSON.stringify(w.under));
ok(Math.abs(w.volume - r.true) < 0.001 * r.true, 'the volume of the real part: ' + w.volume + ' against ' + r.true);
ok(w.faces <= r.true_faces + 1, 'and no more faces than it has (one more is allowed): ' + w.faces + ' against ' + r.true_faces);
ok(new RegExp(`valid True, ${w.faces} faces`).test(w.script), 'the design script builds the same part by itself: ' + w.script);
ok(w.list, 'the feature list builds the same part');
ok(!o.err && o.under.length === 0 && o.volume > r.true + 1500, 'without the rule the pocket has the size of its opening all the way down: ' + o.volume);
ok(r.aslant.cuts === 4 && r.aslant.valid && Math.abs(r.aslant.volume - r.aslant_true) < 0.01 * r.aslant_true, `a pocket wall drawn 0.06 degrees off is still the wall: a room behind all four (${r.aslant.cuts} cuts, volume ${r.aslant.volume} against ${r.aslant_true}) ` + JSON.stringify(r.aslant.log));
ok(r.aslant_off.cuts === 3, 'without that only three: ' + r.aslant_off.cuts);
{ const g = r.round, f = r.round_off, tv = r.round_true;
  ok(!g.err && g.valid && g.rooms === 4 && g.thin === 0, `a room with rounded floor and lip edges: four rooms, no sliver (${g.err} ${g.rooms} ${g.thin})`);
  ok(g.radii.filter(x => Math.abs(x - 1.8) < 0.06).length >= 4 && g.radii.filter(x => Math.abs(x - 1.4) < 0.06).length >= 4, 'the roundings stand in the rooms, r 1.8 along the floor and r 1.4 under the lip: ' + JSON.stringify(g.radii));
  ok(Math.abs(g.volume - tv) < 0.006 * tv && Math.abs(f.volume - tv) > Math.abs(g.volume - tv) + 150, `the rooms run on to where the roundings end (volume ${g.volume} against ${tv}; without the rule ${f.volume})`);
  ok(new RegExp('valid True, .* volume ' + Math.round(g.volume) + ' mm3').test(g.script), 'the design script builds the same part by itself: ' + g.script);
  ok(g.list && !(g.left || []).some(x => /roundings in a room/.test(x)), 'the feature list has the roundings: ' + JSON.stringify(g.left)); }
console.log('t206_lip_room_unit: ' + n + ' passed');
