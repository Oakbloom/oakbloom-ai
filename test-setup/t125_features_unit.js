// 2.125.0: a scan build also comes as a CAD program's own features (oak_features.py): sketches drawn from named sizes,
// extrudes, pockets, fillets and hole features in SolidCraft's command shapes, written from the levels build's design
// script and checked against the STEP by building the list again with CadQuery. A made-up exact "scan": a plate with
// rounded corners, a raised step, a pocket in it and a hole through.
//  - the list is written next to the STEP and makes the same part (same faces, same volume)
//  - every outline point is a named wall position (the sketch follows a changed size), walls that line up share one name
//  - rounded corners are fillet features after the shapes, the hole is a hole feature, the pocket a cut of its own
//  - a changed size in the list changes the part
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t125_features_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't125-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
plate = cq.Workplane('XY').box(90, 60, 12, centered=False).edges('|Z').fillet(6).val()
step_ = cq.Solid.makeBox(34, 48, 10, cq.Vector(50, 6, 12))
body = plate.fuse(step_).clean()
body = body.cut(cq.Solid.makeBox(20, 30, 6, cq.Vector(60, 15, 16)))
body = body.cut(cq.Solid.makeCylinder(5, 40, cq.Vector(22, 30, -5), cq.Vector(0, 0, 1)))
v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
L.write_stl('scan.stl', V[np.array(t)])
notes = []
info = L.build('scan.stl', 'part.step', 'part.stl', None, notes.append, 'part.py')
out = {'made': [len(body.Faces()), body.Volume()], 'faces': info.get('faces'), 'features': info.get('features'), 'notes': notes[-6:]}
if info.get('features'):
    cmds = json.load(open(info['features']['file']))['commands']
    out['cmds'] = cmds
    for c in cmds:
        if c['command'] == 'parameters.add' and c['params']['name'] == 'top_1':
            out['top_1'] = c['params']['expression']
    hi = [dict(c, params=dict(c['params'], expression='30 mm')) if c['command'] == 'parameters.add' and c['params']['name'] == 'top_1' else c for c in cmds]
    b0, b1 = F.replay(cmds), F.replay(hi)
    out['vol'] = [b0.Volume(), b1.Volume()]
print(json.dumps(out))`], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').pop());
const f = r.features;
ok(f && f.check && f.check.same && f.check.valid, `the feature list is written and makes the part (${JSON.stringify(f && f.check)}; ${r.notes.join(' | ')})`);
ok(fs.existsSync(path.join(dir, 'part-features.json')), 'next to the design script, as <name>-features.json');
ok(f.check.faces === f.check.step_faces && f.check.faces === r.made[0], `as many faces as the STEP and as the part was made with (${f.check.faces}, ${f.check.step_faces}, ${r.made[0]})`);
ok(Math.abs(f.check.volume - r.made[1]) < 0.005 * r.made[1], `the made part's volume (${f.check.volume} against ${Math.round(r.made[1])})`);
const of = c => r.cmds.filter(x => x.command === c), names = of('parameters.add').map(c => c.params.name);
const pts = of('sketch.line').flatMap(c => c.params.points).flat();
ok(pts.length >= 12 && pts.every(p => typeof p === 'string' && names.includes(p)), `every outline point is a named wall position (${pts.join(' ')})`);
ok(names.filter(x => /^x_/.test(x)).length === 6 && names.filter(x => /^y_/.test(x)).length === 6, `one name per wall position, six each way (${names.join(' ')})`);
const fil = of('solid.fillet');
ok(fil.length === 1 && fil[0].params.edges.length === 4 && typeof fil[0].params.radius === 'string', `the four rounded corners are one fillet feature with a named radius (${JSON.stringify(fil).slice(0, 200)})`);
const cornerR = of('parameters.add').find(c => c.params.name === fil[0].params.radius);
ok(cornerR && Math.abs(parseFloat(cornerR.params.expression) - 6) < 0.15, `of the radius the part was made with (${cornerR && cornerR.params.expression})`);
const hole = of('solid.hole');
ok(hole.length === 1 && names.includes(hole[0].params.diameter) && hole[0].params.position.slice(0, 2).every(p => names.includes(p)), `the hole is a hole feature with a named size on a named centre (${JSON.stringify(hole)})`);
const ex = of('solid.extrude');
ok(ex.some(c => c.params.operation === 'cut' && /^Pocket/.test(c.params.name)) && ex.every(c => typeof c.params.distance === 'string'), `the pocket is a cut of its own, and every height is an expression of named sizes (${ex.map(c => c.params.name + ':' + c.params.distance).join(', ')})`);
const order = r.cmds.filter(c => /^solid\./.test(c.command)).map(c => c.command.slice(6));
ok(order.lastIndexOf('extrude') < order.indexOf('fillet') && order.indexOf('fillet') < order.indexOf('hole'), `shapes first, fillets after them, holes last (${order.join(' ')})`);
ok(r.vol[1] > r.vol[0] + 0.5 * 34 * 48 * 8, `a changed size changes the part (top_1 ${r.top_1} to 30 mm: ${Math.round(r.vol[0])} to ${Math.round(r.vol[1])})`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t125_features_unit: ${n} passed`);
