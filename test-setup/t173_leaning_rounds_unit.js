// 2.173: round faces cut through a part along an axis that leans a few degrees, and channels right through it.
// The Prusa cable holder is one outline pushed along its length, with two cable grooves, the wall they sit in and a
// round back that all lean 4 to 5 degrees from that length, and five channels for cable ties right through it. Seen
// along the length the leaning faces are steep curved faces on no level: the build along the length was refused and
// the part came out with wavy folds (334 faces). Now (1) oak_levels.leaning_rounds finds such round faces by their
// wall points, and the flat walls that lean along the same axis; the part is read without them and they are cut as
// cylinders and wedges (add_leans), in the design script (LEANS) and in the feature list ("LeaningRoundN",
// "LeaningWallN"); (2) gap_cuts cuts a gap that takes up only part of a region as a box (a channel); (3) the scan's
// outline is closed on a rim of empty cells (a wall exactly on a cell border was read 0.3 mm too far out);
// (4) snap's main direction is taken again from the walls that agree (one wall drawn off turned all the others).
// Here: a block with a leaning wall, two leaning grooves in it and a channel through it.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t173_leaning_rounds_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't173-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F, oak_skin as S
os.chdir(${JSON.stringify(dir)})
V = cq.Vector
th = math.radians(6.0)
a = V(math.sin(th), 0, math.cos(th))                       # the leaning axis
block = cq.Workplane('XY').box(24, 30, 36, centered=False).val()
wedge = cq.Solid.extrudeLinear(cq.Face.makeFromWires(cq.Wire.makePolygon([V(-5, -1, -1), V(1.0 - math.tan(th), -1, -1), V(1.0 + 37 * math.tan(th), -1, 37), V(-5, -1, 37), V(-5, -1, -1)])), V(0, 32, 0))
part = block.cut(wedge)
for y, rr in ((11.0, 3.0), (21.0, 2.0)):
    part = part.cut(cq.Solid.makeCylinder(rr, 60, V(1.0, y, 0) - a * 10, a))
part = part.cut(cq.Solid.makeBox(30, 3, 4, V(-3, 25, 15)))
cq.exporters.export(cq.Workplane(obj=part), 'in.stl', tolerance=0.01, angularTolerance=0.05)
out = {'true': part.Volume()}
for name, off in (('with', ''), ('without', 'leanaxes'), ('nochannel', 'gapchannel')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels('in.stl', name + '.step', name + '.stl', None, log.append, name + '.py')
    o = {'err': info.get('err'), 'log': [l for l in log if 'leans' in l or 'leaning' in l or 'channel' in l]}
    if not info.get('err'):
        b = cq.importers.importStep(name + '.step').val()
        cyl = [f for f in b.Faces() if f.geomType() == 'CYLINDER']
        o.update(volume=b.Volume(), valid=bool(b.isValid()), faces=len(b.Faces()), kinds=sorted({f.geomType() for f in b.Faces()}), cyls=len(cyl))
        if name == 'with':
            o['script'] = subprocess.run([sys.executable, 'with.py'], capture_output=True, text=True).stdout.strip().split('\\n')[-1]
            fl = F.write('with.py', 'with-features.json', 'with.step', lambda s: None)
            cmds = json.load(open('with-features.json'))['commands'] if fl else []
            o.update(names=[c['params'].get('name') for c in cmds if c['command'].startswith('solid.')], same=bool(fl and fl['check']['same']), left=(fl or {}).get('left_out'))
    out[name] = o
os.environ['OAK_OFF'] = ''
# (3) a wall exactly on a cell border: a block from x = -4.5, 10 wide, in cells of 0.1 mm
blk = cq.Workplane('XY').box(10, 18, 39.5, centered=False).cut(cq.Workplane('XY').circle(2).extrude(50).translate((5, 9, -1))).translate((-4.5, -34.9, 24))
for name, off in (('rim', ''), ('norim', 'silpad')):
    os.environ['OAK_OFF'] = off
    cq.exporters.export(blk, name + '.stl', tolerance=0.01, angularTolerance=0.05)
    m = S.maps(name + '.stl', axis=2)
    out[name] = {'res': m['res'], 'wide': int(m['sil'].sum(1).max())}
# (4) four walls square to the maps and one drawn 3.8 degrees off
def lines():
    pr = []
    for (x0, y0), (x1, y1) in (((0, 0), (10, 0)), ((10, 0), (10, 9)), ((10, 9), (0.7, 9)), ((0.7, 9), (0, -2)), ((0, -2), (0, 0))):
        v0, v1 = np.array([x0, y0], float), np.array([x1, y1], float)
        ln = float(np.linalg.norm(v1 - v0))
        pr.append({'kind': 'line', 'p': (v0 + v1) / 2, 'd': (v1 - v0) / ln, 'len': ln, 'v0': v0, 'v1': v1})
    return [{'prims': pr}]
for name, off in (('trim', ''), ('notrim', 'dirtrue')):
    os.environ['OAK_OFF'] = off
    try:
        L.snap(lines(), lambda s: None)
    except Exception as e:
        out[name + '_err'] = str(e)[:80]
    out[name] = math.degrees(float(getattr(L.snap, 't0', 9.0)))
os.environ['OAK_OFF'] = ''
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T173_LOG) console.log(JSON.stringify(r, null, 1));
const w = r.with, o = r.without, c = r.nochannel, v = r.true;
const rounds = w.log.filter(s => /a round face of r/.test(s)).map(s => [+/r (\d+\.\d+)/.exec(s)[1], +/leans (\d+\.\d+)/.exec(s)[1]]);
ok(!w.err && w.valid, 'the part builds as a valid solid' + (w.err ? ': ' + w.err : ''));
ok(rounds.length === 2 && rounds.every(q => Math.abs(q[1] - 6.0) < 0.2) && rounds.some(q => Math.abs(q[0] - 3.0) < 0.06) && rounds.some(q => Math.abs(q[0] - 2.0) < 0.06),
  'both grooves are found with their radius and their lean of 6 degrees: ' + JSON.stringify(rounds));
ok(w.log.some(s => /a flat wall leaning along that axis/.test(s)), 'the wall they sit in is found as a flat wall leaning along the same axis: ' + JSON.stringify(w.log));
ok(w.log.some(s => /a channel through the part/.test(s)), 'the channel is cut as a box: ' + JSON.stringify(w.log));
ok(Math.abs(w.volume - v) < 0.01 * v, `the part's volume within one percent (${w.volume.toFixed(0)} against ${v.toFixed(0)})`);
ok(w.kinds.join() === 'CYLINDER,PLANE' && w.cyls === 2 && w.faces <= 18, `flat faces and two cylinders, few faces (${w.kinds.join()}, ${w.cyls} cylinders, ${w.faces} faces)`);
ok(new RegExp(`valid True, ${w.faces} faces`).test(w.script), 'the design script builds the same part by itself: ' + w.script);
ok(w.same && ['LeaningRound1', 'LeaningRound2', 'LeaningWall1'].every(s => w.names.includes(s)), 'the feature list holds the leaning cuts and gives the same part: ' + JSON.stringify(w.names) + ' ' + JSON.stringify(w.left));
ok(o.err || o.cyls !== 2 || o.faces > w.faces + 6 || Math.abs(o.volume - v) > 3 * Math.abs(w.volume - v), `without the step the grooves are not two clean cylinders (${o.err || o.cyls + ' cylinders, ' + o.faces + ' faces'})`);
ok(!c.err && !c.log.some(s => /a channel through/.test(s)) && c.volume - w.volume > 150, `without the channel step the channel stays closed (${(c.volume - w.volume).toFixed(0)} mm3 more)`);
ok(r.rim.wide >= 100 && r.rim.wide <= 102 && r.norim.wide >= r.rim.wide + 2, `a wall on a cell border: the outline of a 10 mm block is not read wider than its own points, in cells of ${r.rim.res} (${r.rim.wide} cells; before ${r.norim.wide})`);
ok(Math.abs(r.trim) < 0.2 && Math.abs(r.notrim) > 0.5, `one wall drawn off does not turn the others (main direction ${r.trim.toFixed(2)} degrees; before ${r.notrim.toFixed(2)}) ${r.trim_err || ''}`);
console.log(`t173_leaning_rounds_unit: ${n} passed`);
