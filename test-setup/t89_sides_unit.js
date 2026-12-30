// 2.89: a part with faces in more than one direction, built as what its three sides agree on (oak_levels.build_sides):
// along each axis a solid of flat levels and upright walls that holds the whole part, and their common volume.
// Always: the rule in bestpart.js. With CQ_PY=<python that has CadQuery> also the build itself on a made-up corner
// bracket (a plate with two uprights, a hole through each of the three), its design script and a changed size.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
ok(BP.sidesKept({ w05: 91 }) && !BP.sidesKept({ w05: 80 }) && !BP.sidesKept(null), 'kept as the clean version only when it is a fair copy');

const PY = process.env.CQ_PY;
if (!PY) { console.log(`t89_sides_unit: ${n} passed (CadQuery part skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't89-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const py = code => execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})\n${code}`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim();
// plate 60 x 50 x 8; an upright 8 thick along the x = -30 side, 34 high; another along the y = 25 side, 26 high;
// holes: d 10 down through the plate, d 9 through the first upright (along x), d 8 through the second (along y)
const info = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(60, 50, 8, centered=(True, True, False))
b = b.union(cq.Workplane('XY').box(8, 50, 34, centered=(False, True, False)).translate((-30, 0, 0)))
b = b.union(cq.Workplane('XY').box(60, 8, 26, centered=(True, False, False)).translate((0, 17, 0)))
b = b.cut(cq.Workplane('XY').center(8, -8).circle(5).extrude(40))
b = b.cut(cq.Workplane('YZ').center(-8, 20).circle(4.5).extrude(80, both=True).intersect(cq.Workplane('XY').box(12, 50, 40, centered=(False, True, False)).translate((-32, 0, 0))))
b = b.cut(cq.Workplane('XZ').center(8, 17).circle(4).extrude(80, both=True).intersect(cq.Workplane('XY').box(60, 12, 40, centered=(True, False, False)).translate((0, 15, 0))))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.3), math.sin(0.3)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [10, 20, -5])[F]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('corner.stl', T)
info = L.build_sides('corner.stl', 'corner-sides.step', 'corner-sides.stl', design='corner-sides.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
print(json.dumps(info))`));
ok(!info.err && info.valid && info.sides === 3, 'built from three sides as one valid solid: ' + JSON.stringify(info).slice(0, 300));
ok(Math.abs(info.volume - info.true_volume) < 0.01 * info.true_volume, `volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(Object.keys(info.kinds).every(k => k === 'PLANE' || k === 'CYLINDER') && info.kinds.CYLINDER >= 3, 'flat faces and cylinders only: ' + JSON.stringify(info.kinds));
ok(info.faces <= 30, `${info.faces} faces (designed with ${info.true_faces}; a pieces build of this part has hundreds)`);
const near = d => info.round_holes.some(x => Math.abs(x - d) < 0.2);
ok(near(10) && near(9) && near(8), 'the hole of each direction, at its size: ' + JSON.stringify(info.round_holes));
ok(info.names.some(s => /^x_top_\d/.test(s)) && info.names.some(s => /^z_(hole|circle)_\d_d$/.test(s)), 'named sizes per side: ' + info.names.slice(0, 8).join(', '));
// 2.134: the sides build as a CAD program's own features: each side a body of its own, the part what all of them hold
{ const ft = info.features, cm = ft && JSON.parse(fs.readFileSync(path.join(dir, ft.file), 'utf8')).commands;
  ok(ft && ft.check && ft.check.same && ft.check.faces === info.faces && Math.abs(ft.check.volume - info.volume) < 0.002 * info.volume, `the feature list builds the same part (${JSON.stringify(ft && ft.check)})`);
  ok(cm.filter(c => c.command === 'solid.combine' && c.params.operation === 'intersect').length === 2 && ['SideX', 'SideY', 'SideZ'].every(b => cm.some(c => c.params.body_name === b)), 'three side bodies, met two at a time');
  ok(cm.some(c => c.command === 'parameters.add' && /^[xyz]_[xy]_\d+$/.test(c.params.name) && /[xyz]_(top|bottom)_\d/.test(c.params.expression)), 'a wall drawn on one side that is a level of another stands at that level by name'); }
// the design script runs alone and gives the same part; a changed size gives another valid one
const file = path.join(dir, 'corner-sides.py'), src = fs.readFileSync(file, 'utf8');
fs.unlinkSync(path.join(dir, 'corner-sides.step'));
const again = execFileSync(PY, [file], { cwd: dir }).toString();
const vol = s => +(/volume (\d+)/.exec(s) || [])[1];
ok(/valid True/.test(again) && Math.abs(vol(again) - info.volume) < 0.002 * info.volume, 'the script rebuilds the part: ' + again.trim());
const hole = info.names.find(s => /_(hole|circle)_\d_d$/.test(s));
const m = new RegExp(`^${hole} = ([\\d.]+)$`, 'm').exec(src);
fs.writeFileSync(path.join(dir, 'corner2.py'), src.replace(m[0], `${hole} = ${(+m[1] + 4).toFixed(3)}`));
const changed = execFileSync(PY, [path.join(dir, 'corner2.py')], { cwd: dir }).toString();
ok(/valid True/.test(changed) && vol(changed) < vol(again) - 100, `a hole made 4 mm wider takes material away: ${changed.trim()}`);
// 2.96: a level changed in one side moves the part in the other sides too: the 34 mm upright made 5 mm taller is
// 8 x 50 x 5 = 2,000 mm3 more (before, the other two sides still ended it at 34), and 5 mm lower as much less
const tops = [...src.matchAll(/^(z_(?:top|level)_\d+) = ([\d.]+)$/gm)].sort((a, b) => +b[2] - +a[2]);
const lift = d => { const f2 = path.join(dir, `corner-z${d}.py`); fs.writeFileSync(f2, src.replace(tops[0][0], `${tops[0][1]} = ${(+tops[0][2] + d).toFixed(3)}`)); return execFileSync(PY, [f2], { cwd: dir }).toString(); };
const up = lift(5), down = lift(-5);
ok(/valid True/.test(up) && Math.abs(vol(up) - vol(again) - 2000) < 120, `the upright 5 mm taller adds 2,000 mm3: ${again.trim()} -> ${up.trim()}`);
ok(/valid True/.test(down) && Math.abs(vol(again) - vol(down) - 2000) < 120, `and 5 mm lower takes them away: ${down.trim()}`);
ok(/_at\(/.test(src) && !/^ +'areas':/m.test(src), 'outline points are written between the levels of the other sides');
console.log(`t89_sides_unit: ${n} passed`);
