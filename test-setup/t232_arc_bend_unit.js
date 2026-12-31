// Add-on 1.1: an arc of the outline whose wall in the scan does not turn is a straight wall. Seen on a rough scan of an
// L bracket: the foot's 4 mm end wall was traced with its corners worn round and drawn as a shallow arc, so the part's
// length and the foot's thickness had no straight wall to be named from, and the user's "make the foot thicker" changed
// another wall. The scan's own wall normals tell the two apart: along a real arc they turn by the arc's angle, along a
// flat wall they do not. Only the end of an arm is looked at (an arc between two long straight walls that run back the
// way the other came). Tested on the rule itself, with made-up wall points: a flat end wall with noise becomes a line
// square to its normals; a real rounded end stays an arc; switched off, nothing changes. Needs CQ_PY=<python with numpy>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t232_arc_bend_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, math; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, oak_levels as L
rng = np.random.default_rng(4)

def wall(kind, w=5.0, r=5.6, n=3000, z=(0.0, 20.0), noise=0.12, nn=12.0):
    """Scan points of an end wall 'w' wide at y = 40 between x = 0 and w, looking along +y: flat, or a real arc of radius r."""
    x = rng.uniform(0, w, n)
    if kind == 'flat':
        y = np.full(n, 40.0)
        a = np.zeros(n)
    else:
        cy = 40.0 - math.sqrt(r * r - (w / 2) ** 2)
        a = np.arcsin((x - w / 2) / r)
        y = cy + r * np.cos(a)
    a = a + np.radians(rng.normal(0, nn, n))               # rough normals
    N = np.c_[np.sin(a), np.cos(a), rng.normal(0, 0.05, n)]
    P = np.c_[x, y + rng.normal(0, noise, n), rng.uniform(z[0], z[1], n)]
    return P, N

def arc(w=5.0, r=5.6):                                     # what the trace drew: a shallow arc over the whole end
    cy = 40.0 - math.sqrt(r * r - (w / 2) ** 2)
    aa = np.linspace(-math.asin(w / 2 / r), math.asin(w / 2 / r), 9)
    pts = np.c_[w / 2 + r * np.sin(aa), cy + r * np.cos(aa)]
    return {'kind': 'arc', 'c': np.array([w / 2, cy]), 'r': r, 'pts': pts, 'v0': pts[0], 'v1': pts[-1]}

def run(kind, off='', alone=False):
    os.environ['OAK_OFF'] = off
    P, N = wall(kind)
    # the arm's two long walls, up along x = 0 and back down along x = 5 (alone=True: the arc with no such walls beside it)
    la = {'kind': 'line', 'p': np.array([0.0, 25.0]), 'd': np.array([0.0, 1.0]), 'len': 30.0, 'v0': np.array([0.0, 10.0]), 'v1': np.array([0.0, 40.0])}
    lb = {'kind': 'line', 'p': np.array([5.0, 25.0]), 'd': np.array([0.0, -1.0]), 'len': 30.0, 'v0': np.array([5.0, 40.0]), 'v1': np.array([5.0, 10.0])}
    c = {'prims': [arc()] if alone else [la, arc(), lb], 'walls': [(0.0, 20.0)]}
    log = []
    k = L.arc_bend([c], P, N, log.append)
    os.environ['OAK_OFF'] = ''
    p = c['prims'][0 if alone else 1]
    out = {'n': k, 'kind': p['kind'], 'log': log}
    if p['kind'] == 'line':
        out.update(d=[float(v) for v in p['d']], y=float(p['p'][1]), v0=[float(v) for v in p['v0']], v1=[float(v) for v in p['v1']])
    return out

print(json.dumps({'flat': run('flat'), 'round': run('round'), 'off': run('flat', 'arcbend'), 'alone': run('flat', alone=True)}))
`], { encoding: 'utf8', maxBuffer: 1 << 26 }));
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r));
ok(r.flat.n === 1 && r.flat.kind === 'line', 'a flat end wall drawn as an arc becomes a line');
ok(Math.abs(r.flat.d[1]) < 0.02, 'the line is square to the wall\'s own normals (' + r.flat.d + ')');
ok(Math.abs(r.flat.y - 40) < 0.03, 'and lies on the wall (y ' + r.flat.y + ')');
ok(Math.abs(r.flat.v0[1] - 40) < 0.05 && Math.abs(r.flat.v1[1] - 40) < 0.05 && Math.abs(Math.abs(r.flat.v1[0] - r.flat.v0[0]) - 5) < 0.1, 'its ends are the arc\'s ends, on the line');
ok(r.flat.log.length === 1 && /does not turn/.test(r.flat.log[0]), 'the log says so');
ok(r.round.n === 0 && r.round.kind === 'arc', 'a real rounded end stays an arc');
ok(r.alone.n === 0 && r.alone.kind === 'arc', 'an arc that is not the end of an arm (no two long walls beside it) is left alone');
ok(r.off.n === 0 && r.off.kind === 'arc', 'switched off (OAK_OFF=arcbend): as before');
console.log('t232_arc_bend_unit: ' + n + ' passed');
