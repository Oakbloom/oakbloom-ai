// 2.210: the pocket under a lip (t208_room_corners) on a scan with noise. On a real scan the rooms of one pocket were
// read a little differently at each wall: a hidden wall left out because a third of its points look more than 5
// degrees off it, a rounding found at one wall's end and missed at the next, four corners of four sizes within half a
// millimetre, the lip's underside at four heights, a room's floor 0.02 above the pocket's. Each left slivers, and the
// whole shape was thrown away (the old thick corners stayed). Now one pocket is one design: its walls share the
// corner size, the rounding along the floor, and their ends; ends take the part's own faces; a floor rounding a little
// wider than the lip is deep ends at the opening's wall; and the cut takes faces a few hundredths apart as one, but
// only when it would end with slivers. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t209_pocket_noise_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't209n-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, struct, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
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

def wrong(a, b, box, n=6000):                              # mm3 in the box that is part in one and air in the other
    import random
    rnd = random.Random(7)
    pts = [cq.Vector(*[rnd.uniform(box[i], box[i + 3]) for i in range(3)]) for _ in range(n)]
    return sum(1 for q in pts if a.isInside(q, 1e-6) != b.isInside(q, 1e-6)) / n * (box[3] - box[0]) * (box[4] - box[1]) * (box[5] - box[2])

def built(stl, name, off, real, box):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(stl, name + '.step', name + '.stl', None, log.append, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err'), 'one': [l for l in log if 'cut as one shape' in l], 'not': [l for l in log if 'as one shape not kept' in l]}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        cyl = [(f._geomAdaptor().Cylinder(), f) for f in s.Faces() if f.geomType() == 'CYLINDER']
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), wrong=wrong(real, s, box),
                 hair=sum(1 for f in s.Faces() if f.Area() < 0.5 and f.Area() < 0.05 * max(f.BoundingBox().xlen, f.BoundingBox().ylen, f.BoundingBox().zlen)),
                 upright=sorted(round(c.Radius(), 2) for c, f in cyl if abs(c.Axis().Direction().Z()) > 0.999 and f.BoundingBox().zlen > 5.0))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=900).stdout.strip().split('\\n')[-1]
    return o

out = {}
# the pocket of t208_room_corners: 34 x 42, from 7 to 19, corners of r 6, a rounding of r 2.5 along its floor, under
# a lip 2 mm deep; one wall has two gaps with a floor 3 mm above the pocket's
b = cq.Workplane('XY').rect(130, 50).extrude(26).edges('|Z').fillet(9)
room = cq.Workplane('XY').workplane(offset=7).center(-44, 0).rect(34, 42).extrude(12).edges('|Z').fillet(6)
b = b.cut(room.faces('<Z').edges().fillet(2.5))
b = b.cut(cq.Workplane('XY').workplane(offset=18).center(-44, 0).rect(30, 38).extrude(8).edges('|Z').fillet(4))
b = b.cut(cq.Workplane('XY').center(18, 0).rect(64, 38).extrude(26).edges('|Z').fillet(3))
for y in (-13, 13):
    b = b.cut(cq.Workplane('XY').workplane(offset=10).center(-21, y).rect(16, 5).extrude(16))
for x, y in ((-20.5, -22), (-20.5, 22), (56, 0), (-20.5, 0)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.0).extrude(26))
cq.exporters.export(b, 'clean_in.stl', tolerance=0.01, angularTolerance=0.1)
noisy('clean_in.stl', 'noisy_in.stl')
WB = (-64, -24, 6, -10, 24, 20)
out['true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}
out['noisy'] = built('noisy_in.stl', 'noisy', '', b.val(), WB)
noisy('clean_in.stl', 'noisy2_in.stl', seed=1)
out['noisy2'] = built('noisy2_in.stl', 'noisy2', '', b.val(), WB)
out['old'] = built('noisy_in.stl', 'old', 'roomalike,roomown,roomcells,cutfuzz', b.val(), WB)
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 3000000 }).trim().split('\n').pop());
{ const g = r.noisy, f = r.old, t = r.true;
  ok(!g.err && g.valid, 'the noisy pocket builds: ' + g.err);
  ok(g.one.length === 1 && g.not.length === 0 && /[34] wide corner roundings/.test(g.one[0]), 'its rooms are cut as one shape, with their wide corner roundings: ' + JSON.stringify([g.one, g.not]));
  ok(g.upright.filter(x => Math.abs(x - 6) < 0.16).length >= 4, 'the corners are roundings of about r 6, of one size: ' + JSON.stringify(g.upright));
  ok(new Set(g.upright.filter(x => Math.abs(x - 6) < 0.16)).size === 1, 'all of one size: ' + JSON.stringify(g.upright));
  ok(g.wrong < 150, `round the pocket the part is the real one (${g.wrong.toFixed(0)} mm3 stand wrong)`);
  ok(g.hair === 0 && g.faces <= t.faces + 12, `no sliver, and few more faces than the real part (${g.hair} slivers, ${g.faces} faces against ${t.faces})`);
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 2, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(!f.err && f.one.length === 0 && f.wrong > g.wrong + 300, `without the rules the shape is thrown away and the corners stay thick (${f.wrong.toFixed(0)} mm3 wrong against ${g.wrong.toFixed(0)})`); }
{ const g = r.noisy2;     // other noise: here the low rooms beside the gaps end where a corner rounding begins, with a crescent of air behind
  ok(!g.err && g.valid && g.one.length === 1 && g.not.length === 0 && /[34] wide corner roundings/.test(g.one[0]), 'with other noise the rooms are one shape too: ' + JSON.stringify([g.err, g.one, g.not]));
  ok(g.hair === 0 && g.wrong < 150, `and the part is the real one round the pocket (${g.hair} slivers, ${(g.wrong || 0).toFixed(0)} mm3 stand wrong)`); }
console.log('t209_pocket_noise_unit: ' + n + ' passed');
