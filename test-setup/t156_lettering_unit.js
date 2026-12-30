// 2.156: pressed-in lettering and marks are no part of a design's shape. oak_levels.regions joins a region under 3 mm
// wide that lies at most 0.85 mm below the face around it to that face, when its outline is no plain strip (or it is
// one among shapes most of which are none); the part's left-out list names it.
// Here: a plate with "L O T" pressed 0.6 mm into its top, a real pocket 3 mm deep and a hole with a washer's seat
// 0.5 mm deep beside them, and three straight shallow grooves in its underside (cable-tie slots). The letters must
// go; the pocket, the seat and the grooves must stay.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t156_lettering_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't156-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
d = ${JSON.stringify(dir)}
box = lambda x0, y0, x1, y1, z0, z1: cq.Workplane('XY').workplane(offset=z0).moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1).lineTo(x0, y1).close().extrude(z1 - z0)
part = box(0, 0, 50, 30, 0, 8)
for a in ((6, 8, 7.6, 20), (6, 8, 12, 9.6),                          # L
          (30, 18.4, 38, 20), (33.2, 8, 34.8, 20)):                  # T
    part = part.cut(box(*a, 7.4, 8))
part = part.cut(cq.Workplane('XY').workplane(offset=7.4).center(22, 14).circle(4.5).circle(2.9).extrude(0.6))   # O
part = part.cut(box(40, 6, 47, 24, 5, 8))                            # a real pocket
part = part.cut(cq.Workplane('XY').center(14, 25).circle(1.6).extrude(8)).cut(cq.Workplane('XY').workplane(offset=7.5).center(14, 25).circle(3.2).extrude(0.5))   # a hole with a washer's seat 0.5 deep
for y0 in (6, 14, 22):                                               # three plain shallow grooves underneath (cable-tie slots)
    part = part.cut(box(10, y0, 40, y0 + 2, 0, 0.6))
cq.exporters.export(part, os.path.join(d, 'p.stl'), tolerance=0.01, angularTolerance=0.05)
out = {}
for name, off in (('with', ''), ('without', 'marks')):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(os.path.join(d, 'p.stl'), os.path.join(d, name + '.step'), os.path.join(d, name + '.stl'), log=log.append)
    b = cq.importers.importStep(os.path.join(d, name + '.step')).val() if os.path.exists(os.path.join(d, name + '.step')) else None
    at = lambda z: sum(1 for f in (b.Faces() if b else []) if f.geomType() == 'PLANE' and abs(f.normalAt().z) > 0.99 and abs(f.Center().z - z) < 0.1)
    out[name] = {'err': info.get('err'), 'volume': b.Volume() if b else 0, 'valid': bool(b and b.isValid()), 'faces': len(b.Faces()) if b else 0,
                 'letters': sum(1 for f in (b.Faces() if b else []) if f.geomType() == 'PLANE' and abs(f.Center().z - 7.4) < 0.04), 'pocket': at(5.0), 'seat': at(7.5) - at(7.4) if False else sum(1 for f in (b.Faces() if b else []) if f.geomType() == 'PLANE' and abs(f.Center().z - 7.5) < 0.04), 'groove': at(0.6), 'top': max([f.Area() for f in (b.Faces() if b else []) if f.geomType() == 'PLANE' and abs(f.Center().z - 8) < 0.05] + [0]), 'left_out': info.get('left_out'), 'log': [l for l in log if 'lettering' in l]}
os.environ['OAK_OFF'] = ''
print(json.dumps(out, default=str))
`], { maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
if (process.env.T156_LOG) console.log(dir, JSON.stringify(r, null, 1));
const w = r.with, o = r.without;
ok(!w.err && w.valid && w.log.length >= 1, 'the lettering is seen: ' + (w.err || '') + JSON.stringify(w.log));
ok(w.letters === 0, 'no face is left at the letters\' depth: ' + w.letters);
ok(w.pocket === 1, 'the real pocket beside them stays: ' + w.pocket);
ok(w.seat === 1, 'a shallow ring around a hole is a washer\'s seat and stays: ' + w.seat);
ok(w.groove >= 3 && w.groove === o.groove, 'three straight shallow grooves on a face are no lettering and stay: ' + w.groove);
ok((w.left_out || []).some(s => /pressed-in lettering or marks \(\d+ mm2\)/.test(s)), 'the left-out list names it: ' + JSON.stringify(w.left_out));
ok(!o.err && o.log.length === 0 && o.letters >= 3 && !(o.left_out || []).some(s => /lettering/.test(s)), 'switched off, the letters are copied: ' + o.letters);
ok(w.faces < o.faces - 15, `far fewer faces: ${o.faces} -> ${w.faces}`);
ok(w.top > 1320 && o.top < 1280, `the top is one plain face: ${w.top} mm2 (with the letters copied ${o.top})`);
if (!process.env.T156_KEEP) fs.rmSync(dir, { recursive: true, force: true });
console.log(`t156_lettering_unit: ${n} passed`);
