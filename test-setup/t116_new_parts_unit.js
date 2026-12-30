// 2.116.0: what four new real scans (a machined plate with a boss, a 16 mm brick, a block worked from two sides, a
// plate lying tilted in its file) showed. Made-up exact "scans" of the same kinds:
//  - a plate with a tall boss whose foot is rounded, lying turned in its file: the part's main
//    direction is the plate's, not a direction between its faces; the part has about as few faces as it was made with
//  - a small brick with studs that stand across a thin rib underneath: finer map cells, the walls are there, every stud is one
//    cylinder, a feature of its own, although the rib cuts its outline into pieces
//  - the rules that choose between the build along one direction and the one from three sides
//  - a sloping face that came out as strips a hair apart becomes the one plane the scan shows (the direction it was
//    seen from is given a billionth off, as a design script has it)
// Needs CQ_PY=<python that has CadQuery>.
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const BP = require('../addons/scan-to-cad/lib/bestpart.js');
ok(BP.sidesWorthTrying({ w05: 76, b05: 79 }) && !BP.sidesWorthTrying({ w05: 45, b05: 40 }) && !BP.sidesWorthTrying({ w05: 98, b05: 97 }), 'the sides build is tried whenever the levels build is not close (not when it is no starting point at all)');
ok(BP.sidesBetter({ w05: 94, b05: 95, w01: 65, b01: 65 }, { w05: 76, b05: 79, w01: 57, b01: 58 }, { sides: 140, levels: 45 }), 'a clearly closer sides build takes over');
ok(!BP.sidesBetter({ w05: 84, b05: 82, w01: 34, b01: 33 }, { w05: 82, b05: 80, w01: 65, b01: 63 }, { sides: 116, levels: 95 }), 'not one with more faces that is a little closer at 0.5 mm and far worse at 0.1 mm');
const PY = process.env.CQ_PY;
if (!PY) { console.log(`t116_new_parts_unit: ${n} passed (the rest skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't116-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `import sys, json, math, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import numpy as np, cadquery as cq, oak_levels as L, oak_skin as S
box = lambda x0, y0, z0, x1, y1, z1: cq.Solid.makeBox(x1 - x0, y1 - y0, z1 - z0, cq.Vector(x0, y0, z0))
def stl(body, name, turn=None):
    v, t = body.tessellate(0.01, 0.05); V = np.array([[p.x, p.y, p.z] for p in v])
    if turn is not None:
        V = V @ turn.T
    L.write_stl(name, V[np.array(t)])
out = {}
# a plate with a boss: rounded foot r 6, four holes; turned 11 degrees about x and 7 about y
plate = box(0, 0, 0, 160, 120, 40)
boss = cq.Workplane('XY').workplane(offset=40).center(80, 60).rect(70, 50).extrude(50).edges('|Z').fillet(12).val()
body = cq.Workplane(obj=plate.fuse(boss).clean())
foot = body.edges(cq.selectors.BoxSelector((30, 20, 39.9), (130, 100, 40.1)))
body = foot.fillet(6).val()
for x, y in ((20, 20), (140, 20), (20, 100), (140, 100)):
    body = body.cut(cq.Solid.makeCylinder(8, 60, cq.Vector(x, y, -10), cq.Vector(0, 0, 1)))
a, b = math.radians(11), math.radians(7)
Rx = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]]); Ry = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
R = Ry @ Rx
stl(body, 'plate.stl', R)
T = S.read_mesh('plate.stl'); N, A = S.normals_areas(T)
z = S.own_axes(N, A)[2]
out['axis_off_deg'] = math.degrees(math.acos(min(1.0, abs(float(z @ (R @ np.array([0, 0, 1.0])))))))
notes = []
rp = L.build('plate.stl', 'plate.step', 'plate-b.stl', log=notes.append)
out['plate'] = {k: rp.get(k) for k in ('err', 'valid', 'faces', 'drawn_as_cells', 'volume')}
out['plate_made'] = [len(body.Faces()), body.Volume()]
# a 16 x 20 mm brick: walls 1.2 mm, a rib 1.6 mm along the middle underneath, two studs d 4.8 standing across the rib
brick = box(0, 0, 0, 16, 20, 9.6).cut(box(1.2, 1.2, 0, 14.8, 18.8, 8.4)).fuse(box(7.2, 1.2, 0, 8.8, 18.8, 8.4))
for x, y in ((8, 6), (8, 14)):
    brick = brick.fuse(cq.Solid.makeCylinder(2.4, 1.7, cq.Vector(x, y, 9.6), cq.Vector(0, 0, 1)))
brick = brick.clean()
stl(brick, 'brick.stl')
m = S.maps('brick.stl')
out['brick_cell'] = m['res']
notes2 = []
rb = L.build('brick.stl', 'brick.step', 'brick-b.stl', log=notes2.append, design='brick.py')
import os, re
out['brick_script'] = len(re.findall(r'^stud_\\d+_d = ', open('brick.py').read(), re.M)) if os.path.exists('brick.py') else -1
out['brick'] = {k: rb.get(k) for k in ('err', 'valid', 'faces', 'volume', 'axis')}
out['brick_made'] = [len(brick.Faces()), brick.Volume()]
out['brick_circles'] = sum(1 for s in notes2 if 'a feature of its own' in str(s))
if not rb.get('err'):
    bb = cq.importers.importStep('brick.step').val()
    out['brick_cyl'] = sorted(round(float(f._geomAdaptor().Cylinder().Radius()), 2) for f in bb.Faces() if f.geomType() == 'CYLINDER')
    out['brick_kinds'] = sorted(set(f.geomType() for f in bb.Faces()))
# a block with two cheeks and, between them, one sloping face that came out as four strips a hair apart
blk = box(0, 0, 0, 40, 20, 5).fuse(box(0, 0, 0, 40, 4, 20)).fuse(box(0, 16, 0, 40, 20, 20))
for i, off in enumerate((0.1, -0.15, 0.2, -0.05)):
    x0, x1 = 10 * i, 10 * i + 10
    blk = blk.fuse(cq.Workplane('XZ').polyline([(x0, 4), (x1, 4), (x1, 5 + 0.3 * x1 + off), (x0, 5 + 0.3 * x0 + off)]).close().extrude(-12).val().moved(cq.Location(cq.Vector(0, 4, 0))))
blk = blk.clean()
ln = math.hypot(0.3, 1.0)
pls = [{'n': [-0.3 / ln, 0.0, 1.0 / ln], 'd': 5.0 / ln, 'z': [1e-9, 0.0, 1.0]}]
notes3 = []
b2 = L.onto_planes(blk, pls, notes3.append)
slope = lambda b: [round(f.Area(), 1) for f in b.Faces() if f.geomType() == 'PLANE' and 0.2 < abs(f.normalAt().x) < 0.4]
out['strips'] = {'before': [len(blk.Faces()), slope(blk)], 'after': [len(b2.Faces()), slope(b2)], 'valid': bool(b2.isValid()), 'done': pls[0]['done'],
                 'vol': [blk.Volume(), b2.Volume()], 'want': 40 * 12 * ln, 'notes': notes3}
# a plate with a block on it whose top is a shallow roof: two flat faces sloping 4 degrees, meeting in a ridge
t4 = math.tan(math.radians(4))
roof = box(0, 0, 0, 120, 90, 30).fuse(box(30, 20, 30, 90, 70, 66))
for sx in (1, -1):
    w = cq.Wire.makePolygon([cq.Vector(60, -5, 64), cq.Vector(60 + sx * 40, -5, 64 - 40 * t4), cq.Vector(60 + sx * 40, -5, 70), cq.Vector(60, -5, 70), cq.Vector(60, -5, 64)])
    roof = roof.cut(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 100, 0)))
roof = roof.clean()
stl(roof, 'roof.stl')
notes3 = []
rr = L.build('roof.stl', 'roof.step', 'roof-b.stl', log=notes3.append, design='roof.py')
out['roof'] = {k: rr.get(k) for k in ('err', 'valid', 'faces', 'volume')}
out['roof_made'] = [len(roof.Faces()), roof.Volume()]
out['roof_notes'] = sum(1 for s in notes3 if 'meet in a ridge' in str(s))
out['roof_script'] = int(os.path.exists('roof.py') and 'ROOFS = [' in open('roof.py').read())
# a block with a sloping end face (35 degrees) and a hole d 6 drilled square into that face, 11 deep: it runs along
# none of the three sides, so no side's levels can hold it
blk = box(0, 0, 0, 70, 40, 30)
t35 = math.tan(math.radians(35))
w = cq.Wire.makePolygon([cq.Vector(40, -5, 30), cq.Vector(70, -5, 30 - 30 * t35), cq.Vector(70, -5, 40), cq.Vector(40, -5, 40), cq.Vector(40, -5, 30)])
blk = blk.cut(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 50, 0)))
nn = np.array([math.sin(math.radians(35)), 0, math.cos(math.radians(35))]); p0 = np.array([55, 20, 30 - 15 * t35])
blk = blk.cut(cq.Solid.makeCylinder(3, 12, cq.Vector(*(p0 + nn)), cq.Vector(*(-nn))))
blk = blk.cut(cq.Solid.makeCylinder(4, 50, cq.Vector(15, 20, -10), cq.Vector(0, 0, 1))).clean()
stl(blk, 'slant.stl')
notes4 = []
rs = L.build_sides('slant.stl', 'slant.step', 'slant-b.stl', log=notes4.append, design='slant.py')
out['slant'] = {k: rs.get(k) for k in ('err', 'valid')}
out['slant_notes'] = [str(s) for s in notes4 if "no side's levels hold" in str(s)]
out['slant_cyl'] = []
if not rs.get('err'):
    for f in cq.importers.importStep('slant.step').val().Faces():
        if f.geomType() == 'CYLINDER':
            cy = f._geomAdaptor().Cylinder(); d = cy.Axis().Direction()
            out['slant_cyl'].append([round(cy.Radius(), 3), math.degrees(math.acos(min(1.0, abs(d.X() * nn[0] + d.Y() * nn[1] + d.Z() * nn[2]))))])
out['slant_script'] = int(os.path.exists('slant.py') and 'SLANT_HOLES = [' in open('slant.py').read())
# a plate with a block whose top is one smooth free-form face (S-shaped, level in two places), a round boss with a
# ball-shaped pit in its top, and a square boss that ends in a ramp down to the plate
fz = lambda x, y: 24.0 - 0.008 * (x - 32) ** 2 + 0.00012 * (y - 45) ** 3 - 0.09 * (y - 45) - 0.0000015 * (x - 32) ** 2 * (y - 45) ** 2
pts = [[cq.Vector(x, y, fz(x, y)) for y in np.linspace(5, 85, 33)] for x in np.linspace(0, 64, 27)]
bul = box(5, 10, 8, 60, 80, 40).cut(cq.Solid.extrudeLinear(cq.Face.makeSplineApprox(pts, tol=1e-3), cq.Vector(0, 0, 60)))
bulge = box(0, 0, 0, 110, 90, 8).fuse(bul)
bulge = bulge.fuse(cq.Solid.makeCylinder(8, 10, cq.Vector(90, 65, 8)).cut(cq.Solid.makeSphere(9, cq.Vector(90, 65, 24), cq.Vector(0, 0, 1), -90, 90, 360)))
w = cq.Wire.makePolygon([cq.Vector(80, 10, 8), cq.Vector(80, 34, 8), cq.Vector(80, 22, 18), cq.Vector(80, 10, 18), cq.Vector(80, 10, 8)])
bulge = bulge.fuse(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(12, 0, 0))).clean()
stl(bulge, 'bulge.stl')
notes5 = []
rb = L.build('bulge.stl', 'bulge.step', 'bulge-b.stl', log=notes5.append, design='bulge.py')
out['bulge'] = {k: rb.get(k) for k in ('err', 'valid', 'faces', 'volume')}
out['bulge_made'] = [len(bulge.Faces()), bulge.Volume()]
out['bulge_notes'] = [int(any(w_ in str(s) for s in notes5)) for w_ in ('one smooth face', 'a pit in the top of a boss', 'a ramp: the block under', 'are the crest')]
out['bulge_kinds'] = sorted(set(f.geomType() for f in cq.importers.importStep('bulge.step').val().Faces())) if not rb.get('err') else []
out['bulge_script'] = int(os.path.exists('bulge.py') and "'lo': " in open('bulge.py').read())
# a mould block scanned as it stood on the table (no underside): a sloping face with a free-form hollow in it, and a
# notch on the low side
import subprocess
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
w = cq.Wire.makePolygon([cq.Vector(0, 0, 0), cq.Vector(100, 0, 0), cq.Vector(100, 0, 30), cq.Vector(0, 0, 62), cq.Vector(0, 0, 0)])
mould = cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 120, 0))
dep = lambda x, y: 24.0 * max(0.0, 1 - ((x - 48) / 34.0) ** 2 - ((y - 60) / 44.0) ** 2) ** 1.5 * (1 + 0.35 * math.sin(0.09 * x + 0.05 * y))
surf = S.smooth_surface(-6, 106, -6, 126, 2.0, lambda gx, gy: np.array([[62 - 0.32 * x - dep(x, y) for x in gx] for y in gy]))
mould = mould.cut(cq.Solid.extrudeLinear(cq.Face(BRepBuilderAPI_MakeFace(surf, 1e-6).Face()), cq.Vector(0, 0, 80)))
mould = mould.cut(box(94, 30, -1, 104, 90, 79))
v, t = mould.tessellate(0.02, 0.1)
Tm = np.array([[p.x, p.y, p.z] for p in v])[np.array(t)]
L.write_stl('mould.stl', Tm[~(Tm[:, :, 2] < 1e-6).all(1)])
notes6 = []
rm = L.build('mould.stl', 'mould.step', 'mould-b.stl', log=notes6.append, design='mould-d.py')
out['mould'] = {k: rm.get(k) for k in ('err', 'valid', 'faces', 'volume', 'hollows')}
out['mould_made'] = [len(mould.Faces()), mould.Volume()]
out['mould_notes'] = [int(any(w_ in str(s) for s in notes6)) for w_ in ('the scan is an open skin', 'cut as one smooth face', "cut at a flat face's edge", 'filled flat')]
out['mould_kinds'] = sorted(f.geomType() for f in cq.importers.importStep('mould.step').val().Faces() if f.geomType() != 'PLANE') if not rm.get('err') else []
out['mould_script'] = 0.0
if os.path.exists('mould-d.py') and 'HOLLOWS = [' in open('mould-d.py').read():
    os.makedirs('again', exist_ok=True)
    open('again/mould-d.py', 'w').write(open('mould-d.py').read())
    subprocess.run([sys.executable, 'mould-d.py'], cwd='again', capture_output=True)
    if os.path.exists('again/mould-d.step'):
        out['mould_script'] = cq.importers.importStep('again/mould-d.step').val().Volume()
os.environ['OAK_OFF'] = 'hollows'
rm0 = L.build('mould.stl', 'mould0.step', 'mould0-b.stl')
os.environ['OAK_OFF'] = ''
out['mould_off'] = rm0.get('faces') if not rm0.get('err') else -1
# 2.123: the part's file in exactly squared axes, and the small turn that leaves out carried in its STL
th = math.radians(0.4)
Dm = np.array([[1, 0, 0], [0, math.cos(th), -math.sin(th)], [0, math.sin(th), math.cos(th)]])
P_, D_ = L._file_axes(Dm)
P2_, D2_ = L._file_axes(np.array([[math.cos(0.2), -math.sin(0.2), 0], [math.sin(0.2), math.cos(0.2), 0], [0, 0, 1.0]]))
P3_, D3_ = L._file_axes(np.eye(3), math.radians(0.03))    # walls squared to a direction 0.03 degrees off the grid's
w3 = (np.array([math.cos(math.radians(0.03)), math.sin(math.radians(0.03)), 0.0]) @ P3_)   # such a wall's direction, in the file
out['file_axes'] = [bool(np.allclose(P_, np.eye(3))), bool(np.allclose(D_, Dm)), bool(np.allclose(D2_, np.eye(3))), bool(abs(P2_[0, 1] + math.sin(0.2)) < 1e-12), bool(abs(w3[1]) < 1e-12 and abs(w3[0] - 1) < 1e-12)]
pl = box(0, 0, 0, 120, 80, 10)
for hx, hy in ((20, 20), (60, 20), (100, 20), (20, 60), (60, 60), (100, 60)):
    pl = pl.cut(cq.Solid.makeCylinder(6, 20, cq.Vector(hx, hy, -5), cq.Vector(0, 0, 1)))
v, t = pl.tessellate(0.01, 0.05)
Tp = np.array([[p.x, p.y, p.z] for p in v])[np.array(t)]
for _ in range(2):                                           # (finer triangles: the comparison samples them)
    a_, b_, c_ = Tp[:, 0], Tp[:, 1], Tp[:, 2]
    ab, bc, ca = (a_ + b_) / 2, (b_ + c_) / 2, (c_ + a_) / 2
    Tp = np.concatenate([np.stack(q, 1) for q in ((a_, ab, ca), (ab, b_, bc), (ca, bc, c_), (ab, bc, ca))])
L.write_stl('turn-scan.stl', Tp)
Tq = Tp @ Dm.T                                               # (2.204: the turn left out is one about the middle of the part's box)
Tq = Tq + (Dm.T - np.eye(3)) @ ((Tq.reshape(-1, 3).min(0) + Tq.reshape(-1, 3).max(0)) / 2)
L.write_stl('turn-part.stl', Tq, Dm)
L.write_stl('turn-plain.stl', Tq)
out['turn_dir'] = os.getcwd()
out['ramp_fit'] = [L._fit_surface(*(lambda x, y: (x, y, 0.9 * y + 0.03 * np.sin(7 * x) * 1.35))(*[v.ravel() for v in np.meshgrid(np.arange(0, 10, 0.3), np.arange(0, 12, 0.3))]))[0] is not None]
print(json.dumps(out))`], { cwd: dir, maxBuffer: 1 << 26, env: Object.assign({}, process.env, { OAK_OFF: '' }) }).toString().trim().split('\n').pop());
ok(r.axis_off_deg < 0.1, `the plate's own direction is found in a file where it lies turned (${r.axis_off_deg.toFixed(2)} degrees off)`);
ok(!r.plate.err && r.plate.valid === true, `the plate with the boss builds: ${r.plate.err}`);
ok(r.plate.drawn_as_cells === 0, `every outline is lines and arcs (${r.plate.drawn_as_cells} along cells)`);
ok(r.plate.faces <= r.plate_made[0] + 3, `about as few faces as the part it was made from (${r.plate.faces} against ${r.plate_made[0]})`);
ok(Math.abs(r.plate.volume / r.plate_made[1] - 1) < 0.01, `volume within 1 % (${r.plate.volume} against ${r.plate_made[1]})`);
ok(Math.abs(r.brick_cell - 0.1) < 1e-6, `a 16 mm part gets 0.1 mm cells (${r.brick_cell})`);
ok(!r.brick.err && r.brick.valid === true && r.brick.axis === 'z', `the brick builds along its studs: ${r.brick.err} ${r.brick.axis}`);
ok(Math.abs(r.brick.volume / r.brick_made[1] - 1) < 0.02, `its walls and rib are there: volume within 2 % (${r.brick.volume} against ${r.brick_made[1]})`);
ok(r.brick_circles === 2, `each stud, cut up by the rib under it, is a feature of its own (${r.brick_circles})`);
ok(r.brick_cyl.length === 2 && r.brick_cyl.every(x => Math.abs(x - 2.4) < 0.04), `each stud is one cylinder, r 2.4 as made: ${r.brick_cyl}`);
ok(r.brick_script === 1, `the two studs share one named size in the design script (${r.brick_script})`);
ok(r.brick_kinds.join() === 'CYLINDER,PLANE', `flat faces and cylinders only: ${r.brick_kinds}`);
ok(r.brick.faces === r.brick_made[0], `as many faces as the part it was made from (${r.brick.faces} against ${r.brick_made[0]})`);
ok(r.strips.before[1].length === 4 && r.strips.done === true && r.strips.valid === true, `four strips of one sloping face are found and replaced: ${JSON.stringify(r.strips.notes)}`);
ok(r.strips.after[1].length === 1 && Math.abs(r.strips.after[1][0] - r.strips.want) < 0.5, `they are one face on the scan's plane, of the whole area (${r.strips.after[1]} against ${r.strips.want.toFixed(1)})`);
ok(r.strips.after[0] === r.strips.before[0] - 6 && Math.abs(r.strips.vol[1] / r.strips.vol[0] - 1) < 0.002, `six faces fewer (three strips, three risers), the same volume (${r.strips.before[0]} -> ${r.strips.after[0]})`);
ok(!r.roof.err && r.roof.valid === true && r.roof_notes >= 1, `a block whose top is two faces sloping 4 degrees builds as a ridge: ${r.roof.err} ${r.roof_notes}`);
ok(r.roof.faces === r.roof_made[0], `the roof has as many faces as it was made with (${r.roof.faces} against ${r.roof_made[0]})`);
ok(Math.abs(r.roof.volume / r.roof_made[1] - 1) < 0.003, `the roof's volume within 0.3 % (${r.roof.volume} against ${r.roof_made[1]})`);
ok(r.roof_script === 1, 'the roof\'s planes are in the design script');
ok(!r.slant.err && r.slant.valid === true && r.slant_notes.length === 1 && !/tapped/.test(r.slant_notes[0]), `a hole drilled into a sloping face is cut from the part built from three sides: ${r.slant.err} ${r.slant_notes}`);
ok(r.slant_cyl.some(c => Math.abs(c[0] - 3) < 0.05 && c[1] < 0.5), `it has the size it was made with and is square to its face: ${JSON.stringify(r.slant_cyl)}`);
ok(!r.bulge.err && r.bulge.valid === true && r.bulge_notes[0] === 1, `a part with one big smooth curved face builds from its flat levels: ${r.bulge.err}`);
ok(r.bulge_notes[3] === 1, 'the places where that face runs level belong to it');
ok(r.bulge_notes[1] === 1 && r.bulge_kinds.includes('SPHERE') && r.bulge_kinds.includes('CYLINDER'), `a pit in a boss's top is cut into the boss: ${r.bulge_kinds}`);
ok(r.bulge_notes[2] === 1 && r.bulge_script === 1, 'a boss that ends in a ramp is the boss cut by the ramp\'s plane, and the design script has it');
ok(r.bulge.faces <= r.bulge_made[0] + 2, `about as few faces as it was made with (${r.bulge.faces} against ${r.bulge_made[0]})`);
ok(Math.abs(r.bulge.volume / r.bulge_made[1] - 1) < 0.015, `volume within 1.5 % (${r.bulge.volume} against ${r.bulge_made[1]})`);
ok(r.ramp_fit[0] === true, 'a steep ramp is a plane by how far its points lie from the plane, not by how far above it');
ok(!r.mould.err && r.mould.valid === true && r.mould_notes[0] === 1, `a block scanned without its underside is closed by a flat face and builds: ${r.mould.err}`);
ok(r.mould_notes[1] === 1 && r.mould_notes[3] === 1 && r.mould_kinds.join() === 'BSPLINE', `its free-form hollow is one smooth face cut into the plain block: ${r.mould_kinds}`);
ok(r.mould_notes[2] === 1, 'the notch on its low side is a square cut');
ok(r.mould.faces <= r.mould_made[0] + 2, `about as few faces as it was made with (${r.mould.faces} against ${r.mould_made[0]}; without the new steps ${r.mould_off})`);
ok(Math.abs(r.mould.volume / r.mould_made[1] - 1) < 0.015, `volume within 1.5 % (${r.mould.volume} against ${r.mould_made[1]})`);
ok(r.mould_script > 0 && Math.abs(r.mould_script / r.mould.volume - 1) < 0.001, `its design script builds the same part (${r.mould_script} against ${r.mould.volume})`);
ok(r.file_axes.every(Boolean), `axes within 2 degrees of the caller's are squared and the turn is told; a part lying 11 degrees turned stays as it lies: ${r.file_axes}`);
{ const p3 = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'parts3d.js')), f = x => path.join(r.turn_dir, x);
  const withTurn = p3.compare(f('turn-part.stl'), f('turn-scan.stl')).score, plain = p3.compare(f('turn-plain.stl'), f('turn-scan.stl')).score;
  ok(withTurn.w01 > 99 && plain.w01 < withTurn.w01 - 5, `the comparison lays a squared part back where it was built (${withTurn.w01} % within 0.1 mm; without the turn in the file ${plain.w01} %)`); }
ok(r.slant_script === 1, 'the hole is in the design script, with its size as a named value');
console.log(`t116_new_parts_unit: ${n} passed`);
