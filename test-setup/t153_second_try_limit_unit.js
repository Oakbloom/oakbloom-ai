// 2.153: "the part turned over" is a second try for fewer faces, of a part that is built already. On a printed motor
// plate it sat 16 minutes in the kernel (the sides' bodies met a hair apart) and gave the same part again: 20 minutes
// for a part that was ready after 4. Now that try has a time limit (three times the first build's time, five minutes
// at least); past it, the next intersection of two sides' bodies gives up and the part as it came is kept.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t153_second_try_limit_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, time; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
a = cq.Workplane('XY').box(10, 10, 10).val(); b = cq.Workplane('XY').box(10, 10, 10).translate((5, 0, 0)).val()
out = {'start': L._GIVE_UP[0], 'plain': L._common(a, b).Volume()}
L._GIVE_UP[0] = time.time() + 60
out['in_time'] = L._common(a, b).Volume()
L._GIVE_UP[0] = time.time() - 1
try:
    L._common(a, b); out['late'] = 'answered'
except TimeoutError as e:
    out['late'] = str(e)
L._GIVE_UP[0] = None
out['after'] = L._common(a, b).Volume()
src = open(L.__file__, encoding='utf-8').read()
i = src.index('flip=True, hull=bool(r1.get(')
out['set_before'] = '_GIVE_UP[0] = None if' in src[i - 400:i] and 'max(300.0, 3.0 * float(r1.get(' in src[i - 400:i]
out['reset_after'] = 'finally:' in src[i:i + 200] and '_GIVE_UP[0] = None' in src[i:i + 200]
print(json.dumps(out))
`], { maxBuffer: 1 << 24 }).toString().trim().split('\n').pop());
ok(r.start === null && Math.abs(r.plain - 500) < 1e-6, 'no limit unless a second try sets one: ' + JSON.stringify(r));
ok(Math.abs(r.in_time - 500) < 1e-6, 'within its time the sides are intersected as ever');
ok(/takes too long/.test(r.late), 'past its time the next intersection gives up: ' + r.late);
ok(Math.abs(r.after - 500) < 1e-6, 'and with the limit taken off it works again');
ok(r.set_before && r.reset_after, 'the part turned over runs with that limit, taken off whatever happens');
console.log(`t153_second_try_limit_unit: ${n} passed`);
