// Add-on 1.3: a pocket's floor is measured from the face round it (pocket_1_depth), a raised block's top likewise (boss_1_height): a plate
// made thicker keeps its pockets' depth. Seen: a plate made 2 mm thicker got a pocket 7 mm deep instead of 5.   CQ_PY=<python with CadQuery> node test-setup/t250_pocket_depth_unit.js
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t250_pocket_depth_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't234c-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, re, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})

def seen(step):
    s = cq.importers.importStep(step).val()
    return {'valid': bool(s.isValid()), 'faces': len(s.Faces()), 'volume': s.Volume(),
            'radii': sorted(round(f._geomAdaptor().Cylinder().Radius(), 2) for f in s.Faces() if f.geomType() == 'CYLINDER'),
            'box': [round(s.BoundingBox().xlen, 2), round(s.BoundingBox().ylen, 2), round(s.BoundingBox().zlen, 2)]}

def built(stl, name, off=''):
    os.environ['OAK_OFF'] = off
    info = L.build_levels(stl, name + '.step', name + '.stl', None, lambda s_: None, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err'), 'names': info.get('names'), 'list': (info.get('features') or {}).get('check')}
    if not info.get('err'):
        src = open(name + '.py', encoding='utf-8').read()
        o.update(seen(name + '.step'), sizes=dict(re.findall(r'^([a-z_0-9]+) = ([-0-9.]+)', src, re.M)), lines=[l for l in src.split('\\n') if re.match(r'^(pocket_|boss_|thickness)', l)])
    return o

def changed(name, new, **sizes):                           # the design script alone, with sizes changed by hand
    src = open(name + '.py', encoding='utf-8').read()
    for k, v in sizes.items():
        src, c = re.subn(r'(?m)^(%s = )[-0-9.]+' % k, lambda m_: m_.group(1) + repr(float(v)), src)
        assert c == 1, k
    os.makedirs(new, exist_ok=True)
    open(os.path.join(new, name + '.py'), 'w', encoding='utf-8').write(src)
    p = subprocess.run([sys.executable, name + '.py'], cwd=new, capture_output=True, text=True, timeout=900)
    return dict(seen(os.path.join(new, name + '.step')), said=p.stdout.strip().split('\\n')[-1]) if p.returncode == 0 else {'err': p.stderr[-300:]}

out = {}
# a plate 72 x 48 x 11 with a pocket 38 x 22, 4 deep, off its middle, and a hole
pp = cq.Workplane('XY').box(72, 48, 11, centered=(True, True, False)).cut(cq.Workplane('XY').workplane(offset=7).box(38, 22, 8, centered=(True, True, False)).translate((4, 3, 0))).cut(cq.Workplane('XY').pushPoints([(-29, -17)]).circle(2.5).extrude(20))
cq.exporters.export(pp, 'pocket_in.stl', tolerance=0.005, angularTolerance=0.05)
out['pocket'] = built('pocket_in.stl', 'pocket')
out['thicker'] = changed('pocket', 'thicker', thickness=13.0)
out['deeper'] = changed('pocket', 'deeper', pocket_1_depth=6.0)
out['off'] = built('pocket_in.stl', 'off', 'depthsize')
# the same plate with two pockets of one depth and one deeper
p3 = cq.Workplane('XY').box(72, 48, 11, centered=(True, True, False))
for x, y, w, h, d in ((-18, 8, 20, 14, 4), (16, 8, 22, 14, 4), (0, -12, 30, 10, 6)):
    p3 = p3.cut(cq.Workplane('XY').workplane(offset=11 - d).box(w, h, 20, centered=(True, True, False)).translate((x, y, 0)))
cq.exporters.export(p3, 'three_in.stl', tolerance=0.005, angularTolerance=0.05)
out['three'] = built('three_in.stl', 'three')
out['three_thicker'] = changed('three', 'three_thicker', thickness=14.0)
# a plate 64 x 44 x 8 with a raised block 16 x 12, 5 high, and two holes
bb = cq.Workplane('XY').box(64, 44, 8, centered=(True, True, False)).union(cq.Workplane('XY').workplane(offset=8).box(16, 12, 5, centered=(True, True, False)).translate((-6, 4, 0)))
bb = bb.cut(cq.Workplane('XY').pushPoints([(-24, -14), (24, 14)]).circle(3).extrude(20))   # (two holes: without them the part is as simple drawn from its side)
cq.exporters.export(bb, 'boss_in.stl', tolerance=0.005, angularTolerance=0.05)
out['boss'] = built('boss_in.stl', 'boss')
out['boss_thicker'] = changed('boss', 'boss_thicker', thickness=10.0)
# a stepped block: two levels side by side are no pocket, their names stay
st = cq.Workplane('XY').box(60, 40, 8, centered=(True, True, False)).union(cq.Workplane('XY').box(30, 40, 14, centered=(False, True, False)))
st = st.cut(cq.Workplane('XY').pushPoints([(-18, 6), (15, -8)]).circle(3).extrude(20))   # (holes from above: else it is drawn from its side, one level)
cq.exporters.export(st, 'step_in.stl', tolerance=0.005, angularTolerance=0.05)
out['step'] = built('step_in.stl', 'step')
# add-on 1.4: the plate with a raised block (30 x 20, 5 high) and the plate with a pocket, both lying on their faces (turned half round about x)
bu = cq.Workplane('XY').box(64, 44, 8, centered=(True, True, False)).union(cq.Workplane('XY').workplane(offset=8).box(30, 20, 5, centered=(True, True, False)).translate((-6, 4, 0)))
bu = bu.cut(cq.Workplane('XY').pushPoints([(-24, -16), (24, 16)]).circle(3).extrude(20)).rotate((0, 0, 0), (1, 0, 0), 180)
cq.exporters.export(bu, 'under_in.stl', tolerance=0.005, angularTolerance=0.05)
out['under'] = built('under_in.stl', 'under')
out['under_thicker'] = changed('under', 'under_thicker', thickness=10.0)
out['under_higher'] = changed('under', 'under_higher', boss_1_height=7.0)
out['under_off'] = built('under_in.stl', 'under_off', 'underside')
cq.exporters.export(pp.rotate((0, 0, 0), (1, 0, 0), 180), 'pdown_in.stl', tolerance=0.005, angularTolerance=0.05)
out['pdown'] = built('pdown_in.stl', 'pdown')
out['pdown_thicker'] = changed('pdown', 'pdown_thicker', thickness=13.0)
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 3000000 }).trim().split('\n').pop());
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r));
{ const g = r.pocket, f = r.off;
  ok(!g.err && g.valid && g.faces === 12, 'the plate with a pocket builds with its 12 faces: ' + (g.err || g.faces));
  ok(Math.abs(g.sizes.pocket_1_depth - 4) < 0.01 && Math.abs(g.sizes.thickness - 11) < 0.01 && !('top_1' in g.sizes) && !('top_2' in g.sizes), 'the pocket has its depth and the plate its thickness as names: ' + JSON.stringify(g.sizes));
  ok(/how deep it is below the face round it/.test(g.lines.find(l => /^pocket_1_depth/.test(l)) || ''), 'the size line says what the depth is counted from: ' + JSON.stringify(g.lines));
  ok(g.names && g.names.includes('pocket_1_depth') && g.names.includes('thickness') && !g.names.includes('top_1'), 'the names told are those: ' + JSON.stringify(g.names));
  ok(g.list && g.list.same, 'the feature list still gives the same part: ' + JSON.stringify(g.list));
  ok(!r.thicker.err && r.thicker.valid && r.thicker.faces === g.faces && Math.abs(r.thicker.volume - (g.volume + 2 * (72 * 48 - Math.PI * 2.5 * 2.5))) < 0.5, 'thickness = 13: 2 mm more everywhere, the pocket still 4 deep: ' + JSON.stringify([r.thicker, g.volume]));
  ok(!r.deeper.err && r.deeper.valid && Math.abs(g.volume - r.deeper.volume - 2 * 38 * 22) < 0.5 && Math.abs(r.deeper.box[2] - 11) < 0.01, 'pocket_1_depth = 6: 2 mm more cut out of the pocket only: ' + JSON.stringify(r.deeper));
  ok(!f.err && 'top_1' in f.sizes && 'top_2' in f.sizes && !('pocket_1_depth' in f.sizes) && Math.abs(f.volume - g.volume) < 1e-6 * g.volume && f.faces === g.faces, 'switched off (OAK_OFF=depthsize): the names of before, and the same part: ' + JSON.stringify(f.sizes)); }
{ const g = r.three, d = Object.entries(g.sizes || {}).filter(([k]) => /^pocket_\d+_depth$/.test(k)).map(([, v]) => +v).sort((a, b) => a - b);
  ok(!g.err && g.valid && d.length === 2 && Math.abs(d[0] - 4) < 0.01 && Math.abs(d[1] - 6) < 0.01, 'two pockets of one depth share it, the deeper one has its own: ' + JSON.stringify(g.sizes));
  ok(g.lines.some(l => /2 pockets, how deep they are/.test(l)), 'and the shared size line says there are two: ' + JSON.stringify(g.lines));
  ok(Math.abs(g.sizes.thickness - 11) < 0.01 && g.list && g.list.same, 'the plate has its thickness, the feature list gives the same part: ' + JSON.stringify([g.sizes, g.list]));
  ok(!r.three_thicker.err && r.three_thicker.valid && Math.abs(r.three_thicker.volume - (g.volume + 3 * 72 * 48)) < 0.5, 'thickness = 14: all three pockets keep their depth: ' + JSON.stringify([r.three_thicker, g.volume])); }
{ const g = r.boss;
  ok(!g.err && g.valid && Math.abs(g.sizes.boss_1_height - 5) < 0.01 && Math.abs(g.sizes.thickness - 8) < 0.01, 'a raised block has its height over the plate as a name: ' + JSON.stringify(g.sizes));
  ok(g.list && g.list.same, 'its feature list gives the same part: ' + JSON.stringify(g.list));
  ok(!r.boss_thicker.err && r.boss_thicker.valid && Math.abs(r.boss_thicker.volume - (g.volume + 2 * (64 * 44 - 2 * Math.PI * 9))) < 0.5, 'thickness = 10: the block still stands 5 over the plate: ' + JSON.stringify([r.boss_thicker, g.volume])); }
{ const g = r.step;
  ok(!g.err && g.valid && 'top_1' in g.sizes && 'top_2' in g.sizes && !Object.keys(g.sizes).some(k => /_depth$|_height$/.test(k)), 'a stepped block is no pocket: its two levels keep their names: ' + JSON.stringify(g.sizes)); }
{ const g = r.under, f = r.under_off, hole = 2 * Math.PI * 9;
  ok(!g.err && g.valid && Math.abs(g.sizes.boss_1_height - 5) < 0.01 && Math.abs(g.sizes.thickness - 8) < 0.01 && 'boss_1_x' in g.sizes && !('pocket_1_x' in g.sizes),
    'a plate lying on its raised block: the block is a block with its height, the plate has its thickness: ' + JSON.stringify(g.sizes));
  ok(g.lines.some(l => /^boss_1_height.*on the underside/.test(l)) && g.lines.some(l => /^thickness.*own thickness, without the raised block/.test(l)), 'the size lines say where they are counted from: ' + JSON.stringify(g.lines));
  ok(g.list && g.list.same, 'its feature list gives the same part: ' + JSON.stringify(g.list));
  ok(!r.under_thicker.err && r.under_thicker.valid && Math.abs(r.under_thicker.volume - (g.volume + 2 * (64 * 44 - hole))) < 0.5 && Math.abs(r.under_thicker.box[2] - 15) < 0.01, 'thickness = 10: the plate 2 mm thicker, the block still 5: ' + JSON.stringify([r.under_thicker, g.volume]));
  ok(!r.under_higher.err && r.under_higher.valid && Math.abs(r.under_higher.volume - (g.volume + 2 * 30 * 20)) < 0.5 && Math.abs(r.under_higher.box[2] - 15) < 0.01, 'boss_1_height = 7: the block 2 mm higher, the plate still 8: ' + JSON.stringify([r.under_higher, g.volume]));
  ok(!f.err && 'pocket_1_x' in f.sizes && 'bottom_2' in f.sizes && Math.abs(f.volume - g.volume) < 1e-6 * g.volume && f.faces === g.faces, 'switched off (OAK_OFF=underside): the names of before, and the same part: ' + JSON.stringify(f.sizes)); }
{ const g = r.pdown;
  ok(!g.err && g.valid && Math.abs(g.sizes.pocket_1_depth - 4) < 0.01 && Math.abs(g.sizes.thickness - 11) < 0.01 && g.list && g.list.same, 'a plate lying on its pocket: the pocket has its depth, the plate its thickness, the list gives the same part: ' + JSON.stringify([g.sizes, g.list]));
  ok(!r.pdown_thicker.err && r.pdown_thicker.valid && Math.abs(r.pdown_thicker.volume - (g.volume + 2 * (72 * 48 - Math.PI * 2.5 * 2.5))) < 0.5, 'thickness = 13: the pocket in the underside still 4 deep: ' + JSON.stringify([r.pdown_thicker, g.volume])); }
fs.rmSync(dir, { recursive: true, force: true });
console.log('t250_pocket_depth_unit: ' + n + ' passed');
