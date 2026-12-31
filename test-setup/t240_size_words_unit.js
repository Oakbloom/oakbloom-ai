// 2.215: a size of a part from a scan is told in the file's axes, and a changed size says which face moved and what got thicker or narrower.
// (Seen: "make the foot 3 mm thicker" changed the upright wall; "make the pocket 4 mm longer" made it 8 mm shorter; both said it was done.)
//   CQ_PY=<python with CadQuery> node test-setup/t240_size_words_unit.js
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
const PY = process.env.CQ_PY; if (!PY) { console.log('t240_size_words_unit: skipped (set CQ_PY)'); process.exit(0); }
const at = n => JSON.stringify(path.join(__dirname, '..', n)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't240-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path[:0] = [${at('app/core/cad')}, ${at('addons/scan-to-cad/cad')}]
import cadquery as cq, oak_levels as L, oak_cq as Q
os.chdir(${JSON.stringify(dir)})
# an L seen from the side, with a hole along y: drawn in axes of its own; and a plate with a pocket
l = cq.Workplane('XZ').polyline([(0, 0), (50, 0), (50, 4), (16, 4), (16, 16), (4, 16), (4, 40), (0, 40)]).close().extrude(-14).cut(cq.Workplane('XZ').center(9, 9).circle(3).extrude(-14))
p = cq.Workplane('XY').box(70, 50, 12, centered=False).cut(cq.Workplane('XY').workplane(offset=4).center(35, 25).rect(40, 20).extrude(8))
cmd = lambda i, p={}, **k: Q.call_tool('call_command', {'id': i, 'params': p, **k})
out = {}
for n, s in (('foot', l), ('pocket', p)):
    cq.exporters.export(s, n + '.stl', tolerance=0.01, angularTolerance=0.1)
    L.build_levels(n + '.stl', n + '_p.step', n + '_p.stl', None, lambda s: None, n + '_p.py')
    cmd('design.use', {'design': os.path.abspath(n + '_p.py')}, own=True)
    out[n] = {'list': {q['name']: q.get('in_the_file') for q in cmd('parameters.list')['parameters']}, 'open': Q.call_tool('inspect_design', {}).get('in_the_file')}
    out[n]['change'] = cmd('parameters.change', {'changes': {'x_in_1': '7 mm'} if n == 'foot' else {'pocket_1_x': '32 mm'}})
out['hole'] = cmd('solid.hole', {'position': [35, 25, 4], 'diameter': 3})
out['size'] = cmd('parameters.change', {'changes': {'size_x': '74 mm'}})
out['thick'] = cmd('parameters.change', {'changes': {'thickness': '14 mm'}})
out['both'] = cmd('parameters.change', {'changes': {'thickness': '15 mm', 'pocket_1_depth': '9 mm'}})
# add-on 1.4: a plate 64 x 44 x 8 lying on its raised block (30 x 20, 5 high): the block's face looks down
u = cq.Workplane('XY').workplane(offset=5).box(64, 44, 8, centered=False).union(cq.Workplane('XY').center(26, 26).rect(30, 20).extrude(5)).cut(cq.Workplane('XY').pushPoints([(8, 6), (56, 38)]).circle(3).extrude(20))
cq.exporters.export(u, 'under.stl', tolerance=0.01, angularTolerance=0.1)
L.build_levels('under.stl', 'under_p.step', 'under_p.stl', None, lambda s: None, 'under_p.py')
cmd('design.use', {'design': os.path.abspath('under_p.py')}, own=True)
out['under'] = {'list': {q['name']: q.get('in_the_file') for q in cmd('parameters.list')['parameters']}, 'thick': cmd('parameters.change', {'changes': {'thickness': '10 mm'}})}
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop());
const foot = Object.entries(r.foot.list).find(([, v]) => /^flat face at z 4,/.test(v || ''))[0];
assert.strictEqual(foot, 'x_in_1', JSON.stringify(r.foot.list)); assert.strictEqual(r.foot.list.x_in_1, 'flat face at z 4, looking +z, 4 mm of material behind it'); assert.strictEqual(r.foot.list.size_y, 'along x in the file');
assert.strictEqual(r.foot.open.x_in_1, r.foot.list.x_in_1);
assert.deepStrictEqual(r.foot.change.moved, ['the flat face at z 4, looking +z, is now at z 7: the material behind it went from 4 to 7 mm']); assert(/asked for/.test(r.foot.change.check));
// (add-on 1.2: the pocket's length is a size of its own, pocket_1_x; before, x_in_1 placed its walls)
assert(/opening of 40 mm in front of it; flat face at x 55/.test(r.pocket.list.pocket_1_x), JSON.stringify(r.pocket.list)); assert(!r.pocket.list.size_x);
assert.strictEqual(r.pocket.change.moved.length, 2); assert(r.pocket.change.moved.every(t => /the opening in front of it went from 40 to 32 mm/.test(t)), JSON.stringify(r.pocket.change.moved));
assert(r.size.moved.some(t => /x 70, looking \+x, is now at x 74/.test(t)), JSON.stringify(r.size));
assert.strictEqual(r.pocket.list.pocket_1_depth, "from the face round it at z 12 down to the pocket's floor at z 4; 4 mm of material under the floor");
// 2.218: a thicker plate takes its pocket's floor along: the depth that stayed is said (the model changed it as well, "to keep it as deep")
assert.deepStrictEqual(r.thick.unchanged, ['pocket_1_depth is still 8 mm, its floor moved along'], JSON.stringify(r.thick)); assert(!r.both.unchanged && !r.size.unchanged && !r.pocket.change.unchanged, JSON.stringify(r.both));
// add-on 1.4: a block on the underside is told as such, and a thicker plate leaves it where it stood
assert.strictEqual(r.under.list.boss_1_height, "from the face round it at z 5 down to the block's face at z 0", JSON.stringify(r.under.list));
assert.strictEqual(r.under.list.thickness, 'the plate from z 5 to z 13, without the raised block under it', JSON.stringify(r.under.list));   // 2.219: "13 mm of material behind it" was read as another thickness
assert(/the plate's own thickness, without the raised block/.test(fs.readFileSync(path.join(dir, 'under_p.py'), 'utf8')) && /the part's height, above/.test(fs.readFileSync(path.join(dir, 'pocket_p.py'), 'utf8')));
assert.deepStrictEqual(r.under.thick.unchanged, ['boss_1_height is still 5 mm, and it stands where it stood'], JSON.stringify(r.under.thick));
assert(r.under.thick.moved.some(t => /z 13, looking \+z, is now at z 15/.test(t)), JSON.stringify(r.under.thick));
console.log('t240_size_words_unit: ok');
