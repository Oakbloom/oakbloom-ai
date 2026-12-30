// 2.128.0: what sixteen real printed machine parts showed. A made-up exact "scan" of the same kind: a plate with a slot
// (two straight sides, two half circles), a round hole and a 1 mm chamfer all round its top.
//  - the slot is drawn as a slot: two lines and two arcs of one radius, not a wedge or a lens of lines and odd arcs
//  - the chamfer is found as a chamfer (not as a round), all round the outline, and built as one chamfer feature
//  - the part has the faces it was made with; the design script and the feature list carry the chamfer by name
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t128_slots_chamfers_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't127-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
body = cq.Workplane('XY').box(60, 40, 8, centered=False).faces('>Z').edges().chamfer(1.0)
body = body.faces('>Z').workplane(origin=(20, 20, 8)).slot2D(18, 6, 0).cutThruAll().faces('>Z').workplane(origin=(48, 20, 8)).circle(4).cutThruAll().val()
v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
L.write_stl('scan.stl', V[np.array(t)])
notes = []
info = L.build('scan.stl', 'part.step', 'part.stl', None, notes.append, 'part.py')
g = {}
src = open('part.py', encoding='utf-8').read()
exec(src[:src.index("# ---- Oakbloom's own code")], g)
out = {'made': [len(body.Faces()), body.Volume()], 'faces': info.get('faces'), 'chamfers': info.get('chamfers'), 'rounds': info.get('rounds'), 'features': info.get('features'),
       'chains': [[p[0] for p in c['pieces']] for c in g['CHAINS']], 'rounds_script': [[bool(q.get('chamfer')), q['r'], len(q['at'])] for q in g['ROUNDS']], 'chamfer_1': g.get('chamfer_1'),
       'slot': [[list(map(float, q)) for q in p[1:]] for c in g['CHAINS'] for p in c['pieces'] if len(c['pieces']) == 4 and p[0] == 'arc'], 'notes': notes[-8:]}
b = cq.importers.importStep('part.step').val()
out['volume'] = b.Volume()
if info.get('features'):
    out['cmds'] = [[c['command'], c['params'].get('name'), c['params'].get('distance')] for c in json.load(open(info['features']['file']))['commands'] if c['command'].startswith('solid.')]
print(json.dumps(out))`], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').pop());
const slot = r.chains.find(c => c.length === 4 && c.includes('arc'));
ok(slot && slot.filter(k => k === 'line').length === 2 && slot.filter(k => k === 'arc').length === 2 && slot[0] !== slot[1], `the slot is two lines and two arcs in turn (${JSON.stringify(r.chains)})`);
const rad = r.slot.map(([a, m, b]) => { const ch = Math.hypot(b[0] - a[0], b[1] - a[1]), h = Math.hypot(m[0] - (a[0] + b[0]) / 2, m[1] - (a[1] + b[1]) / 2); return [ch, h]; });
ok(rad.length === 2 && rad.every(([ch, h]) => Math.abs(ch - 6) < 0.2 && Math.abs(h - 3) < 0.15), `both ends are half circles of the slot's width (chord and height ${JSON.stringify(rad.map(q => q.map(v => +v.toFixed(2))))}, made 6 and 3)`);
ok(r.chains.some(c => c.length === 1 && c[0] === 'circle'), 'the round hole is still a circle');
ok(r.chamfers && r.chamfers.length === 1 && Math.abs(r.chamfers[0].c - 1) < 0.08 && r.chamfers[0].edges >= 4, `the chamfer is found as one chamfer of the size made, all round (${JSON.stringify(r.chamfers)}; ${r.notes.join(' | ')})`);
ok((r.rounds || []).length === 0, `and not as a round (${JSON.stringify(r.rounds)})`);
ok(r.faces === r.made[0], `the part has the faces it was made with (${r.faces} against ${r.made[0]})`);
ok(Math.abs(r.volume - r.made[1]) < 0.004 * r.made[1], `and its volume (${Math.round(r.volume)} against ${Math.round(r.made[1])})`);
ok(r.rounds_script.length === 1 && r.rounds_script[0][0] === true && Math.abs(r.chamfer_1 - 1) < 0.08, `the design script names the chamfer's size (chamfer_1 = ${r.chamfer_1})`);
ok(r.features && r.features.check.same && r.cmds.some(c => c[0] === 'solid.chamfer' && c[2] === 'chamfer_1'), `the feature list has it as a chamfer feature and builds the same part (${JSON.stringify(r.features && r.features.check)}, ${JSON.stringify(r.cmds)})`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t128_slots_chamfers_unit: ${n} passed`);
