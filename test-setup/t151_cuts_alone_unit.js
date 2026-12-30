// 2.151: what the other sides cut into a part drawn along one direction was kept or thrown away as ONE set. On a
// printed fan support one hole was read too deep; with it the part lay further from the scan than without any cut,
// so the round boss and the right holes were thrown away with it and the boss stayed a square block. Now, when the
// set as a whole does not bring the part closer, each cut is tried alone and kept when it does.
// Here: a stepped block with a pocket cut into it from each of two sides. The reading of the side cuts is made to add one
// wrong cut (a corner of the block that is not cut in the part): the two pockets must stay, the wrong cut must go.
// Also 2.151: a scan that holds several separate parts (a left and a right one in one file) is built as its biggest
// one; oak_skin.apart counts them so that the part can say so.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t151_cuts_alone_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't151-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
d = ${JSON.stringify(dir)}
part = cq.Workplane('XY').box(40, 20, 8, centered=(True, True, False)).union(cq.Workplane('XY').workplane(offset=8).center(-10, 0).box(20, 20, 10, centered=(True, True, False)))
part = part.cut(cq.Workplane('XY').box(12, 9, 6, centered=False).translate((-16, 1.5, 10)))     # a pocket in from +y, with a floor
part = part.cut(cq.Workplane('XY').box(10, 12, 5, centered=False).translate((10.5, -6, 1.5)))    # a pocket in from +x, with a floor
cq.exporters.export(part, os.path.join(d, 'p.stl'), tolerance=0.01, angularTolerance=0.05)
out = {'true_volume': part.val().Volume()}
real = L.cross_cuts
for name, wrong in (('plain', False), ('wrong', True)):
    seen = {}
    def fake(body, m, log=lambda s: None, only=None):
        b2, hs, bx = real(body, m, log, only)
        if wrong and not only and (hs or bx):
            bb = body.BoundingBox()
            g = {'lo': [bb.xmin - 1, bb.ymin - 1, bb.zmin - 1], 'hi': [bb.xmin + 0.45 * bb.xlen, bb.ymin + 0.6 * bb.ylen, bb.zmax + 1]}
            b2 = L.cut_boxes(b2, [g])
            bx = bx + [g]
            seen['cuts'] = len(hs) + len(bx)
        return b2, hs, bx
    L.cross_cuts = fake
    log = []
    info = L.build_levels(os.path.join(d, 'p.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append, design=os.path.join(d, name + '.py'))
    L.cross_cuts = real
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    out[name] = {'err': info.get('err'), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0, 'seen': seen.get('cuts'),
                 'alone': [l for l in log if 'each of which brings it closer' in l], 'whole': [l for l in log if 'with what the other sides cut into it' in l],
                 'script': os.path.exists(os.path.join(d, name + '.py')), 'log': [l for l in log if 'levels along' in l or 'other sides' in l or 'round' in l][:12]}
import oak_skin as S
two = cq.Workplane('XY').box(20, 10, 5).union(cq.Workplane('XY').box(20, 10, 5).translate((0, 15, 0))).union(cq.Workplane('XY').box(2, 2, 2).translate((30, 0, 0)))
cq.exporters.export(two, os.path.join(d, 'two.stl'), tolerance=0.01, angularTolerance=0.05)
out['apart'] = [S.apart(os.path.join(d, 'two.stl')), S.apart(os.path.join(d, 'p.stl'))]
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
const p = r.plain, w = r.wrong, tv = r.true_volume;
if (process.env.T151_LOG) console.log(JSON.stringify(r, null, 1));
ok(!p.err && p.valid && Math.abs(p.volume - tv) < 0.01 * tv, `the part with its side pockets, as before: ${p.err || ''} volume ${p.volume} against ${tv}`);
ok(p.whole.length === 1 && p.alone.length === 0, 'kept as one set when the set brings the part closer: ' + JSON.stringify(p.whole));
ok(!w.err && w.seen >= 2, 'with a wrong cut among them: ' + (w.err || '') + ' ' + w.seen);
ok(w.alone.length === 1, 'the cuts are tried one by one: ' + JSON.stringify(w.alone));
ok(w.valid && Math.abs(w.volume - tv) < 0.01 * tv, `the right ones stay and the wrong one goes: volume ${w.volume} against ${tv}`);
ok(w.faces === p.faces, `the same part as without the wrong cut: ${w.faces} faces against ${p.faces}`);
ok(w.script, 'and its design script is written');
ok(r.apart[0] === 2 && r.apart[1] === 1, 'a scan of two parts and a crumb holds two separate parts, the block one: ' + JSON.stringify(r.apart));
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t151_cuts_alone_unit: ${n} passed`);
