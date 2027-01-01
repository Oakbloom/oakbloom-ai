// 2.221: a centre hole and a bolt hole cut in one step and repeated round the centre: the copies of the centre hole lie on each other, and left
// solids of no volume in the part and its STEP file. And a part cut in two counts as two bodies.
// CQ_PY=<python with CadQuery> node test-setup/t253_empty_solids_unit.js
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t253_empty_solids_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'app', 'core', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't253-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_cq_design as D
def flange(count, op='cut'):
    d = D.Design(); d.strict = True
    d.sketch('disc'); d.circle('disc', [0, 0], 80); d.extrude('disc', 10, 'new')
    d.sketch('holes', offset=0 if op == 'cut' else 10); d.circle('holes', [0, 0], 30); d.circle('holes', [30, 0], 8)
    d.extrude('holes', 10, op, name='holes'); d.pattern(['holes'], [0, 0, 0], [0, 0, 1], count)
    p = ${JSON.stringify(path.join(dir, 'part.step'))}; d.export(p)
    return {'m': d.measure(), 'step': [s.Volume() for s in cq.importers.importStep(p).val().Solids()],
            'want': 10 * math.pi / 4 * (80 ** 2 + (-1 if op == 'cut' else 1) * (30 ** 2 + count * 8 ** 2))}
d = D.Design(); d.strict = True
d.sketch('a'); d.line('a', [[0, 0], [60, 0], [60, 40], [0, 40]], True); d.extrude('a', 10, 'new')
d.sketch('b'); d.line('b', [[25, -5], [35, -5], [35, 45], [25, 45]], True); d.extrude('b', 10, 'cut')
print(json.dumps({'f6': flange(6), 'f4': flange(4), 'pins': flange(6, 'join'), 'two': d.measure(), 'notes': d.notes}))
`], { encoding: 'utf8', timeout: 300000 }).trim().split('\n').pop());
for (const k of ['f6', 'f4', 'pins']) {
  const x = r[k];
  ok(x.step.length === 1 && Math.abs(x.step[0] - x.want) < 0.01, k + ': one solid in the STEP file, of the right volume: ' + JSON.stringify([x.step, x.want]));
  ok(x.m.body_count === 1 && x.m.bodies[0].closed, k + ': one body is told');
}
ok(r.two.body_count === 2 && r.two.bodies.every(b => Math.abs(b.volume_mm3 - 10000) < 0.01), 'a part cut in two is two bodies: ' + JSON.stringify(r.two));
ok(r.notes.some(t => /2 separate pieces/.test(t)), 'and the cut says so: ' + JSON.stringify(r.notes));
fs.rmSync(dir, { recursive: true, force: true });
console.log('t253_empty_solids_unit: ' + n + ' passed');
