// Add-on 1.1: a plain plate on a rough scan is built lying flat. A plate with rounded corners and two holes, scanned
// with a little noise on fine triangles, was built on its side: the direction of the levels is the one along which
// most of the surface is level or upright, and a noisy triangle of a flat face passes for upright more easily than
// for level, so a direction along the plate scored best. The rounded corners were lost, the holes came "from the
// side", and the thickness was named as a size across the plate. Now, when the direction the part's two big views
// look scores nearly as well, it is built too, and it is the part when it is closer to the scan.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t233_plate_way_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't233p-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, struct, re; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})

def noisy(src, dst, size=0.8, amp=0.02, seed=3):
    """The mesh with its triangles split to under 'size' and every point moved along its normal: noise of 'amp' (one
    standard deviation) and a slow warp of a few hundredths, as a scanner leaves them."""
    raw = open(src, 'rb').read()
    n = struct.unpack('<I', raw[80:84])[0]
    T = np.frombuffer(raw, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n, offset=84)['v'].astype(float)
    while True:
        e = np.linalg.norm(T - np.roll(T, -1, axis=1), axis=2)      # each triangle's edges 0-1, 1-2, 2-0
        long_ = e.max(1) > size
        if not long_.any():
            break
        A, k = T[long_], e[long_].argmax(1)
        i = np.arange(len(A))
        a, b, c = A[i, k], A[i, (k + 1) % 3], A[i, (k + 2) % 3]
        m = 0.5 * (a + b)
        T = np.concatenate([T[~long_], np.stack([a, m, c], 1), np.stack([m, b, c], 1)])
    V, inv = np.unique(np.round(T.reshape(-1, 3), 5), axis=0, return_inverse=True)
    F = inv.reshape(-1, 3)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    vn = np.zeros_like(V)
    for q in range(3):
        np.add.at(vn, F[:, q], fn)
    vn /= np.maximum(np.linalg.norm(vn, axis=1), 1e-12)[:, None]
    rng = np.random.default_rng(seed)
    d = rng.normal(0, amp, len(V)) + 0.02 * np.sin(V[:, 0] / 17.0) + 0.015 * np.cos(V[:, 1] / 11.0)
    V = V + vn * d[:, None]
    out = np.zeros(len(F), dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]))
    out['v'] = V[F]
    with open(dst, 'wb') as f:
        f.write(b'noisy'.ljust(80, b' ') + struct.pack('<I', len(F)) + out.tobytes())


def built(stl, name, off):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(stl, name + '.step', name + '.stl', None, log.append, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err'), 'along': [l.strip() for l in log if l.strip().startswith('levels along')]}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        cyl = [f._geomAdaptor().Cylinder() for f in s.Faces() if f.geomType() == 'CYLINDER']
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), radii=sorted(round(c.Radius(), 1) for c in cyl),
                 sizes=dict(re.findall(r'^([a-z_0-9]+) = ([-0-9.]+)', open(name + '.py').read(), re.M)))
    return o

b = cq.Workplane('XY').box(56, 38, 5.5).edges('|Z').fillet(5).faces('>Z').workplane().pushPoints([(-16, 0), (16, 0)]).hole(7)
cq.exporters.export(b, 'plate_in.stl', tolerance=0.01, angularTolerance=0.1)
noisy('plate_in.stl', 'rough_in.stl', size=0.3, amp=0.02, seed=3)
print(json.dumps({'true': {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}, 'plate': built('rough_in.stl', 'plate', ''), 'off': built('rough_in.stl', 'off', 'plateway')}))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 3000000 }).trim().split('\n').pop());
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r));
{ const g = r.plate, f = r.off, t = r.true;
  ok(!g.err && g.valid, 'the rough plate builds: ' + g.err);
  ok(/^levels along z taken: closer to the scan/.test(g.along[g.along.length - 1]), 'the direction through the plate is built too and taken: ' + JSON.stringify(g.along));
  ok(g.faces === t.faces, `it has the real plate's faces (${g.faces}, real ${t.faces})`);
  ok(g.radii.filter(x => Math.abs(x - 5) < 0.2).length === 4, 'its four corners are rounded (r 5): ' + JSON.stringify(g.radii));
  ok(Math.abs(g.sizes.thickness - 5.5) < 0.1 && Math.abs(g.sizes.size_x - 56) < 0.1 && Math.abs(g.sizes.size_y - 38) < 0.1, 'thickness, length and width are named: ' + JSON.stringify(g.sizes));
  ok(Math.abs(g.sizes.hole_1_d - 7) < 0.1 && Math.abs(g.sizes.pattern_1_dx - 32) < 0.05 && !('side_hole_1_d' in g.sizes), 'the two holes are holes from above, a pattern 32 apart: ' + JSON.stringify(g.sizes));
  ok(Math.abs(g.volume - t.volume) < 0.015 * t.volume, `the volume is the plate's within 1.5 % (the noise makes it 0.06 thicker) (${g.volume.toFixed(0)}, real ${t.volume.toFixed(0)})`);
  ok(!f.err && f.faces < t.faces && 'side_hole_1_d' in f.sizes, 'switched off (OAK_OFF=plateway) it lies on its side as before: ' + JSON.stringify([f.faces, f.sizes])); }
fs.rmSync(dir, { recursive: true, force: true });
console.log('t233_plate_way_unit: ' + n + ' passed');
