// 2.146: feature lists of scan builds. (1) Where SolidCraft names the one rounded or chamfered edge feature it does
// not build, only that one is left out of the list (before, every edge went, and a list whose big chamfer is part of
// the shape was then not kept at all: the Voron panel clip). (2) A levels build whose top or bottom is one sloping
// plane is written with that plane as a cut (oak_features._plane_patches); any other kind of face that is no level
// is still not written. The SolidCraft program here is a stand-in. Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t146_feature_edges_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't146-'));
fs.writeFileSync(path.join(dir, 'fake.py'), `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
cmds = json.load(open(sys.argv[2])); out = sys.argv[sys.argv.index('--out') + 1]
bad = [i for i, c in enumerate(cmds) if c['params'].get('name') in os.environ.get('FAKE', '').split(',')]
if bad:
    sys.stderr.write(f"error: step {bad[0] + 1} ({cmds[bad[0]]['command']}): the chamfer is larger than the faces beside its edges allow"); sys.exit(1)
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), out)
`);
const exe = path.join(dir, 'solidcraft-cli');
fs.writeFileSync(exe, `#!/bin/sh\nexec ${JSON.stringify(PY)} ${JSON.stringify(path.join(dir, 'fake.py'))} "$@"\n`); fs.chmodSync(exe, 0o755);
const run = fake => JSON.parse(execFileSync(PY, ['-c', `
import sys, os, json; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_features as F
cmds = [{'command': 'sketch.create', 'params': {'plane': 'XY', 'name': 'Level1Sketch', 'offset': '0'}},
        {'command': 'sketch.line', 'params': {'points': [[0, 0], [40, 0], [40, 30], [0, 30], [0, 0]]}}, {'command': 'sketch.finish', 'params': {}},
        {'command': 'solid.extrude', 'params': {'distance': 10, 'operation': 'new', 'name': 'Level1'}},
        {'command': 'solid.chamfer', 'params': {'edges': [[0, 15, 10]], 'distance': 4, 'name': 'Chamfer1'}},
        {'command': 'solid.chamfer', 'params': {'edges': [[40, 15, 10]], 'distance': 0.4, 'name': 'Chamfer2'}},
        {'command': 'solid.fillet', 'params': {'edges': [[20, 30, 10]], 'radius': 0.5, 'name': 'Round1'}}]
step = os.path.join(${JSON.stringify(dir)}, 'ref.step')
cq.exporters.export(cq.Workplane(obj=F.replay(cmds)), step)
logs = []
info = {'left_out': [], 'features': 4, 'check': F.check(cmds, step)}
kept = F.by_solidcraft(cmds, info, step, ${JSON.stringify(exe)}, logs.append)
out = {'names': [c['params'].get('name') for c in kept if c['command'].startswith('solid.')], 'same': info['check'].get('same'), 'solidcraft': info.get('solidcraft'),
       'left': info['left_out'], 'features': info['features'], 'logs': logs}
# (2) sloping planes of a levels build
sq = lambda x0, x1, y0, y1: [('line', [x0, y0], [x1, y0]), ('line', [x1, y0], [x1, y1]), ('line', [x1, y1], [x0, y1]), ('line', [x0, y1], [x0, y0])]
g = {'REGIONS': [[0, 0], [0, 1], [0, 1]], 'CHAINS': [{'pair': (-1, 0), 'pieces': sq(0, 40, 0, 20)}, {'pair': (-1, 1), 'pieces': sq(0, 18, 20, 26)}, {'pair': (-1, 2), 'pieces': sq(18, 40, 20, 26)}],
     'EXTRA': {'hosted': [], 'tsurf': [None], 'bsurf': [None, {'__def__': 0, 'v': {'kind': 'plane', 'a': 0.0, 'b': 1.0, 'c': -20.0, 'side': 'bot'}}], 'zmed': [], 'areas': [], 'fstrips': []}}
out['planes'] = F._plane_patches(g)
g2 = dict(g, EXTRA=dict(g['EXTRA'], bsurf=[None, {'kind': 'sphere', 'c': [0, 0, 0], 'r': 5}]))
out['other'] = F._plane_patches(g2)
g3 = dict(g, EXTRA=dict(g['EXTRA'], hosted=[{'r': 1}]))
out['hosted'] = F._plane_patches(g3)
print(json.dumps(out, default=str))
`], { encoding: 'utf8', env: { ...process.env, FAKE: fake }, maxBuffer: 1 << 24 }).trim().split('\n').pop());
let r = run('');
ok(r.same && r.solidcraft === 'builds' && r.names.join() === 'Level1,Chamfer1,Chamfer2,Round1' && !r.left.length, 'SolidCraft builds it: kept as written');
r = run('Chamfer2');
ok(r.same && r.solidcraft === 'builds', 'one edge feature refused: the list is kept: ' + JSON.stringify(r));
ok(r.names.join() === 'Level1,Chamfer1,Round1', 'without that one only: ' + r.names);
ok(r.left.length === 1 && /1 rounded or chamfered edge feature that SolidCraft does not build/.test(r.left[0]) && r.features === 3, 'and the list says so: ' + JSON.stringify(r.left));
ok(r.logs.some(l => /without 1 rounded or chamfered edge feature/.test(l) && /larger than the faces/.test(l)), 'the log gives the program\'s reason');
r = run('Chamfer2,Round1');
ok(r.same && r.names.join() === 'Level1,Chamfer1' && /2 rounded or chamfered edge features/.test(r.left[0]), 'two refused, one after the other: both left out, the big chamfer stays: ' + r.names);
r = run('Chamfer1,Chamfer2,Round1');
ok(r.same === false && r.solidcraft === 'refused', 'without the big chamfer it is another part: not kept');
const p = r.planes;
ok(p && p.length === 1, 'two regions side by side under one sloping plane are one cut: ' + JSON.stringify(p));
ok(p[0].axis === 0 && p[0].lo === 0 && p[0].hi === 40, 'over their whole length along the axis the plane runs along: ' + JSON.stringify([p[0].axis, p[0].lo, p[0].hi]));
ok(Math.abs(p[0].n[1] - 0.7071) < 1e-3 && Math.abs(p[0].n[2] + 0.7071) < 1e-3 && Math.abs(p[0].n[0]) < 1e-9, 'a bottom plane is cut from below: ' + p[0].n);
ok(Math.abs(p[0].o[2] - (p[0].o[1] - 20)) < 1e-9, 'through a point of the plane');
ok(r.other === null && r.hosted === null, 'any other kind of face that is no level: not written as before');
fs.rmSync(dir, { recursive: true, force: true });
console.log(`t146_feature_edges_unit: ${n} passed`);
