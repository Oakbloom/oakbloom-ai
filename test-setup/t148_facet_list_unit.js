// 2.148: the feature list of a build with faces of facets (sloping flat faces that meet in straight creases, 2.141).
// Its regions stand as ONE block drawn a millimetre past every facet, and each facet is then cut to its plane over
// the ground it covers: a construction plane, the outline, a cut up to the plane. Before, such a build got no list
// (its facets were drawn as plain levels and the list was dropped as another part). Also: a leaning wall (draft
// feature) that SolidCraft refuses is left out by itself, as rounded edges are. The SolidCraft program here is a
// stand-in. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t148_facet_list_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't148-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
fs.writeFileSync(path.join(dir, 'fake.py'), `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
cmds = json.load(open(sys.argv[2])); out = sys.argv[sys.argv.index('--out') + 1]
bad = [i for i, c in enumerate(cmds) if c['params'].get('name') in os.environ.get('FAKE', '').split(',')]
if bad:
    sys.stderr.write(f"error: step {bad[0] + 1} ({cmds[bad[0]]['command']}): the offset is refused"); sys.exit(1)
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), out)
`);
const exe = path.join(dir, 'solidcraft-cli');
fs.writeFileSync(exe, `#!/bin/sh\nexec ${JSON.stringify(PY)} ${JSON.stringify(path.join(dir, 'fake.py'))} "$@"\n`); fs.chmodSync(exe, 0o755);
const code = `
import sys, json, math, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeHalfSpace
from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
def beyond(n, p):
    n = np.array(n, float) / np.linalg.norm(n)
    f = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(*p), gp_Dir(*n))).Face()
    return cq.Shape.cast(BRepPrimAPI_MakeHalfSpace(f, gp_Pnt(*(np.array(p, float) + 10 * n))).Solid())
# a block whose top is a ridge along y crossed by a valley along x, z = min(10 - 0.3 |x|, 7 + 0.4 |y|), a flat ear
# beside it and a hole through one of the sloping faces
b = cq.Workplane('XY').box(40, 30, 16, centered=(True, True, False)).val()
for sx in (1, -1):
    b = b.cut(beyond((0.3 * sx, 0, 1), (0, 0, 10)))
wedge = cq.Workplane('YZ').polyline([(-15.01, 7 + 0.4 * 15.01), (0, 7), (15.01, 7 + 0.4 * 15.01), (15.01, 30), (-15.01, 30)]).close().extrude(25, both=True).val()
b = b.cut(wedge).fuse(cq.Solid.makeBox(12, 30, 3, cq.Vector(19, -15, 0))).clean()
b = b.cut(cq.Solid.makeCylinder(2.5, 30, cq.Vector(10, 6, -5)))
v, f = b.tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.3), math.sin(0.3)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [10, 20, -5])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('facets.stl', T)
import oak_features as F, os
info = L.build_levels('facets.stl', 'f.step', 'f.stl', None, lambda s: None, 'f.py')
out = {'err': info.get('err'), 'true_volume': b.Volume(), 'true_faces': len(b.Faces())}
if not info.get('err'):
    r = F.write('f.py', 'f-features.json', 'f.step') or {}
    cmds = json.load(open('f-features.json')) if r.get('file') else []
    cmds = cmds['commands'] if isinstance(cmds, dict) else cmds
    out.update(check=r.get('check'), left=r.get('left_out'), features=r.get('features'),
               cuts=[c['params'] for c in cmds if c['command'] == 'solid.extrude' and c['params'].get('name', '').startswith('Facet')],
               planes=[c['params']['name'] for c in cmds if c['command'] == 'construct.plane.three_points'],
               sizes=[c['params'] for c in cmds if c['command'] == 'parameters.add' and c['params']['name'].startswith('facets_')],
               sketches=[c['params'] for c in cmds if c['command'] == 'sketch.create' and c['params']['name'].startswith('Facet')])
    if cmds:
        w = F.replay(cmds)
        out.update(kinds=sorted({q.geomType() for q in w.Faces()}), small=sum(1 for q in w.Faces() if q.Area() < 1.0), faces=len(w.Faces()), volume=w.Volume())
    os.environ['OAK_OFF'] = ''
# a leaning wall that the program refuses
cmds = [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': 'Level1Sketch', 'offset': '0'}},
        {'command': 'sketch.line', 'params': {'points': [[0, 0], [40, 0], [40, 30], [0, 30], [0, 0]]}}, {'command': 'sketch.finish', 'params': {}},
        {'command': 'solid.extrude', 'params': {'distance': 10, 'operation': 'new', 'name': 'Level1'}},
        {'command': 'solid.draft', 'params': {'faces': [[0, 15, 5]], 'angle': '3 deg', 'neutral': {'origin': [0, 0, 0], 'normal': [0, 0, 1]}, 'pull': [0, 0, 1], 'name': 'Draft1'}},
        {'command': 'solid.fillet', 'params': {'edges': [[20, 30, 10]], 'radius': 0.5, 'name': 'Round1'}}]
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), 'ref.step')
logs = []
inf = {'left_out': [], 'features': 3, 'check': F.check(cmds, 'ref.step')}
kept = F.by_solidcraft(cmds, inf, 'ref.step', ${JSON.stringify(exe)}, logs.append)
out['draft'] = {'names': [c['params'].get('name') for c in kept if c['command'].startswith('solid.')], 'same': inf['check'].get('same'), 'solidcraft': inf.get('solidcraft'), 'left': inf['left_out'], 'logs': logs}
# another kind of face that is no level: still not written
g = {'REGIONS': [[0, 0]], 'CHAINS': [{'pair': (-1, 0), 'pieces': [('line', [0, 0], [10, 0]), ('line', [10, 0], [10, 10]), ('line', [10, 10], [0, 10]), ('line', [0, 10], [0, 0])]}], 'TOP': [5.0], 'BOTTOM': [0.0],
     'EXTRA': {'hosted': [], 'tsurf': [{'kind': 'sphere', 'c': [0, 0, 0], 'r': 5}], 'bsurf': [None], 'zmed': [], 'areas': [], 'fstrips': []}}
out['other'] = F._facets(g)
g['EXTRA']['tsurf'] = [{'kind': 'plane', 'a': 0.1, 'b': 0.0, 'c': 4.0}]
out['plain_plane'] = F._facets(g)
print(json.dumps(out, default=str))
`;
const run = env => JSON.parse(execFileSync(PY, ['-c', code], { cwd: dir, maxBuffer: 1 << 26, env: Object.assign({}, process.env, env || {}) }).toString().trim().split('\n').pop());
const r = run({ FAKE: 'Draft1' });
ok(!r.err && r.check && r.check.same === true && r.check.valid === true, 'the faceted block gets a feature list that gives the same part: ' + JSON.stringify(r.err || r.check));
ok(r.planes.length === 4 && r.cuts.length === 4, `each of its four facets is one construction plane and one cut: ${r.planes.length} planes, ${r.cuts.length} cuts`);
ok(r.cuts.every(c => c.operation === 'cut' && c.to && /^Facet\dPlane$/.test(c.to.plane) && c.direction === 'negative'), 'cut from above, up to its plane: ' + JSON.stringify(r.cuts[0]));
ok(r.sizes.length === 1 && r.sizes[0].name === 'facets_top' && r.sketches.every(s => s.offset === 'facets_top'), 'drawn on the top of the block they are cut from, a named height: ' + JSON.stringify(r.sizes));
ok(parseFloat(r.sizes[0].expression) >= 11 && parseFloat(r.sizes[0].expression) <= 12 && Number.isInteger(parseFloat(r.sizes[0].expression)), 'the block stands a millimetre past the highest facet (ridge at 10), a whole number: ' + r.sizes[0].expression);
ok(!(r.left || []).some(s => /sloping/.test(s)), 'nothing sloping is left out: ' + JSON.stringify(r.left));
ok(r.kinds.join() === 'CYLINDER,PLANE' && r.small === 0 && r.faces <= r.true_faces + 2, `replayed: flat faces and the hole, no slivers, ${r.faces} faces (the part has ${r.true_faces})`);
ok(Math.abs(r.volume - r.true_volume) < 0.01 * r.true_volume, `and the volume as designed within 1 %: ${r.volume.toFixed(1)} (${r.true_volume.toFixed(1)})`);
const d = r.draft;
ok(d.same && d.solidcraft === 'builds' && d.names.join() === 'Level1,Round1', 'a leaning wall the program refuses is left out by itself: ' + d.names);
ok(d.left.length === 1 && /1 leaning wall feature that SolidCraft does not build/.test(d.left[0]), 'and the list says so: ' + JSON.stringify(d.left));
ok(d.logs.some(l => /without 1 leaning wall feature \(as written/.test(l)), 'the log gives the reason: ' + d.logs.join(' | ').slice(0, 200));
ok(r.other === null && r.plain_plane === null, 'a curved face, or a sloping plane that is no facet, is not written this way');
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t148_facet_list_unit: ${n} passed`);
