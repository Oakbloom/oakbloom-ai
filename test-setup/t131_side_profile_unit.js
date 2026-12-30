// 2.131.0: a part that is a side profile pushed through, with things cut into it from the other sides. A made-up exact
// "scan": a wedge (bottom flat, top sloping) with its two end faces' edges rounded, a counterbored hole from above and
// a pocket with a flat floor from below. Its rounded edges took it under the bar for "a part of flat levels", and
// the hole and the pocket are cut across the profile's own direction.
//  - it is built from its side profile, standing square to its flat walls (not to the mean of flat and sloping ones)
//  - the pocket from below is cut in as a box, as made; the walls of that pocket are not taken for floors
//  - the design script holds the cut and builds the part again
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t131_side_profile_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't131-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
body = cq.Workplane('XZ').polyline([(0, 0), (44, 0), (44, 6), (0, 15)]).close().extrude(-30)
body = body.faces('>Y').edges().fillet(1.8).faces('<Y').edges().fillet(1.8)
body = body.cut(cq.Workplane('XY').workplane(offset=-1).center(30, 15).circle(1.7).extrude(30))
body = body.cut(cq.Workplane('XY').workplane(offset=5).center(30, 15).circle(3.0).extrude(30))
body = body.cut(cq.Workplane('XY').box(10, 8, 3, centered=False).translate((8, 11, 0))).val()
v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
L.write_stl('scan.stl', V[np.array(t)])
notes = []
info = L.build('scan.stl', 'part.step', 'part.stl', None, notes.append, 'part.py')
g = {}
src = open('part.py', encoding='utf-8').read()
exec(src[:src.index("# ---- Oakbloom's own code")], g)
b = cq.importers.importStep('part.step').val()
out = {'features': info.get('features'), 'made': [len(body.Faces()), body.Volume()], 'faces': len(b.Faces()), 'volume': b.Volume(), 'R': g['R'], 'cuts': g.get('CUTS', []),
       'cyl': sorted(round(f.Area(), 1) for f in b.Faces() if f.geomType() == 'CYLINDER'), 'notes': [s for s in notes if 'rim' in s or 'cut in' in s or 'levels along' in s or 'feature list' in s or 'rounded bod' in s]}
os.rename('part.step', 'first.step')
subprocess.run([sys.executable, 'part.py'], check=True, capture_output=True, env=dict(os.environ, PYTHONPATH=${JSON.stringify(CAD)}))
b2 = cq.importers.importStep('part.step').val()
out['again'] = [len(b2.Faces()), b2.Volume()]
print(json.dumps(out))`], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').pop());
const near = (a, b, t) => Math.abs(a - b) <= t;
ok(r.notes.some(s => /rounded rim/.test(s)) && r.notes.some(s => /^levels along y/.test(s)), `the part is built from its side profile, its rounded edges seen as a rim (${r.notes.join(' | ')})`);
ok(r.R.flat().every(v => Math.abs(v) < 1e-6 || Math.abs(Math.abs(v) - 1) < 1e-6), `standing square to its flat walls (${JSON.stringify(r.R)})`);
ok(r.cuts.length === 1 && !r.cuts[0].cyl, `one pocket is cut in from another side (${JSON.stringify(r.cuts)}; ${r.notes.join(' | ')})`);
const c = r.cuts[0], size = c.hi.map((v, i) => v - c.lo[i]).sort((a, b) => a - b);
ok(near(size[1], 8, 0.1) && near(size[2], 10, 0.1), `8 by 10 mm, as made (${JSON.stringify(size)})`);
ok(near(Math.max(...c.hi) - 3, 0, 0.1) || c.hi.some(v => near(v, 3, 0.08)), `3 mm deep (${JSON.stringify(c)})`);
ok(r.faces <= r.made[0], `the part has no more faces than it was made with (${r.faces} against ${r.made[0]})`);
ok(near(r.volume, r.made[1], 0.003 * r.made[1]), `and its volume (${Math.round(r.volume)} against ${Math.round(r.made[1])})`);
ok(r.cyl.length >= 2, `the hole and its counterbore are there (${JSON.stringify(r.cyl)})`);
ok(r.again[0] === r.faces && near(r.again[1], r.volume, 1e-3 * r.volume), `the design script, run by itself, builds the same part (${JSON.stringify(r.again)})`);
// 2.132: the feature list holds the cut too (a rectangle drawn at the pocket's lower end and cut through it)
ok(r.features && r.features.check && r.features.check.same, `the feature list builds the same part (${JSON.stringify(r.features && r.features.check)}; ${r.notes.join(' | ')})`);
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true }); else console.log(dir);
console.log(`t131_side_profile_unit: ${n} passed`);
