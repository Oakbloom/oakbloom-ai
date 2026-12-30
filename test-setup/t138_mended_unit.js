// 2.138: a body the kernel calls not valid only because one face is laid the wrong way round (a hole's wall that
// runs through two levels) is mended instead of thrown away: 3 of 14 parts the code had never seen gave no part for
// this alone, though their files read back valid. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t138_mended_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
from OCP.BRep import BRep_Builder
from OCP.TopoDS import TopoDS_Shell, TopoDS_Solid
def turned(d):                                               # a plate with a hole whose wall faces the wrong way
    b = cq.Workplane('XY').box(40, 30, 10).faces('>Z').workplane().hole(d).val()
    bb = BRep_Builder(); sh = TopoDS_Shell(); bb.MakeShell(sh)
    for f in b.Faces():
        bb.Add(sh, f.wrapped.Reversed() if f.geomType() == 'CYLINDER' else f.wrapped)
    so = TopoDS_Solid(); bb.MakeSolid(so); bb.Add(so, sh)
    return b, cq.Solid(so)
good, bad = turned(2)
logs = []
m = L.mended(bad, logs.append)
_, far = turned(8)                                           # the same fault, but mending changes the volume by 5 %
f2 = L.mended(far)
os.environ['OAK_OFF'] = 'mend'
off = L.mended(bad)
print(json.dumps({'bad_valid': bad.isValid(), 'valid': m.isValid(), 'vol': m.Volume(), 'true': good.Volume(), 'faces': len(m.Faces()),
                  'solids': len(m.Solids()), 'log': logs, 'same': L.mended(good) is good, 'none': L.mended(None) is None,
                  'far_kept': f2 is far, 'off': off is bad, 'sound_good': L.sound(good), 'sound_bad': L.sound(far)}))
`], { maxBuffer: 1 << 24 }).toString().trim().split('\n').pop());
ok(r.bad_valid === false, 'the made-up body is not valid to begin with');
ok(r.valid && r.solids === 1 && r.faces === 7, `mended: valid, one solid, its 7 faces (${r.faces})`);
ok(Math.abs(r.vol - r.true) < 0.001 * r.true, `mended to the volume as designed: ${r.vol.toFixed(1)} (${r.true.toFixed(1)})`);
ok(r.log.length === 1 && /mended/.test(r.log[0]), 'said in the notes: ' + r.log.join(' | '));
ok(r.same && r.none, 'a valid body and no body pass through untouched');
ok(r.far_kept, 'not mended when that changes the volume by more than 1 %');
ok(r.off, 'OAK_OFF=mend switches it off');
ok(r.sound_good === true && r.sound_bad === false, '2.138.1: sound() passes a valid body and not one with a real fault');
console.log(`t138_mended_unit: ${n} passed`);
