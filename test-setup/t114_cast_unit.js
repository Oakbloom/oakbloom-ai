// 2.114.0 and 2.114.1: the cast-part build (oak_cast.py). A small made-up housing as an exact "scan": floor plate, rim wall, a
// round boss (its top sunk 0.8 mm inside a ring) with two thin ribs to the wall, and a spout with a bore lying through one wall. The build has to give
// one valid solid with as few faces as the part it was made from, find the spout as a round body lying at an angle,
// put every wall where the scan has it (a map cell knows a wall only to within a cell, so the walls are moved onto the
// scan's own wall points), and get through a side that is one single level (the flat underside).
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t114_cast_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't114-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_cast as C
box = lambda x0, y0, z0, x1, y1, z1: cq.Solid.makeBox(x1 - x0, y1 - y0, z1 - z0, cq.Vector(x0, y0, z0))
body = box(0, 0, 0, 90, 70, 3)
for w in (box(0, 0, 0, 90, 3, 18), box(0, 67, 0, 90, 70, 18), box(0, 0, 0, 3, 70, 18), box(87, 0, 0, 90, 70, 18)):
    body = body.fuse(w)
body = body.fuse(cq.Solid.makeCylinder(8, 14, cq.Vector(45, 35, 0), cq.Vector(0, 0, 1)))
body = body.cut(cq.Solid.makeCylinder(3, 2, cq.Vector(45, 35, 13.2), cq.Vector(0, 0, 1)))
body = body.fuse(box(3, 33.75, 0, 38, 36.25, 11)).fuse(box(52, 33.75, 0, 87, 36.25, 11))
body = body.fuse(cq.Solid.makeCylinder(7, 20, cq.Vector(88, 18, 9), cq.Vector(1, 0, 0)))
body = body.cut(cq.Solid.makeCylinder(4, 30, cq.Vector(80, 18, 9), cq.Vector(1, 0, 0))).clean()
v, t = body.tessellate(0.02, 0.1); V = np.array([[p.x, p.y, p.z] for p in v]); L.write_stl('house.stl', V[np.array(t)])
notes = []
r = C.build('house.stl', 'house.step', 'house-b.stl', log=notes.append, design='house-d.py')
out = {k: r.get(k) for k in ('err', 'valid', 'faces', 'volume', 'near03', 'round_bodies', 'levels', 'walls_moved', 'left_out', 'cast', 'names')}
import os, subprocess, re
out['script'] = [0, 0.0, 0, 0.0]
if os.path.exists('house-d.py'):
    src = open('house-d.py').read()
    os.makedirs('again', exist_ok=True)
    open('again/house-d.py', 'w').write(src)
    open('again/taller.py', 'w').write(re.sub(r'(?m)^(top_1 = )(.*)$', lambda m_: m_.group(1) + repr(float(m_.group(2)) + 2.0), src))
    for i_, f_ in enumerate(('house-d', 'taller')):
        subprocess.run([sys.executable, f_ + '.py'], cwd='again', capture_output=True)
        if os.path.exists('again/' + f_ + '.step'):
            b_ = cq.importers.importStep('again/' + f_ + '.step').val()
            out['script'][2 * i_], out['script'][2 * i_ + 1] = len(b_.Faces()) if b_.isValid() else -1, b_.Volume()
# 2.215: its sizes are read and changed, and a hole added, by the CAD program that the model works with
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'app', 'core', 'cad'))})
import oak_cq as Q
Q.ALLOWED.append(os.path.abspath('again'))
def step(i_, **p_):
    try: return Q.call_tool('call_command', {'id': i_, 'params': p_})
    except Exception as e_: return {'error': str(e_)}
high = lambda: (lambda b_: round(b_.zmax - b_.zmin, 2))(cq.importers.importStep('again/house-d.step').val().BoundingBox())
out['cq'] = {'open': step('design.use', design=os.path.abspath('again/house-d.py')), 'list': step('parameters.list'), 'was': high()}
top = max((x_ for x_ in out['cq']['list'].get('parameters', []) if x_['name'].startswith('top_')), key=lambda x_: x_['value'], default={'name': 'none', 'value': 0})
out['cq'].update(change=step('parameters.change', changes={top['name']: top['value'] + 4}), high=high())
out['cq']['hole'] = step('solid.hole', position=[20, 15, 3], diameter=5)
out.update(made_faces=len(body.Faces()), made_volume=body.Volume(), notes=notes)
if not r.get('err'):
    b = cq.importers.importStep('house.step').val()
    out.update(solids=len(b.Solids()), kinds=sorted(set(f.geomType() for f in b.Faces())),
               cyl=sorted(round(float(f._geomAdaptor().Cylinder().Radius()), 1) for f in b.Faces() if f.geomType() == 'CYLINDER'))
print(json.dumps(out))`], { cwd: dir, maxBuffer: 1 << 26, env: Object.assign({}, process.env, { OAK_OFF: '', OAK_CAST_AREA: '40' }) }).toString().trim().split('\n').pop());
ok(!r.err, `the housing builds as a cast part: ${r.err}`);
ok(r.cast === 1 && r.valid === true && r.solids === 1, 'one valid solid');
ok(r.faces <= r.made_faces + 2, `no more faces than the part it was made from (${r.faces} against ${r.made_faces})`);
ok(r.kinds.join() === 'CYLINDER,PLANE', `flat faces and cylinders only: ${r.kinds}`);
ok(r.round_bodies === 1, 'the spout through the wall is found as a round body lying at an angle');
ok(r.cyl.includes(8) && r.cyl.includes(7) && r.cyl.includes(4), `boss r 8, spout r 7 and its bore r 4 as measured: ${r.cyl}`);
ok(r.cyl.some(x => Math.abs(x - 3) < 0.11), `the boss's top, sunk 0.8 mm inside r 3, is a flat round place at its own height (2.114.1): ${r.cyl}`);
ok(r.levels[1] === 1, `the flat underside is one single level: ${r.levels}`);
ok(r.walls_moved === true, 'the walls moved onto the scan\'s wall points are kept (they add no faces here)');
ok(r.near03 >= 0.97, `the scan lies within 0.3 mm of the build nearly everywhere: ${r.near03}`);
ok(Math.abs(r.volume / r.made_volume - 1) < 0.01, `volume within 1 % of the part (${r.volume} against ${r.made_volume})`);
ok(r.left_out.some(s => /upright/.test(s)) && r.left_out.some(s => /sharp/.test(s)), 'what is left out is listed');
ok(r.script[0] === r.faces && Math.abs(r.script[1] / r.volume - 1) < 1e-4, `the design script makes the same part step by step (2.122): ${r.script[0]} faces against ${r.faces}, volume ${r.script[1]} against ${r.volume}`);
ok((r.names || []).some(x => /^top_/.test(x)) && (r.names || []).some(x => /^round_body_1_d$/.test(x)), `level heights and round sizes are named values: ${r.names}`);
ok(r.cq.list.parameters && r.cq.list.parameters.some(x => /^top_/.test(x.name)), 'the CAD program lists its sizes (2.215): ' + JSON.stringify(r.cq.list).slice(0, 300));
ok(r.cq.change.changed && Math.abs(r.cq.high - r.cq.was - 4) < 0.05, 'and makes the part 4 mm higher: ' + JSON.stringify([r.cq.change, r.cq.was, r.cq.high]));
ok(!r.cq.hole.error && /step 1/.test(r.cq.hole.added), 'and adds a hole to it: ' + JSON.stringify(r.cq.hole));
ok(r.script[2] > 0 && r.script[3] !== r.script[1], `with one level height changed the script still gives a sound part (${r.script[2]} faces, volume ${r.script[3]})`);
console.log(`t114_cast_unit: ${n} passed`);
