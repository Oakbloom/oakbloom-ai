// 2.183: one side of a part that is built from its sides. When a wall drawn a few degrees off (or slanted edges) has
// pulled the walls' direction away and it is taken again from the walls that agree (2.173), a direction within 0.3
// degrees of the maps' own axes is put exactly on them. A hair of 0.02 degrees left steps of 0.08 mm where that
// side's walls meet another side's: the race bracket went from 155 to 185 faces. A part of plain levels keeps the
// direction its walls have. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t183_side_direction_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, os, json, math
sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np
import oak_levels as L
def lines(turn):
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    R = np.array([[c, -s], [s, c]])
    pr = []
    for (x0, y0), (x1, y1) in (((0, 0), (10, 0)), ((10, 0), (10, 9)), ((10, 9), (0.7, 9)), ((0.7, 9), (0, -2)), ((0, -2), (0, 0))):
        v0, v1 = R @ np.array([x0, y0], float), R @ np.array([x1, y1], float)
        ln = float(np.linalg.norm(v1 - v0))
        pr.append({'kind': 'line', 'p': (v0 + v1) / 2, 'd': (v1 - v0) / ln, 'len': ln, 'v0': v0, 'v1': v1})
    return [{'prims': pr}]
out = {}
for name, off, sides, turn in (('side', '', True, 0.1), ('levels', '', False, 0.1), ('off', 'dironaxis', True, 0.1), ('far', '', True, 0.6)):
    os.environ['OAK_OFF'] = off
    L.snap(lines(turn), lambda s: None, sides=sides)
    out[name] = math.degrees(float(L.snap.t0))
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
ok(r.side === 0, `a side's walls 0.1 degrees off the axes, one wall drawn off: the direction is the axes' own (${r.side})`);
ok(Math.abs(r.levels - 0.1) < 0.03, `a part of plain levels keeps its walls' direction (${r.levels.toFixed(3)})`);
ok(Math.abs(r.off - 0.1) < 0.03, `without the step the side keeps the hair (${r.off.toFixed(3)})`);
ok(Math.abs(r.far - 0.6) < 0.03, `walls 0.6 degrees off the axes stay there (${r.far.toFixed(3)})`);
console.log('t183_side_direction_unit: ' + n + ' passed');
