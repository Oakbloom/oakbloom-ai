// 2.137: big sloping flat faces that the WHOLE part lies under (the facets of a block, a wedge's back). Seen from a
// side such a face is no level, and where no other side shows it in outline it came out as stairs or was lost. When
// the part as built does not hold such faces it is built once more: each side draws a plain block there and the
// finished part is cut by the face's own plane; kept when the scan lies closer. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t137_hull_planes_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't137-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const py = (code, env) => execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})\n${code}`], { cwd: dir, maxBuffer: 1 << 26, env: Object.assign({}, process.env, env || {}) }).toString().trim();
const head = `
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeHalfSpace
from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
def beyond(n, p):
    n = np.array(n, float) / np.linalg.norm(n)
    f = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(*p), gp_Dir(*n))).Face()
    return cq.Shape.cast(BRepPrimAPI_MakeHalfSpace(f, gp_Pnt(*(np.array(p, float) + 10 * n))).Solid())
def scan_of(b, name):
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
    S.write_stl(name + '.stl', T)
def build(b, name, forced):
    scan_of(b, name)
    notes = []
    log = lambda s: notes.append(str(s))
    if forced:
        info = L._build_sides(name + '.stl', name + '-sides.step', name + '-sides.stl', None, log, name + '-sides.py', hull=True)
    else:
        info = L.build_sides(name + '.stl', name + '-sides.step', name + '-sides.stl', design=name + '-sides.py', log=log)
    info['true_volume'] = b.Volume(); info['true_faces'] = len(b.Faces())
    info['notes'] = [s for s in notes if 'lies under' in s or 'edge-on' in s]
    print(json.dumps(info))
`;
// a block 70 x 24 x 16 between two taller ends (so that no side shows its front in outline), its front a shallow
// ridge of two sloping faces, the two lower front corners cut off by planes tilted two ways; a hole down through it
// and one along it through an end
const block = `
b = cq.Workplane('XY').box(70, 24, 16, centered=(True, True, False))
b = b.union(cq.Workplane('XY').box(8, 24, 24, centered=(False, True, False)).translate((-35, 0, 0)))
b = b.union(cq.Workplane('XY').box(8, 24, 24, centered=(False, True, False)).translate((27, 0, 0)))
b = b.cut(cq.Workplane('XY').circle(4).extrude(40))
b = b.cut(cq.Workplane('YZ').center(3, 19).circle(3).extrude(80, both=True))
b = b.val()
b = b.cut(beyond([0, -0.97, 0.243], [0, -12, 8])).cut(beyond([0, -0.97, -0.243], [0, -12, 8]))
b = b.cut(beyond([0.912, -0.332, -0.243], [35, -12, 5])).cut(beyond([-0.912, -0.332, -0.243], [-35, -12, 5]))
build(b, NAME, FORCED)`;
// the build that cuts those faces as planes, asked for
const info = JSON.parse(py(`NAME, FORCED = 'block', True\n` + head + block));
ok(!info.err && info.valid && info.sides === 3 && info.hull === true, 'built from three sides as one valid solid: ' + JSON.stringify(info).slice(0, 300));
ok(info.notes.some(s => /2 sloping flat faces that the whole part lies under/.test(s)) && info.notes.some(s => /cut by 2 of 2 planes/.test(s)), 'the two faces of the ridge found and cut: ' + info.notes.join(' | '));
ok(info.notes.some(s => /2 walls that are a sloping face of the whole part seen edge-on/.test(s)), 'the side that sees them edge-on leaves them to the planes: ' + info.notes.join(' | '));
ok(Math.abs(info.volume - info.true_volume) < 0.005 * info.true_volume, `volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(Object.keys(info.kinds).every(k => k === 'PLANE' || k === 'CYLINDER'), 'flat faces and cylinders only: ' + JSON.stringify(info.kinds));
ok(info.faces <= info.true_faces + 4, `${info.faces} faces (designed with ${info.true_faces})`);
ok(info.near03 >= 0.98 && info.hull_near >= 0.93, `${info.near03} of the scan within 0.3 mm, ${info.hull_near} of the sloping faces' points`);
{ const ft = info.features, cm = ft && JSON.parse(fs.readFileSync(path.join(dir, ft.file), 'utf8')).commands;
  ok(ft && ft.check && ft.check.same, `the feature list builds the same part (${JSON.stringify(ft && ft.check)})`);
  ok(cm.filter(c => c.command === 'solid.extrude' && /^Slope\d$/.test(c.params.name) && c.params.operation === 'cut').length === 2, 'each sloping face a cut from a sketch on its own plane'); }
const file = path.join(dir, 'block-sides.py');
fs.unlinkSync(path.join(dir, 'block-sides.step'));
const again = execFileSync(PY, [file], { cwd: dir }).toString();
const vol = s => +(/volume (\d+)/.exec(s) || [])[1];
ok(/valid True/.test(again) && Math.abs(vol(again) - info.volume) < 0.002 * info.volume, 'the script rebuilds the part: ' + again.trim());
// the app's own way: this block is held well by the part as first built, so nothing is built twice and nothing changes
const plain = JSON.parse(py(`NAME, FORCED = 'plain', False\n` + head + block));
ok(!plain.err && plain.valid && plain.hull === false && plain.hull_planes === 2 && plain.hull_near >= 0.9 && plain.faces <= plain.true_faces + 2,
  `a part that holds its sloping faces stays as it was built: ${plain.faces} faces (designed ${plain.true_faces}), ${JSON.stringify([plain.hull, plain.hull_planes, plain.hull_near])}`);
ok(!fs.readdirSync(dir).some(f => /-planes/.test(f)), 'no files of another build left: ' + fs.readdirSync(dir).join(', '));
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true });
console.log(`t137_hull_planes_unit: ${n} passed`);
