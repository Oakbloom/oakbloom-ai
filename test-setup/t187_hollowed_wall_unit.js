// 2.193: a wall hollowed to a round.
// The Prusa extruder's motor plate has a corner cut off by a big round (r 21.6) whose axis lies along the corner's
// diagonal, 11.7 degrees from level: a wall that is hollow from top to bottom. The levels build knew upright walls,
// rounds about an axis that leans a few degrees from upright (2.173) and turned seats sunk in a face (2.167), so it
// drew this wall upright at its foot. Now oak_levels.leaning_rounds also finds a wall whose normals all look one
// way in plan and meet on one axis (its own axis is then taken from all its points, so it need not lie level); the
// part is read without it and that length of cylinder is cut (add_leans; LEANS in the script; "HollowedWallN" in the
// feature list). It stops where more of the part stands in front of it, and runs on where the scan has nothing
// inside it. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t187_hollowed_wall_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't187-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
os.chdir(${JSON.stringify(dir)})
V = cq.Vector
block = cq.Workplane('XY').box(30, 24, 12, centered=False).cut(cq.Workplane('XY').circle(3).extrude(20).translate((10, 12, -1))).val()
# (1) the corner at (30, 0) cut off by a round of r 20 along the diagonal, its axis 10 degrees from level
u, ut = np.array([1.0, -1.0, 0.0]) / math.sqrt(2), np.array([1.0, 1.0, 0.0]) / math.sqrt(2)
ti = math.radians(10.0)
a = ut * math.cos(ti) - np.array([0.0, 0.0, 1.0]) * math.sin(ti)
o = u * 34.0 + ut * 21.2 + np.array([0.0, 0.0, 9.0])
scoop = block.cut(cq.Solid.makeCylinder(20.0, 80.0, V(*(o - a * 40.0)), V(*a)))
out = {}
for part, name, off in ((scoop, 'scoop', ''), (scoop, 'noscoop', 'scoopedwall')):
    os.environ['OAK_OFF'] = off
    cq.exporters.export(cq.Workplane(obj=part), name + '-in.stl', tolerance=0.01, angularTolerance=0.05)
    log = []
    info = L.build_levels(name + '-in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    w = {'true': part.Volume(), 'err': info.get('err'), 'log': [l for l in log if 'hollowed' in l or 'leaning' in l]}
    if not info.get('err'):
        b = cq.importers.importStep(name + '.step').val()
        big = [f for f in b.Faces() if f.geomType() == 'CYLINDER' and abs(f.normalAt().z) > 1e-3 or f.geomType() == 'CYLINDER' and f.Area() > 60]
        slope = [f for f in b.Faces() if f.geomType() == 'PLANE' and 0.05 < abs(f.normalAt().z) < 0.5]
        w.update(volume=b.Volume(), valid=bool(b.isValid()), faces=len(b.Faces()), big=len(big), slope=len(slope))
        if not off:
            w['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True).stdout.strip().split('\\n')[-1]
            fl = F.write(name + '.py', name + '-features.json', name + '.step', lambda s: None)
            cmds = json.load(open(name + '-features.json'))['commands'] if fl else []
            w.update(names=[c['params'].get('name') for c in cmds if c['command'].startswith('solid.')], same=bool(fl and fl['check']['same']))
    out[name] = w
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 }).trim().split('\n').pop());
const s = r.scoop, ns = r.noscoop;
ok(!s.err && s.valid, 'the part with the hollowed wall builds: ' + s.err);
ok(s.log.some(x => /hollowed to a round of r (19\.[89]|20\.[01])\d* along an axis (9\.[5-9]|10\.[0-5]) degrees from level/.test(x)), 'the round is found with its radius and its own axis: ' + JSON.stringify(s.log));
ok(s.big >= 1, 'it is one round face in the part');
ok(Math.abs(s.volume - s.true) < 0.004 * s.true, 'the part has its true volume within 0.4 %: ' + s.volume + ' against ' + s.true);
ok(!ns.err && Math.abs(ns.volume - ns.true) > 0.01 * ns.true, 'without it the wall is not the round one: ' + ns.volume);
ok(s.faces <= 9, 'as few faces as the real part (8): ' + s.faces);
ok(/\d/.test(s.script || ''), 'the design script builds the part again: ' + s.script);
ok(s.names.includes('HollowedWall1') && s.same, 'the feature list has it as a feature of its own and builds the same part: ' + JSON.stringify(s.names));
console.log('t187_hollowed_wall_unit: ' + n + ' passed');
