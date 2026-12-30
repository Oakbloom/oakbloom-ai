// 2.206: a hole, cut or boss added to a part from a scan (2.205) was kept at fixed coordinates: when a named size
// moved the wall it sat on, the step stayed behind (a hole in the air, a slot that cut nothing). Now each added step
// keeps which wall it sits on ({'on': [k, m, t]}: of the m flat faces its line passes, number k), and when the part
// is built again it moves by as much as that wall did. Oakbloom writes the new place into the script's ADDED and
// says how far the step moved; the feature list follows.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t208_added_follow_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'app', 'core', 'cad'), SCAN = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't208f-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess, math; sys.path[:0] = ${JSON.stringify([CAD, SCAN])}
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
# a tray 62 x 38 x 18 with walls of 4 and a hole in its floor
b = cq.Workplane('XY').rect(62, 38).extrude(18).cut(cq.Workplane('XY').workplane(offset=4).rect(54, 30).extrude(14))
b = b.cut(cq.Workplane('XY').center(17, 8).circle(3).extrude(4))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
info = L.build_levels('in.stl', 'part.step', 'part.stl', None, lambda s: None, 'part.py')
out = {'err': info.get('err'), 'list': os.path.isfile('part-features.json')}
import oak_cq as Q
vol = lambda: cq.importers.importStep('part.step').val()
def call(name, a):
    try:
        return Q.call_tool(name, a)
    except Exception as e:
        return {'ERR': str(e)}
cmd = lambda i, p: call('call_command', {'id': i, 'params': p})
call('call_command', {'id': 'design.use', 'params': {'design': os.path.abspath('part.py')}, 'own': True})
out['sizes'] = [q['name'] for q in cmd('parameters.list', {}).get('parameters', [])]
s0 = vol(); bb = s0.BoundingBox(); mx, my = 0.5 * (bb.xmin + bb.xmax), 0.5 * (bb.ymin + bb.ymax)
# a hole of 3 mm in the wall at the high x side, a boss on the floor, a slot cut into the wall at the high y side
out['hole'] = cmd('solid.hole', {'position': [bb.xmax, my + 5, bb.zmin + 11], 'diameter': 3, 'depth': 4.5})
out['boss'] = call('batch', {'commands': [{'command': 'sketch.create', 'params': {'name': 'Boss', 'plane': 'XY', 'offset': bb.zmin + 4}},
    {'command': 'sketch.circle.center', 'params': {'sketch': 'Boss', 'center': [mx - 10, my], 'diameter': 6}},
    {'command': 'solid.extrude', 'params': {'sketch': 'Boss', 'distance': 3, 'operation': 'join'}}]})
out['slot'] = call('batch', {'commands': [{'command': 'sketch.create', 'params': {'name': 'Slot', 'plane': 'XZ', 'offset': bb.ymax}},
    {'command': 'sketch.rectangle.center', 'params': {'sketch': 'Slot', 'center': [mx, -(bb.zmin + 13)], 'corner': [mx + 4, -(bb.zmin + 11)]}},
    {'command': 'solid.extrude', 'params': {'sketch': 'Slot', 'distance': 4.5, 'operation': 'cut', 'direction': 'negative'}}]})
def seen(s):                                               # the hole's wall, the boss's wall, the slot's volume gone from the wall
    b_ = s.BoundingBox()
    cy = [f for f in s.Faces() if f.geomType() == 'CYLINDER']
    rad = lambda f: f._geomAdaptor().Cylinder().Radius()
    hole = [f for f in cy if abs(rad(f) - 1.5) < 0.02]
    boss = [f for f in cy if abs(rad(f) - 3.0) < 0.02 and f.BoundingBox().zmin > b_.zmin + 3.9]
    slot = [f for f in s.Faces() if f.geomType() == 'PLANE' and abs(f.normalAt().z) > 0.99 and abs(f.BoundingBox().xlen - 8) < 0.05 and 2 < f.BoundingBox().ylen < 7 and f.BoundingBox().zmin > b_.zmin + 9]
    return {'box': [b_.xmin, b_.xmax, b_.ymin, b_.ymax], 'valid': bool(s.isValid()), 'solids': len(s.Solids()), 'volume': s.Volume(),
            'hole_x': [round(hole[0].BoundingBox().xmin, 2), round(hole[0].BoundingBox().xmax, 2)] if hole else None, 'hole_y': round(hole[0].BoundingBox().center.y, 2) if hole else None,
            'boss': [round(boss[0].BoundingBox().center.x, 2), round(boss[0].BoundingBox().center.y, 2)] if boss else None,
            'slot_y': round(slot[0].BoundingBox().ymax, 2) if slot else None}
out['s1'] = seen(vol())
steps = lambda: [l for l in open('part.py', encoding='utf-8').read().split('\\n') if l.startswith("    ['")]
out['kept'] = steps()
out['find'] = [call('find_commands', {'query': q}) for q in ('remove', 'delete', 'loft', 'xyz')]
out['longer'] = cmd('parameters.change', {'changes': {'size_x': '72 mm'}})
out['s2'] = seen(vol())
out['wider'] = cmd('parameters.change', {'changes': {'size_y': '44 mm'}})
out['s3'] = seen(vol())
out['kept3'] = steps()
out['list3'] = os.path.isfile('part-features.json')
# the script by itself, with a size changed by hand: the steps follow there too, from where ADDED has them
src = open('part.py', encoding='utf-8').read()
import re
open('hand.py', 'w', encoding='utf-8').write(re.sub(r'^size_x = [0-9.]+', 'size_x = 80.0', src, 1, re.M))
out['hand'] = subprocess.run([sys.executable, 'hand.py'], capture_output=True, text=True, timeout=900).stdout.strip().split('\\n')[-2:]
out['s4'] = seen(cq.importers.importStep('hand.step').val())
# switched off: as 2.205, the steps stay where they were
os.environ['OAK_OFF'] = 'addfollow'
out['off'] = cmd('parameters.change', {'changes': {'size_x': '82 mm'}})
out['s5'] = seen(vol())
os.environ['OAK_OFF'] = ''
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1500000 }).trim().split('\n').pop());
ok(!r.err && r.sizes.includes('size_x') && r.sizes.includes('size_y'), 'the tray builds with named sizes: ' + r.err + ' ' + JSON.stringify(r.sizes));
ok(!r.hole.ERR && !r.boss.ERR && !r.slot.ERR, 'a hole, a boss and a slot are added: ' + JSON.stringify([r.hole.ERR, r.boss.ERR, r.slot.ERR]));
const a = r.s1, b = r.s2, c = r.s3;
ok(/added\.remove \{"step": 1\} takes it away again/.test(r.hole.added), 'the answer names the command that takes the step away again (the model plugged a hole instead of removing it): ' + r.hole.added);
ok(a.hole_x && a.boss && a.slot_y !== null && a.valid && a.solids === 1, 'all three are on the part: ' + JSON.stringify(a));
ok(r.find[0]['added.remove'] && /1 hole/.test(r.find[0]['added.remove']) && r.find[1]['added.remove'], '"remove" finds how an added hole is taken away: ' + JSON.stringify(r.find));
ok(!r.find[2]['added.remove'] && r.find[2]['solid.loft'] && r.find[3].none && r.find[3].commands.length > 5, 'other searches as before, and one that finds nothing names the commands');
ok(r.kept.filter(l => /\{'on': \[\d+, \d+, /.test(l)).length === 3, 'each is kept with the wall it sits on: ' + JSON.stringify(r.kept));
ok(!r.longer.ERR && Math.abs((b.box[1] - b.box[0]) - 72) < 0.05 && b.valid && b.solids === 1, 'the part is made 10 mm longer: ' + JSON.stringify(r.longer).slice(0, 300));
{ // 2.215: one wall moved, so the part's middle moved: the answer names it (a hole "in the middle" was cut at the old one)
  const m0 = (r.s1.box[0] + r.s1.box[1]) / 2, m1 = (r.s2.box[0] + r.s2.box[1]) / 2, m = /^the part now lies at x (-?[0-9.]+) to (-?[0-9.]+), middle (-?[0-9.]+) \(was (-?[0-9.]+)\)$/.exec(r.longer.middle || '');
  ok(Math.abs(m1 - m0) > 4 ? (m && Math.abs(+m[4] - m0) < 0.02 && Math.abs(+m[3] - m1) < 0.02 && Math.abs(+m[1] - r.s2.box[0]) < 0.02 && Math.abs(+m[2] - r.s2.box[1]) < 0.02) : !r.longer.middle, 'the answer says where the middle now is: ' + r.longer.middle + ' (' + m0.toFixed(2) + ' -> ' + m1.toFixed(2) + ')'); }
{ const moved = b.box[1] - a.box[1];
  ok(Math.abs(moved) > 4 ? Math.abs((b.hole_x[1] - a.hole_x[1]) - moved) < 0.02 : Math.abs(b.hole_x[1] - a.hole_x[1]) < 0.02, `the hole is still in its wall, which moved ${moved.toFixed(2)} mm: ` + JSON.stringify([a.hole_x, b.hole_x]));
  ok(Math.abs(b.hole_x[1] - b.box[1]) < 0.05 || Math.abs(moved) < 4, 'it opens on the wall\'s outer face: ' + JSON.stringify([b.hole_x, b.box]));
  ok(Math.abs(moved) < 4 || /added step 1 moved (10|5) mm with its wall/.test(r.longer.rebuilt), 'and the answer says how far it moved: ' + r.longer.rebuilt); }
ok(b.boss && Math.abs(b.boss[1] - a.boss[1]) < 0.02 && Math.abs(b.slot_y - a.slot_y) < 0.02, 'the boss on the floor and the slot in the other wall stay: ' + JSON.stringify([a.boss, b.boss, a.slot_y, b.slot_y]));
ok(!r.wider.ERR && c.valid && c.solids === 1 && Math.abs((c.box[3] - c.box[2]) - 44) < 0.05, 'the part is made 6 mm wider: ' + JSON.stringify(r.wider).slice(0, 300));
{ const moved = c.box[3] - b.box[3];
  ok(c.slot_y !== null && (Math.abs(moved) > 2 ? Math.abs((c.slot_y - b.slot_y) - moved) < 0.02 : Math.abs(c.slot_y - b.slot_y) < 0.02), `the slot is still cut into its wall, which moved ${moved.toFixed(2)} mm: ` + JSON.stringify([b.slot_y, c.slot_y]));
  ok(Math.abs(c.hole_y - b.hole_y) < 0.02 && Math.abs(c.hole_x[1] - b.hole_x[1]) < 0.02, 'the hole stays where it is along its wall: ' + JSON.stringify([b.hole_y, c.hole_y])); }
ok(r.kept3.join('\n') !== r.kept.join('\n') && r.kept3.filter(l => /\{'on': \[/.test(l)).length === 3, 'the new places are written into the script: ' + JSON.stringify(r.kept3));
ok(r.list === r.list3, 'the feature list is still there when it was before: ' + r.list + ' ' + r.list3);
ok(/valid True/.test(r.hand[r.hand.length - 1]) && r.hand.some(l => /^added steps moved with their walls: \[\[1, /.test(l)), 'the script by itself moves the hole with a size changed by hand: ' + JSON.stringify(r.hand));
ok(r.s4.hole_x && Math.abs(r.s4.hole_x[1] - r.s4.box[1]) < 0.05 && r.s4.valid, 'and the hole opens on the moved wall there too: ' + JSON.stringify([r.s4.hole_x, r.s4.box]));
ok(!r.off.ERR && (r.s5.hole_x === null || Math.abs(r.s5.hole_x[1] - c.hole_x[1]) < 0.02) && !/moved/.test(r.off.rebuilt), 'switched off, the hole stays behind as before: ' + JSON.stringify([r.s5.hole_x, r.off.rebuilt]));
console.log('t208_added_follow_unit: ' + n + ' passed');
