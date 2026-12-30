// 2.128.0: holes with a seat. A made-up exact "scan": a plate with a counterbored hole, a countersunk hole, a blind hole
// with a countersunk mouth and a plain hole. A seat is a ring a few tenths to a few mm wide, less than the height map's
// cells show well; as levels it came out as a pocket of the wrong size, with or without its hole.
//  - each hole with a seat is ONE feature: the hole's size, the seat's size and depth, as made
//  - the plain hole stays a plain circle
//  - the part has the faces and the volume it was made with; the design script names the sizes and builds the part again
//  - the feature list has them as hole features with a counterbore or countersink, and builds the same part
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t128_seat_holes_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't128s-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
body = cq.Workplane('XY').box(64, 40, 8, centered=False)
body = body.faces('>Z').workplane(origin=(14, 22, 8)).cboreHole(5, 9, 3)
body = body.faces('>Z').workplane(origin=(32, 22, 8)).cskHole(4, 8, 90)
body = body.faces('>Z').workplane(origin=(50, 22, 8)).cskHole(6, 8, 90, depth=5)
body = body.faces('>Z').workplane(origin=(50, 8, 8)).circle(2.5).cutThruAll().val()
v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
L.write_stl('scan.stl', V[np.array(t)])
notes = []
info = L.build('scan.stl', 'part.step', 'part.stl', None, notes.append, 'part.py')
g = {}
src = open('part.py', encoding='utf-8').read()
exec(src[:src.index("# ---- Oakbloom's own code")], g)
b = cq.importers.importStep('part.step').val()
out = {'made': [len(body.Faces()), body.Volume()], 'faces': len(b.Faces()), 'volume': b.Volume(), 'features': info.get('features'),
       'bores': [[round(2 * q['r'], 3), q['through'], [[s['kind'], s['end'], round(2 * s['r'], 3), round(s['depth'], 3)] for s in q['seats']], q['depth']] for q in g.get('BORES', [])],
       'sizes': sorted(k for k in g if k.startswith('seat_hole_')), 'circles': [round(2 * p[2], 3) for c in g['CHAINS'] for p in c['pieces'] if p[0] == 'circle'], 'notes': notes[-8:]}
os.rename('part.step', 'first.step')
subprocess.run([sys.executable, 'part.py'], check=True, capture_output=True, env=dict(os.environ, PYTHONPATH=${JSON.stringify(CAD)}))
b2 = cq.importers.importStep('part.step').val()
out['again'] = [len(b2.Faces()), b2.Volume()]
if info.get('features'):
    out['cmds'] = [[c['params'].get('type'), c['params'].get('diameter'), c['params'].get('cb_diameter'), c['params'].get('cs_diameter'), c['params'].get('cs_angle'), c['params'].get('depth')] for c in json.load(open(info['features']['file']))['commands'] if c['command'] == 'solid.hole']
print(json.dumps(out))`], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').pop());
const near = (a, b, t) => Math.abs(a - b) <= t;
ok(r.bores.length === 3, `three holes with a seat are found (${JSON.stringify(r.bores)}; ${r.notes.join(' | ')})`);
const cb = r.bores.find(b => b[2].some(s => s[0] === 'cb')), cs = r.bores.find(b => b[1] && b[2].some(s => s[0] === 'cs')), bl = r.bores.find(b => !b[1]);
ok(cb && near(cb[0], 5, 0.08) && cb[1] && cb[2].length === 1 && cb[2][0][1] === 1 && near(cb[2][0][2], 9, 0.1) && near(cb[2][0][3], 3, 0.08), `the counterbored hole: d 5 through, counterbore d 9, 3 deep, on top (${JSON.stringify(cb)})`);
ok(cs && near(cs[0], 4, 0.08) && cs[2].length === 1 && near(cs[2][0][2], 8, 0.12) && near(cs[2][0][3], 2, 0.1), `the countersunk hole: d 4 through, countersink d 8, 2 deep (${JSON.stringify(cs)})`);
ok(bl && near(bl[0], 6, 0.08) && near(bl[3], 5, 0.1) && near(bl[2][0][2], 8, 0.12) && near(bl[2][0][3], 1, 0.1), `the blind hole: d 6, 5 deep, countersink d 8, 1 deep (${JSON.stringify(bl)})`);
ok(r.circles.length === 1 && near(r.circles[0], 5, 0.08), `the plain hole stays a plain circle (${JSON.stringify(r.circles)})`);
ok(r.faces === r.made[0], `the part has the faces it was made with (${r.faces} against ${r.made[0]})`);
ok(near(r.volume, r.made[1], 0.004 * r.made[1]), `and its volume (${Math.round(r.volume)} against ${Math.round(r.made[1])})`);
ok(r.sizes.some(s => /counterbore_d$/.test(s)) && r.sizes.some(s => /countersink_depth$/.test(s)), `the design script names the sizes (${r.sizes.join(', ')})`);
ok(r.again[0] === r.faces && near(r.again[1], r.volume, 1e-3 * r.volume), `and run by itself it builds the same part (${JSON.stringify(r.again)})`);
ok(r.features && r.features.check.same, `the feature list builds the same part (${JSON.stringify(r.features && r.features.check)})`);
ok(r.cmds && r.cmds.some(c => c[0] === 'counterbore' && /counterbore_d$/.test(c[2])) && r.cmds.filter(c => c[0] === 'countersink' && near(c[4], 90, 0.01)).length === 2, `with a counterbore and two countersinks of 90 degrees as hole features (${JSON.stringify(r.cmds)})`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t128_seat_holes_unit: ${n} passed`);
