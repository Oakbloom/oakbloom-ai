// Add-on 1.5: a part with slanted sides is drawn square to its own flat walls. Seen: a plate whose two slanted sides pulled its drawing 0.9
// degrees round (its walls leaned, no rounded corner got a name, 0.2 % of its volume lost), and one that stood 4 degrees turned (16 faces
// for its 12).   CQ_PY=<python with CadQuery> node test-setup/t251_square_walls_unit.js
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t251_square_walls_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't251-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, re, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})

def seen(step):
    s = cq.importers.importStep(step).val()
    return {'valid': bool(s.isValid()), 'faces': len(s.Faces()), 'volume': s.Volume()}

def built(stl, name, off=''):
    os.environ['OAK_OFF'] = off
    info = L.build_levels(stl, name + '.step', name + '.stl', None, lambda s_: None, name + '.py')
    os.environ['OAK_OFF'] = ''
    o = {'err': info.get('err')}
    if not info.get('err'):
        src = open(name + '.py', encoding='utf-8').read()
        o.update(seen(name + '.step'), sizes=dict(re.findall(r'^([a-z_0-9]+) = ([-0-9.]+)', src, re.M)), lines=[l for l in src.split('\\n') if re.match(r'^corner_', l)])
    return o

def changed(name, new, **sizes):                           # the design script alone, with sizes changed by hand
    src = open(name + '.py', encoding='utf-8').read()
    for k, v in sizes.items():
        src, c = re.subn(r'(?m)^(%s = )[-0-9.]+' % k, lambda m_: m_.group(1) + repr(float(v)), src)
        assert c == 1, k
    os.makedirs(new, exist_ok=True)
    open(os.path.join(new, name + '.py'), 'w', encoding='utf-8').write(src)
    p = subprocess.run([sys.executable, name + '.py'], cwd=new, capture_output=True, text=True, timeout=900)
    return seen(os.path.join(new, name + '.step')) if p.returncode == 0 else {'err': p.stderr[-300:]}

out = {}
# a shield: 64 wide, 48 high, 6 thick; a straight top with two corners r 3, short straight sides, two slanted sides down to a foot 16 wide
sh = cq.Workplane('XY').polyline([(0, 22), (64, 22), (64, 14), (40, -26), (24, -26), (0, 14)]).close().extrude(6)
sh = sh.edges(cq.selectors.BoxSelector((-1, 21, -1), (65, 23, 7))).edges('|Z').fillet(3)
sh = sh.edges(cq.selectors.BoxSelector((23, -27, -1), (41, -25, 7))).edges('|Z').fillet(5)
out['shield_true'] = sh.val().Volume()
cq.exporters.export(sh, 'shield_in.stl', tolerance=0.005, angularTolerance=0.05)
out['shield'] = built('shield_in.stl', 'shield')
out['shield_r'] = changed('shield', 'shield_r', corner_1_r=2.0)
out['shield_off'] = built('shield_in.stl', 'shield_off', 'wallpeak')
# a plate with four sides, two of them slanted by different angles, corners r 5, two holes
sl = cq.Workplane('XY').polyline([(-31, -24), (31, -24), (25, 24), (-31, 15)]).close().extrude(5).edges('|Z').fillet(5)
sl = sl.cut(cq.Workplane('XY').pushPoints([(-18, -10), (16, 8)]).circle(2.5).extrude(10))
out['slant_true'] = sl.val().Volume()
cq.exporters.export(sl, 'slant_in.stl', tolerance=0.005, angularTolerance=0.05)
out['slant'] = built('slant_in.stl', 'slant')
out['slant_off'] = built('slant_in.stl', 'slant_off', 'altplain')
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1800000 }).trim().split('\n').pop());
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r, null, 1));

{ const g = r.shield, f = r.shield_off, t = r.shield_true;
  ok(!g.err && g.valid && Math.abs(g.sizes.size_x - 64) < 0.01 && Math.abs(g.sizes.size_y - 48) < 0.01, 'a shield with two slanted sides has its width and height as measured: ' + JSON.stringify(g.sizes));
  ok(Math.abs(g.sizes.corner_1_r - 3) < 0.02 && g.lines.some(l => /2 rounded corners/.test(l)), 'its two rounded corners at the top share one named radius: ' + JSON.stringify(g.lines));
  ok(Math.abs(g.volume - t) < 0.0002 * t, 'its volume is the real part\'s to 0.02 %: ' + JSON.stringify([g.volume, t]));
  const a = Math.PI * 9 / 4, b = Math.PI * 4 / 4;          // (a corner r 3 -> r 2 puts back the difference of the two corner pieces)
  ok(!r.shield_r.err && r.shield_r.valid && Math.abs(r.shield_r.volume - (g.volume + 2 * 6 * ((9 - a) - (4 - b)))) < 0.3 && r.shield_r.faces === g.faces, 'corner_1_r = 2: both corners follow, nothing else moves: ' + JSON.stringify([r.shield_r, g.volume]));
  ok(!f.err && (!('corner_1_r' in f.sizes) || Math.abs(f.volume - t) > 0.001 * t), 'switched off (OAK_OFF=wallpeak): drawn turned as before, the corners without a name or the volume off: ' + JSON.stringify([f.sizes, f.volume])); }
{ const g = r.slant, f = r.slant_off, t = r.slant_true;
  ok(!g.err && g.valid && g.faces === 12, 'a plate with two differently slanted sides: its 12 faces: ' + JSON.stringify(g));
  ok(Math.abs(g.volume - t) < 0.0002 * t, 'and its volume to 0.02 %: ' + JSON.stringify([g.volume, t]));
  ok(!f.err && f.faces > g.faces, 'switched off (OAK_OFF=altplain): the build turned to the mean of all its walls, with more faces: ' + JSON.stringify(f.faces)); }
fs.rmSync(dir, { recursive: true, force: true });
console.log('t251_square_walls_unit: ' + n + ' passed');
