// 2.165: a three-sides feature list that SolidCraft's kernel refuses where the sides are cut against each other (the
// Prusa cable holder: "the intersection loop is left open", in every order of the sides) is written another way:
// one side is the body, and what lies outside each other side is cut away slab by slab (oak_features._as_cuts).
// Checked here on a made-up part of three sides: the same solid as the list with the sides intersected, no
// solid.combine in it, sizes that nothing uses any more dropped; and a side that is not straight up gives no list.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t165_side_cuts_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
par = lambda nm, v: {'command': 'parameters.add', 'params': {'name': nm, 'expression': f'{v} mm'}}
PL = {'X': {'origin': [0, 0, 0], 'x_dir': [0, 1, 0], 'y_dir': [0, 0, 1]}, 'Y': {'origin': [0, 0, 0], 'x_dir': [0, 0, 1], 'y_dir': [1, 0, 0]}, 'Z': {'origin': [0, 0, 0], 'x_dir': [1, 0, 0], 'y_dir': [0, 1, 0]}}
def level(side, k, off, dist, loops, new):
    c = [{'command': 'sketch.create', 'params': {'plane': PL[side], 'name': f'{side}Level{k}Sketch', 'offset': off}}]
    for lp in loops:
        c.append({'command': 'sketch.circle.center', 'params': lp} if isinstance(lp, dict) else {'command': 'sketch.line', 'params': {'points': lp + [lp[0]]}})
    c.append({'command': 'sketch.finish', 'params': {}})
    c.append({'command': 'solid.extrude', 'params': dict({'distance': dist, 'operation': 'new' if new else 'join', 'name': f'{side}Level{k}'}, **({'body_name': 'Side' + side} if new else {'targets': ['Side' + side]}))})
    return c
box = lambda a0, b0, a1, b1: [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]
cmds = [par('x_top_1', 20), par('y_top_1', 12), par('y_top_2', 30), par('z_top_1', 10), par('z_top_2', 25), par('hole_d', 6)]
cmds += level('X', 1, '0', 'x_top_1', [[[0, 0], [30, 0], [30, 10], [12, 10], [12, 25], [0, 25]]], True) + level('X', 2, 'x_top_1', '40 - x_top_1', [box(0, 0, 30, 10)], False)   # seen along x: an L, then a low bar
cmds += level('Y', 1, '0', 'y_top_1', [box(0, 0, 25, 40)], True) + level('Y', 2, 'y_top_1', 'y_top_2 - y_top_1', [box(0, 0, 25, 40), {'center': [5, 30], 'diameter': 'hole_d'}], False)   # along y: a hole in the far half
cmds += level('Z', 1, '0', 'z_top_1', [box(0, 0, 40, 30)], True) + level('Z', 2, 'z_top_1', 'z_top_2 - z_top_1', [[[0, 0], [40, 0], [40, 30], [10, 30], [0, 20]]], False)   # along z: a cut corner above
cmds += [{'command': 'solid.combine', 'params': {'target': 'SideX', 'tools': ['SideY'], 'operation': 'intersect', 'name': 'KeepXAndY'}},
         {'command': 'solid.combine', 'params': {'target': 'SideX', 'tools': ['SideZ'], 'operation': 'intersect', 'name': 'WhatAllSidesHold'}}]
ref = F.replay(cmds)
out = {'ref': ref.Volume(), 'ref_valid': ref.isValid(), 'alts': {}}
for b in ('SideX', 'SideY', 'SideZ'):
    alt = F._as_cuts(cmds, b)
    got = F.replay(alt)
    out['alts'][b] = {'vol': got.Volume(), 'valid': got.isValid() and len(got.Solids()) == 1, 'combines': sum(1 for c in alt if c['command'] == 'solid.combine'),
                      'cuts': sum(1 for c in alt if c['command'] == 'solid.extrude' and c['params'].get('operation') == 'cut'),
                      'sizes': sorted(c['params']['name'] for c in alt if c['command'] == 'parameters.add'), 'diff': got.cut(ref).Volume() + ref.cut(got).Volume()}
# a side with a sloping wall: not straight up within its slab
tilt = json.loads(json.dumps(cmds))
i = next(k for k, c in enumerate(tilt) if c['command'] == 'solid.combine')
tilt[i:i] = [{'command': 'construct.plane.three_points', 'params': {'name': 'P1', 'a': {'point': [0, 0, 25]}, 'b': {'point': [40, 0, 25]}, 'c': {'point': [0, 30, 15]}}},
             {'command': 'sketch.create', 'params': {'plane': PL['Z'], 'name': 'ZSlopeSketch', 'offset': '40'}}, {'command': 'sketch.line', 'params': {'points': box(-5, -5, 45, 35) + [[-5, -5]]}}, {'command': 'sketch.finish', 'params': {}},
             {'command': 'solid.extrude', 'params': {'to': {'plane': 'P1'}, 'direction': 'negative', 'operation': 'cut', 'name': 'ZSlope', 'targets': ['SideZ']}}]
try:
    out['tilt'] = F._as_cuts(tilt, 'SideX') is None
except Exception as e:
    out['tilt'] = 'raised ' + str(e)[:200]
out['plain'] = F._as_cuts([c for c in cmds if c['command'] != 'solid.combine']) is None
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26 }));
ok(r.ref_valid && r.ref > 1000, `the made-up part builds with its sides intersected (${Math.round(r.ref)} mm3)`);
for (const b of ['SideX', 'SideY', 'SideZ']) {
  const a = r.alts[b];
  ok(a.valid && Math.abs(a.vol - r.ref) < 1e-3 * r.ref && a.diff < 1e-3 * r.ref, `${b} as the body and the others as cuts: the same solid (${a.vol.toFixed(1)} against ${r.ref.toFixed(1)}, ${a.diff.toFixed(3)} apart)`);
  ok(a.combines === 0 && a.cuts >= 2, `no sides cut against each other in it (${a.cuts} cuts)`);
}
ok(JSON.stringify(r.alts.SideX.sizes) === JSON.stringify(['x_top_1']) && r.alts.SideY.sizes.includes('hole_d') && !r.alts.SideY.sizes.includes('x_top_1'), `sizes that only the cut sides had are gone: ${r.alts.SideX.sizes} | ${r.alts.SideY.sizes}`);
ok(r.tilt === true, `a side with a sloping face gives no such list: ${r.tilt}`);
ok(r.plain === true, 'nor does a list without sides');
console.log(`t165_side_cuts_unit: ${n} passed`);
