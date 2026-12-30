// 2.149: feature lists of scan builds, three leftovers that kept two Voron parts without a list.
// (1) Three-sides build: every side is drawn square to the other sides (not turned to its own longest wall), and a
// corner within five thousandths of another side's level stands ON that level, by name. Before, such a corner gave
// two faces a hair apart, which neither CadQuery's kernel nor SolidCraft's cuts (the rear bed mount).
// (2) A corner is written the same way in every outline it is part of. (3) Replay: where the kernel cannot tidy a
// body (shallow arcs, 'Courbes non jointives': the fan mount bottom) the body stays as it is; the tidy-up is tried
// on a copy, because a failed one leaves the shape it worked on not valid. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t149_list_corners_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_features as F
sq = lambda pts: [('line', list(pts[i]), list(pts[(i + 1) % len(pts)])) for i in range(len(pts))]
side = lambda pts, lo, hi, R: {'top': [hi], 'bot': [lo], 'regions': [[0, 0]], 'chains': [{'pair': (-1, 0), 'pieces': sq(pts), 'closed': True}], 'R': R}
I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
RX = [[0, 1, 0], [0, 0, 1], [1, 0, 0]]                       # looks along x: its plan is (y, z)
# a block 40 x 30 x 20 seen from above; from the side a wedge whose longest wall slopes, and whose upper corner the
# scan put 0.0012 above the block's top
g = {'SIDES': [side([(0, 0), (40, 0), (40, 30), (0, 30)], 0, 20, I), side([(0, 0), (30, 0), (0, 20.0012)], -5, 45, RX)],
     'z_top_1': 20.0, 'z_bottom_1': 0.0, 'x_top_1': 50.0, 'x_bottom_1': 0.0}
cmds, left = F._sides(g, ['z_top_1', 'z_bottom_1', 'x_top_1', 'x_bottom_1'])
out = {'left': left}
if cmds:
    sk = next(c['params'] for c in cmds if c['command'] == 'sketch.create' and c['params']['name'].startswith('X'))
    out['plane'] = [sk['plane']['x_dir'], sk['plane']['y_dir']]
    out['tied'] = [c['params'] for c in cmds if c['command'] == 'parameters.add' and 'z_top_1' in str(c['params']['expression']) and c['params']['name'] != 'z_top_1']
    i = next(k for k, c in enumerate(cmds) if c['command'] == 'sketch.create' and c['params']['name'].startswith('X'))
    out['pts'] = [q for c in cmds[i:] if c['command'] == 'sketch.line' for q in c['params']['points']]
    b = F.replay(cmds)
    out.update(volume=b.Volume(), faces=len(b.Faces()), valid=b.isValid(), small=sum(1 for f in b.Faces() if f.Area() < 1.0))
# (2) one corner, two outlines: an arc that ends where a wall along y begins. On the lower level the outline goes on
# along that wall, on the upper level along a sloping border
arc = ('arc', [10.0, 0.0], [4.0, 3.0], [0.003, 10.0])
g2 = {'BASE': 0.0, 'TOP': [9.0, 5.0], 'BOTTOM': [0.0], 'REGIONS': [[0, 0], [1, 0]],
      'CHAINS': [{'pair': (-1, 0), 'pieces': [arc]}, {'pair': (-1, 1), 'pieces': [('line', [0.003, 10.0], [0.0, 30.0]), ('line', [0.0, 30.0], [20.0, 30.0])]},
                 {'pair': (-1, 0), 'pieces': [('line', [20.0, 30.0], [20.0, 0.0]), ('line', [20.0, 0.0], [10.0, 0.0])]},
                 {'pair': (0, 1), 'pieces': [('line', [0.003, 10.0], [20.0, 30.0])]}],
      'top_1': 9.0, 'top_2': 5.0}
c2, _ = F._levels(g2, ['top_1', 'top_2'])
far = lambda q: str(q[0]) in ('10.0', '10')
out['ends'] = [[str(v) for v in (c['params']['end'] if far(c['params']['start']) else c['params']['start'])] for c in c2 or [] if c['command'] == 'sketch.arc.three_point']
# (3) a tidy-up that fails
box = cq.Solid.makeBox(10, 10, 10).fuse(cq.Solid.makeBox(10, 10, 10, cq.Vector(10, 0, 0)))
out['clean'] = len(F._clean(box).Faces())
orig = cq.Shape.clean
def boom(self):
    raise RuntimeError('Courbes non jointives')
cq.Shape.clean = boom
kept = F._clean(box)
cq.Shape.clean = orig
out.update(kept=len(kept.Faces()), kept_valid=kept.isValid(), kept_same=kept is box)
cmds3 = [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': 'S', 'offset': '0'}}, {'command': 'sketch.line', 'params': {'points': [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]}},
         {'command': 'sketch.finish', 'params': {}}, {'command': 'solid.extrude', 'params': {'distance': 5, 'operation': 'new', 'name': 'A'}},
         {'command': 'sketch.create', 'params': {'plane': 'XY', 'name': 'T', 'offset': '5'}}, {'command': 'sketch.line', 'params': {'points': [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]}},
         {'command': 'sketch.finish', 'params': {}}, {'command': 'solid.extrude', 'params': {'distance': 5, 'operation': 'join', 'name': 'B'}}]
cq.Shape.clean = boom
try:
    b3 = F.replay(cmds3)
    out['replay'] = [b3.isValid(), round(b3.Volume(), 3)]
except Exception as e:
    out['replay'] = str(e)
cq.Shape.clean = orig
print(json.dumps(out, default=str))
`], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop());
ok(r.plane && JSON.stringify(r.plane) === '[[0,1,0],[0,0,1]]', 'a side whose longest wall slopes is still drawn square to the other sides: ' + JSON.stringify(r.plane));
ok(r.tied && r.tied.length === 1 && /^x_y_\d+$/.test(r.tied[0].name), 'the corner a hair above the other side\'s level is tied to that level by name: ' + JSON.stringify(r.tied));
ok(r.pts.some(q => q[1] === r.tied[0].name) && !r.pts.some(q => /^20\.00/.test(String(q[1]))), 'and drawn with that name, not with its own number: ' + JSON.stringify(r.pts));
ok(r.valid && r.faces === 5 && r.small === 0, `the sides meet in a clean wedge: ${r.faces} faces, none a sliver`);
ok(Math.abs(r.volume - 12000) < 0.01, 'of the designed volume: ' + r.volume);
ok(r.ends.length === 2 && r.ends[0].join() === r.ends[1].join() && /^x_\d+$/.test(r.ends[0][0]), 'a corner where an arc meets a wall is written the same on both levels, on the wall\'s named position: ' + JSON.stringify(r.ends));
ok(r.clean === 6, 'faces in one surface are merged as before: ' + r.clean);
ok(r.kept > 6 && r.kept_valid && r.kept_same, 'a body the kernel cannot tidy stays as it is, and valid');
ok(Array.isArray(r.replay) && r.replay[0] === true && Math.abs(r.replay[1] - 1000) < 1e-6, 'and the replay goes on with it: ' + JSON.stringify(r.replay));
console.log(`t149_list_corners_unit: ${n} passed`);
