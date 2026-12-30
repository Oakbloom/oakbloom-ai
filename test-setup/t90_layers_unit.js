// 2.90: faces hidden behind other faces from all three sides (oak_levels.layer_recipe + sew_layers inside build_sides):
// one side is drawn as layers between ALL of its level planes, and kept when the scan lies closer to that solid.
// With CQ_PY=<python that has CadQuery>: a made-up block with a pocket that is wider below than at its mouth (no side
// view sees the wider part), a hole next to it; the design script and a changed level.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t90_layers_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't90-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const py = code => execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})\n${code}`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim();
// block 60 x 50 x 30; a pocket 20 x 20 from the top down to z = 6 that is 40 x 30 wide between z = 6 and z = 20; a d 10
// hole through the block beside it
const info = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(60, 50, 30, centered=(True, True, False))
b = b.cut(cq.Workplane('XY').box(20, 20, 30, centered=(True, True, False)).translate((-4, 0, 6)))
b = b.cut(cq.Workplane('XY').box(40, 30, 14, centered=(True, True, False)).translate((-4, 0, 6)))
b = b.cut(cq.Workplane('XY').center(23, 17).circle(5).extrude(40))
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
S.write_stl('pocket.stl', T)
logs = []
info = L.build_sides('pocket.stl', 'pocket-sides.step', 'pocket-sides.stl', design='pocket-sides.py', log=logs.append)
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces()); info['log'] = [s for s in logs if 'layers' in s or s.startswith('sides')]
print(json.dumps(info))`));
ok(!info.err && info.valid && info.sides === 3, 'one valid solid: ' + JSON.stringify(info).slice(0, 400));
ok(info.layers.length === 1 && info.layer_planes >= 3, `one side drawn as layers (${info.layers}, ${info.layer_planes} level planes): ${info.log.join(' | ')}`);
ok(Math.abs(info.volume - info.true_volume) < 0.015 * info.true_volume, `the wider part of the pocket is empty: volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(Object.keys(info.kinds).every(k => k === 'PLANE' || k === 'CYLINDER'), 'flat faces and cylinders only: ' + JSON.stringify(info.kinds));
ok(info.log.some(l => /with the layers side leading: \d+ faces/.test(l)), '2.93: the layers side leading was tried: ' + info.log.join(' | '));
ok(info.faces <= 40, `${info.faces} faces (designed with ${info.true_faces})`);
ok(info.round_holes.some(x => Math.abs(x - 10) < 0.2), 'the hole at its size: ' + JSON.stringify(info.round_holes));
const lv = new RegExp(`^${info.layers}_level_\\d+$`);
ok(info.names.filter(s => lv.test(s)).length >= 2, 'the level planes are named sizes: ' + info.names.join(', '));
const file = path.join(dir, 'pocket-sides.py'), src = fs.readFileSync(file, 'utf8');
fs.unlinkSync(path.join(dir, 'pocket-sides.step'));
const again = execFileSync(PY, [file], { cwd: dir }).toString();
const vol = s => +(/volume (\d+)/.exec(s) || [])[1];
ok(/valid True/.test(again) && Math.abs(vol(again) - info.volume) < 0.002 * info.volume, 'the script rebuilds the part: ' + again.trim());
// the pocket's floor is the second level plane from below: 2 mm higher takes 2 mm of the wide pocket away
const m = new RegExp(`^${info.layers}_level_2 = ([\\d.]+)$`, 'm').exec(src);
ok(!!m, 'a level plane to change');
fs.writeFileSync(path.join(dir, 'pocket2.py'), src.replace(m[0], `${info.layers}_level_2 = ${(+m[1] + 2).toFixed(3)}`));
const changed = execFileSync(PY, [path.join(dir, 'pocket2.py')], { cwd: dir }).toString();
ok(/valid True/.test(changed) && Math.abs(vol(changed) - vol(again)) > 500, `a level moved 2 mm changes the part: ${changed.trim()}`);
// 2.93: the same part with the layers side leading (the other sides take away only pieces thicker than 0.4 mm): the
// same solid here, where no two sides draw one face a hair apart
const led = src.replace(/^(     'layers': \[.*\],)$/m, "$1\n     'lead': 0.4,");
ok(led !== src && !/^     'lead'/m.test(src), 'the script takes a leading side');
fs.writeFileSync(path.join(dir, 'pocket3.py'), led);
const leading = execFileSync(PY, [path.join(dir, 'pocket3.py')], { cwd: dir }).toString();
ok(/valid True/.test(leading) && Math.abs(vol(leading) - vol(again)) < 0.01 * vol(again), `with the layers side leading: ${leading.trim()} (else ${again.trim()})`);
console.log(`t90_layers_unit: ${n} passed`);
