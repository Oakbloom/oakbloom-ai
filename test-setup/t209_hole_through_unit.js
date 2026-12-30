// 2.210: a hole that goes through its wall keeps going through it when the wall is made thicker. A hole cut in from
// another side than the levels' is written into the design script with its length; after a size was changed (the
// wall made 10 mm thicker) it stopped inside the wall at its old length, and nothing said so. cut_side_holes now runs
// a through hole on to where the part ends. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t209_hole_through_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't209t-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, re, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
# a bracket: a foot 50 x 34 x 7 with two holes of d 5.2 through it, and an upright wall 6 thick with a hole of d 9
b = cq.Workplane('XY').box(50, 34, 7, centered=(True, True, False))
b = b.union(cq.Workplane('XY').workplane(offset=7).center(0, -14).box(50, 6, 30, centered=(True, True, False)))
b = b.cut(cq.Workplane('XZ').workplane(offset=10).center(8, 24).circle(4.5).extrude(10))
for x, y in ((-16, 6), (16, 6)):
    b = b.cut(cq.Workplane('XY').center(x, y).circle(2.6).extrude(7))
cq.exporters.export(b, 'br_in.stl', tolerance=0.01, angularTolerance=0.1)
log = []
info = L.build_levels('br_in.stl', 'br.step', 'br.stl', None, log.append, 'br.py')
src = open('br.py').read()
side = len(re.findall(r"'through': True", src.split('# ---- added')[0].split('def ')[0]))
m = re.search(r'^x_in_1 = 7\\.0\\b', src, re.M)

def run(name, off):
    os.makedirs(name, exist_ok=True)
    open(os.path.join(name, 'br.py'), 'w').write(re.sub(r'^x_in_1 = 7\\.0\\b', 'x_in_1 = 17.0', src, flags=re.M))
    out = subprocess.run([sys.executable, 'br.py'], cwd=name, capture_output=True, text=True, timeout=900, env=dict(os.environ, OAK_OFF=off)).stdout
    s = cq.importers.importStep(os.path.join(name, 'br.step')).val()
    bb = s.BoundingBox()
    small = [f.BoundingBox() for f in s.Faces() if f.geomType() == 'CYLINDER' and abs(f._geomAdaptor().Cylinder().Radius() - 2.6) < 0.05]
    return {'valid': bool(s.isValid()), 'size': sorted(round(v, 2) for v in (bb.xlen, bb.ylen, bb.zlen)), 'long': sorted(round(max(q.xlen, q.ylen, q.zlen), 2) for q in small),
            'said': sum(1 for l in out.split('\\n') if 'goes through its wall' in l), 'faces': len(s.Faces())}
print(json.dumps({'err': info.get('err'), 'faces': info.get('faces'), 'side': side, 'name': bool(m), 'on': run('on', ''), 'off': run('off', 'holethrough')}))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1800000 }).trim().split('\n').pop());
ok(!r.err && r.side === 2 && r.name, 'the bracket builds with the two foot holes cut in from a side, and the foot\'s thickness is a named size: ' + JSON.stringify([r.err, r.side, r.name]));
ok(r.on.valid, 'with the foot 10 mm thicker the part is valid: ' + JSON.stringify(r.on));
ok(r.on.long.length === 2 && r.on.long.every(x => Math.abs(x - 17) < 0.01), 'both holes go through the thicker foot: ' + JSON.stringify(r.on.long));
ok(r.on.said === 2 && r.on.faces === r.faces, 'the script says so, and the part has as many faces as before: ' + JSON.stringify([r.on.said, r.on.faces, r.faces]));
ok(r.off.long.every(x => x < 10) && r.off.faces > r.faces, 'without the rule the holes stop inside the foot: ' + JSON.stringify(r.off));
console.log('t209_hole_through_unit: ' + n + ' passed');
