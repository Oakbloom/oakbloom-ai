// 2.150: two faults found on twenty printed parts of another designer (Prusa i3 MK3S), none seen before.
// 1. A round cover whose centre hole has four small lugs in it was built with the hole CLOSED: the turned build fills
//    a hole on the axis whose wall is not round, to cut it in its own shape, and when that shape was not read nothing
//    was cut at all. Now such a hole is cut round, as wide as its wall, and the part says that the lugs are left out.
// 2. A six-sided opening cut in from another side than the levels' (a nut's hexagon through a plate that is drawn from
//    its side) was built as a round hole. Now its walls are read as n equal flat ones and cut as that prism, in the
//    part, in its design script and in its feature list.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t150_openings_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't150-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_turned as T, oak_levels as L, oak_skin as S, oak_features as F
d = ${JSON.stringify(dir)}
def save(b, n):
    cq.exporters.export(b, os.path.join(d, n + '.stl'), tolerance=0.01, angularTolerance=0.05)
    return os.path.join(d, n + '.stl')
out = {}
# 1. a cone ring, its hole with four lugs
c = cq.Workplane('XY').circle(16).extrude(1.5).faces('>Z').workplane().circle(16).workplane(offset=6).circle(9).loft(combine=True)
c = c.cut(cq.Workplane('XY').workplane(offset=-1).circle(7).extrude(10))
for i in range(4):
    c = c.union(cq.Workplane('XY').workplane(offset=3).center(6.4 * math.cos(math.radians(90 * i)), 6.4 * math.sin(math.radians(90 * i))).rect(1.6, 1.6).extrude(4.5))
log = []
t = T.build(save(c, 'cover'), os.path.join(d, 'cover.step'), os.path.join(d, 'cover-b.stl'), log=log.append, design=os.path.join(d, 'cover.py'))
b = cq.importers.importStep(os.path.join(d, 'cover.step')).val() if not t.get('err') else None
bb = b.BoundingBox() if b else None
out['cover'] = dict(t, log=log, true_volume=c.val().Volume(), axis_inside=bool(b.isInside(((bb.xmin + bb.xmax) / 2, (bb.ymin + bb.ymax) / 2, (bb.zmin + bb.zmax) / 2))) if b else None)
C = json.load(open(os.path.join(d, 'cover-features.json')))['commands'] if os.path.exists(os.path.join(d, 'cover-features.json')) else []
out['cover_list'] = {'n': len(C), 'volume': T.replay(C).Volume() if C else 0}
# 2. a block drawn along z, a hexagon of 8 mm across flats through it along y and a round hole of 6 mm beside it
blk = cq.Workplane('XY').box(40, 12, 20, centered=(True, True, False))
hexa = cq.Workplane('XZ').workplane(offset=-10).center(-9, 10).polygon(6, 8 / math.cos(math.pi / 6)).extrude(20)
rnd = cq.Workplane('XZ').workplane(offset=-10).center(9, 10).circle(3).extrude(20)
part = blk.cut(hexa).cut(rnd)
v, t = part.val().tessellate(0.01, 0.05)                 # (the scan in the block's own frame: levels along z, the openings along y)
Tb = np.array([[q.x, q.y, q.z] for q in v])[np.array(t)]
Nb, Ab = S.normals_areas(Tb)
m = {'T': Tb, 'N': Nb, 'A': Ab}
log = []
nb, hs, bx = L.cross_cuts(blk.val(), m, log.append)
polys = [g['poly'] for g in bx if g.get('poly') and g.get('cut')]
out['block'] = {'log': log, 'holes': [round(2 * h['r'], 2) for h in hs if h.get('cut')], 'polys': [{'n': q['n'], 'af': q['af'], 'len': q['len'], 'a': q['a']} for q in polys],
                'volume': nb.Volume(), 'true_volume': part.val().Volume(), 'faces': len(nb.Faces()), 'true_faces': len(part.val().Faces()), 'valid': bool(nb.isValid())}
if polys:
    again = L.cut_boxes(blk.val(), [{'poly': dict(polys[0])}])
    out['block']['again'] = again.Volume() - (blk.val().Volume() - 0.5 * math.sqrt(3) * 8 * 8 * 12)
    out['block']['corners'] = len(L.poly_corners(polys[0]))
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
const cv = r.cover;
ok(!cv.err && cv.valid && cv.turned === 1, 'the cover is built as a turned part: ' + (cv.err || ''));
ok(cv.axis_inside === false, 'its hole on the axis is open (it was closed)');
ok(cv.log.some(l => /hole\(s\) on the axis whose own shape was not read: drawn round/.test(l)) || cv.cuts.some(c => c.kind === 'shape'), 'cut round when its own shape is not read, or in its own shape: ' + JSON.stringify(cv.cuts));
ok(Math.abs(cv.volume - cv.true_volume) < 0.04 * cv.true_volume, `the part's volume but for the lugs: ${cv.volume} against ${cv.true_volume}`);
ok(cv.cuts.some(c => c.kind === 'shape') || cv.left_out.some(l => /lugs or flats in them are not drawn/.test(l)), 'and it says that the lugs are left out: ' + JSON.stringify(cv.left_out));
ok(r.cover_list.n > 0 && Math.abs(r.cover_list.volume - cv.volume) < 0.01 * cv.volume, `its feature list builds the same part: ${r.cover_list.volume} against ${cv.volume}`);
const b = r.block;
ok(b.polys.length === 1 && b.polys[0].n === 6, 'the six-sided opening is read as six equal flat walls: ' + JSON.stringify(b.polys) + ' ' + b.log.join(' | '));
ok(Math.abs(b.polys[0].af - 8) < 0.05, 'of 8 mm across the flats: ' + b.polys[0].af);
ok(b.holes.length === 1 && Math.abs(b.holes[0] - 6) < 0.05, 'the round hole beside it stays a round hole of 6 mm: ' + JSON.stringify(b.holes));
ok(b.valid && Math.abs(b.volume - b.true_volume) < 0.002 * b.true_volume, `the block with both: volume ${b.volume} against ${b.true_volume}`);
ok(b.faces === b.true_faces, `face for face the drawn part: ${b.faces} against ${b.true_faces}`);
ok(Math.abs(b.again) < 0.2 && b.corners === 6, 'the opening alone cuts a hexagon prism out of the block: ' + b.again);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t150_openings_unit: ${n} passed`);
