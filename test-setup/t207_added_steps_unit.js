// 2.205: "add a 5 mm hole in the upright wall" on a part Oakbloom built from a scan. It was refused (2.204 said so
// plainly; before that the model drew the whole part again, 26 minutes). Now the usual commands (sketch.*,
// solid.extrude, solid.hole) work on that part: the step is made on the finished solid, checked (one valid solid, a
// volume that changed), kept in the part's own design script as ADDED under the scan's shape, built again by the
// script after a size change, and written into the feature list for a CAD program.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t207_added_steps_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'app', 'core', 'cad'), SCAN = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't207-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, subprocess, math; sys.path[:0] = ${JSON.stringify([CAD, SCAN])}
import cadquery as cq, oak_levels as L, oak_features as F
os.chdir(${JSON.stringify(dir)})
# an angle bracket: a plate 70 x 44 x 6 with two holes, and an upright wall 70 x 5 x 30 along its back
b = cq.Workplane('XY').box(70, 44, 6, centered=(True, True, False))
b = b.union(cq.Workplane('XY').center(0, 19.5).box(70, 5, 30, centered=(True, True, False)))
for x in (-22, 22):
    b = b.cut(cq.Workplane('XY').center(x, -8).circle(3.1).extrude(6))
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
s0 = vol(); bb = s0.BoundingBox()
out['v0'], out['box'] = s0.Volume(), [bb.xmin, bb.xmax, bb.ymin, bb.ymax, bb.zmin, bb.zmax]
out['inspect'] = call('inspect_design', {})
out['head0'] = open('part.stl', 'rb').read(80).decode('latin1')
# the wall's outer face, wherever the build laid the part
wall = max((f for f in s0.Faces() if f.geomType() == 'PLANE' and abs(f.normalAt().z) < 0.01 and f.BoundingBox().zmax > bb.zmax - 0.5), key=lambda f: f.Area())
c = wall.Center(); nw = wall.normalAt(c)
out['hole'] = cmd('solid.hole', {'position': [c.x + 10, c.y, c.z + 6] if abs(nw.y) > 0.5 else [c.x, c.y + 10, c.z + 6], 'diameter': 5})
s1 = vol()
out['v1'], out['valid1'], out['solids1'] = s1.Volume(), bool(s1.isValid()), len(s1.Solids())
out['r25'] = sum(1 for f in s1.Faces() if f.geomType() == 'CYLINDER' and abs(f.Area() - 2 * math.pi * 2.5 * 5) < 1.0)
out['miss'] = cmd('solid.hole', {'position': [c.x + 300, c.y, c.z], 'diameter': 5})
out['v_miss'] = vol().Volume()
# a boss on the plate, 10 across and 4 high, drawn as a sketch
top = max((f for f in s1.Faces() if f.geomType() == 'PLANE' and f.normalAt().z > 0.99 and f.BoundingBox().zmax < bb.zmax - 5), key=lambda f: f.Area())
ct = top.Center()
out['boss'] = call('batch', {'commands': [{'command': 'sketch.create', 'params': {'name': 'Boss', 'plane': 'XY', 'offset': ct.z}},
                                           {'command': 'sketch.circle.center', 'params': {'sketch': 'Boss', 'center': [ct.x, ct.y - 2], 'diameter': 10}},
                                           {'command': 'solid.extrude', 'params': {'sketch': 'Boss', 'distance': 4, 'operation': 'join'}}]})
s2 = vol(); out['v2'], out['valid2'], out['solids2'] = s2.Volume(), bool(s2.isValid()), len(s2.Solids())
out['new'] = cmd('solid.extrude', {'sketch': 'Boss', 'distance': 4, 'operation': 'new'})
out['air'] = call('batch', {'commands': [{'command': 'sketch.create', 'params': {'name': 'Air', 'plane': 'XY', 'offset': bb.zmax + 20}},
                                          {'command': 'sketch.circle.center', 'params': {'sketch': 'Air', 'center': [ct.x, ct.y], 'diameter': 6}},
                                          {'command': 'solid.extrude', 'params': {'sketch': 'Air', 'distance': 3, 'operation': 'join'}}]})
out['v_air'] = vol().Volume()
src = open('part.py', encoding='utf-8').read()
out['added'] = src.split('# ---- added afterwards ----')[1].split(']\\n')[0] if '# ---- added afterwards ----' in src else ''
out['head2'] = open('part.stl', 'rb').read(80).decode('latin1')
out['list2'] = os.path.isfile('part-features.json')
if out['list2']:
    cm = json.load(open('part-features.json'))['commands']
    lb = F.replay(cm)
    out['list'] = {'volume': lb.Volume(), 'solids': len(lb.Solids()), 'added': [x['params'].get('name') for x in cm if x['command'] == 'solid.extrude' and str(x['params'].get('name', '')).startswith('Added')]}
# the script alone gives the same part
out['alone'] = subprocess.run([sys.executable, 'part.py'], capture_output=True, text=True, timeout=600).stdout.strip().split('\\n')[-1]
out['v_alone'] = vol().Volume()
# a size changed: the added steps stay
ps = call('call_command', {'id': 'parameters.list', 'params': {}})['parameters']
tall = max(ps, key=lambda q: q['value'] if q['name'].startswith('top_') else -1)
out['change'] = cmd('parameters.change', {'changes': {tall['name']: tall['value'] + 3}})
s3 = vol(); out['v3'], out['valid3'], out['solids3'] = s3.Volume(), bool(s3.isValid()), len(s3.Solids())
out['r25_3'] = sum(1 for f in s3.Faces() if f.geomType() == 'CYLINDER' and abs(f.Area() - 2 * math.pi * 2.5 * 5) < 1.0)
out['inspect3'] = call('inspect_design', {})
out['measure'] = cmd('inspect.measure', {})
# one taken away again
out['remove'] = cmd('added.remove', {'step': 1})
s4 = vol(); out['v4'] = s4.Volume()
out['r25_4'] = sum(1 for f in s4.Faces() if f.geomType() == 'CYLINDER' and abs(f.Area() - 2 * math.pi * 2.5 * 5) < 1.0)
out['remove_bad'] = cmd('added.remove', {'step': 7})
# the scan built again: the boss is put on the new build too
out['again_build'] = bool(call('call_command', {'id': 'scan.levels', 'params': {'scan': os.path.abspath('in.stl'), 'step': os.path.abspath('part.step'), 'stl': os.path.abspath('part.stl'), 'design': os.path.abspath('part.py')}, 'own': True}).get('valid'))
out['v_again0'] = vol().Volume()
out['again'] = call('call_command', {'id': 'design.use', 'params': {'design': os.path.abspath('part.py')}, 'own': True})
s5 = vol(); out['v_again'], out['solids5'] = s5.Volume(), len(s5.Solids())
out['again_script'] = '# ---- added afterwards ----' in open('part.py', encoding='utf-8').read()
# drawn on the wall's outer face and cut just as deep as the wall is thick: that is through, and not called blind; 2 mm is
def pit(name, at, deep):
    ax = 'XZ' if abs(nw.y) > 0.5 else 'YZ'
    face = c.y if ax == 'XZ' else c.x
    for off in (face, -face):
        q = call('batch', {'commands': [{'command': 'sketch.create', 'params': {'name': name, 'plane': ax, 'offset': off}}, {'command': 'sketch.circle.center', 'params': {'sketch': name, 'center': [(c.x if ax == 'XZ' else c.y) + at, -(c.z + 6)] if ax == 'XZ' else [c.y + at, -(c.z + 6)], 'diameter': 4}}, {'command': 'solid.extrude', 'params': {'sketch': name, 'distance': deep, 'operation': 'cut'}}]})
        if 'ERR' not in q:
            return q
        q = call('batch', {'commands': [{'command': 'solid.extrude', 'params': {'sketch': name, 'distance': deep, 'operation': 'cut', 'direction': 'negative'}}]})
        if 'ERR' not in q:
            return q
    return q
out['thru'] = pit('Thru', -14, 5); out['pit'] = pit('Pit', -24, 2)
# switched off: the refusal of 2.204
os.environ['OAK_OFF'] = 'addsteps'
out['off'] = cmd('solid.hole', {'position': [c.x, c.y, c.z], 'diameter': 5})
out['off_inspect'] = call('inspect_design', {})
print(json.dumps(out))
`], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26 }).trim().split('\n').pop());

const near = (a, b, t) => Math.abs(a - b) <= t;
ok(!r.err && r.v0 > 0, `the bracket is built (${r.err})`);
ok(r.inspect.add && /solid\.hole/.test(r.inspect.add) && !r.inspect.cannot && /mm/.test(r.inspect.part || ''), `inspect_design says how to add and where the part is (${JSON.stringify(r.inspect).slice(-300)})`);
const hole = Math.PI * 2.5 * 2.5 * 5;
ok(!r.hole.ERR && /step 1, kept in part\.py/.test(r.hole.added) && /->/.test(r.hole.volume), `a 5 mm hole in the upright wall is made (${JSON.stringify(r.hole)})`);
ok(r.valid1 && r.solids1 === 1 && near(r.v0 - r.v1, hole, 2) && r.r25 === 1, `the part is one valid solid with a hole of 5 mm through the wall (${r.v0 - r.v1} of ${hole}, ${r.r25} such faces)`);
ok(r.miss.ERR && near(r.v_miss, r.v1, 1e-6), `a hole beside the part is refused and nothing changes (${r.miss.ERR})`);
ok(!r.boss.ERR && r.valid2 && r.solids2 === 1 && near(r.v2 - r.v1, Math.PI * 25 * 4, 2), `a boss drawn as a sketch is joined on (${r.v2 - r.v1}, ${JSON.stringify(r.boss).slice(-200)})`);
ok(r.new.ERR && /join/.test(r.new.ERR) && /not added/.test(r.new.ERR), `operation "new" is refused with what to give instead (${r.new.ERR})`);
ok(r.air.ERR && near(r.v_air, r.v2, 1e-6), `a piece in the air is refused and nothing changes (${r.air.ERR})`);
ok(/\['hole', /.test(r.added) && /\['extrude', \['Boss'/.test(r.added) && !/Air/.test(r.added.split("['extrude'").pop()), `the script keeps the two steps, not the refused ones (${r.added.slice(0, 400)})`);
ok(/'root': 0\.05/.test(r.added), 'the boss begins a hair inside the plate, so that it is still joined on when the part is built again');
ok(r.head0 === r.head2, 'the STL keeps its first 80 bytes (the note for the comparison with the scan)');
ok(/with its added steps: one solid, valid True/.test(r.alone) && near(r.v_alone, r.v2, 0.5), `the script alone builds the part with its added steps (${r.alone}; ${r.v_alone} vs ${r.v2})`);
ok(!r.change.ERR && /with its added steps/.test(r.change.rebuilt) && r.valid3 && r.solids3 === 1 && r.r25_3 === 1 && r.v3 > r.v2 + 100, `a size changed: built again with the hole and the boss (${JSON.stringify(r.change).slice(0, 300)})`);
ok(/2 added so far/.test(r.inspect3.add) && /added\.remove/.test(r.inspect3.add), `inspect_design counts the added steps (${r.inspect3.add})`);
ok(r.measure.body_count === 1 && near(r.measure.total.volume_mm3, r.v3, 0.5), 'inspect.measure measures the part as it stands');
ok(!r.remove.ERR && r.r25_4 === 0 && near(r.v4 - r.v3, hole, 2), `added.remove takes the hole away again (${JSON.stringify(r.remove).slice(0, 200)}; ${r.v4 - r.v3})`);
ok(r.remove_bad.ERR && /1 to 1/.test(r.remove_bad.ERR), `a step that is not there is refused (${r.remove_bad.ERR})`);
ok(r.again_build && near(r.v_again0, r.v0, 1) && /1 step added earlier is on the new build too/.test(r.again.added || '') && r.solids5 === 1 && near(r.v_again - r.v_again0, Math.PI * 25 * 4, 2) && r.again_script,
  `the scan built again: the boss is put on the new build (${JSON.stringify(r.again)}; ${r.v_again0} -> ${r.v_again})`);
if (r.list) {
  ok(r.list2 && r.list.solids === 1 && r.list.added.length === 2 && near(r.list.volume, r.v2, 0.002 * r.v2), `the feature list holds both added steps and builds the same part (${JSON.stringify(r.list)} vs ${r.v2})`);
}
ok(r.off.ERR && /cannot be added/.test(r.off.ERR) && r.off_inspect.cannot, 'OAK_OFF=addsteps: refused as in 2.204');
fs.rmSync(dir, { recursive: true, force: true });
ok(/-> /.test(JSON.stringify(r.thru)) && !/does not go through/.test(JSON.stringify(r.thru)), `a cut as deep as the wall is thick is a hole (${JSON.stringify(r.thru)})`);
ok(/2 mm deep and does not go through/.test(JSON.stringify(r.pit)), `one of 2 mm is not (${JSON.stringify(r.pit)})`);
console.log(`t207_added_steps_unit: ${n} passed`);
