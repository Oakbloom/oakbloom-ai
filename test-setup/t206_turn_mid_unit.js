// 2.204: Oakbloom's builds write the part in exactly squared axes and leave out the fraction of a degree by which
// the scan lies turned. That turn was one about the file's origin, so a part lying far from the origin came out moved
// (0.06 degrees at 140 mm: 0.12 mm beside its scan, with every wall the right size). It is now a turn about the middle
// of the part's own box (oak_levels.mid_shift), and the comparison turns the written STL back about that middle.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_turn_mid_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad'), P3 = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'parts3d.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205t-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, math; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
t = math.radians(0.06)
D = np.array([[math.cos(t), -math.sin(t), 0.0], [math.sin(t), math.cos(t), 0.0], [0.0, 0.0, 1.0]])
c = np.array([140.0, 210.0, 7.0])                    # where the part's middle lies in the scan's frame
box = cq.Solid.makeBox(120, 50, 14, cq.Vector(-60, -25, -7))
body = box.translate(cq.Vector(*(D @ c).tolist()))   # as a build hands it over: squared, at D p
out = {}
for name, off in (('mid', ''), ('origin', 'turnmid')):
    os.environ['OAK_OFF'] = off
    w = L.export(body, np.eye(3), name + '.step', name + '.stl', D)
    bb = cq.importers.importStep(name + '.step').val().BoundingBox()
    out[name] = {'x': [bb.xmin, bb.xmax], 'y': [bb.ymin, bb.ymax], 'tag': open(name + '.stl', 'rb').read(8).decode('latin1'), 'shift': L.mid_shift(w, D).tolist()}
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 300000 }).trim().split('\n').pop());
const m = r.mid, o = r.origin;
ok(Math.abs(m.x[0] - 80) < 0.002 && Math.abs(m.x[1] - 200) < 0.002 && Math.abs(m.y[0] - 185) < 0.002 && Math.abs(m.y[1] - 235) < 0.002, 'the written part stands where the scan has it: ' + JSON.stringify(m));
ok(Math.abs(o.x[0] - 80) > 0.1 && Math.abs(o.y[0] - 185) > 0.1, 'turned about the origin it stood more than 0.1 mm beside it: ' + JSON.stringify(o));
ok(m.tag === 'OAKTURN2' && o.tag === 'OAKTURN1', 'the STL says which turn it carries');
// The comparison's way back: each written STL in the frame it was built in. Both must give the same part, a box
// turned by 0.06 degrees about (140, 210).
const corner = f => { const T = P3.readMesh(path.join(dir, f)), D = P3.stlTurn(path.join(dir, f)), U = P3.unturn(T, D); let best = null; for (let i = 0; i < U.length; i += 3) if (!best || U[i] + U[i + 1] < best[0] + best[1]) best = [U[i], U[i + 1]]; return best; };
const a = corner('mid.stl'), b = corner('origin.stl');
ok(Math.abs(a[0] - b[0]) < 0.002 && Math.abs(a[1] - b[1]) < 0.002, `turned back, both lie in the same place (${a.map(v => v.toFixed(4))} and ${b.map(v => v.toFixed(4))})`);
const t = 0.06 * Math.PI / 180, want = [140 + Math.cos(t) * -60 + Math.sin(t) * -25, 210 - Math.sin(t) * -60 + Math.cos(t) * -25];
ok(Math.abs(a[0] - want[0]) < 0.002 && Math.abs(a[1] - want[1]) < 0.002, `and that is where the build had it (${want.map(v => v.toFixed(4))})`);
console.log('t206_turn_mid_unit: ' + n + ' passed');
