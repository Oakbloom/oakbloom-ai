// Add-on 1.7: a pocket under a lip whose wall is open to the next opening through two gaps with a higher floor, with a
// short piece of wall between each gap and the pocket's rounded corner. Seen on such parts: the 2 mm of the lip's edge
// beside each gap drawn 9 to 13 degrees slanted and the corner beside it with a guessed size, the pocket's floor rounding
// under a gap drawn as a wall that leans 8 to 10 degrees (with a draft among the named sizes), a face of no width where
// a rounded wall end meets the lip, the short wall piece left uncut under the lip, and for all that the pocket not kept
// as one shape (1.5 % too much material). The part's sizes are made up.
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), os = require('os'), fs = require('fs'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const PY = process.env.CQ_PY;
if (!PY) { console.log('t260_pocket_openings_unit: 0 passed (skipped: set CQ_PY to a python with CadQuery)'); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't260-'));
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os, re, math, subprocess; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L
os.chdir(${JSON.stringify(dir)})
out = {}

# ---- the rule for the short wall, on made-up points: a wall along x, 0.6 mm of wall square to it, a round of r 4.6, a far wall
def pts(stub=0.6, r=4.6, tip=False):
    P, N = [], []
    for z in np.arange(0.05, 6.0, 0.1):
        for x in np.arange(-1.95, 0.5, 0.1):
            P.append((x, 0.0, z)); N.append((0.0, 1.0, 0.0))
        for y in np.arange(-stub + 0.025, 0.0, 0.05):
            P.append((-2.0, y, z)); N.append((1.0, 0.0, 0.0))
        for a in np.radians(np.arange(1.0, 90.0, 1.5)):
            P.append((-2.0 - r + r * math.cos(a), -stub - r * math.sin(a), z)); N.append((math.cos(a), -math.sin(a), 0.0))
        for x in np.arange(-20.0, -2.0 - r, 0.1):
            P.append((x, -stub - r, z)); N.append((0.0, 1.0, 0.0))
    return np.array(P), np.array(N)

def chain(stub=0.6, r=4.6):
    c0 = np.array([-2.0 - r - 0.4, -stub + 0.3])           # the round as the height map drew it: from the near wall's end, a size too wide
    rr = r + 0.5
    a = [math.radians(v) for v in (2, 24, 46, 68, 88)]
    arc = np.array([c0 + rr * np.array([math.cos(t), -math.sin(t)]) for t in a])
    A = {'kind': 'line', 'p': np.array([-1.0, 0.0]), 'd': np.array([-1.0, 0.0]), 'len': 2.3, 'v0': np.array([0.4, 0.1]), 'v1': arc[0].copy(), 'wall': True}
    Q = {'kind': 'arc', 'c': c0, 'r': rr, 'pts': arc, 'v0': arc[0].copy(), 'v1': arc[-1].copy()}
    B = {'kind': 'line', 'p': np.array([-13.0, -stub - r]), 'd': np.array([-1.0, 0.0]), 'len': 12.0, 'v0': arc[-1].copy(), 'v1': np.array([-20.0, -stub - r]), 'wall': True}
    return [{'prims': [A, Q, B], 'walls': [(0.0, 6.0)], 'closed': False}]

P, N = pts()
ch = chain()
n_ = L.arc_stub(ch, P, N)
Q = ch[0]['prims']
out['fn'] = {'n': n_, 'kinds': [q['kind'] for q in Q], 'stub': float(Q[1]['len']) if len(Q) == 4 else None, 'x': float(Q[1]['p'][0]) if len(Q) == 4 else None,
             'r': float(Q[2]['r']) if len(Q) == 4 else None, 'c': [float(v) for v in Q[2]['c']] if len(Q) == 4 else None}
ch = chain()[::1]
for c in ch:                                               # the same outline read the other way round
    c['prims'] = c['prims'][::-1]
    for q in c['prims']:
        q['v0'], q['v1'] = q['v1'], q['v0']
        if q['kind'] == 'line':
            q['d'] = -q['d']
        else:
            q['pts'] = q['pts'][::-1].copy()
n_ = L.arc_stub(ch, P, N)
Q = ch[0]['prims']
out['back'] = {'n': n_, 'kinds': [q['kind'] for q in Q], 'stub': float(Q[2]['len']) if len(Q) == 4 else None, 'r': float(Q[1]['r']) if len(Q) == 4 else None}
P0, N0 = pts(stub=0.0)                                     # no short wall in the scan: the near wall runs straight into the round
ch = chain(stub=0.0)
out['none'] = {'n': L.arc_stub(ch, P0, N0), 'kinds': [q['kind'] for q in ch[0]['prims']]}
os.environ['OAK_OFF'] = 'arcstub'
ch = chain()
out['fn_off'] = {'n': L.arc_stub(ch, P, N), 'kinds': [q['kind'] for q in ch[0]['prims']]}
os.environ['OAK_OFF'] = ''

# ---- the whole part
def part(Lx=124.0, W=48.0, H=25.0, px=-42.0, pw=32.0, ph=40.0, z0=6.0, z1=18.5, rv=7.0, fl=2.4, ul=1.2, lip=2.4, gz=9.5, gw=4.4, stub=0.6, rend=1.6, gl=15.0):
    b = cq.Workplane('XY').rect(Lx, W).extrude(H).edges('|Z').fillet(8)
    room = cq.Workplane('XY').workplane(offset=z0).center(px, 0).rect(pw, ph).extrude(z1 - z0).edges('|Z').fillet(rv)
    room = room.faces('<Z').edges().fillet(fl).faces('>Z').edges().fillet(ul)
    b = b.cut(room)
    b = b.cut(cq.Workplane('XY').workplane(offset=z1 - 1.0).center(px, 0).rect(pw - 2 * lip, ph - 2 * lip).extrude(H).edges('|Z').fillet(rv - lip))
    xw = px + pw / 2                                        # the pocket's wall towards the big opening
    b = b.cut(cq.Workplane('XY').center(xw + 13 + 31, 0).rect(62, 36).extrude(H).edges('|Z').fillet(3))
    gy = ph / 2 - rv - stub - gw / 2                        # each gap ends 'stub' before the corner's rounding begins
    for y in (-gy, gy):
        b = b.cut(cq.Workplane('XY').workplane(offset=gz).center(xw - lip + gl / 2, y).rect(gl, gw).extrude(H))
    lim = gy - gw / 2 + 0.3                                 # the wall between the gaps ends rounded at them
    b = b.edges(cq.selectors.BoxSelector((xw - 0.3, -lim, gz + 0.2), (xw + 0.3, lim, z1 - 0.1))).edges('|Z').fillet(rend)
    for x, y in ((xw + 6.5, -21), (xw + 6.5, 21), (54, 0), (xw + 6.5, 0)):
        b = b.cut(cq.Workplane('XY').center(x, y).circle(1.75).extrude(H))
    return b

def wrong(a, b, box, n=6000):                              # mm3 in the box that is part in one and air in the other
    import random
    rnd = random.Random(7)
    pts_ = [cq.Vector(*[rnd.uniform(box[i], box[i + 3]) for i in range(3)]) for _ in range(n)]
    return sum(1 for q in pts_ if a.isInside(q, 1e-6) != b.isInside(q, 1e-6)) / n * (box[3] - box[0]) * (box[4] - box[1]) * (box[5] - box[2])

def built(stl, name, off, real, box):
    os.environ['OAK_OFF'] = off
    log = []
    info = L.build_levels(stl, name + '.step', name + '.stl', None, log.append, name + '.py')
    os.environ['OAK_OFF'] = ''
    log = [str(l) for l in log]
    o = {'err': info.get('err'), 'one': [l for l in log if 'cut as one shape' in l], 'not': [l for l in log if 'as one shape' in l and 'not kept' in l],
         'short': [l for l in log if 'a short wall of' in l], 'lean': [l for l in log if 'walls with a draft' in l], 'bad': [l for l in log if 'nut seats' in l]}
    if not info.get('err'):
        s = cq.importers.importStep(name + '.step').val()
        src = open(name + '.py', encoding='utf-8').read()
        slant = 0.0                                        # the most any straight upright wall of the part leans off the part's axes, in degrees
        for f in s.Faces():
            if f.geomType() == 'PLANE' and abs(f.normalAt().z) < 0.02 and f.Area() > 1.0:
                m = f.normalAt()
                slant = max(slant, math.degrees(math.asin(min(abs(m.x), abs(m.y)))))
        o.update(volume=s.Volume(), valid=bool(s.isValid()), faces=len(s.Faces()), wrong=wrong(real, s, box), slant=slant,
                 hair=sum(1 for f in s.Faces() if f.Area() < 0.5 and f.Area() < 0.05 * max(f.BoundingBox().xlen, f.BoundingBox().ylen, f.BoundingBox().zlen)),
                 names=re.findall(r'^([a-z_0-9]+) = [-0-9.]+', src, re.M), corners=[l for l in src.split('\\n') if re.match(r'^corner_', l)],
                 stubs=sorted(set(re.findall(r"'stub': ([0-9.]+)", src))))
        o['script'] = subprocess.run([sys.executable, name + '.py'], capture_output=True, text=True, timeout=900).stdout.strip().split('\\n')[-1]
    return o

b = part()
cq.exporters.export(b, 'in.stl', tolerance=0.01, angularTolerance=0.1)
BOX = (-60, -21, 5, -25, 21, 20)                           # the pocket with its lip and the ends of the gaps
out['true'] = {'volume': b.val().Volume(), 'faces': len(b.val().Faces())}
out['on'] = built('in.stl', 'on', '', b.val(), BOX)
out['off'] = built('in.stl', 'off', 'shortdir,arcstub,evenlean,endflush,neardepth,stripfix,lowstub', b.val(), BOX)
print(json.dumps(out))
`], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 3000000 }).trim().split('\n').pop());
if (process.env.OAK_TEST_DUMP) console.log(JSON.stringify(r));

{ const f = r.fn, b = r.back;
  ok(f.n === 1 && f.kinds.join() === 'line,line,arc,line', 'the short wall is drawn between the wall and the round: ' + JSON.stringify(f));
  ok(Math.abs(f.stub - 0.6) < 0.03 && Math.abs(f.x + 2) < 0.01, `it is as long as the scan shows it and stands where the scan has it (${f.stub}, x ${f.x})`);
  ok(Math.abs(f.r - 4.6) < 0.05 && Math.abs(f.c[0] + 6.6) < 0.05 && Math.abs(f.c[1] + 0.6) < 0.05, `the round is the corner's own: r ${f.r} about ${f.c}`);
  ok(b.n === 1 && b.kinds.join() === 'line,arc,line,line' && Math.abs(b.stub - 0.6) < 0.03 && Math.abs(b.r - 4.6) < 0.05, 'the same with the outline read the other way round: ' + JSON.stringify(b));
  ok(r.none.n === 0 && r.none.kinds.join() === 'line,arc,line', 'no short wall is drawn where the scan has none: ' + JSON.stringify(r.none));
  ok(r.fn_off.n === 0 && r.fn_off.kinds.join() === 'line,arc,line', 'and none with the rule switched off: ' + JSON.stringify(r.fn_off)); }
{ const g = r.on, f = r.off, t = r.true;
  ok(!g.err && g.valid && g.bad.length === 0, 'the part builds: ' + JSON.stringify([g.err, g.bad]));
  ok(g.one.length === 1 && g.not.length === 0, 'its pocket is cut as one shape, at the first try: ' + JSON.stringify([g.one, g.not]));
  ok(g.hair === 0 && g.faces <= t.faces + 3, `no sliver, and hardly more faces than the real part (${g.hair} slivers, ${g.faces} faces against ${t.faces})`);
  ok(g.wrong < 25, `the pocket, its lip and the gaps' ends are the real ones (${g.wrong.toFixed(1)} mm3 stand wrong)`);
  ok(Math.abs(g.volume - t.volume) < 0.002 * t.volume, `the whole part within 0.2 % of the real volume (${g.volume.toFixed(0)} against ${t.volume.toFixed(0)})`);
  ok(g.short.length === 2 && g.slant < 0.5, `the lip's edge beside each gap is straight, with its short wall piece (most any wall leans: ${g.slant.toFixed(2)} degrees): ` + JSON.stringify(g.short));
  ok(g.lean.length === 0 && !g.names.some(x => /^draft/.test(x)), "the floor rounding seen through a gap is not taken for a leaning wall: " + JSON.stringify([g.lean, g.names.filter(x => /^draft/.test(x))]));
  { const c = g.corners.filter(l => /^corner_\d+_r = 4\.[56]\d* /.test(l));
    ok(c.length === 1 && /# 4 rounded corners/.test(c[0]), "the opening's four corners share one size, the real one: " + JSON.stringify(g.corners)); }
  ok(g.stubs.length >= 1 && g.stubs.every(x => Math.abs(+x - 0.6) < 0.05), 'the wall piece between each gap and the corner is cut under the lip too: ' + JSON.stringify(g.stubs));
  { const m = /valid True, (\d+) faces, volume (\d+) mm3/.exec(g.script) || [];
    ok(+m[1] === g.faces && Math.abs(+m[2] - g.volume) < 2, `the design script builds the same part by itself (${g.faces} faces, ${g.volume.toFixed(1)} mm3): ` + g.script); }
  ok(!f.err && f.not.length >= 1 && f.wrong > g.wrong + 100, `without the rules the pocket is not kept as one shape (${(f.wrong || 0).toFixed(1)} mm3 wrong against ${g.wrong.toFixed(1)}): ` + JSON.stringify(f.not));
  ok(f.lean.length === 1 && f.names.some(x => /^draft/.test(x)) && f.short.length === 0 && f.stubs.length === 0, 'the wall under each gap leans, with a draft among the sizes, and no short wall piece is drawn or cut: ' + JSON.stringify([f.lean, f.short, f.stubs])); }
console.log('t260_pocket_openings_unit: ' + n + ' passed');
