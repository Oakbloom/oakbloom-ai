// 2.136.0: a body rounded about an axis that runs along another side than the levels'. A made-up exact "scan": a hinge
// leaf, a 40 x 22 x 5 plate with one corner cut off at a slant, a recess 1.2 mm deep in its top, a hole from above, and along most of one long edge a knuckle 30 mm long, its
// outer edge rounded over the plate's whole thickness (r 2.5), with the pin's hole through it. Built along the plate's
// thickness the barrel was drawn square.
//  - the barrel is cut round: one cut, about the pin's axis, half a turn from the top face to the bottom face, its
//    radius half the plate's thickness exactly
//  - the design script holds the cut and builds the part again; the feature list builds it too
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t136_rounded_body_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't136-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
body = cq.Workplane('XY').polyline([(0, 5), (40, 5), (40, 14), (32, 22), (0, 22)]).close().extrude(5)
body = body.cut(cq.Workplane('XY').center(8, 16).circle(2.0).extrude(5))
body = body.cut(cq.Workplane('XY').workplane(offset=3.8).polyline([(14, 9), (36, 9), (36, 13), (30, 19), (14, 19)]).close().extrude(2))
body = body.union(cq.Workplane('XY').box(30, 2.5, 5, centered=False).translate((0, 2.5, 0))).union(cq.Workplane('YZ').center(2.5, 2.5).circle(2.5).extrude(30))
body = body.cut(cq.Workplane('YZ').center(2.5, 2.5).circle(1.2).extrude(30)).val()
v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
L.write_stl('scan.stl', V[np.array(t)])
notes = []
info = L.build('scan.stl', 'part.step', 'part.stl', None, notes.append, 'part.py')
g = {}
src = open('part.py', encoding='utf-8').read()
exec(src[:src.index("# ---- Oakbloom's own code")], g)
b = cq.importers.importStep('part.step').val()
out = {'features': info.get('features'), 'made': [len(body.Faces()), body.Volume()], 'faces': len(b.Faces()), 'volume': b.Volume(), 'cuts': g.get('CUTS', []),
       'cyl': sorted(round(f.Area(), 1) for f in b.Faces() if f.geomType() == 'CYLINDER'), 'notes': [s for s in notes if 'cut in' in s or 'levels along' in s or 'rounded bod' in s]}
os.rename('part.step', 'first.step')
subprocess.run([sys.executable, 'part.py'], check=True, capture_output=True, env=dict(os.environ, PYTHONPATH=${JSON.stringify(CAD)}))
b2 = cq.importers.importStep('part.step').val()
out['again'] = [len(b2.Faces()), b2.Volume()]
print(json.dumps(out))`], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').pop());
const near = (a, b, t) => Math.abs(a - b) <= t;
const rounds = r.cuts.filter(c => c.round);
ok(rounds.length === 1 && r.cuts.length === 1, `one rounded body is cut in from another side (${JSON.stringify(r.cuts)}; ${r.notes.join(' | ')})`);
const c = rounds[0].round;
ok(near(c.r, 2.5, 0.02) && near(c.sweep, 180, 0.01), `its radius half the plate's thickness, half a turn from face to face (r ${c.r}, ${c.sweep} degrees)`);
ok(c.a.filter(v => near(Math.abs(v), 1, 1e-6)).length === 1 && near(c.len, 30, 1.2), `along the edge, over its whole length (${JSON.stringify(c.a)}, ${c.len})`);
ok(r.faces <= r.made[0] + 1, `no stray faces (${r.faces} against the ${r.made[0]} it was made with)`);
ok(near(r.volume, r.made[1], 0.003 * r.made[1]), `and its volume (${Math.round(r.volume)} against ${Math.round(r.made[1])})`);
ok(r.cyl.some(a => near(a, Math.PI * 2.5 * 30, 6)), `the barrel is one round face (${JSON.stringify(r.cyl)})`);
ok(r.again[0] === r.faces && near(r.again[1], r.volume, 1e-3 * r.volume), `the design script, run by itself, builds the same part (${JSON.stringify(r.again)})`);
ok(r.features && r.features.check && r.features.check.same, `the feature list builds the same part (${JSON.stringify(r.features && r.features.check)})`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t136_rounded_body_unit: ${n} passed`);
