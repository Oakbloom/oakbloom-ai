// 2.215: "make the corners 6 mm" on a part from a scan whose corners are round already: the step says so, and that this size cannot be
// changed here; and the part's own mesh is not taken for a scan and built again.   CQ_PY=<python with CadQuery> node test-setup/t238_round_already_unit.js
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
const { ownMesh } = require('../app/core/lib/agent.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't238-')), f = n => path.join(dir, n);
fs.writeFileSync(f('a.py'), '# part Oakbloom built from the scan\n'); fs.writeFileSync(f('a.step'), 's'); fs.writeFileSync(f('a.stl'), 'mesh one'); fs.writeFileSync(f('scan.stl'), 'the scan'); fs.writeFileSync(f('copy.stl'), 'mesh one'); fs.writeFileSync(f('b.stl'), 'by hand');
const rows = [{ role: 'user', content: '', data: { files: [{ name: 'scan.stl' }] } }, { role: 'assistant', content: '', data: { design: f('a.py') } },
  { role: 'tool', content: '', data: { name: 'cad__batch', args: { commands: [{ command: 'file.export_stl', params: { path: f('b.stl') } }] } } }, { role: 'tool', content: '', data: { name: 'cad__call_command', ok: false, args: { id: 'file.export_stl', params: { path: f('scan2.stl') } } } }];
fs.writeFileSync(f('scan2.stl'), 'x');
for (const [n, want] of [['a.stl', true], ['copy.stl', true], ['b.stl', true], ['scan.stl', false], ['scan2.stl', false], ['none.stl', false]]) { assert.strictEqual(ownMesh(rows, f(n), dir), want, n); assert.strictEqual(ownMesh(rows, n, dir), want, n); }
assert.strictEqual(ownMesh([...rows, { role: 'user', content: '', data: { files: [{ name: 'b.stl' }] } }], 'b.stl', dir), false, 'a file the user attached is the user\'s');
const PY = process.env.CQ_PY; if (!PY) { console.log('t238_round_already_unit: the files only (set CQ_PY for the part)'); process.exit(0); }
const at = n => JSON.stringify(path.join(__dirname, '..', n));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path[:0] = [${at('app/core/cad')}, ${at('addons/scan-to-cad/cad')}]
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
b = cq.Workplane('XY').box(60, 40, 5).edges('|Z').fillet(4).cut(cq.Workplane('XY').pushPoints([(-18, 0), (18, 0)]).circle(3).extrude(20, both=True))
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
L.build_levels('in.stl', 'part.step', 'part.stl', None, lambda s: None, 'part.py')
import oak_cq as Q
def cmd(i, p, **k):
    try:
        return Q.call_tool('call_command', {'id': i, 'params': p, **k})
    except Exception as e:
        return str(e)
cmd('design.use', {'design': os.path.abspath('part.py')}, own=True)
bb = cq.importers.importStep('part.step').val().BoundingBox()
c = [[x, y, (bb.zmin + bb.zmax) / 2] for x in (bb.xmin, bb.xmax) for y in (bb.ymin, bb.ymax)]
k = 4 * (1 - 0.5 ** 0.5)
on = [[bb.xmin + k, bb.ymin + k, (bb.zmin + bb.zmax) / 2]]
print(json.dumps({'corners': cmd('solid.fillet', {'edges': c, 'radius': 6}), 'on': cmd('solid.fillet', {'edges': on, 'radius': 6}), 'bevel': cmd('solid.chamfer', {'edges': c, 'distance': 6}), 'edge': cmd('solid.fillet', {'edges': [[0, bb.ymin, bb.zmax]], 'radius': 1}),
  'none': cmd('solid.fillet', {'edges': [[-18, 0, 0]], 'radius': 99})}))
`], { encoding: 'utf8', maxBuffer: 1e8, env: process.env }).trim().split('\n').pop());
// (add-on 1.2: the corners' radius is a named size, so the step names it; without that name, the old sentence)
const named = process.env.OAK_OFF !== 'cornersize';
for (const k of ['corners', 'on']) assert((named ? /not added\. The edge there is round already, radius (4|3\.99|4\.01) mm: change it with parameters\.change, size corner_1_r\. The part is /
  : /not added\. The edge there is round already, radius (4|3\.99|4\.01) mm, .*cannot be changed here\. Tell the user/).test(r[k]), k + ': ' + JSON.stringify(r[k]));
assert(/^no edge at .*\. The edge there is round already, radius 4/.test(r.bevel), r.bevel); assert(r.edge.added, 'a sharp edge is still rounded'); assert(!/round already/.test(JSON.stringify(r.none)), 'a hole is no rounding');
console.log('t238_round_already_unit: ok');
