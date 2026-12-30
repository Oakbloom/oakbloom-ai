// 2.86: a skin with the round holes its two maps cannot see, a plane where a map is flat, a smaller STEP and a design
// script with named hole sizes; and rounds taken from a helper block where the kernel refuses them in the part.
// Always: the picker's rule in bestpart.js. With CQ_PY=<python that has CadQuery> also oak_skin.py and oak_cq_design.py
// themselves, on a made-up block (a "scan" meshed from CadQuery, turned in space).
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const sc = (w05, b05 = w05) => ({ w01: 50, w03: 80, b03: 80, w05, b05 });
// round holes found in the unseen rest count as seen: a block with cross holes is worth a skin when the slices fit badly
ok(BP.wantsSkin({ share: [0.5, 0.6, 0.77], axis: 2, with_holes: 0.97, first: 'skin' }, sc(70)) === true, 'picker says skin');
ok(BP.wantsSkin({ share: [0.5, 0.6, 0.77], axis: 2, with_holes: 0.97, first: 'slices' }, sc(70)) === true, 'holes count as seen');
ok(BP.wantsSkin({ share: [0.5, 0.6, 0.77], axis: 2, with_holes: 0.79, first: 'slices' }, sc(70)) === false, 'much unseen that is no hole: no skin');
ok(BP.wantsSkin({ share: [0.5, 0.6, 0.9], axis: 2, first: 'slices' }, sc(70)) === true, 'an answer without with_holes (2.84) still works');

const PY = process.env.CQ_PY;
if (!PY) { console.log(`t86_skin_unit: ${n} passed (CadQuery part skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't86-')), CAD = path.join(__dirname, '..', 'app', 'core', 'cad'), SCAN = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const py = code => execFileSync(PY, ['-c', `import sys, json; sys.path[:0] = ${JSON.stringify([CAD, SCAN])}\n${code}`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim();

// a 60 x 40 x 30 block: a blind hole from the side (d 10, 26 deep), one drilled at 35 degrees from the top (d 6), a cross
// hole right through (d 5) and a hole from the top (d 8, seen by the maps as it is)
const info = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S
b = cq.Workplane('XY').box(60, 40, 30, centered=(True, True, False)).edges('|Z').fillet(6)
b = b.cut(cq.Workplane('XY').workplane(offset=30).center(-12, 0).circle(4).extrude(-20))
b = b.cut(cq.Workplane(obj=cq.Solid.makeCylinder(5, 26, cq.Vector(30, 0, 14), cq.Vector(-1, 0, 0))))
a = math.radians(35)
b = b.cut(cq.Workplane(obj=cq.Solid.makeCylinder(3, 30, cq.Vector(14 + 15 * math.sin(a), -8, 18 + 15 * math.cos(a)), cq.Vector(-math.sin(a), 0, -math.cos(a)))))
b = b.cut(cq.Workplane('XZ').center(-12, 8).circle(2.5).extrude(60, both=True))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
c, s = math.cos(0.4), math.sin(0.4)
T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [30, -20, 100])[F]
# long thin triangles cut up, as a scanner's mesh has none
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('block.stl', T)
pick = S.pick('block.stl')
info = S.build('block.stl', 'block-skin.step', 'block-skin.stl', design='block-skin.py')
info['pick'] = pick; info['true_volume'] = b.val().Volume()
import os; info['step_bytes'] = os.path.getsize('block-skin.step'); info['long_numbers'] = sum(1 for l in open('block-skin.step') if 'CARTESIAN_POINT' in l and len(l) > 75)
print(json.dumps(info))`));
const sh = info.side_holes.map(h => h.d).sort((a, b) => a - b);
ok(info.valid && info.bodies_found === 1, 'one valid solid');
ok(sh.length === 3 && Math.abs(sh[0] - 5) < 0.1 && Math.abs(sh[1] - 6) < 0.1 && Math.abs(sh[2] - 10) < 0.1, 'three holes from the side, sizes as measured: ' + JSON.stringify(info.side_holes));
const blind = info.side_holes.find(h => !h.through && Math.abs(h.d - 10) < 0.1);
ok(blind && Math.abs(blind.depth - 26) < 1.5 && info.side_holes.filter(h => h.through).length === 1, 'the blind one keeps its depth: ' + JSON.stringify(blind));
// 2.109.1: the slanted one ends 5.7 mm above the bottom on a flat floor: it stops there (it was cut through the bottom)
const slant = info.side_holes.find(h => Math.abs(h.d - 6) < 0.1);
ok(slant && !slant.through && slant.depth > 28 && slant.depth < 34, 'the slanted one stops on its floor: ' + JSON.stringify(slant));
ok(Math.abs(info.volume - info.true_volume) / info.true_volume < 0.02, `volume ${info.volume} within 2 % of the true ${info.true_volume.toFixed(0)}`);
ok(info.pick.first === 'skin' && info.pick.side_holes === 3 && info.pick.share[info.pick.axis] < 0.93 && info.pick.with_holes > 0.93, 'the picker counts the holes as seen: ' + JSON.stringify(info.pick));
ok(info.planes.includes('bot'), 'a flat bottom is a real plane: ' + JSON.stringify(info.planes));
ok(info.long_numbers === 0, 'STEP points written with 6 decimals, one per line');
ok(info.names.includes('side_hole_1_d') && info.names.some(x => /side_hole_\d_depth/.test(x)) && fs.existsSync(path.join(dir, 'block-skin.npz')), 'design saved with named sizes: ' + info.names.join(', '));
// the STL has the holes too (the compare with the scan reads the STL)
const stl = fs.statSync(path.join(dir, 'block-skin.stl')).size;
ok(stl > 1e5, 'STL written');
// the design script alone builds the same solid, and a changed size changes it
const src = fs.readFileSync(path.join(dir, 'block-skin.py'), 'utf8');
ok(/^side_hole_1_d = [\d.]+$/m.test(src) && /^top_offset = 0\.0$/m.test(src), 'sizes at the top of the script');
const run1 = execFileSync(PY, ['block-skin.py'], { cwd: dir }).toString();
const v1 = +/volume (\d+)/.exec(run1)[1];
ok(Math.abs(v1 - info.volume) < 0.002 * info.volume, `script rebuilds the same volume (${v1} vs ${info.volume})`);
const d1 = +/^side_hole_1_d = ([\d.]+)$/m.exec(src)[1];
fs.writeFileSync(path.join(dir, 'block-skin.py'), src.replace(/^side_hole_1_d = [\d.]+$/m, `side_hole_1_d = ${d1 + 2}`).replace(/^top_offset = 0\.0$/m, 'top_offset = 1.0'));
const run2 = execFileSync(PY, ['block-skin.py'], { cwd: dir }).toString();
const v2 = +/volume (\d+)/.exec(run2)[1];
ok(/valid True/.test(run2) && v2 > v1 + 500, `a wider hole and a raised top give a valid, different solid (${v1} -> ${v2})`);

// rounds from a helper block match the kernel's own, inside and outside, on a traced (spline) edge and a straight one
const blk = py(`
import cadquery as cq, oak_cq_design as D
plate = cq.Workplane('XY').box(60, 40, 5, centered=(True, True, False))
boss = cq.Workplane('XY').workplane(offset=5).moveTo(-15, -8).spline([(-5, -11), (6, -7), (15, -9)], includeCurrent=True).lineTo(15, 8).lineTo(-15, 8).close().extrude(6)
b = plate.union(boss).val().Solids()[0]
out = []
for p, r in (([0, -9, 5], 2), ([0, 8, 5], 2), ([0, -9, 11], 1.5), ([0, -20, 5], 3)):
    e = min(b.Edges(), key=lambda x: x.distance(cq.Vertex.makeVertex(*p)))
    k, x = D._edge_try(b, 'round', r, [('Edges', e.positionAt(0.5))]), D._block_round(b, 'round', r, e)
    out.append(x is not None and x.isValid() and abs(x.Volume() - k.Volume()) < 0.02)
e = min(b.Edges(), key=lambda x: x.distance(cq.Vertex.makeVertex(0, -20, 5)))
out.append(D._block_round(b, 'round', 8, e) is None)          # taller than the plate's side: refused
# a round that an earlier step made is not asked for again
d = D.Design(); d.bodies = [b.fillet(2, [e])]
out.append(d._rounded_at(cq.Vector(0, -20, 5), 2) and not d._rounded_at(cq.Vector(0, 20, 5), 2))
print(' '.join(str(o) for o in out))`);
ok(blk === 'True True True True True True', 'helper-block rounds match the kernel; too big is refused; a rounded edge is known: ' + blk);
console.log(`t86_skin_unit: ${n} passed`);
