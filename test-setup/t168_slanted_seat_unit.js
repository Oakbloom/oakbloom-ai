// 2.168: a turned seat lying at a slant. A round cable groove that runs across the underside of a clip at an angle,
// with grip ribs in it and out through both ends (the Prusa heatbed cable clip), was drawn as square pockets: the seat
// finder of 2.167 looked along the map's x and y only, and the three-sides build did not use it at all.
// oak_levels.lying_seats now also takes the directions the leaning normals point out, an end with no face of the part
// beyond it runs out of the part, and the three-sides build reads the seat on each side's map, clears it from the
// other sides' maps (seat_clear) and cuts it as ONE turned shape.
// Here: a block with such a groove at 30 degrees across its underside (radius 4, two ribs of 3.2) and two bolt holes,
// built from levels and from its sides; the design scripts and the feature lists must give the same part.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t168_slanted_seat_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't168-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
V = cq.Vector
d = ${JSON.stringify(dir)}
ca, sa = math.cos(math.radians(30)), math.sin(math.radians(30))
at = lambda t, r: V(25 + t * ca, 15 + t * sa, r)             # the axis: through the middle of the underside, 30 degrees in plan
pts = [(-40, 4), (-9, 4), (-9, 3.2), (-7.8, 3.2), (-7.8, 4), (5, 4), (5, 3.2), (6.2, 3.2), (6.2, 4), (40, 4)]
w = cq.Wire.makePolygon([at(pts[0][0], 0)] + [at(t, r) for t, r in pts] + [at(pts[-1][0], 0), at(pts[0][0], 0)])
part = cq.Workplane('XY').box(50, 30, 14, centered=False).faces('>Z').workplane(origin=(0, 0, 14)).pushPoints([(6, 24), (44, 6)]).hole(3.2).cut(cq.Workplane(obj=cq.Solid.revolve(w, [], 360.0, at(0, 0), at(1, 0))))
cq.exporters.export(part, os.path.join(d, 'in.stl'), tolerance=0.01, angularTolerance=0.05)
out = {'true': part.val().Volume()}
for name, build, off in (('levels', L.build_levels, ''), ('off', L.build_levels, 'seatsaslant'), ('sides', L.build_sides, ''), ('sidesoff', L.build_sides, 'sideseats')):
    os.environ['OAK_OFF'] = off
    log = []
    kw = dict(log=log.append, design=os.path.join(d, name + '.py'))
    info = build(os.path.join(d, 'in.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), **kw)
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    out[name] = {'err': info.get('err'), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0,
                 'kinds': sorted({f.geomType() for f in b.Faces()}) if b else [], 'seat': [l for l in log if 'a turned seat lying' in l], 'log': [l for l in log if 'levels along' in l or 'sides' in l][:6]}
os.environ['OAK_OFF'] = ''
for name in ('levels', 'sides'):
    src = open(os.path.join(d, name + '.py')).read()
    out[name]['script'] = subprocess.run([sys.executable, os.path.join(d, name + '.py')], capture_output=True, text=True).stdout.strip().split('\\n')[-1]
    out[name]['script_volume'] = cq.importers.importStep(os.path.join(d, name + '.step')).val().Volume()
    out[name]['in_script'] = ("TURNS = [" in src and "'dir': " in src) if name == 'levels' else ("{'seat': {'o':" in src)
    fl = F.write(os.path.join(d, name + '.py'), os.path.join(d, name + '-features.json'), os.path.join(d, name + '.step'))
    cmds = json.load(open(os.path.join(d, name + '-features.json')))['commands'] if os.path.exists(os.path.join(d, name + '-features.json')) else []
    out[name]['list'] = {'check': (fl or {}).get('check'), 'turn': [c['params'] for c in cmds if c['command'] == 'solid.revolve'], 'n': sum(1 for c in cmds if c['command'].startswith('solid.'))}
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T168_LOG) console.log(JSON.stringify(r, null, 1));
const v = r.true;
for (const name of ['levels', 'sides']) {
  const w = r[name], o = r[name === 'levels' ? 'off' : 'sidesoff'];
  ok(!w.err && w.valid && w.seat.length >= 1, `${name}: the slanted seat is found: ` + (w.err || '') + JSON.stringify(w.seat) + JSON.stringify(w.log));
  ok(/at (29|30)\.\d degrees in plan/.test(w.seat[0]) && /radii 3\.20, 4\.00/.test(w.seat[0]) && /from underneath/.test(w.seat[0]), `${name}: at 30 degrees in the map (which may stand a degree turned), both radii, sunk in from underneath: ` + w.seat[0]);
  ok(Math.abs(w.volume - v) < 0.01 * v, `${name}: the part's volume within one percent (${w.volume.toFixed(0)} against ${v.toFixed(0)})`);
  ok(w.kinds.includes('CYLINDER') && !w.kinds.includes('BSPLINE') && w.faces <= 40, `${name}: cylinders, no free-form faces, few faces: ${w.faces} ` + w.kinds);
  ok(Math.abs(w.volume - v) < Math.abs(o.volume - v) || o.err, `${name}: closer to the real part than without the step (${(w.volume - v).toFixed(0)} against ${(o.volume - v).toFixed(0)} mm3)`);
  ok(w.in_script && /valid True/.test(w.script) && Math.abs(w.script_volume - w.volume) < 1e-3 * w.volume, `${name}: the design script holds the seat and gives the same part: ` + w.script);
  ok(w.list.check && w.list.check.same && w.list.turn.length === 1 && w.list.turn[0].operation === 'cut', `${name}: the feature list holds the seat as one turned cut and gives the same part (${w.list.n} features): ` + JSON.stringify(w.list.check));
}
console.log(`t168_slanted_seat_unit: ${n} passed`);
