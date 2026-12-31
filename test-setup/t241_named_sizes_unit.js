// Add-on 1.2: the rounded corners of an outline and a plate's thickness are sizes with names. A plate with four
// rounded corners had only top_1, size_x, size_y and its holes: "make the corners 6 mm" had nothing to change (the
// model tried a fillet, then cuts, then drew the part anew, and the corners stayed), and the plate's thickness was not
// taken for top_1. Now an arc between two walls square to each other that touches both has its radius as a size
// (equal corners share it; its points and the walls' ends are said from the corner and that radius), and a part of
// one level above the one it stands on (and thinner than it is wide) has that height as "thickness". Also: a pocket, an opening
// or a raised block well inside a part has its own length and width as names and keeps its place. The built part is the same.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t241_named_sizes_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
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
        o.update(seen(name + '.step'), sizes=dict(re.findall(r'^([a-z_0-9]+) = ([-0-9.]+)', src, re.M)), lines=[l for l in src.split('\\n') if re.match(r'^(corner_|thickness)', l)])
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
# a plate 70 x 46 x 6 with four corners of r 5 and two holes
b = cq.Workplane('XY').box(70, 46, 6).edges('|Z').fillet(5).faces('>Z').workplane().pushPoints([(-20, 0), (20, 0)]).hole(6.5)
cq.exporters.export(b, 'plate_in.stl', tolerance=0.005, angularTolerance=0.05)
out['plate'] = built('plate_in.stl', 'plate')
out['r7'] = changed('plate', 'r7', corner_1_r=7.0)
out['thick'] = changed('plate', 'thick', thickness=9.0, size_x=80.0)
out['off'] = built('plate_in.stl', 'off', 'cornersize,platename')
# an L-shaped block of two heights: outer corners r 4, the inner corner r 8
l_ = cq.Workplane('XY').polyline([(0, 0), (60, 0), (60, 22), (26, 22), (26, 50), (0, 50)]).close().extrude(10)
l_ = l_.edges('|Z').edges(cq.selectors.BoxSelector((25, 21, -1), (27, 23, 11))).fillet(8)
l_ = l_.edges('|Z').edges(cq.selectors.BoxSelector((-1, -1, -1), (1, 1, 11))).fillet(4)
l_ = l_.union(cq.Workplane('XY').workplane(offset=10).center(10, 10).rect(12, 12).extrude(5))
cq.exporters.export(l_, 'ell_in.stl', tolerance=0.005, angularTolerance=0.05)
out['ell'] = built('ell_in.stl', 'ell')
out['ell9'] = changed('ell', 'ell9', **{k: 9.5 for k, v in out['ell'].get('sizes', {}).items() if k.startswith('corner_') and abs(float(v) - 8) < 0.1})
# a plate 70 x 50 x 12 with a pocket 40 x 24, 5 deep, in its middle; and a tray of the same size with walls 3 thick
pp = cq.Workplane('XY').box(70, 50, 12).faces('>Z').workplane().rect(40, 24).cutBlind(-5)
cq.exporters.export(pp, 'pocket_in.stl', tolerance=0.005, angularTolerance=0.05)
out['pocket'] = built('pocket_in.stl', 'pocket')
out['longer'] = changed('pocket', 'longer', pocket_1_x=44.0)
out['wider'] = changed('pocket', 'wider', size_x=80.0)
out['longer_cut'] = out['pocket']['volume'] - out['longer']['volume'] if 'volume' in out['longer'] else None
tr = cq.Workplane('XY').box(70, 50, 12).faces('>Z').workplane().rect(64, 44).cutBlind(-9)
cq.exporters.export(tr, 'tray_in.stl', tolerance=0.005, angularTolerance=0.05)
out['tray'] = built('tray_in.stl', 'tray')
# a plate that stands upright in its file: 60 long along x, 40 high along z, 5 thick along y, corners r 6, a window 20 x 10
up = cq.Workplane('XZ').rect(60, 40).extrude(5).edges('|Y').fillet(6).faces('>Y').workplane().center(8, 4).rect(20, 10).cutThruAll()
cq.exporters.export(up, 'upright_in.stl', tolerance=0.005, angularTolerance=0.05)
out['upright'] = built('upright_in.stl', 'upright')
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 3000000 }).trim().split('\n').pop());
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r));
{ const g = r.plate;
  ok(!g.err && g.valid && g.faces === 12, 'the plate builds with its 12 faces: ' + (g.err || g.faces));
  ok(Math.abs(g.sizes.corner_1_r - 5) < 0.03 && !('corner_2_r' in g.sizes), 'its four corners share one named radius: ' + JSON.stringify(g.sizes));
  ok(/4 rounded corners/.test(g.lines.find(l => /^corner_1_r/.test(l)) || ''), 'and the size line says there are four: ' + JSON.stringify(g.lines));
  ok(Math.abs(g.sizes.thickness - 6) < 0.01 && !('top_1' in g.sizes) && g.names.includes('thickness') && g.names.includes('corner_1_r'), 'the thickness is called thickness, and both are among the names: ' + JSON.stringify(g.names));
  ok(g.list && g.list.same && r.pocket.list && r.pocket.list.same, 'the feature lists of the plate and of the pocket part still give the same parts: ' + JSON.stringify([g.list, r.pocket.list]));
  const a = r.r7;
  ok(!a.err && a.valid && a.faces === 12 && a.radii.filter(x => Math.abs(x - 7) < 0.011).length === 4, 'corner_1_r = 7 gives four corners of r 7: ' + JSON.stringify(a));
  ok(Math.abs(a.box[0] - g.box[0]) < 0.01 && Math.abs(a.box[1] - g.box[1]) < 0.01 && a.volume < g.volume - 20, 'on a plate of the same length and width: ' + JSON.stringify([a.box, g.box]));
  const t = r.thick;
  ok(!t.err && t.valid && Math.abs(t.box[2] - 9) < 0.01 && Math.abs(t.box[0] - 80) < 0.02 && t.radii.filter(x => Math.abs(x - g.sizes.corner_1_r) < 0.011).length === 4, 'thickness = 9 and size_x = 80: the corners keep their radius: ' + JSON.stringify(t));
  const f = r.off;
  ok(!f.err && !('corner_1_r' in f.sizes) && 'top_1' in f.sizes && Math.abs(f.volume - g.volume) < 1e-6 * g.volume && f.faces === g.faces, 'switched off (OAK_OFF=cornersize,platename): the names of before, and the same part: ' + JSON.stringify([f.sizes, f.volume, g.volume])); }
{ const g = r.ell; ok(Math.abs(g.sizes.boss_1_x - 12) < 0.02 && Math.abs(g.sizes.boss_1_y - 12) < 0.02, 'the raised block has its own length and width as names: ' + JSON.stringify(g.sizes)); const c = Object.entries(g.sizes || {}).filter(([k]) => /^corner_\d+_r$/.test(k)).map(([, v]) => +v).sort((x, y) => x - y);
  ok(!g.err && g.valid, 'the L-shaped block builds: ' + g.err);
  ok(c.length === 2 && Math.abs(c[0] - 4) < 0.05 && Math.abs(c[1] - 8) < 0.05, 'its two corner sizes have a name each (r 4 and r 8): ' + JSON.stringify(g.sizes));
  // (add-on 1.3: the raised block's top is its height over the block, and the one height left is the "thickness"; before: top_1 and top_2)
  ok(Math.abs(g.sizes.boss_1_height - 5) < 0.01 && Math.abs(g.sizes.thickness - 10) < 0.01, 'a part of two heights: the raised block has its height, the block its thickness: ' + JSON.stringify(g.sizes));
  const a = r.ell9;
  ok(!a.err && a.valid && a.radii.some(x => Math.abs(x - 9.5) < 0.011) && a.radii.some(x => Math.abs(x - 4) < 0.06), 'the inner corner alone made r 9.5: ' + JSON.stringify(a)); }
{ const g = r.pocket, t = r.tray;
  ok(!g.err && g.valid && Math.abs(g.sizes.pocket_1_x - 40) < 0.01 && Math.abs(g.sizes.pocket_1_y - 24) < 0.01 && !('x_in_1' in g.sizes), 'a pocket in a plate has its own length and width as names: ' + JSON.stringify(g.sizes));
  ok(!r.longer.err && r.longer.valid && Math.abs(r.longer_cut - 4 * 24 * 5) < 0.5 && r.longer.faces === g.faces, 'pocket_1_x = 44 makes the pocket 4 mm longer (4 x 24 x 5 mm3 more cut away): ' + r.longer_cut);
  ok(!r.wider.err && r.wider.valid && Math.abs(r.wider.volume - (g.volume + 10 * 50 * 12)) < 0.5, 'size_x = 80: the pocket keeps its size: ' + JSON.stringify(r.wider));
  ok(!t.err && Math.abs(t.sizes.x_in_1 - 3) < 0.01 && !('pocket_1_x' in t.sizes), 'a tray keeps its wall thickness as the size: ' + JSON.stringify(t.sizes)); }
{ const g = r.upright, o = Object.entries(g.sizes || {}).filter(([k]) => /^opening_1_[xy]$/.test(k)).map(([, v]) => +v).sort((x, y) => x - y);
  ok(!g.err && g.valid && Math.abs(g.sizes.thickness - 5) < 0.01, 'a plate that stands upright in its file builds, its 5 mm are its thickness: ' + JSON.stringify(g.sizes));
  ok(o.length === 2 && Math.abs(o[0] - 10) < 0.01 && Math.abs(o[1] - 20) < 0.01, 'its window is an opening with its two sizes as names: ' + JSON.stringify(g.sizes));
  ok(Math.abs(g.sizes.corner_1_r - 6) < 0.03 && !('corner_2_r' in g.sizes), 'its four corners share one radius, though the build draws them a tenth apart: ' + JSON.stringify(g.sizes)); }
fs.rmSync(dir, { recursive: true, force: true });
console.log('t241_named_sizes_unit: ' + n + ' passed');
