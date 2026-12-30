// 2.106: the design script of a part with a round body rebuilds the same part (oak_levels.write_design + _pack /
// _unpack). A made-up plate with a ball-shaped dome on it and a hole: the build must come out as designed (6 flat
// faces, the hole, one sphere), its script must give the same solid again, and a changed height must still build.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t106_script_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't102-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const info = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
b = cq.Workplane('XY').box(80, 60, 10, centered=(True, True, False))
b = b.union(cq.Workplane('XY').sphere(20).translate((-15, 0, -4)).intersect(cq.Workplane('XY').box(80, 60, 40, centered=(True, True, False)).translate((0, 0, 10))))
b = b.cut(cq.Workplane('XY').center(25, 10).circle(4).extrude(20))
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
S.write_stl('dome.stl', T)
info = L.build('dome.stl', 'dome-levels.step', 'dome-levels.stl', design='dome-levels.py')
info['true_volume'] = b.val().Volume(); info['true_faces'] = len(b.val().Faces())
print(json.dumps(info))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim());
ok(!info.err && info.valid, 'the plate with a dome builds as one valid solid: ' + JSON.stringify(info).slice(0, 300));
ok(Math.abs(info.volume - info.true_volume) < 0.005 * info.true_volume, `volume ${info.volume} against the designed ${Math.round(info.true_volume)}`);
ok(info.faces === info.true_faces, `${info.faces} faces (designed with ${info.true_faces})`);
ok(info.kinds && info.kinds.SPHERE === 1, 'the dome is one ball face: ' + JSON.stringify(info.kinds));
const file = path.join(dir, 'dome-levels.py'), src = fs.readFileSync(file, 'utf8');
ok(/^EXTRA = /m.test(src) && /def smooth_surface/.test(src), 'the script holds the round body and what it needs to run alone');
const run = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return execFileSync(PY, [path.join(dir, name)], { cwd: os.tmpdir() }).toString(); };
const vol = s => +(/volume (\d+)/.exec(s) || [])[1], faces = s => +(/(\d+) faces/.exec(s) || [])[1];
const again = run('a.py', src);
ok(/valid True/.test(again) && Math.abs(vol(again) - info.volume) < 0.002 * info.volume && faces(again) === info.faces, 'the script rebuilds the same part: ' + again.trim());
ok((fs.readFileSync(path.join(dir, 'a.step'), 'utf8').match(/SPHERICAL_SURFACE\(/g) || []).length === 1, 'with its ball face');
// a bigger hole takes more away and nothing else changes
const hole = /^(\w*hole\w*_d\w*) = ([\d.]+)/m.exec(src);
ok(hole && Math.abs(+hole[2] - 8) < 0.15, 'the hole is a named size as measured: ' + (hole && hole[0]));
const big = run('b.py', src.replace(hole[0], `${hole[1]} = 12.0`));
ok(/valid True/.test(big) && faces(big) === faces(again) && Math.abs((vol(again) - vol(big)) - Math.PI * (36 - 16) * 10) < 40, `hole 12 instead of 8: ${big.trim()}`);
// Round 2106: the cover's script lacked _rib_solids and _round_any_solids (defined below the line where copying stops).
// Every function the copied half calls must be in the copied half (only _S, which the script brings itself, may be missing).
const miss = execFileSync(PY, ['-c', `import ast, sys
s = open(sys.argv[1], encoding='utf-8').read()
lib = s[s.index('import math\\n'):s.index('\\n# ---- ANALYSIS')]
t = ast.parse(lib)
calls = {c.func.id for c in ast.walk(t) if isinstance(c, ast.Call) and isinstance(c.func, ast.Name)}
here = {f.name for f in ast.walk(t) if isinstance(f, ast.FunctionDef)}
everywhere = {f.name for f in ast.parse(s).body if isinstance(f, ast.FunctionDef)}
print(' '.join(sorted((calls & everywhere) - here - {'_S'})))`, path.join(CAD, 'oak_levels.py')]).toString().trim();
ok(miss === '', 'functions the design script would call but not hold: ' + miss);
console.log(`t106_script_unit: ${n} passed`);
