// 2.92: design intent in the round outlines (oak_levels.patterns, _circle_sizes): equal holes share one named size,
// and holes equally spaced on a circle are one pattern with the circle's diameter as a named size.
// With CQ_PY=<python that has CadQuery>: a made-up flange (disc d 90 x 10, bore d 30, 6 holes d 8 on a circle d 62, one
// of them 0.15 mm out of place as a worn or badly scanned hole would be) and a plate with 4 equal corner holes.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t92_intent_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't92-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const py = code => execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})\n${code}`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim();
const MESH = `
def scan_of(b, name):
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
    S.write_stl(name, T)
`;
const fl = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
${MESH}
b = cq.Workplane('XY').circle(45).extrude(10).cut(cq.Workplane('XY').circle(15).extrude(10))
for i in range(6):
    a = math.radians(20 + 60 * i); r = 31 + (0.15 if i == 2 else 0)
    b = b.cut(cq.Workplane('XY').center(r * math.cos(a), r * math.sin(a)).circle(4).extrude(10))
scan_of(b, 'flange.stl')
logs = []
info = L.build('flange.stl', 'flange-levels.step', 'flange-levels.stl', design='flange-levels.py', log=logs.append)
info['true_volume'] = b.val().Volume(); info['log'] = [s for s in logs if 'pattern' in s]
print(json.dumps(info))`));
ok(!fl.err && fl.valid, 'the flange is built: ' + JSON.stringify(fl).slice(0, 300));
ok(fl.patterns && fl.patterns.length === 1 && fl.patterns[0].n === 6 && Math.abs(fl.patterns[0].d - 62) < 0.15 && Math.abs(fl.patterns[0].hole_d - 8) < 0.15, 'six holes of d 8 on a circle of d 62: ' + JSON.stringify(fl.patterns) + ' ' + fl.log.join(' | '));
ok(Math.abs(fl.volume - fl.true_volume) < 0.01 * fl.true_volume, `volume ${fl.volume} against ${Math.round(fl.true_volume)}`);
const src = fs.readFileSync(path.join(dir, 'flange-levels.py'), 'utf8');
ok(/^hole_\d_d = [\d.]+   # 6 of this size$/m.test(src), 'the six holes share one size: ' + src.split('\n').filter(l => /_d = /.test(l)).join(' | '));
ok(fl.names.filter(s => /^hole_\d_d$/.test(s)).length === 2 && fl.names.includes('pattern_1_d'), 'two hole sizes (bore, pattern holes) and the pattern circle: ' + fl.names.join(', '));
const vol = s => +(/volume (\d+)/.exec(s) || [])[1];
const run = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return execFileSync(PY, [path.join(dir, name)], { cwd: dir }).toString(); };
const again = run('flange-a.py', src);
ok(/valid True/.test(again) && Math.abs(vol(again) - fl.volume) < 0.002 * fl.volume, 'the script rebuilds the part: ' + again.trim());
// all six holes 2 mm wider through the one size: 6 x pi/4 x (10^2 - 8^2) x 10 = 1,696 mm3 less
const hs = /^(hole_\d_d) = ([\d.]+)   # 6 of this size$/m.exec(src);
const wider = run('flange-b.py', src.replace(hs[0], `${hs[1]} = ${(+hs[2] + 2).toFixed(3)}`));
ok(/valid True/.test(wider) && Math.abs((vol(again) - vol(wider)) - 1696) < 120, `one size widens all six holes: ${again.trim()} -> ${wider.trim()}`);
// the pattern circle 10 mm wider: the holes move outwards, the volume stays
const pm = /^pattern_1_d = ([\d.]+)/m.exec(src);
const moved = run('flange-c.py', src.replace(pm[0], `pattern_1_d = ${(+pm[1] + 10).toFixed(3)}`));
ok(/valid True/.test(moved) && Math.abs(vol(moved) - vol(again)) < 30, `the pattern circle made wider moves the holes: ${moved.trim()}`);
const far = py(`
import cadquery as cq
s = cq.importers.importStep('flange-c.step').val()
print(max((f.Center().x ** 2 + f.Center().y ** 2) ** 0.5 for f in s.Faces() if f.geomType() == 'CYLINDER' and f.Area() < 300) > 0)`);
ok(far === 'True', 'the moved part reads back');
// a plate with four equal corner holes on a rectangle (one 0.12 mm out of place): one size for the four, and the two
// distances between them as sizes
const pl = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
${MESH}
b = cq.Workplane('XY').box(80, 50, 6, centered=(True, True, False))
for x, y in ((-32, -18), (32.12, -18), (32, 18), (-32, 18)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(3).extrude(6))
scan_of(b, 'plate.stl')
info = L.build('plate.stl', 'plate-levels.step', 'plate-levels.stl', design='plate-levels.py')
print(json.dumps(info))`));
const psrc = fs.readFileSync(path.join(dir, 'plate-levels.py'), 'utf8');
ok(!pl.err && pl.valid && /^hole_1_d = [\d.]+   # 4 of this size$/m.test(psrc) && pl.names.filter(s => /hole_/.test(s)).length === 1, 'four equal holes, one size: ' + pl.names.join(', '));
const g = (pl.patterns || [])[0] || {};
ok(pl.patterns && pl.patterns.length === 1 && String(g.grid) === '2,2' && [g.dx, g.dy].sort((a, b) => a - b).every((v, i) => Math.abs(v - [36, 64][i]) < 0.2), 'a 2 x 2 rectangle, 64 and 36 apart: ' + JSON.stringify(pl.patterns));
const big = pl.names.find(s => /^pattern_1_d[xy]$/.test(s) && Math.abs(+new RegExp(`^${s} = ([\\d.]+)`, 'm').exec(psrc)[1] - 64) < 0.2);
const wide = run('plate-b.py', psrc.replace(new RegExp(`^${big} = [\\d.]+`, 'm'), `${big} = 70.0`));
ok(/valid True/.test(wide) && Math.abs(vol(wide) - pl.volume) < 0.003 * pl.volume, `the holes 70 apart instead of 64: ${wide.trim()}`);
// 2.93: mirror symmetry (oak_levels.symmetry). A stepped plate (80 x 50 x 6 with a 40 x 20 boss and a bore) that is its
// own mirror image both ways, but one outer wall stands 0.25 mm out (wear or scan error on one side): the part is drawn
// exactly mirrored both ways. The same part with one corner cut off mirrors neither way and is drawn as it is.
const sym = JSON.parse(py(`
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
${MESH}
def part(notch):
    b = cq.Workplane('XY').box(80.25, 50, 6, centered=False).translate((-40, -25, 0))
    b = b.union(cq.Workplane('XY').box(40, 20, 6, centered=(True, True, False)).translate((0, 0, 6)))
    b = b.cut(cq.Workplane('XY').circle(5).extrude(12))
    if notch:
        b = b.cut(cq.Workplane('XY').box(12, 10, 6, centered=False).translate((28.25, 15, 0)))
    return b
def shared(step):                                          # how far the flat faces' middles lie from their mirror images
    s = cq.importers.importStep(step).val()
    c = np.array(s.Center().toTuple())
    V = np.array([f.Center().toTuple() for f in s.Faces() if f.geomType() == 'PLANE'])
    out = []
    for n in ((math.cos(0.3), math.sin(0.3), 0), (-math.sin(0.3), math.cos(0.3), 0)):
        n = np.array(n)
        M = V - 2 * ((V - c) @ n)[:, None] * n
        out.append(float(np.sqrt(((M[:, None, :] - V[None, :, :]) ** 2).sum(2)).min(1).max()))
    return out
res = {}
for name, notch in (('sym', False), ('notch', True)):
    scan_of(part(notch), name + '.stl')
    logs = []
    info = L.build(name + '.stl', name + '-levels.step', name + '-levels.stl', design=name + '-levels.py', log=logs.append)
    info['shared'] = shared(name + '-levels.step'); info['log'] = [s for s in logs if 'mirror' in s]; info['true_volume'] = part(notch).val().Volume()
    res[name] = info
print(json.dumps(res))`));
ok(!sym.sym.err && sym.sym.valid && sym.sym.mirror === 2, 'the stepped plate mirrors both ways: ' + JSON.stringify(sym.sym.mirror) + ' ' + sym.sym.log.join(' | '));
ok(sym.sym.shared.every(v => v < 1e-4), 'and is drawn exactly so (flat faces against their mirror images, mm): ' + sym.sym.shared.map(v => v.toFixed(6)).join(', '));
ok(Math.abs(sym.sym.volume - sym.sym.true_volume) < 0.01 * sym.sym.true_volume, `volume ${sym.sym.volume} against ${Math.round(sym.sym.true_volume)}`);
ok(!sym.notch.err && sym.notch.valid && !sym.notch.mirror && Math.abs(sym.notch.volume - sym.notch.true_volume) < 0.01 * sym.notch.true_volume,
  'with a corner cut off it mirrors neither way and is drawn as it is: ' + sym.notch.shared.map(v => v.toFixed(3)).join(', ') + ' ' + JSON.stringify(sym.notch.mirror) + ' ' + sym.notch.log.join(' | '));
ok(/mirror/.test(fs.readFileSync(path.join(dir, 'sym-levels.py'), 'utf8')) && /valid True/.test(run('sym-a.py', fs.readFileSync(path.join(dir, 'sym-levels.py'), 'utf8'))), 'the script says so and rebuilds');
console.log(`t92_intent_unit: ${n} passed`);
