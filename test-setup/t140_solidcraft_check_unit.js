// 2.140: where SolidCraft is connected, a scan build's feature list is built by SolidCraft's own program before it is
// handed out: a sides list it refuses is tried with the sides met in another order, and a list it builds in no way is
// not kept. A program that cannot run a plain block says nothing, and nothing changes. The program here is a stand-in
// that builds the list with CadQuery and refuses what it is told to. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t140_solidcraft_check_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't140-'));
// the stand-in: `run list.json --out part.step --quiet`
fs.writeFileSync(path.join(dir, 'fake.py'), `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
cmds = json.load(open(sys.argv[2])); out = sys.argv[sys.argv.index('--out') + 1]
mode = os.environ.get('FAKE', '')
first = next((c['params']['target'] for c in cmds if c['command'] == 'solid.combine'), None)
slabs = any('Slab' in str(c['params'].get('name', '')) for c in cmds)
if mode == 'dead' or (mode in ('never', 'combine') and first) or (mode == 'never' and slabs) or (mode == 'notx' and first == 'SideX'):
    sys.stderr.write('error: step 9 (solid.combine): the kernel refuses the result'); sys.exit(1)
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), out)
`);
const exe = path.join(dir, 'solidcraft-cli');
fs.writeFileSync(exe, `#!/bin/sh\nexec ${JSON.stringify(PY)} ${JSON.stringify(path.join(dir, 'fake.py'))} "$@"\n`); fs.chmodSync(exe, 0o755);
const run = fake => JSON.parse(execFileSync(PY, ['-c', `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
def side(name, plane, pts, dist):
    return [{'command': 'sketch.create', 'params': {'plane': plane, 'name': name + 'Sketch', 'offset': '0'}},
            {'command': 'sketch.line', 'params': {'points': pts + pts[:1]}}, {'command': 'sketch.finish', 'params': {}},
            {'command': 'solid.extrude', 'params': {'distance': dist, 'operation': 'new', 'name': name + 'Level', 'body_name': name}}]
cmds = (side('SideX', {'origin': [0, 0, 0], 'x_dir': [0, 1, 0], 'y_dir': [0, 0, 1]}, [[0, 0], [20, 0], [20, 10], [8, 10], [0, 4]], 30)
        + side('SideY', {'origin': [0, 0, 0], 'x_dir': [0, 0, 1], 'y_dir': [1, 0, 0]}, [[0, 0], [10, 0], [10, 24], [0, 30]], 20)
        + side('SideZ', 'XY', [[0, 0], [30, 0], [30, 14], [22, 20], [0, 20]], 10)
        + [{'command': 'solid.combine', 'params': {'target': 'SideX', 'tools': ['SideY'], 'operation': 'intersect', 'name': 'KeepXAndY'}},
           {'command': 'solid.combine', 'params': {'target': 'SideX', 'tools': ['SideZ'], 'operation': 'intersect', 'name': 'KeepAll'}}])
step = os.path.join(${JSON.stringify(dir)}, 'ref.step')
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), step)
logs = []
def go(c):
    info = {'left_out': [], 'features': 5, 'check': F.check(c, step)}
    kept = F.by_solidcraft(c, info, step, ${JSON.stringify(exe)}, logs.append)
    return {'same': info['check'].get('same'), 'solidcraft': info.get('solidcraft'), 'error': info['check'].get('error'),
            'first': next((x['params']['target'] for x in kept if x['command'] == 'solid.combine'), None), 'left': info['left_out'], 'own': F.check(c, step)['same']}
print(json.dumps({'r': go(cmds), 'logs': logs}))
`], { encoding: 'utf8', env: { ...process.env, FAKE: fake }, maxBuffer: 1 << 24 }).trim().split('\n').pop());
let r = run('');
ok(r.r.own, 'the made-up sides list makes its own part');
ok(r.r.same && r.r.solidcraft === 'builds' && r.r.first === 'SideX' && !r.logs.length, 'SolidCraft builds it: kept as written');
r = run('notx');
ok(r.r.same && r.r.solidcraft === 'builds', 'refused as written, built in another order: kept');
ok(r.r.first !== 'SideX', `the kept list meets its sides in another order (${r.r.first} first)`);
ok(r.logs.some(l => /another order/.test(l) && /kernel refuses/.test(l)), 'the log says why');
r = run('never');
ok(r.r.same === false && r.r.solidcraft === 'refused', 'built in no order: the list is not kept');
ok(/SolidCraft does not build this list/.test(r.r.error) && /kernel refuses/.test(r.r.error), 'with the program\'s own reason');
r = run('combine');                                         // 2.165: sides cut against each other are refused in every order
ok(r.r.same && r.r.solidcraft === 'builds' && r.r.first === null, 'refused in every order, built as one body plus cuts: that list is kept');
ok(r.r.left.some(l => /plain numbers/.test(l)) && r.logs.some(l => /as the body/.test(l)), 'and the list says what it lost');
r = run('dead');
ok(r.r.same && !r.r.solidcraft && r.r.first === 'SideX', 'a program that cannot build a plain block says nothing: kept as written');
// the app finds the program among the enabled connectors by its name (whatever its ending), and only there
(async () => {
  const mcp = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'mcp.js'));
  const conns = [{ id: 'a', name: 'SolidCraft', command: exe, args: ['mcp'] }];
  const c = await mcp.make({ getConnectors: () => conns }).forChat('c1', () => {}, { uses: () => false });
  ok(c.program(/^solidcraft-cli$/i) === exe && c.program(/^solidcraft$/i) === null, 'the connected program is found by its name');
  conns[0].enabled = false;
  ok(c.program(/^solidcraft-cli$/i) === null, 'a connector that is switched off is not used');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`t140_solidcraft_check_unit: ${n} passed`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
