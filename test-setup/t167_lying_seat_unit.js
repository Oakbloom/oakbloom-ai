// 2.167: a turned seat lying in a part. A seat for a motor or a shaft whose axis runs along the face it is sunk in
// (half of it in the part), in steps and a cone, is a stair of curved faces seen from above, and as levels it came out
// as that stair (the Prusa extruder's motor plate: 14 layers that follow the scan). oak_levels.lying_seats reads it from
// the scan's own points: axis, radii and where each starts; its cells go back to the face it is sunk in and it is cut
// as ONE turned shape.
// Here: a block with such a seat along x in its top face (radius 8, a cone down to 5, a step to 3) and two bolt holes.
// Built with the step and without it; the design script and the feature list must give the same part. A plain lying half cylinder is left
// to the steps that had it before.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t167_lying_seat_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't167-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
V = cq.Vector
d = ${JSON.stringify(dir)}
def turned(pts):                                             # an outline [x, radius] turned about the line y = 15, z = 14 along x
    w = cq.Wire.makePolygon([V(pts[0][0], 15, 14)] + [V(x, 15, 14 + r) for x, r in pts] + [V(pts[-1][0], 15, 14), V(pts[0][0], 15, 14)])
    return cq.Solid.revolve(w, [], 360.0, V(0, 15, 14), V(1, 15, 14))
block = cq.Workplane('XY').box(50, 30, 14, centered=False).faces('>Z').workplane(origin=(0, 0, 14)).pushPoints([(44, 4), (44, 26)]).hole(3.2)
seat = block.cut(cq.Workplane(obj=turned([(5, 8), (20, 8), (23, 5), (33, 5), (33, 3), (42, 3)])))
plain = block.cut(cq.Workplane(obj=turned([(5, 6), (42, 6)])))
out = {}
for name, part, off in (('with', seat, ''), ('without', seat, 'lyingseats'), ('plain', plain, '')):
    cq.exporters.export(part, os.path.join(d, name + '-in.stl'), tolerance=0.01, angularTolerance=0.05)
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(os.path.join(d, name + '-in.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append, design=os.path.join(d, name + '.py'))
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    out[name] = {'err': info.get('err'), 'true': part.val().Volume(), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0,
                 'kinds': sorted({f.geomType() for f in b.Faces()}) if b else [], 'seat': [l for l in log if 'a turned seat lying' in l], 'log': [l for l in log if 'levels along' in l][:4]}
os.environ['OAK_OFF'] = ''
src = open(os.path.join(d, 'with.py')).read()
i = src.find('TURNS = [')
out['script'] = {'turns': src[i:src.find(']\\n', i) + 1] if i >= 0 else '', 'run': subprocess.run([sys.executable, os.path.join(d, 'with.py')], capture_output=True, text=True).stdout.strip().split('\\n')[-1]}
out['script']['volume'] = cq.importers.importStep(os.path.join(d, 'with.step')).val().Volume()
fl = F.write(os.path.join(d, 'with.py'), os.path.join(d, 'with-features.json'), os.path.join(d, 'with.step'))
cmds = json.load(open(os.path.join(d, 'with-features.json')))['commands'] if os.path.exists(os.path.join(d, 'with-features.json')) else []
out['list'] = {'check': (fl or {}).get('check'), 'turn': [c['params'] for c in cmds if c['command'] == 'solid.revolve'], 'n': sum(1 for c in cmds if c['command'].startswith('solid.'))}
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T167_LOG) console.log(JSON.stringify(r, null, 1));
const w = r.with, o = r.without;
ok(!w.err && w.valid && w.seat.length === 1, 'the lying seat is found: ' + (w.err || '') + JSON.stringify(w.seat) + JSON.stringify(w.log));
ok(/lying along x/.test(w.seat[0]) && /radii 3\.00, 5\.00, 8\.00/.test(w.seat[0]) && /from the top/.test(w.seat[0]), 'along x, with its three radii, sunk in from the top: ' + w.seat[0]);
ok(Math.abs(w.volume - w.true) < 0.005 * w.true, `the part's volume within half a percent (${w.volume.toFixed(0)} against ${w.true.toFixed(0)})`);
ok(w.kinds.includes('CONE') && w.kinds.includes('CYLINDER') && !w.kinds.includes('BSPLINE'), 'cylinders and a cone, no free-form faces: ' + w.kinds);
ok(!o.seat.length && w.faces < o.faces && w.faces <= 24, `fewer faces than the stair without the step (${w.faces} against ${o.faces})`);
ok(Math.abs(w.volume - w.true) < Math.abs(o.volume - o.true), `and closer to the real part (${(w.volume - w.true).toFixed(0)} against ${(o.volume - o.true).toFixed(0)} mm3)`);
ok(/'dir': 0\.0/.test(r.script.turns) && /valid True/.test(r.script.run), 'the design script holds the seat and runs: ' + r.script.run);
ok(Math.abs(r.script.volume - w.volume) < 1e-3 * w.volume, `to the same part (${r.script.volume.toFixed(1)} against ${w.volume.toFixed(1)})`);
ok(r.list.check && r.list.check.same && r.list.turn.length === 1 && r.list.turn[0].operation === 'cut', `the feature list holds the seat as one turned cut and gives the same part (${r.list.n} features): ` + JSON.stringify(r.list.check));
ok(!r.plain.seat.length && r.plain.valid, 'a plain lying half cylinder is not taken as such a seat');
console.log(`t167_lying_seat_unit: ${n} passed`);
