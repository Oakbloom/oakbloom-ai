// 2.204: the design script of a levels build gave the outlines as plain coordinates: no wall thickness or length to
// change. oak_levels._wall_sizes names the places of the straight walls along the outlines' axes: the part's size
// each way, and each other wall's distance in from the nearer side (equal distances share one name). Rounds and
// slanted corners move with the walls they join; a slot's two walls keep their distance. The script must draw
// exactly the part that was built, and a changed size must give a whole part with the same faces.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t206_outline_sizes_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't205o-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, re, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
# a tray 72 x 46 x 12 with rounded corners, walls 4 thick, a slot with round ends and a hole in its floor
b = cq.Workplane('XY').rect(72, 46).extrude(12).edges('|Z').fillet(6)
b = b.cut(cq.Workplane('XY').workplane(offset=3).rect(64, 38).extrude(9).edges('|Z').fillet(2))
b = b.cut(cq.Workplane('XY').center(-12, 5).slot2D(20, 7).extrude(3))
b = b.cut(cq.Workplane('XY').center(18, -6).circle(4.3).extrude(3))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
out = {'true': b.val().Volume(), 'true_faces': len(b.val().Faces())}
def facts(step):
    s = cq.importers.importStep(step).val(); bb = s.BoundingBox()
    return {'valid': bool(s.isValid()), 'faces': len(s.Faces()), 'volume': s.Volume(), 'x': bb.xlen, 'y': bb.ylen}
for name, off in (('with', ''), ('without', 'outlinesizes')):
    os.environ['OAK_OFF'] = off
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, lambda s: None, name + '.py')
    o = {'err': info.get('err'), 'names': info.get('names')}
    if not info.get('err'):
        o['built'] = facts(name + '.step')
        text = open(name + '.py').read()
        o['sizes'] = dict(re.findall(r'^((?:size_[xy]|[xy]_in_\\d+)) = (-?[\\d.]+)', text, re.M))
        o['notes'] = re.findall(r'^(?:size_[xy]|[xy]_in_\\d+) = .*', text, re.M)
        o['coords'] = len(re.findall(r"\\('line', \\[-?[\\d.]+, -?[\\d.]+\\]", text))
        for tag, old, new in (('same', None, None), ('longer', 'size_x', 10.0), ('wall', 'x_in_1', 2.0)):
            if tag != 'same' and old not in o['sizes']:
                continue
            t2 = text if tag == 'same' else re.sub(r'^%s = [\\d.]+' % old, '%s = %s' % (old, float(o['sizes'][old]) + new), text, flags=re.M)
            open(tag + '_' + name + '.py', 'w').write(t2)
            subprocess.run([sys.executable, tag + '_' + name + '.py'], capture_output=True, text=True, timeout=600)
            o[tag] = facts(tag + '_' + name + '.step')
    out[name] = o
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1500000 }).trim().split('\n').pop());
const w = r.with, o = r.without;
console.log(JSON.stringify(r));
ok(!w.err && !o.err && w.built.valid, 'both builds are whole parts');
ok(Math.abs(+w.sizes.size_x - 72) < 0.05 && Math.abs(+w.sizes.size_y - 46) < 0.05, `the part's size both ways has a name (${w.sizes.size_x} x ${w.sizes.size_y})`);
ok(Math.abs(+w.sizes.x_in_1 - 4) < 0.05 && Math.abs(+w.sizes.y_in_1 - 4) < 0.05, `the wall thickness has a name (${w.sizes.x_in_1}, ${w.sizes.y_in_1})`);
ok(w.notes.some(t => /^x_in_1 = .*2 straight walls this far in from both sides/.test(t)), 'one name for the walls on both sides');
ok(w.names.includes('size_x') && w.names.includes('x_in_1'), 'the names are among the sizes the app can change');
ok(w.coords === 0 && o.coords > 0, 'no straight wall of the outlines is left as plain coordinates');
ok(Math.abs(w.same.volume - w.built.volume) < 0.01 && w.same.faces === w.built.faces, 'the script draws exactly the part that was built');
ok(w.longer.valid && Math.abs(w.longer.x - w.built.x - 10) < 0.01 && Math.abs(w.longer.y - w.built.y) < 0.05 && w.longer.faces === w.built.faces, `10 mm longer: a whole part with the same faces (${w.longer.faces})`);
ok(w.wall.valid && w.wall.faces === w.built.faces && Math.abs(w.wall.x - w.built.x) < 0.01, 'walls 2 mm thicker: a whole part of the same outer size');
ok(Math.abs((w.wall.volume - w.built.volume) - 2 * 2 * 38 * 9) < 40, `and the room is that much narrower (${Math.round(w.wall.volume - w.built.volume)} mm3 more material)`);
ok(!('size_x' in o.sizes) && Math.abs(o.built.volume - w.built.volume) < 0.01, 'switched off: the same part with plain coordinates');
console.log(`t206_outline_sizes_unit: ${n} passed`);
