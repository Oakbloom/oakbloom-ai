// 2.159: the check of a feature list (oak_features.replay). This kernel's cut or join can come back EMPTY on a body
// that an intersection of sides left (the Prusa belt holder's nut seat: the replay ended as a 35 mm3 crumb and a
// right list was thrown away). An empty result is tried again (on a copy, with a hair of tolerance, with the tool
// mended) before it is believed. The kernel's fault is played here by a cut and a join that fail the first times.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t159_replay_retry_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
sk = lambda name, off, pts: [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': name, 'offset': off}},
                             {'command': 'sketch.line', 'params': {'points': pts, 'closed': True}}, {'command': 'sketch.finish', 'params': {}}]
cmds = (sk('S1', '0', [[0, 0], [40, 0], [40, 30], [0, 30]]) + [{'command': 'solid.extrude', 'params': {'distance': 10, 'operation': 'new', 'name': 'Block'}}]
        + sk('S2', '10', [[5, 5], [15, 5], [15, 15], [5, 15]]) + [{'command': 'solid.extrude', 'params': {'distance': 4, 'direction': 'negative', 'operation': 'cut', 'name': 'Pocket'}}]
        + sk('S3', '10', [[25, 5], [35, 5], [35, 15], [25, 15]]) + [{'command': 'solid.extrude', 'params': {'distance': 5, 'operation': 'join', 'name': 'Boss'}}])
out = {'plain': F.replay(cmds).Volume()}
cut0, fuse0 = cq.Shape.cut, cq.Shape.fuse
def run(fails):
    left = {'cut': fails, 'fuse': fails}; calls = {'cut': 0, 'fuse': 0}
    def flaky(kind, real):
        def f(self, *a, **k):
            calls[kind] += 1
            if left[kind] > 0 and self.Volume() > 11000:      # (only the block's own cut and join, not the sketches' inner work)
                left[kind] -= 1
                return cq.Compound.makeCompound([])
            return real(self, *a, **k)
        return f
    cq.Shape.cut, cq.Shape.fuse = flaky('cut', cut0), flaky('fuse', fuse0)
    try:
        b = F.replay(cmds)
        return {'vol': b.Volume(), 'solids': len(b.Solids()), 'valid': b.isValid()}
    except Exception as e:
        return {'vol': 0.0, 'solids': 0, 'valid': False, 'err': str(e)[:80]}
    finally:
        cq.Shape.cut, cq.Shape.fuse = cut0, fuse0
out['once'], out['twice'], out['always'] = run(1), run(2), run(99)
# a cut that truly takes the whole body away is not tried again into something else
whole = cmds[:4] + sk('S4', '10', [[-1, -1], [41, -1], [41, 31], [-1, 31]]) + [{'command': 'solid.extrude', 'params': {'distance': 12, 'direction': 'negative', 'operation': 'cut', 'name': 'All'}}]
try:
    out['whole'] = len(F.replay(whole).Solids())
except Exception as e:
    out['whole'] = 0
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop());
const want = 40 * 30 * 10 - 10 * 10 * 4 + 10 * 10 * 5;
ok(Math.abs(r.plain - want) < 1e-6, 'the list replays to the block, less its pocket, with its boss: ' + r.plain);
ok(Math.abs(r.once.vol - want) < 1e-6 && r.once.solids === 1 && r.once.valid, 'a cut and a join that come back empty once: tried again, the same part: ' + JSON.stringify(r.once));
ok(Math.abs(r.twice.vol - want) < 1e-6 && r.twice.solids === 1, 'empty twice: the third way still gives the part: ' + JSON.stringify(r.twice));
ok(r.always.solids === 0 || Math.abs(r.always.vol - want) > 1, 'empty every time: the replay is not the part (the list is then not kept): ' + JSON.stringify(r.always));
ok(r.whole === 0, 'a cut that truly takes the whole body is left as it is: ' + r.whole);
console.log(`t159_replay_retry_unit: ${n} passed`);
