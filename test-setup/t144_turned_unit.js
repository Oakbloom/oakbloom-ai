// 2.144: a part that is round about one axis (a knob, a wheel, a flange, a shaft) is built as a turned part
// (oak_turned): ONE half section spun about the axis, then cuts along the axis, equal ones evenly spaced made exactly
// equal and evenly spaced. The Voron knob was 108 messy faces, 55 % within 0.3 mm, as a part seen from three sides.
// Here: a made-up star knob (five grip cuts, a hexagon pocket, a through hole), a shaft with a flat and a hole across
// it, and a plate that must NOT be taken for a turned part.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t144_turned_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't144-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_turned as T, oak_levels as L
d = ${JSON.stringify(dir)}
def save(b, n):
    cq.exporters.export(b, os.path.join(d, n + '.stl'), tolerance=0.01, angularTolerance=0.05)
    return os.path.join(d, n + '.stl')
k = cq.Workplane('XY').circle(20).extrude(10)
for i in range(5):
    k = k.cut(cq.Workplane('XY').workplane(offset=-1).center(24 * math.cos(math.radians(72 * i)), 24 * math.sin(math.radians(72 * i))).circle(8).extrude(12))
k = k.union(cq.Workplane('XY').circle(9).extrude(16)).cut(cq.Workplane('XY').workplane(offset=-1).circle(3.2).extrude(20)).cut(cq.Workplane('XY').workplane(offset=10).polygon(6, 10 / math.cos(math.pi / 6)).extrude(7))
s = cq.Workplane('XY').circle(10).extrude(15).faces('>Z').workplane().circle(7).extrude(25).faces('>Z').workplane().circle(5).extrude(12)
s = s.cut(cq.Workplane('XY').workplane(offset=42).center(0, 8.5).rect(20, 10).extrude(11)).cut(cq.Workplane('YZ').workplane(offset=-15).center(0, 7).circle(2).extrude(30))
s = s.rotate((0, 0, 0), (0, 1, 0), 90)
p = cq.Workplane('XY').rect(40, 30).extrude(6).faces('>Z').workplane().rarray(20, 1, 2, 1).circle(4).cutThruAll()
out = {}
for name, body in (('star', k), ('shaft', s), ('plate', p)):
    log = []
    out[name] = T.build(save(body, name), os.path.join(d, name + '.step'), os.path.join(d, name + '-b.stl'), log=log.append)
    out[name]['true_volume'] = body.val().Volume(); out[name]['log'] = log
log = []
out['chain'] = L.build_sides_cast(os.path.join(d, 'star.stl'), os.path.join(d, 'c.step'), os.path.join(d, 'c.stl'), log=log.append, design=os.path.join(d, 'c.py'))
out['chain']['log'] = log
C = json.load(open(os.path.join(d, 'c-features.json')))['commands'] if os.path.exists(os.path.join(d, 'c-features.json')) else []
out['list'] = {'commands': [q['command'] for q in C], 'count': [q['params'].get('count') for q in C if q['command'] == 'solid.pattern.circular'], 'volume': T.replay(C).Volume() if C else 0}
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
const st = r.star, cy = st.cuts.filter(c => c.kind === 'cyl');
ok(!st.err && st.valid && st.turned === 1, 'the star knob is built as a turned part: ' + (st.err || ''));
ok(st.near03 >= 0.99 && Math.abs(st.volume - st.true_volume) < 0.01 * st.true_volume, `it is the part: ${st.near03}, volume ${st.volume} against ${st.true_volume}`);
ok(st.faces <= 24, 'of few faces (the drawn part has 22): ' + st.faces);
ok(cy.length === 5 && cy.every(c => c.ring === 5 && c.d === cy[0].d) && Math.abs(cy[0].d - 16) < 0.1, 'five equal grip cuts of 16 mm, evenly spaced: ' + JSON.stringify(cy));
const hex = st.cuts.find(c => c.regular);
ok(hex && hex.regular.n === 6 && Math.abs(hex.regular.across - 10) < 0.1, 'the pocket is a regular hexagon of 10 mm across: ' + JSON.stringify(hex));
const sh = r.shaft;
ok(!sh.err && sh.valid && sh.near03 >= 0.99 && sh.faces <= 16, `the shaft lying along x: ${sh.err || ''} ${sh.near03}, ${sh.faces} faces`);
ok(sh.cuts.some(c => c.kind === 'flat') && sh.log.some(l => /across the axis/.test(l)), 'with its flat, and the hole across it: ' + JSON.stringify(sh.cuts));
ok(Math.abs(sh.volume - sh.true_volume) < 0.01 * sh.true_volume, `its volume: ${sh.volume} against ${sh.true_volume}`);
ok(/not round about an axis/.test(r.plate.err || ''), 'a plate with two holes is no turned part: ' + JSON.stringify(r.plate.err));
ok(r.chain.turned === 1 && r.chain.log.some(l => /as a turned part: .* kept/.test(l)) && fs.existsSync(path.join(dir, 'c.step')) && !fs.existsSync(path.join(dir, 'c-turned.step')), 'the build chain keeps the turned part and writes it under the asked name');
const F = r.chain.features, li = r.list;
ok(F && F.file === path.join(dir, 'c-features.json') && !fs.existsSync(path.join(dir, 'c-turned-features.json')) && li.commands.includes('solid.revolve') && li.count.includes(5), 'with its feature list: the half section revolved and the grip cut as a ring of five: ' + JSON.stringify([F, li.count]));
ok(Math.abs(li.volume - st.true_volume) < 0.01 * st.true_volume, `the list builds the part: ${li.volume} against ${st.true_volume}`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t144_turned_unit: ${n} passed`);
