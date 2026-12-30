// 2.157: feature lists of scan builds. A sloping flat face that stands on a level (oak_levels' 'hosted' patch with a
// drawn outline: the ramp of the Prusa belt idler) is written as a plane, a sketch a millimetre clear of that level
// and a cut or a join up to the plane; its outline ends on the line where the plane meets the level. Other kinds
// (a round outline, a sunk one under a higher level) are still not written. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t157_ramp_list_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import oak_features as F
ln = lambda *p: [('line', list(p[i]), list(p[i + 1])) for i in range(len(p) - 1)]
one = [{'pair': (-1, 0), 'pieces': ln((0, 0), (40, 0), (40, 30), (0, 30), (0, 0))}]
two = [{'pair': (-1, 0), 'pieces': ln((0, 30), (0, 0), (40, 0), (40, 30))}, {'pair': (0, 1), 'pieces': ln((40, 30), (0, 30))}, {'pair': (-1, 1), 'pieces': ln((0, 30), (0, 40), (40, 40), (40, 30))}]
def part(a, c, zmin, zmax, top=(20.0,), regs=([0, 0],), chains=one, loops=None):
    g = {'BASE': 0.0, 'TOP': list(top), 'BOTTOM': [0.0], 'REGIONS': [list(q) for q in regs], 'CHAINS': chains,
         'EXTRA': {'hosted': [{'surf': {'kind': 'plane', 'a': a, 'b': 0.0, 'c': c, 'side': 'top'}, 'lo': 0, 'hi': None, 'zmin': zmin, 'zmax': zmax, 'cap': None,
                               'loops': loops or [[[[8, 5], [40, 5], [40, 25], [8, 25]]]]}], 'tsurf': [None] * len(top), 'bsurf': [None], 'zmed': [], 'areas': [], 'fstrips': []}}
    names = [f'top_{i + 1}' for i in range(len(top))]
    g.update({k: v for k, v in zip(names, top)})
    cmds, left = F._levels(g, names)
    b = F.replay(cmds)
    sk = [c['params'] for c in cmds if c['command'] in ('sketch.create', 'sketch.line')]
    ex = [c['params'] for c in cmds if c['command'] == 'solid.extrude']
    return {'left': left, 'vol': b.Volume(), 'faces': len(b.Faces()), 'valid': b.isValid(), 'solids': len(b.Solids()), 'sk': sk, 'ex': ex}
print(json.dumps({'sunk': part(-0.5, 25.0, 5.0, 20.0), 'raised': part(0.5, 15.0, 20.0, 35.0),
                  'under': part(-0.5, 25.0, 5.0, 20.0, (20.0, 30.0), ([0, 0], [1, 0]), two),
                  'round': part(-0.5, 25.0, 5.0, 20.0, loops=[{'circle': [20.0, 15.0, 6.0]}])}))
`], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop());
const last = (a, k) => a[a.length - k];
let p = r.sunk;
ok(!p.left.length && p.valid && p.solids === 1, 'a ramp sunk into the top level is written: ' + JSON.stringify(p.left));
ok(Math.abs(p.vol - 19500) < 1e-3 && p.faces === 9, 'the list replays to the block less the wedge: ' + p.vol + ', ' + p.faces + ' faces');
ok(last(p.ex, 1).name === 'Ramp1' && last(p.ex, 1).operation === 'cut' && last(p.ex, 1).direction === 'negative' && last(p.ex, 1).to.plane === 'Ramp1Plane', 'as a cut down to its plane: ' + JSON.stringify(last(p.ex, 1)));
ok(last(p.sk, 2).name === 'Ramp1Sketch' && last(p.sk, 2).offset === 'top_1 + 1', 'from a sketch a millimetre over the level, by its name: ' + last(p.sk, 2).offset);
ok(JSON.stringify(last(p.sk, 1).points) === '[[10,5],[40,5],[40,25],[10,25]]', 'its outline ends on the line where the plane meets the level: ' + JSON.stringify(last(p.sk, 1).points));
p = r.raised;
ok(!p.left.length && p.valid && p.solids === 1 && Math.abs(p.vol - 28500) < 1e-3, 'a ramp raised on the level: the block and the wedge: ' + p.vol);
ok(last(p.ex, 1).operation === 'join' && last(p.ex, 1).direction === 'positive' && last(p.sk, 2).offset === 'top_1 - 1', 'as a join up to its plane from inside the part: ' + JSON.stringify(last(p.ex, 1)));
p = r.under;
ok(p.left.some(l => /sloping, curved and free-form faces/.test(l)) && !p.ex.some(e => e.name === 'Ramp1'), 'sunk under a higher level: not written, and the list says so: ' + JSON.stringify(p.left));
p = r.round;
ok(p.left.some(l => /sloping, curved and free-form faces/.test(l)) && !p.ex.some(e => e.name === 'Ramp1'), 'a round outline: not written as before');
console.log(`t157_ramp_list_unit: ${n} passed`);
