// 2.160: the check of a feature list (oak_features.replay). A join can leave a second "solid" without volume beside
// the body (two faces, nothing between them), and on this kernel every join after it then comes back empty (the
// Prusa X end idler: its list replayed to a 305 mm3 crumb and was thrown away). Such a crumb is dropped. A real
// second piece (two bodies a later level joins) stays. The crumb is played here by a join that adds one.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t160_replay_crumb_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
sk = lambda name, off, pts: [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': name, 'offset': off}},
                             {'command': 'sketch.line', 'params': {'points': pts, 'closed': True}}, {'command': 'sketch.finish', 'params': {}}]
ex = lambda name, d, op: [{'command': 'solid.extrude', 'params': {'distance': d, 'operation': op, 'name': name}}]
cmds = (sk('S1', '0', [[0, 0], [40, 0], [40, 30], [0, 30]]) + ex('Block', 10, 'new') + sk('S2', '10', [[5, 5], [15, 5], [15, 15], [5, 15]]) + ex('Boss1', 5, 'join')
        + sk('S3', '10', [[25, 5], [35, 5], [35, 15], [25, 15]]) + ex('Boss2', 5, 'join'))
fuse0 = cq.Shape.fuse
seen = {'crumbs': 0, 'most': 0}
def fuse(self, *a, **k):
    got = fuse0(self, *a, **k)
    if self.Volume() > 11000 and not seen['crumbs']:          # (the block's first join only)
        seen['crumbs'] += 1
        return cq.Compound.makeCompound(got.Solids() + [cq.Solid.makeBox(0.005, 0.005, 0.005, cq.Vector(60, 0, 0))])
    return got
cq.Shape.fuse = fuse
clean0 = F._clean
def clean(b):
    seen['most'] = max(seen['most'], len(b.Solids()))
    return clean0(b)
F._clean = clean
b = F.replay(cmds)
cq.Shape.fuse, F._clean = fuse0, clean0
out = {'vol': b.Volume(), 'solids': len(b.Solids()), 'crumbs': seen['crumbs'], 'most': seen['most']}
# two real pieces stay two until a level joins them
two = (sk('A', '0', [[0, 0], [10, 0], [10, 10], [0, 10]]) + ex('A', 5, 'new') + sk('B', '0', [[20, 0], [30, 0], [30, 10], [20, 10]]) + ex('B', 5, 'join'))
b2 = F.replay(two)
out['two'] = [len(b2.Solids()), b2.Volume()]
b3 = F.replay(two + sk('C', '5', [[0, 0], [30, 0], [30, 10], [0, 10]]) + ex('C', 2, 'join'))
out['joined'] = [len(b3.Solids()), b3.Volume()]
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop());
ok(r.crumbs === 1, 'the join left a crumb beside the body');
ok(r.most === 1, 'the crumb is dropped before the next feature: ' + r.most);
ok(r.solids === 1 && Math.abs(r.vol - (12000 + 500 + 500)) < 1e-6, 'the list replays to the block with both bosses: ' + r.vol);
ok(r.two[0] === 2 && Math.abs(r.two[1] - 1000) < 1e-6, 'two real pieces stay two: ' + r.two);
ok(r.joined[0] === 1 && Math.abs(r.joined[1] - 1600) < 1e-6, 'and are one after the level that joins them: ' + r.joined);
console.log(`t160_replay_crumb_unit: ${n} passed`);
