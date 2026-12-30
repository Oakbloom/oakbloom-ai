// 2.93: a part Oakbloom built itself (levels, sides, skin) is changed through its named sizes with the CAD program's own
// size commands, and its files cannot be overwritten by another design (oak_cq.py design.use / run_clean).
// With CQ_PY=<python that has CadQuery>: a made-up flange built by the levels build, then sized through the commands.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t93_resize_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't93-')), CAD = path.join(__dirname, '..', 'app', 'core', 'cad'), SCAN = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
if (process.env.KEEP) console.log(dir);
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json; sys.path[:0] = ${JSON.stringify([CAD, SCAN])}
import math, os, numpy as np, cadquery as cq, oak_skin as S, oak_levels as L, oak_cq
from oak_cq_design import CadError
b = cq.Workplane('XY').circle(45).extrude(10).cut(cq.Workplane('XY').circle(15).extrude(10))
for i in range(6):
    a = math.radians(20 + 60 * i)
    b = b.cut(cq.Workplane('XY').center(31 * math.cos(a), 31 * math.sin(a)).circle(4).extrude(10))
v, f = b.val().tessellate(0.01, 0.08)
V = np.array([[p.x, p.y, p.z] for p in v]); T = V[np.array(f)]
for _ in range(7):
    e = np.linalg.norm(T - np.roll(T, 1, 1), axis=2); big = e.max(1) > 1.2
    if not big.any(): break
    t = T[big]; k = e[big].argmax(1); i = np.arange(len(t))
    A, B, C = t[i, k - 1], t[i, k], t[i, (k + 1) % 3]; M = (A + B) / 2
    T = np.r_[T[~big], np.stack([A, M, C], 1), np.stack([M, B, C], 1)]
S.write_stl('flange.stl', T)
info = L.build('flange.stl', 'flange-levels.step', 'flange-levels.stl', design=os.path.abspath('flange-levels.py'))
srv = [c for c in vars(oak_cq).values() if isinstance(c, type) and hasattr(c, 'run_clean')][0]()
srv.as_built(info); srv.as_built(info)
vol = lambda f: cq.importers.importStep(f).val().Volume()
def tryit(cmd, p):
    try: return {'ok': srv.run(cmd, p)}
    except CadError as e: return {'err': str(e)}
out = {'info': info}
out['use'] = tryit('design.use', {'design': info['design']})
out['list'] = tryit('parameters.list', {})
six = [q for q in out['list']['ok']['parameters'] if '6 of this size' in q.get('note', '')][0]
out['six'] = six; out['v0'] = vol('flange-levels.step')
import oak_features; lst = 'flange-levels-features.json'
b2 = cq.Workplane('XY').box(40, 30, 10, centered=False).union(cq.Workplane('XY').box(12, 30, 25, centered=False)); S.write_stl('step.stl', np.array([[p.x, p.y, p.z] for p in b2.val().tessellate(0.01, 0.1)[0]])[np.array(b2.val().tessellate(0.01, 0.1)[1])])
srv.as_built(L.build('step.stl', 'step-levels.step', 'step-levels.stl', design=os.path.abspath('step-levels.py')))
out['first'] = (oak_features.write('step-levels.py', 'step-levels-features.json', 'step-levels.step') or {}).get('check')
tryit('design.use', {'design': os.path.abspath('step-levels.py')})
top = [q for q in srv.run('parameters.list', {})['parameters'] if q['name'].startswith('top')][-1]
out['moved'] = tryit('parameters.change', {'changes': {top['name']: '30 mm'}})
out['list_now'] = [c['params'] for c in json.load(open('step-levels-features.json'))['commands'] if c['command'] == 'parameters.add'] if os.path.isfile('step-levels-features.json') else []
out['same_now'] = oak_features.check(json.load(open('step-levels-features.json'))['commands'], 'step-levels.step') if out['list_now'] else None
tryit('design.use', {'design': info['design']})
out['change'] = tryit('parameters.change', {'changes': {six['name']: '10 mm'}})
out['v1'] = vol('flange-levels.step')
out['nine'] = tryit('parameters.change', {'changes': {six['name']: '9 mm'}})
out['back'] = tryit('parameters.change', {'changes': {six['name']: six['value']}})
out['notes'] = [q.get('note') for q in tryit('parameters.list', {})['ok']['parameters'] if q['name'] == six['name']]
out['again'] = tryit('parameters.change', {'changes': {six['name']: '10 mm'}})
out['marks'] = open('flange-levels.py').read().count(srv.AS_BUILT)
out['sketch'] = tryit('parameters.add', {'name': 's1', 'expression': '4 mm'})   # (2.205: a sketch is no longer refused: holes and shapes are added with it, t207)
out['export'] = tryit('file.export_step', {'path': os.path.abspath('copy.step')})
out['v_copy'] = vol('copy.step')
out['bad'] = tryit('parameters.change', {'changes': {six['name']: '200 mm'}})
out['v2'] = vol('flange-levels.step')
out['text_ok'] = (six['name'] + ' = 10.0') in open('flange-levels.py').read()
out['unknown'] = tryit('parameters.change', {'changes': {'nope': 3}})
oak_cq.S = srv                                             # the tools as the model calls them
def tool(name, a):
    try: return {'ok': oak_cq.call_tool(name, a)}
    except CadError as e: return {'err': str(e)}
out['inspect'] = tool('inspect_design', {})
out['wrapped'] = tool('call_command', {'id': 'param1', 'params': {'command': 'parameters.list'}})
out['noid'] = tool('call_command', {'id': 'plist', 'params': {}})
out['batch'] = tool('batch', {'commands': [{'command': 'parameters.list'}]})
out['own'] = tool('call_command', {'id': 'file.export_step', 'params': {'path': os.path.abspath('flange-levels.step')}})
out['new1'] = tool('batch', {'commands': [{'command': 'file.new'}, {'command': 'sketch.create', 'params': {'name': 's0', 'plane': 'XY'}}]})
import subprocess
open(lst, 'w').write('{"commands": []}'); keep_run = subprocess.run
subprocess.run = lambda a, *q, **k: (_ for _ in ()).throw(OSError('no list')) if any(str(x).endswith('oak_features.py') for x in a) else keep_run(a, *q, **k)
out['gone'] = [srv.run('parameters.change', {'changes': {six['name']: '10 mm'}})['note'], os.path.exists(lst)]
subprocess.run = keep_run
out['still'] = tool('call_command', {'id': 'parameters.list'})
srv.run('file.new', {})
out['inspect2'] = tool('inspect_design', {})
srv.run('sketch.create', {'name': 's1', 'plane': 'XY'}); srv.run('sketch.circle.center', {'sketch': 's1', 'center': [0, 0], 'diameter': 20})
srv.run('solid.extrude', {'sketch': 's1', 'distance': 5, 'operation': 'new'})
out['over'] = tryit('file.export_step', {'path': os.path.abspath('flange-levels.step')})
out['other'] = tryit('file.export_step', {'path': os.path.abspath('mine.step')})
out['v3'] = vol('flange-levels.step')
print(json.dumps(out))`], { cwd: dir, maxBuffer: 1 << 26 }).toString().trim().split('\n').pop());
ok(!r.info.err && r.use.ok && /flange-levels\.py$/.test(r.use.ok.design), 'the built part is taken as the design in work');
ok(r.list.ok.parameters.length >= 4 && Math.abs(r.six.value - 8) < 0.15, 'its named sizes are listed, with what they are: ' + JSON.stringify(r.list.ok.parameters));
{ const was = +r.six.value.toPrecision(6), said = q => (q.ok ? q.ok.changed[0] : JSON.stringify(q)), more = (a, b) => +(a - b).toFixed(4);
  ok(said(r.change).endsWith(`-> 10.0 (${was} in the scan, now ${more(10, r.six.value)} more)`), 'the change says how far the size is from the scan: ' + said(r.change));
  ok(said(r.nine).startsWith(`${r.six.name}: 10.0 -> 9.0 (${was} in the scan, now ${more(9, r.six.value)} more)`), 'also after a second change: ' + said(r.nine));
  ok(said(r.back).endsWith('(as in the scan)') && r.notes[0] === r.six.note && r.marks === 1, `and back again leaves no trace: ${said(r.back)} ${r.notes} ${r.marks}`); }
ok(r.change.ok && /valid True/.test(r.change.ok.rebuilt) && Math.abs((r.v0 - r.v1) - 6 * Math.PI / 4 * (100 - r.six.value ** 2) * 10) < 120, `six holes made 10 mm through one size: ${JSON.stringify(r.change)} volume ${r.v0} -> ${r.v1}`);
ok(r.sketch.err && /parameters\.change/.test(r.sketch.err), 'other design commands say how to change this part: ' + JSON.stringify(r.sketch));
ok(r.export.ok && Math.abs(r.v_copy - r.v1) < 1, 'export gives the rebuilt part');
ok(r.bad.err && /nothing was changed/.test(r.bad.err) && Math.abs(r.v2 - r.v1) < 1 && r.text_ok, 'a size that cannot be built leaves the part as it was: ' + JSON.stringify(r.bad));
ok(r.first && r.first.same && r.moved.ok && r.same_now && r.same_now.same && r.list_now.some(q => /^30(\.0)? mm$/.test(q.expression)), 'the list of features for a CAD program follows the change: ' + JSON.stringify([r.first, r.moved, r.same_now, r.list_now]));
ok(/still had the old sizes and could not be made again, so it was removed/.test(r.gone[0]) && !r.gone[1], 'a list that cannot follow is removed, and that is said: ' + JSON.stringify(r.gone));
ok(r.unknown.err && /Named values: /.test(r.unknown.err), 'an unknown name lists the names');
ok(r.inspect.ok && /flange-levels\.py$/.test(r.inspect.ok.design) && Math.abs(r.inspect.ok.parameters[r.six.name] - 10) < 1e-6 && /parameters\.change/.test(r.inspect.ok.change), 'inspect_design shows the built part and its sizes: ' + JSON.stringify(r.inspect).slice(0, 300));
ok(r.wrapped.ok && r.wrapped.ok.parameters.length >= 4, 'a command wrapped under a made-up id is still run: ' + JSON.stringify(r.wrapped).slice(0, 200));
ok(r.noid.err && /'plist' is not a command/.test(r.noid.err) && /parameters\.change/.test(r.noid.err), 'a made-up id is called that: ' + JSON.stringify(r.noid));
ok(r.batch.ok && r.batch.ok.results && r.batch.ok.results[0].result.parameters.length >= 4, 'a batch gives the sizes back: ' + JSON.stringify(r.batch).slice(0, 200));
ok(r.change.ok && /in place/.test(r.change.ok.note) && r.own.ok && /no copy/.test(r.own.ok.note), 'a change says the files were built again in place; an export onto the own file says no copy was made');
ok(r.new1.err && /parameters\.change/.test(r.new1.err) && /file\.new again/.test(r.new1.err) && r.still.ok && r.still.ok.parameters.length >= 4, 'the first file.new says how this part is changed, and the part stays in work: ' + JSON.stringify(r.new1));
ok(r.inspect2.ok && !r.inspect2.ok.design && 'parameters' in r.inspect2.ok, 'after file.new inspect_design shows the new design');
ok(r.over.err && /belongs to the part Oakbloom built/.test(r.over.err) && r.other.ok && Math.abs(r.v3 - r.v1) < 1, 'another design cannot be saved over it: ' + JSON.stringify(r.over));
console.log(`t93_resize_unit: ${n} passed`);
