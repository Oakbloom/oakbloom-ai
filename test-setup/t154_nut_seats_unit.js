// 2.154: a nut's seat. Traced on a side's height map the six short walls of a nut trap pass for a circle, and a nut's
// seat at one end of a bolt hole and the bolt head's round seat at the other are ONE outline to the side that sees
// them, so both came out round (the Prusa Y belt idler). oak_levels.flat_seats looks at every round hole wall of the
// finished part: when the scan's points there lie on n flat walls, all alike, the hole is cut to them.
// Here: a block with two bolt holes. One has a six-sided seat, one a round seat. The body is drawn with BOTH seats
// round, as a side's map would; the scan is the true part. The six-sided seat must be cut six-sided, to its own size and
// depth, and the round one must stay round. Then the same along another direction, the seat's flats found again from
// the design script's cut, and what must not pass for a nut's seat.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t154_nut_seats_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
def block():
    return cq.Workplane('XY').box(40, 24, 12, centered=(True, True, False)).faces('>Z').workplane().pushPoints([(-10, 0), (10, 0)]).hole(3.4)
hexa = cq.Workplane('XY').workplane(offset=8).center(-10, 0).polygon(6, 5.5 / math.cos(math.pi / 6)).extrude(4)
true = block().cut(hexa).cut(cq.Workplane('XY').workplane(offset=8).center(10, 0).circle(3.0).extrude(4)).val()
drawn = block().cut(cq.Workplane('XY').workplane(offset=8).center(-10, 0).circle(2.9).extrude(4)).cut(cq.Workplane('XY').workplane(offset=8).center(10, 0).circle(3.0).extrude(4)).val()
def scan(shape, n=200000, seed=1):
    v, t = shape.tessellate(0.005, 0.05)
    V = np.array([[q.x, q.y, q.z] for q in v]); T = np.array(t)
    A, B, C = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    N = np.cross(B - A, C - A); ar = np.linalg.norm(N, axis=1) / 2; N = N / np.maximum(2 * ar[:, None], 1e-12)
    rng = np.random.default_rng(seed); k = rng.choice(len(T), n, p=ar / ar.sum())
    u, w = rng.random(n), rng.random(n); f = u + w > 1; u[f], w[f] = 1 - u[f], 1 - w[f]
    return A[k] + u[:, None] * (B[k] - A[k]) + w[:, None] * (C[k] - A[k]), N[k]
P, N = scan(true)
out = {'true': true.Volume(), 'drawn': drawn.Volume()}
log = []
b, cuts = L.flat_seats(drawn, P, N, log.append)
out['z'] = {'volume': b.Volume(), 'valid': bool(b.isValid()), 'faces': len(b.Faces()), 'faces0': len(drawn.Faces()), 'cuts': [c['poly'] for c in cuts], 'log': log,
            'cyl': sorted(round(f.Area(), 1) for f in b.Faces() if f.geomType() == 'CYLINDER')}
again = L.cut_boxes(drawn, [dict(poly=dict(c['poly'])) for c in cuts])            # as the design script cuts it
out['again'] = {'volume': again.Volume(), 'faces': len(again.Faces())}
rot = lambda s: s.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 1, 0), 90)            # the same part with its holes along x
P2, N2 = scan(rot(true))
b2, cuts2 = L.flat_seats(rot(drawn), P2, N2)
out['x'] = {'volume': b2.Volume(), 'valid': bool(b2.isValid()), 'faces': len(b2.Faces()), 'cuts': [c['poly'] for c in cuts2]}
b3, cuts3 = L.flat_seats(true, P, N)                                             # drawn right already: nothing to do
out['right'] = {'cuts': len(cuts3), 'faces': len(b3.Faces()), 'faces0': len(true.Faces())}
Pn = P + np.random.default_rng(5).normal(0, 0.03, P.shape)                       # a scan with noise
b4, cuts4 = L.flat_seats(drawn, Pn, N)
out['noise'] = {'volume': b4.Volume(), 'cuts': [c['poly'] for c in cuts4]}
thin = cq.Workplane('XY').box(40, 6.2, 12, centered=(True, True, False)).faces('>Z').workplane().pushPoints([(-10, 0)]).hole(3.4)   # a seat with next to no wall beside it
b5, cuts5 = L.flat_seats(thin.cut(cq.Workplane('XY').workplane(offset=8).center(-10, 0).circle(2.9).extrude(4)).val(), *scan(thin.cut(hexa).val()))
out['thin'] = len(cuts5)
t = np.linspace(0, 2 * math.pi, 4000, endpoint=False)
circ = np.c_[np.cos(t), np.sin(t)]
out['round'] = L.flats_round(3 * circ, -circ, np.zeros(2), 3.0) is None
print(json.dumps(out, default=float))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T154_LOG) console.log(JSON.stringify(r, null, 1));
const z = r.z, c = z.cuts[0] || {};
ok(z.cuts.length === 1 && z.log.filter(l => l.includes("a nut's seat")).length === 1, 'one hole is a nut\'s seat, the round seat is not: ' + JSON.stringify(z.log));
ok(c.n === 6 && Math.abs(c.af - 5.5) < 0.03, `six walls, 5.5 across the flats: ${c.n}, ${c.af}`);
ok(Math.abs(c.p[0] + 10) < 0.02 && Math.abs(c.p[1]) < 0.02 && Math.abs(c.p[2] - 8) < 1e-6 && Math.abs(c.len - 4.5) < 1e-6, 'from its floor to past its mouth, about the bolt hole: ' + JSON.stringify(c));
ok(z.valid && Math.abs(z.volume - r.true) < 0.002 * r.true && Math.abs(r.drawn - r.true) > 3 * Math.abs(z.volume - r.true), `the part with it is the real part: ${z.volume} against ${r.true} (drawn round: ${r.drawn})`);
ok(z.faces === z.faces0 + 5, `six flat walls in place of one round one, and no slivers: ${z.faces0} -> ${z.faces} faces`);
ok(Math.abs(r.again.volume - z.volume) < 1e-6 * z.volume && r.again.faces === z.faces, `the design script's cut gives the same part: ${r.again.volume}, ${r.again.faces} faces`);
ok(r.x.cuts.length === 1 && r.x.valid && Math.abs(r.x.volume - r.true) < 0.002 * r.true && r.x.faces === z.faces, `the same with the holes along x: ${r.x.cuts.length} cut, volume ${r.x.volume}, ${r.x.faces} faces`);
ok(r.right.cuts === 0 && r.right.faces === r.right.faces0, 'a seat drawn six-sided already is left alone: ' + JSON.stringify(r.right));
ok(r.noise.cuts.length === 1 && Math.abs(r.noise.cuts[0].af - 5.5) < 0.05 && Math.abs(r.noise.volume - r.true) < 0.003 * r.true, 'found in a scan with noise too: ' + JSON.stringify(r.noise.cuts.map(q => q.af)));
ok(r.thin === 0, 'a seat with no wall to speak of beside it is left as it is: ' + r.thin);
ok(r.round === true, 'a round wall is no nut\'s seat');
console.log(`t154_nut_seats_unit: ${n} passed`);
