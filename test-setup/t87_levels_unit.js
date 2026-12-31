// 2.87: a part built from real faces (oak_levels.py): flat levels, upright walls drawn as lines and arcs, round holes,
// holes from the side and rounds, with named sizes in a design script; and the rules that choose between it, the
// pieces and the skin.
// Always: the rules in bestpart.js. With CQ_PY=<python that has CadQuery> also oak_levels.py itself, on a made-up
// stepped block (a "scan" meshed from CadQuery, turned in space) and on a dome, which it must turn down.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const sc = (w05, b05 = w05) => ({ w01: 50, w03: 80, b03: 80, w05, b05 });
ok(BP.levelsDone(sc(98, 97)) && !BP.levelsDone(sc(96)) && !BP.levelsDone(sc(99, 90)), 'close in both directions: nothing else is built');
ok(BP.levelsWin(sc(95), null, 'pieces') && !BP.levelsWin(null, sc(50), 'pieces'), 'the only build stays');
ok(BP.levelsWin(sc(95), sc(98), 'skin') && !BP.levelsWin(sc(80), sc(99), 'skin'), 'up to 4 points per direction behind a skin');
ok(BP.levelsWin({ w05: 88, b05: 68 }, sc(99), 'skin') && !BP.levelsWin({ w05: 84, b05: 79 }, sc(99), 'skin'), '2.106: the clean part is the answer when the scan lies on it (85 %), also with an open scan closed');
ok(BP.levelsWin(sc(95), sc(96), 'pieces', { pieces: 400, levels: 40 }), 'about as close as the pieces, fewer faces');
ok(!BP.levelsWin(sc(95), sc(96), 'pieces', { pieces: 8, levels: 40 }), 'about as close, but the pieces are simpler');
ok(BP.levelsWin(sc(93), sc(96), 'pieces', { pieces: 2074, levels: 699 }) && !BP.levelsWin(sc(93), sc(96), 'pieces', { pieces: 1000, levels: 699 }) && !BP.levelsWin(sc(91), sc(96), 'pieces', { pieces: 2074, levels: 699 }), 'with less than half the faces it may be 4 points per direction behind the pieces');
ok(!BP.levelsWin(sc(90), sc(96), 'pieces', { pieces: 400, levels: 40 }) && BP.levelsWin(sc(96), sc(90), 'pieces', { pieces: 8, levels: 40 }), 'the clearly closer one stays');
ok(BP.levelsKept(sc(72)) && !BP.levelsKept(sc(55)), 'kept next to a skin only when it is a fair copy');

const PY = process.env.CQ_PY;
if (!PY) { console.log(`t87_levels_unit: ${n} passed (CadQuery part skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const keepDir = d => { if (process.env.KEEP) console.log(d); return d; };
const dir = keepDir(fs.mkdtempSync(path.join(os.tmpdir(), 't87-'))), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const py = code => execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})\n${code}`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim();
const MESH = `
import math, numpy as np, cadquery as cq, oak_skin as S
def scan(b, name):
    v, f = b.val().tessellate(0.01, 0.08)
    V = np.array([[p.x, p.y, p.z] for p in v]); F = np.array(f)
    c, s = math.cos(0.4), math.sin(0.4)
    T = (V @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]).T + [30, -20, 100])[F]
    for _ in range(7):   # long thin triangles cut up, as a scanner's mesh has none
        e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
        if not big.any(): break
        t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
        A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
        T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
    S.write_stl(name, T)
`;
// a 70 x 44 plate 12 high with corners R 6, a 30 x 44 step up to 26, a pocket 20 x 16 down to 6 in the low part, a hole
// from the top (d 9) through the step, a cross hole through the step (d 7), and the step's top edge rounded 3 along y
const info = JSON.parse(py(`${MESH}
import oak_levels as L
b = cq.Workplane('XY').box(70, 44, 12, centered=(True, True, False)).edges('|Z').fillet(6)
st = cq.Workplane('XY').box(30, 44, 26, centered=(False, True, False)).translate((5, 0, 0)).intersect(cq.Workplane('XY').box(70, 44, 26, centered=(True, True, False)).edges('|Z').fillet(6))
st = st.faces('>Z').edges('<X').fillet(3)
b = b.union(st)
b = b.cut(cq.Workplane('XY').workplane(offset=12).center(-18, 0).rect(20, 16).extrude(-6))
b = b.cut(cq.Workplane('XY').center(29, 8).circle(4.5).extrude(40))
b = b.cut(cq.Workplane('XZ').center(20, 18).circle(3.5).extrude(60, both=True))
scan(b, 'block.stl')
info = L.build('block.stl', 'block-levels.step', 'block-levels.stl', design='block-levels.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
info['file'] = L.structure_of('block-levels.step')
print(json.dumps(info))`));
ok(!info.err && info.valid, 'one valid solid: ' + (info.err || ''));
ok(info.levels[0] === 3 && info.levels[1] === 1, 'three levels on top (step, plate, pocket floor), one below: ' + JSON.stringify(info.levels));
ok(info.simple_area === 100 && !Object.keys(info.kinds).some(k => !['PLANE', 'CYLINDER', 'TORUS', 'CONE', 'SPHERE'].includes(k)), 'only flat and round faces: ' + JSON.stringify(info.kinds));
ok(info.faces <= 2 * info.true_faces, `${info.faces} faces for a part designed with ${info.true_faces}`);
ok(info.file.faces === info.faces && info.file.simple_area === 100, 'the STEP file reads back the same');
ok(info.round_holes.some(d => Math.abs(d - 9) < 0.15), 'the hole from the top keeps its size: ' + JSON.stringify(info.round_holes));
ok(info.side_holes.length === 1 && Math.abs(info.side_holes[0].d - 7) < 0.15 && info.side_holes[0].through, 'the cross hole: ' + JSON.stringify(info.side_holes));
ok(info.rounds.some(r => Math.abs(r.r - 3) < 0.4), 'the rounded edge is a real round: ' + JSON.stringify(info.rounds));
ok(Math.abs(info.volume - info.true_volume) / info.true_volume < 0.02, `volume ${info.volume} within 2 % of the true ${info.true_volume.toFixed(0)}`);
// (add-on 1.3: the pocket's floor, top_1 before, is its depth below the face round it)
ok(['pocket_1_depth', 'top_2', 'top_3', 'side_hole_1_d'].every(x => info.names.includes(x)) && info.names.some(x => /^round_\d+_r$/.test(x)) && info.names.some(x => /^(circle|hole)_\d+_d$/.test(x)), 'sizes are named: ' + info.names.join(', '));
ok(fs.statSync(path.join(dir, 'block-levels.step')).size < 1.5e6, 'a small STEP file');

// the design script alone rebuilds the part, and a changed size changes it
const file = path.join(dir, 'block-levels.py'), src = fs.readFileSync(file, 'utf8');
const top = /^top_3 = ([\d.]+)/m.exec(src), hole = /^side_hole_1_d = ([\d.]+)/m.exec(src);
ok(top && Math.abs(+top[1] - 26) < 0.2 && hole, 'the step height stands at the top of the script: ' + (top && top[1]));
const run = () => { const o = execFileSync(PY, [file], { cwd: dir }).toString(); const m = /valid (\w+), (\d+) faces, volume ([\d.]+)/.exec(o); return m && { valid: m[1] === 'True', faces: +m[2], volume: +m[3] }; };
const same = run();
ok(same && same.valid && Math.abs(same.volume - info.volume) < 0.002 * info.volume && same.faces === info.faces, 'the script rebuilds the same part: ' + JSON.stringify(same));
fs.writeFileSync(file, src.replace(/^top_3 = .*/m, 'top_3 = 32.0').replace(/^side_hole_1_d = .*/m, 'side_hole_1_d = 5.0'));
const changed = run();
// the step is about 30 x 44 less its corner rounds: 6 mm higher adds roughly 7,000 mm3; the smaller hole a little more
ok(changed && changed.valid && changed.volume - info.volume > 6000 && changed.volume - info.volume < 9500, 'a higher step and a smaller hole: ' + JSON.stringify(changed));

// 2.88: walls that lean (a casting's draft) are drawn leaning, as tilted planes and cones, with the angle as a named size.
// A base 80 x 60 x 8 with 3 degrees all round, a boss up to 24 and a pocket in it with 5 degrees, a round hole.
const cast = JSON.parse(py(`${MESH}
import oak_levels as L
base = cq.Workplane('XY').sketch().rect(80, 60).vertices().fillet(6).finalize().extrude(8, taper=3)
b = base.union(cq.Workplane('XY').workplane(offset=8).center(10, 0).rect(40, 30).extrude(16, taper=5))
b = b.cut(cq.Workplane('XY').workplane(offset=24).center(10, 0).rect(24, 16).extrude(-12, taper=5))
b = b.cut(cq.Workplane('XY').center(-25, 0).circle(5).extrude(30))
scan(b, 'cast.stl')
info = L.build('cast.stl', 'cast-levels.step', 'cast-levels.stl', design='cast-levels.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
print(json.dumps(info))`));
ok(!cast.err && cast.valid, 'a part with draft: one valid solid: ' + (cast.err || ''));
const degs = cast.drafts.map(d => d.deg).sort((a, b) => a - b);
ok(degs.length === 2 && Math.abs(degs[0] - 3) <= 0.5 && Math.abs(degs[1] - 5) <= 0.5, 'both draft angles found: ' + JSON.stringify(cast.drafts));
ok(cast.kinds.CONE === 4 && cast.simple_area === 100 && cast.faces === cast.true_faces, `leaning corners are cones, ${cast.faces} faces as designed (${cast.true_faces}): ` + JSON.stringify(cast.kinds));
ok(Math.abs(cast.volume - cast.true_volume) / cast.true_volume < 0.003, `volume ${cast.volume} within 0.3 % of the true ${cast.true_volume.toFixed(0)}`);
ok(cast.names.includes('draft_1_deg') && cast.names.includes('draft_2_deg'), 'draft angles are named sizes: ' + cast.names.join(', '));
const cfile = path.join(dir, 'cast-levels.py'), csrc = fs.readFileSync(cfile, 'utf8');
const crun = () => { const o = execFileSync(PY, [cfile], { cwd: dir }).toString(); const m = /valid (\w+), (\d+) faces, volume ([\d.]+)/.exec(o); return m && { valid: m[1] === 'True', faces: +m[2], volume: +m[3] }; };
const csame = crun();
ok(csame && csame.valid && Math.abs(csame.volume - cast.volume) < 0.002 * cast.volume && csame.faces === cast.faces, 'the script rebuilds the leaning part: ' + JSON.stringify(csame));
fs.writeFileSync(cfile, csrc.replace(/^draft_1_deg = .*/m, 'draft_1_deg = 0.0').replace(/^draft_2_deg = .*/m, 'draft_2_deg = 10.0'));
const cchg = crun();
ok(cchg && cchg.valid && Math.abs(cchg.volume - cast.volume) > 20, 'changed draft angles give another valid part: ' + JSON.stringify(cchg));

// a dome is not a part of flat levels: turned down, nothing written
const dome = JSON.parse(py(`${MESH}
import oak_levels as L
b = cq.Workplane('XY').sphere(40).intersect(cq.Workplane('XY').box(60, 60, 30, centered=(True, True, False)).translate((0, 0, 18)))
scan(b, 'dome.stl')
print(json.dumps(L.build('dome.stl', 'dome-levels.step', 'dome-levels.stl', design='dome-levels.py')))`));
ok(dome.err && !fs.existsSync(path.join(dir, 'dome-levels.step')), 'a dome is turned down: ' + JSON.stringify(dome).slice(0, 160));
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true }); else console.log(dir);
console.log(`t87_levels_unit: ${n} passed`);
