// 2.142: in a part built from its sides, a wall of one side is moved onto the level it shares with another side.
// When a small face of a side no longer closed with its walls moved, the WHOLE side went back to its fitted walls and
// met the other sides a hair apart everywhere (the Voron foot: a corner its file showed rotten, so the right build was
// thrown away). Now only the corners of the faces that do not close stay; agree(stay=...) is what does it.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t142_side_corners_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, oak_levels as L
def box(x0, y0, x1, y1):
    P = [np.array(q, float) for q in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    return [('line', P[i], P[(i + 1) % 4]) for i in range(4)]
def sides():
    A = {'axis': 'z', 'R': np.eye(3), 'top': [10.0], 'bot': [0.0], 'regions': [[0, 0]], 'chains': []}
    B = {'axis': 'x', 'R': np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0.0]]), 'top': [5.0], 'bot': [0.0], 'regions': [[0, 0], [0, 0]],
         'chains': [{'pair': (-1, 0), 'pieces': box(0, 0.1, 20, 9.9)}, {'pair': (-1, 1), 'pieces': box(30, 0.12, 32, 2.0)}]}
    return A, B
ys = lambda B, k: sorted({round(float(q[1]), 4) for p in B['chains'][k]['pieces'] for q in p[1:]})
A, B = sides(); m1 = L.agree([A, B]); all_ = [ys(B, 0), ys(B, 1)]
A, B = sides(); m2 = L.agree([A, B], stay={'x': {1}}); some = [ys(B, 0), ys(B, 1)]
A, B = sides(); L._agree_one(B, [A, B], {1}); one = [ys(B, 0), ys(B, 1)]
print(json.dumps({'m1': m1, 'm2': m2, 'all': all_, 'some': some, 'one': one}))
`], { maxBuffer: 1 << 24 }).toString().trim().split('\n').pop());
ok(r.m1 > 0 && r.all[0].join() === '0,10', 'as before: the big face\'s walls go onto the other side\'s levels 0 and 10: ' + r.all[0]);
ok(r.all[1].join() === '0,2', 'as before: the small face\'s wall at 0.12 goes onto the level 0: ' + r.all[1]);
ok(r.some[0].join() === '0,10', 'with the small face left out, the big face\'s walls still move: ' + r.some[0]);
ok(r.some[1].join() === '0.12,2', 'and the small face\'s corners stay as fitted: ' + r.some[1]);
ok(JSON.stringify(r.one) === JSON.stringify(r.some), 'the same for one side alone (_agree_one)');
console.log(`t142_side_corners_unit: ${n} passed`);
