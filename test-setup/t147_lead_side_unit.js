// 2.147: a scan build with a leading side (the part as it stands; the other sides only take thick pieces away from
// it, oak_levels._trimmed) is written as features: the leading side's own features, then each piece as a sketch on
// the plane of the side that takes it away and a cut as deep as the piece (oak_features._lead_cuts). Before, such a
// build got no feature list at all (the machine part). Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t147_lead_side_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_features as F, oak_levels as L
sq = lambda pts: [('line', list(pts[i]), list(pts[(i + 1) % len(pts)])) for i in range(len(pts))]
side = lambda pts, lo, hi, R, **kw: dict({'top': [hi], 'bot': [lo], 'regions': [[0, 0]], 'chains': [{'pair': (-1, 0), 'pieces': sq(pts), 'closed': True}], 'R': R}, **kw)
I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
RX = [[0, 1, 0], [0, 0, 1], [1, 0, 0]]                       # looks along x: its plan is (y, z)
lead = side([(0, 0), (40, 0), (40, 30), (0, 30)], 0, 20, I, lead=1.5)
# from the side: the block's outline a hair (0.2 mm) inside the leading side's faces, and a notch 10 wide, 8 deep cut into the top
trim = side([(0.2, 0), (30, 0), (30, 20), (20, 20), (20, 12), (10, 12), (10, 20), (0.2, 20)], -5, 45, RX)
sides = [lead, trim]
want = L.solid_sides([dict(s) for s in sides])
cuts = F._lead_cuts(sides, 0)
r6 = lambda v: [round(float(q), 6) for q in v]
cmds = [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': 'S', 'offset': '0'}}, {'command': 'sketch.line', 'params': {'points': [[0, 0], [40, 0], [40, 30], [0, 30], [0, 0]]}},
        {'command': 'sketch.finish', 'params': {}}, {'command': 'solid.extrude', 'params': {'distance': 20, 'operation': 'new', 'name': 'L', 'body_name': 'SideZ'}}]
for k, t in enumerate(cuts or [], 1):
    cmds += [{'command': 'sketch.create', 'params': {'plane': {'origin': r6(t['o']), 'x_dir': r6(t['x']), 'y_dir': r6(t['y'])}, 'name': f'Cut{k}Sketch', 'offset': 0}}] + t['sketch'] + [{'command': 'sketch.finish', 'params': {}},
             {'command': 'solid.extrude', 'params': {'distance': round(float(t['len']), 4), 'direction': 'positive', 'operation': 'cut', 'targets': ['SideZ'], 'name': f'Cut{k}'}}]
got = F.replay(cmds)
lead2 = side([(0, 0), (40, 0), (40, 30), (20, 30), (20, 15), (0, 15)], 0, 20, I, lead=1.5)
step_ = F._lead_cuts([lead2, trim], 0)
thin = F._lead_cuts([lead, side([(0.2, 0), (30, 0), (30, 20), (0.2, 20)], -5, 45, RX)], 0)
print(json.dumps({'stepped': step_, 'thin': thin, 'want': want.Volume(), 'faces': len(want.Faces()), 'cuts': None if cuts is None else [{'len': float(t['len']), 'n': len(t['sketch']), 'o': r6(t['o'])} for t in cuts], 'got': got.Volume(), 'got_faces': len(got.Faces())}))
`], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop());
ok(Math.abs(r.want - 20800) < 1e-3 && r.faces === 10, 'the build: the block with its notch, the hair-thin strip at its side not cut: ' + r.want);
ok(r.cuts && r.cuts.length === 1, 'one piece is written, the notch: ' + JSON.stringify(r.cuts));
ok(r.cuts[0].n === 4 && Math.abs(r.cuts[0].len - 42) < 1e-6 && Math.abs(r.cuts[0].o[0] + 1) < 1e-6, 'as a rectangle on the cutting side\'s plane, cut through from 1 mm outside to 1 mm outside');
ok(Math.abs(r.got - r.want) < 1e-6 * r.want && r.got_faces === r.faces, `the list makes the same part: ${r.got} mm3, ${r.got_faces} faces`);
ok(Array.isArray(r.thin) && r.thin.length === 0, 'a side that takes only a hair-thin strip away: no cut at all');
ok(r.stepped === null, 'a piece that is not one outline cut straight in: this build is not written');
console.log(`t147_lead_side_unit: ${n} passed`);
