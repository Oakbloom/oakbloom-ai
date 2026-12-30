// 2.155: two ears on one axis. A part drawn along that axis shows both ears as ONE outline pushed straight through:
// the gap between them is hidden from that side, and the ears came out joined by one barrel (the Prusa extruder idler).
// oak_levels.gap_cuts finds the gap in the scan itself: flat faces square to the axis that lie INSIDE the drawn part,
// one looking up and one looking down above it, are the faces the ears turn to each other; the ear outline is cut
// away between them.
// Here: a round-backed body along x with two round-topped ears that hold a pin hole along x, and a small boss between
// the ears (so that the gap is no plain pocket to the side that looks down into it). Built with the step and without it; the design script and the feature list must give the same part.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t155_hidden_gap_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't155-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_features as F
d = ${JSON.stringify(dir)}
body = cq.Workplane('YZ').moveTo(-9, 0).lineTo(9, 0).lineTo(9, 6).threePointArc((0, 11), (-9, 6)).close().extrude(30)          # a round-backed body along x
ear = lambda x0: cq.Workplane('YZ').workplane(offset=x0).moveTo(-5, 5).lineTo(5, 5).lineTo(5, 17).threePointArc((0, 22), (-5, 17)).close().extrude(4)
part = body.union(ear(3)).union(ear(19)).union(cq.Workplane('XY').workplane(offset=8).center(13, 0).circle(3).extrude(6)).cut(cq.Workplane('YZ').center(0, 17).circle(2).extrude(30))
cq.exporters.export(part, os.path.join(d, 'p.stl'), tolerance=0.01, angularTolerance=0.05)
out = {'true': part.val().Volume()}
for name, off in (('with', ''), ('without', 'gapcuts')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(os.path.join(d, 'p.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append, design=os.path.join(d, name + '.py'))
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    out[name] = {'err': info.get('err'), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0,
                 'gap': [l for l in log if 'a gap hidden from this side' in l], 'log': [l for l in log if 'levels along' in l][:6]}
os.environ['OAK_OFF'] = ''
src = open(os.path.join(d, 'with.py')).read()
out['script'] = {'gaps': 'GAPS = [' in src, 'run': subprocess.run([sys.executable, os.path.join(d, 'with.py')], capture_output=True, text=True).stdout.strip().split('\\n')[-1]}
b2 = cq.importers.importStep(os.path.join(d, 'with.step')).val()
out['script']['volume'] = b2.Volume()
fl = F.write(os.path.join(d, 'with.py'), os.path.join(d, 'with-features.json'), os.path.join(d, 'with.step'))
cmds = json.load(open(os.path.join(d, 'with-features.json')))['commands'] if os.path.exists(os.path.join(d, 'with-features.json')) else []
out['list'] = {'check': (fl or {}).get('check'), 'gap': [c['params'] for c in cmds if str(c['params'].get('name', '')).startswith('Gap') and c['command'] == 'solid.extrude']}
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T155_LOG) console.log(JSON.stringify(r, null, 1));
const w = r.with, o = r.without, tv = r.true;
ok(!w.err && w.valid && w.gap.length === 1, 'the gap between the ears is found: ' + (w.err || '') + JSON.stringify(w.gap) + JSON.stringify(w.log));
ok(/from 7\.00 to 19\.00 \(12\.00 wide\)/.test(w.gap[0]), 'from one ear\'s inner face to the other\'s: ' + w.gap[0]);
ok(Math.abs(w.volume - tv) < 0.02 * tv, `the part is the real part but for the small boss: ${w.volume} against ${tv}`);
ok(!o.err && o.gap.length === 0 && o.volume > tv + 500, `without the step the ears are one barrel: ${o.volume} (real ${tv})`);
ok(w.faces <= o.faces + 4, `at most the gap's faces more: ${o.faces} -> ${w.faces}`);
ok(r.script.gaps && /valid True/.test(r.script.run) && Math.abs(r.script.volume - w.volume) < 1e-3 * w.volume, 'the design script holds the gap and builds the same part: ' + r.script.run);
ok(r.list.check && r.list.check.same && r.list.gap.length === 1 && Math.abs(r.list.gap[0].distance - 12) < 0.05 && r.list.gap[0].operation === 'cut', 'the feature list holds it as a cut and replays to the same part: ' + JSON.stringify(r.list));
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t155_hidden_gap_unit: ${n} passed`);
