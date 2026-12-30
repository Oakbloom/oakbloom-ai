// 2.94: a bent sheet seen on edge (oak_levels.sheet): the outline of a part of one thickness is drawn as its centre
// line and that thickness, with a bend of a named inside radius in every corner.
// With CQ_PY=<python that has CadQuery>: a made-up bracket of 1.5 mm sheet, 80 mm panel with a flange up at one end and
// one down at the other, inside bend radius 2, a round hole in the panel; and a plain block, which is not a sheet.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t94_sheet_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't94-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import math, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L
def scan_of(b, name):
    v, f = b.val().tessellate(0.01, 0.08)
    V = np.array([[p.x, p.y, p.z] for p in v]); T = (V + [10, 20, -5])[np.array(f)]
    for _ in range(8):
        e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.0
        if not big.any(): break
        t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
        A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
        T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
    S.write_stl(name, T)
t, r = 1.5, 2.0
q = math.pi / 4
prof = (cq.Workplane('XZ').moveTo(-40, 30).lineTo(-40, r + t).threePointArc((-40 + (r + t) * (1 - math.cos(q)), (r + t) * (1 - math.sin(q))), (-40 + r + t, 0))
        .lineTo(40 - r, 0).threePointArc((40 - r + r * math.sin(q), -r + r * math.cos(q)), (40, -r)).lineTo(40, -25)
        .lineTo(40 + t, -25).lineTo(40 + t, -r).threePointArc((40 - r + (r + t) * math.sin(q), -r + (r + t) * math.cos(q)), (40 - r, t))
        .lineTo(-40 + r + t, t).threePointArc((-40 + t + r * (1 - math.cos(q)), t + r * (1 - math.sin(q))), (-40 + t, r + t)).lineTo(-40 + t, 30).close())
b = prof.extrude(30, both=True).cut(cq.Workplane('XY').center(-10, 10).circle(5).extrude(10, both=True))
scan_of(b, 'bracket.stl')
logs = []
info = L.build('bracket.stl', 'bracket-levels.step', 'bracket-levels.stl', design='bracket-levels.py', log=logs.append)
info['true_volume'] = b.val().Volume(); info['log'] = [s for s in logs if 'sheet' in s]
scan_of(cq.Workplane('XY').box(60, 40, 12), 'block.stl')
blk = L.build('block.stl', 'block-levels.step', 'block-levels.stl', design='block-levels.py')
print(json.dumps({'br': info, 'blk': blk}))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
const b = r.br;
ok(!b.err && b.valid, 'the bracket is built: ' + JSON.stringify(b).slice(0, 300));
ok(b.sheet && Math.abs(b.sheet.t - 1.5) < 0.06, 'a sheet of 1.5 mm: ' + JSON.stringify(b.sheet) + ' ' + b.log.join(' | '));
ok(b.sheet.bends.length === 2 && b.sheet.bends.every(v => Math.abs(v - 2) < 0.35) && b.sheet.bends[0] === b.sheet.bends[1], 'two bends of one inside radius near 2: ' + JSON.stringify(b.sheet.bends));
ok(Math.abs(b.volume - b.true_volume) < 0.01 * b.true_volume, `volume ${b.volume} against the designed ${Math.round(b.true_volume)}`);
ok(b.names.includes('thickness') && b.names.includes('bend_1_r') && !b.names.includes('bend_2_r'), 'thickness and one bend radius are named sizes: ' + b.names.join(', '));
ok(Object.keys(b.kinds).every(k => k === 'PLANE' || k === 'CYLINDER') && b.faces <= 20, `${b.faces} faces, flat and cylinder only: ${JSON.stringify(b.kinds)}`);
const src = fs.readFileSync(path.join(dir, 'bracket-levels.py'), 'utf8');
const vol = s => +(/volume (\d+)/.exec(s) || [])[1];
const run = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return execFileSync(PY, [path.join(dir, name)], { cwd: dir }).toString(); };
const again = run('a.py', src);
ok(/valid True/.test(again) && Math.abs(vol(again) - b.volume) < 0.002 * b.volume, 'the script rebuilds the part: ' + again.trim());
const thick = run('b.py', src.replace(/^thickness = [\d.]+/m, 'thickness = 2.0'));
ok(/valid True/.test(thick) && Math.abs(vol(thick) / vol(again) - 2.0 / b.sheet.t) < 0.03, `2 mm sheet: a third more volume: ${again.trim()} -> ${thick.trim()}`);
const wide = run('c.py', src.replace(/^bend_1_r = [\d.]+/m, 'bend_1_r = 6.0'));
ok(/valid True/.test(wide) && vol(wide) < vol(again) && vol(wide) > 0.9 * vol(again), `bends of 6 mm cut the corners: ${wide.trim()}`);
ok(!r.blk.err && r.blk.valid && !r.blk.sheet && !r.blk.names.includes('thickness'), 'a block is not a sheet: ' + JSON.stringify(r.blk.sheet));
console.log(`t94_sheet_unit: ${n} passed`);
