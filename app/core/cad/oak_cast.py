"""A thin cast or moulded part (a cover, a housing) from its scan, drawn the way a designer builds it.

Seen from above the part is a stack of plateaus: everything at least as high as a level is one outline, and the
outlines nest (rim around floor around pocket). Seen from below it is a second stack. The part is what the two stacks
share, cut to the part's own outer outline. On top of that come the things that are bodies of their own: thin
straight ribs (centre line, width, sloping top line), round bodies lying at an angle (a spout with its bore), and
sloping flat faces between two levels (a ramp in the floor).

Why not levels and regions (oak_levels): a leaning wall, a rounded edge or a rib's sloping top is no level, and a map
of "which level is this cell on" breaks such places into noise-shaped strips. A height contour taken half way between
two levels is one smooth line through all of them.

Only numpy, CadQuery and OCP. Everything a kernel operation returns is checked against the volume the scan's cells
give: OCC can hand back an empty or wrong result for a sound request, and the same request on bodies read back from
STEP then works (oak_levels._fresh)."""
import math
import os
import time

import numpy as np


def _off(name):
    return name in os.environ.get('OAK_OFF', '').split(',')


def _shift(a, dy, dx, fill):
    """a moved by (dy, dx) cells; what comes in over the border is `fill` (np.roll would bring in the far side)."""
    out = np.roll(a, (dy, dx), (0, 1))
    if dy > 0:
        out[:dy] = fill
    elif dy < 0:
        out[dy:] = fill
    if dx > 0:
        out[:, :dx] = fill
    elif dx < 0:
        out[:, dx:] = fill
    return out


# ---- the build written down: every solid with how it was made, so that a design script can make the part again ---------
def c_edge(e):
    """One piece of an outline: ('l', from, to) or ('c', centre, axis, x direction, radius, from angle, to angle)."""
    import cadquery as cq
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge
    from OCP.gp import gp_Ax2, gp_Circ, gp_Dir, gp_Pnt
    if e[0] == 'l':
        return cq.Edge.makeLine(cq.Vector(*e[1]), cq.Vector(*e[2]))
    return cq.Edge(BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(gp_Pnt(*e[1]), gp_Dir(*e[2]), gp_Dir(*e[3])), e[4]), e[5], e[6]).Edge())


def c_face(outline):
    """A flat face from its outlines (the outer one first, then its holes), each a list of pieces."""
    import cadquery as cq
    ws = [cq.Wire.assembleEdges([c_edge(e) for e in w]) for w in outline]
    return cq.Face.makeFromWires(ws[0], ws[1:])


def c_prism(outline, za, zb):
    """The outline (drawn at height 0) as a block from height za to zb."""
    import cadquery as cq
    return cq.Solid.extrudeLinear(c_face(outline), cq.Vector(0, 0, zb - za)).translate(cq.Vector(0, 0, za))


def c_push(outline, v):
    import cadquery as cq
    return cq.Solid.extrudeLinear(c_face(outline), cq.Vector(*v))


def c_cyl(r, h, p, d):
    import cadquery as cq
    return cq.Solid.makeCylinder(r, h, cq.Vector(*p), cq.Vector(*d))


def c_box(l, w, h, p):
    import cadquery as cq
    return cq.Solid.makeBox(l, w, h, cq.Vector(*p))


def c_slab(p0, xd, n):
    """All that lies on the side n of the plane through p0 (the air over a sloping face)."""
    import cadquery as cq
    return cq.Workplane(cq.Plane(origin=tuple(p0), xDir=tuple(xd), normal=tuple(n))).rect(2000, 2000).extrude(300).val()


def c_move(s, v):
    import cadquery as cq
    return s.translate(cq.Vector(*v))


SCRIPT_CODE = (c_edge, c_face, c_prism, c_push, c_cyl, c_box, c_slab, c_move)


def _raw(x):
    return x._o if isinstance(x, _Rec) else x


def _plain(x):
    if isinstance(x, dict):
        return {k: _plain(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_plain(v) for v in x]
    if isinstance(x, np.ndarray):
        return _plain(x.tolist())
    if isinstance(x, (np.bool_, bool)):
        return bool(x)
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.floating):
        return float(x)
    return x


class _Rec:
    """A solid, and its number on the tape. All else is the solid's own."""

    def __init__(self, o, t, i):
        self.__dict__.update(_o=o, _t=t, _i=i)

    def __getattr__(self, n):
        return getattr(self._o, n)

    def cut(self, other):
        return self._t.new(self._o.cut(_raw(other)), ('cut', self._i, self._t.idof(other)))

    def fuse(self, other):
        return self._t.new(self._o.fuse(_raw(other)), ('fuse', self._i, self._t.idof(other)))

    def intersect(self, other):
        return self._t.new(self._o.intersect(_raw(other)), ('intersect', self._i, self._t.idof(other)))

    def clean(self):
        return self._t.new(self._o.clean(), ('clean', self._i))

    def translate(self, v):
        return self._t.new(self._o.translate(v), ('move', self._i, (v.x, v.y, v.z)))

    def Solids(self):
        return [self._t.new(q, ('solid', self._i, j)) for j, q in enumerate(self._o.Solids())]


class _Tape:
    def __init__(self):
        self.ops, self.ok = [], True

    def new(self, o, op):
        self.ops.append(op)
        return _Rec(o, self, len(self.ops) - 1)

    def idof(self, x):
        if isinstance(x, _Rec):
            return x._i
        self.ok = False                                      # (a solid made off the tape: no script can be written)
        return -1

    def outline(self, face):
        from OCP.BRepAdaptor import BRepAdaptor_Curve
        from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Line
        out = []
        for w in [face.outerWire()] + list(face.innerWires()):
            es = []
            for e in w.Edges():
                ad = BRepAdaptor_Curve(e.wrapped)
                u0, u1 = ad.FirstParameter(), ad.LastParameter()
                if ad.GetType() == GeomAbs_Line:
                    a_, b_ = ad.Value(u0), ad.Value(u1)
                    es.append(('l', (a_.X(), a_.Y(), a_.Z()), (b_.X(), b_.Y(), b_.Z())))
                elif ad.GetType() == GeomAbs_Circle:
                    c = ad.Circle()
                    ax = c.Position()
                    q, n, x = ax.Location(), ax.Direction(), ax.XDirection()
                    es.append(('c', (q.X(), q.Y(), q.Z()), (n.X(), n.Y(), n.Z()), (x.X(), x.Y(), x.Z()), c.Radius(), u0, u1))
                else:
                    self.ok = False
            out.append(es)
        return out


class _SolidF:
    def __init__(self, cq, t):
        self._cq, self._t = cq, t

    def __getattr__(self, n):
        return getattr(self._cq.Solid, n)

    def extrudeLinear(self, f, v):
        return self._t.new(self._cq.Solid.extrudeLinear(f, v), ('prism', self._t.outline(f), (v.x, v.y, v.z)))

    def makeCylinder(self, r, h, p, d):
        return self._t.new(self._cq.Solid.makeCylinder(r, h, p, d), ('cyl', float(r), float(h), (p.x, p.y, p.z), (d.x, d.y, d.z)))

    def makeBox(self, l, w, h, p):
        return self._t.new(self._cq.Solid.makeBox(l, w, h, p), ('box', float(l), float(w), float(h), (p.x, p.y, p.z)))


class _CQ:
    """CadQuery, with every solid it makes written on the tape."""

    def __init__(self, cq, t):
        self._cq, self.Solid = cq, _SolidF(cq, t)

    def __getattr__(self, n):
        return getattr(self._cq, n)


def write_design(path, c, final, R, scan=''):
    """The cast part as a script that makes it again: the levels and the round sizes as named values, every outline,
    and the steps in the order the build took them (only those the finished part came from)."""
    import inspect
    import oak_levels as L
    ops = c.tape.ops
    need, todo = set(), [final]
    while todo:
        i = todo.pop()
        if i in need:
            continue
        need.add(i)
        op = ops[i]
        todo += [x for x in (op[1:3] if op[0] in ('cut', 'fuse', 'intersect') else op[1:2] if op[0] in ('clean', 'move', 'solid', 'fresh') else [])]
    if -1 in need:
        return False
    used = {}                                                # how often a step's solid is used by others
    for i in need:
        op = ops[i]
        for x in (op[1:3] if op[0] in ('cut', 'fuse', 'intersect') else op[1:2] if op[0] in ('clean', 'move', 'solid', 'fresh') else []):
            used[x] = used.get(x, 0) + 1
    names = [(f'top_{k + 1}', float(z)) for k, z in enumerate(c.ltop)] + [(f'bottom_{k + 1}', float(z)) for k, z in enumerate(sorted(c.lbot))]
    names += [('Z_LO', float(c.ZLO)), ('Z_HI', float(c.ZHI))]

    def num(v):
        for nm, z in names:
            if abs(v - z) < 1e-7:
                return nm
        return repr(float(v))
    T = lambda v: '(' + ', '.join(repr(float(x)) for x in v) + ')'
    sizes = [f'{nm} = {z!r}' for nm, z in names[:-2]]
    outl, ribs, rounds, steps = [], [], [], []
    folded, ncyl = set(), 0
    for i in sorted(need):
        op = ops[i]
        k = op[0]
        if i in folded:
            continue
        if k == 'prism':
            flat = all(abs(e[1][2]) < 1e-12 and (abs(e[2][2]) < 1e-12 if e[0] == 'l' else abs(abs(e[2][2]) - 1) < 1e-12) for w in op[1] for e in w)
            mv = [j for j in need if ops[j][0] == 'move' and ops[j][1] == i]
            outl.append(op[1])
            if flat and abs(op[2][0]) + abs(op[2][1]) < 1e-12 and used.get(i, 0) == 1 and len(mv) == 1 and abs(ops[mv[0]][2][0]) + abs(ops[mv[0]][2][1]) < 1e-12:
                dz = ops[mv[0]][2][2]                         # a block between two heights: the outline, pushed up and then moved
                za, zb = (dz, dz + op[2][2]) if op[2][2] >= 0 else (dz + op[2][2], dz)
                steps.append((mv[0], f'c_prism(OUTLINES[{len(outl) - 1}], {num(za)}, {num(zb)})' if op[2][2] >= 0 else f'c_move(c_push(OUTLINES[{len(outl) - 1}], {T(op[2])}), {T(ops[mv[0]][2])})'))
                folded.add(mv[0])
            else:
                steps.append((i, f'c_push(OUTLINES[{len(outl) - 1}], {T(op[2])})'))
        elif k == 'cyl':
            ncyl += 1
            sizes.append(f'round_{ncyl}_d = {2 * op[1]!r}')
            if abs(op[4][0]) + abs(op[4][1]) < 1e-12 and op[4][2] > 0:   # (upright: from one height to another)
                steps.append((i, f'c_cyl(round_{ncyl}_d / 2, {num(op[3][2] + op[2])} - {num(op[3][2])}, ({op[3][0]!r}, {op[3][1]!r}, {num(op[3][2])}), (0.0, 0.0, 1.0))'))
            else:
                steps.append((i, f'c_cyl(round_{ncyl}_d / 2, {op[2]!r}, {T(op[3])}, {T(op[4])})'))
        elif k == 'box':
            steps.append((i, f'c_box({op[1]!r}, {op[2]!r}, {op[3]!r}, {T(op[4])})'))
        elif k == 'slab':
            steps.append((i, f'c_slab({T(op[1])}, {T(op[2])}, {T(op[3])})'))
        elif k == 'rib':
            g = dict(op[1])
            sizes.append(f"rib_{len(ribs) + 1}_w = {float(g['w'])!r}")
            ribs.append(repr({kk: vv for kk, vv in g.items() if kk != 'w'})[:-1] + f", 'w': rib_{len(ribs) + 1}_w}}")
            steps.append((i, f'_rib_solids(RIBS[{len(ribs) - 1}])[{op[2]}]'))
        elif k == 'round':
            g = dict(op[1])
            key = repr(g)
            if key not in [r_[0] for r_ in rounds]:
                sizes.append(f"round_body_{len(rounds) + 1}_d = {2 * float(g['r'])!r}")
                rounds.append((key, repr({kk: vv for kk, vv in g.items() if kk != 'r'})[:-1] + f", 'r': round_body_{len(rounds) + 1}_d / 2}}"))
            j = [r_[0] for r_ in rounds].index(key)
            steps.append((i, f"_round_any_solids(ROUND_BODIES[{j}])[{0 if op[2] == 'add' else 1}][{op[3]}]"))
        elif k in ('cut', 'fuse', 'intersect'):
            steps.append((i, f's[{op[1]}].{k}(s[{op[2]}])'))
        elif k == 'clean':
            steps.append((i, f's[{op[1]}].clean()'))
        elif k == 'fresh':
            steps.append((i, f'_fresh(s[{op[1]}])'))
        elif k == 'solid':
            steps.append((i, f's[{op[1]}].Solids()[{op[2]}]'))
        elif k == 'move':
            steps.append((i, f's[{op[1]}].translate(cq.Vector(*{T(op[2])}))'))
        else:
            return False
    with open(os.path.abspath(L.__file__), encoding='utf-8') as fsrc:
        lib = fsrc.read()
    lib = lib[lib.index('import math\n'):lib.index('\n# ---- ANALYSIS')]
    name = os.path.splitext(os.path.basename(path))[0]
    out = [f'# {name}: the cast part Oakbloom built from the scan {os.path.basename(scan)}: flat levels seen from above and from below,',
           '# each with its outline, ribs, round bodies and sloping faces, cut to the part\'s outline. The sizes below can be',
           f'# changed; then run this file with CadQuery\'s Python and it writes {name}.step and {name}.stl again, next to',
           '# itself. Lengths are in mm, in the part\'s own axes. Walls are upright and edges sharp: draft and rounds come last.',
           'import math', '', '# ---- sizes: the heights of the flat levels, the widths of the ribs, the round sizes ----------------------------------',
           *sizes, f'Z_LO = min([{", ".join(nm for nm, _ in names[:-2] if nm.startswith("bottom"))}]) - 5.0', f'Z_HI = max([{", ".join(nm for nm, _ in names[:-2] if nm.startswith("top"))}]) + 5.0', '',
           '# ---- the outlines (each: its outer line first, then its holes; a piece is a line or an arc of a circle) ---------------',
           'OUTLINES = [', *[f'    {o!r},' for o in outl], ']',
           'RIBS = [', *[f'    {g},' for g in ribs], ']',
           'ROUND_BODIES = [', *[f'    {g[1]},' for g in rounds], ']',
           f'R = {np.round(np.asarray(R, float), 9).tolist()!r}', '',
           "# ---- Oakbloom's own code for this build (app/core/cad/oak_levels.py), copied in so that this file runs alone ---------",
           lib.rstrip(), '', '', *[inspect.getsource(f).rstrip() + '\n\n' for f in SCRIPT_CODE],
           'def cast_part():', '    """The part, step by step as the build made it."""', '    import cadquery as cq', '    s = {}',
           *[f'    s[{i}] = {code}' for i, code in sorted(steps)], f'    return s[{final}]', '', '',
           "if __name__ == '__main__':",
           '    import os',
           '    _stem = os.path.splitext(os.path.abspath(__file__))[0]',
           "    _w = export(cast_part(), R, _stem + '.step', _stem + '.stl')",
           "    print(f'{os.path.basename(_stem)}.step written: one solid, valid {_w.isValid()}, {len(_w.Faces())} faces, volume {_w.Volume():.0f} mm3')", '']
    with open(path, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write('\n'.join(out))
    return [z.split(' = ')[0] for z in sizes]


class _Cast:
    snapping = True

    def __init__(self, L, S, cq, m, log):
        self.tape = _Tape()
        self.L, self.S, self.cq, self.log = L, S, _CQ(cq, self.tape), log
        self.m = m
        self.top, self.bot = np.array(m['top'], float), np.array(m['bot'], float)
        self.sil = np.array(m['sil'], bool)
        self.lo, self.res = np.asarray(m['lo'], float), float(m['res'])
        res = self.res
        self.CORE = max(2, int(round(1.2 / res)))            # cells: a level's band nearer than this to something higher is a wall's foot
        self.EDGE = max(2, int(round(1.5 / res)))            # cells: the band along the outline that is the edge's round
        self.EXT = max(4, int(round(3.0 / res)))             # cells the levels run on past the outline before it cuts them
        pad = self.EXT + 3                                  # room round the part for the levels to run on past its outline
        self.top, self.bot = np.pad(self.top, pad, mode='edge'), np.pad(self.bot, pad, mode='edge')
        self.sil = np.pad(self.sil, pad, mode='constant', constant_values=False)
        self.lo = self.lo - pad * res
        self.err, self.shared = [], {}
        self.n = {'cells': 0, 'whole': 0, 'shared': 0, 'ramps': 0, 'corners': 0, 'straight': 0, 'pits': 0, 'bumps': 0, 'joined': 0}
        self.ribs, self.rounds = [], []
        self.left = []

    # ---- small helpers ---------------------------------------------------------------------------------------------------
    def V(self, p):
        return self.cq.Vector(float(p[0]), float(p[1]), 0)

    def key(self, p):
        return (int(round((p[0] - self.lo[0]) / self.res)), int(round((p[1] - self.lo[1]) / self.res)))

    def comps(self, mask):
        return self.L.components(np.where(mask, 1, -1))

    def mm2(self, mask):
        return float(mask.sum()) * self.res * self.res

    def fresh(self, b):
        return self.tape.new(self.L._fresh(_raw(b)), ('fresh', self.tape.idof(b))) if isinstance(b, _Rec) else self.L._fresh(b)

    def safe_fuse(self, a, b):
        lim = max(a.Volume(), b.Volume()) - 1.0
        for fa, fb in ((lambda: a, lambda: b), (lambda: self.fresh(a), lambda: self.fresh(b))):
            try:
                r = fa().fuse(fb())
                if lim <= r.Volume() <= a.Volume() + b.Volume() + 1.0:
                    return r
            except Exception:
                pass
        self.err.append('a body could not be joined')
        return a

    def tidy(self, body):
        best = body
        for src in (lambda: body, lambda: self.fresh(body)):
            try:
                b0 = src()
                c = b0.clean()
                for cand in (c, self.fresh(c)):
                    if cand.isValid() and len(cand.Faces()) < len(best.Faces()) and abs(cand.Volume() - b0.Volume()) < 1e-3 * abs(b0.Volume()):
                        best = cand
            except Exception as e:
                self.err.append('tidy ' + str(e)[:40])
        return best

    def spread(self, values, todo, source, rounds):
        """values with the cells of `todo` filled in from `source` cells, growing inward a cell a round (mean of the
        neighbours that have a value); cells never reached keep their own."""
        out = np.where(source, values, 0.0)
        have = source.copy()
        for _ in range(rounds):
            if not (todo & ~have).any():
                break
            s, c = np.zeros_like(out), np.zeros(out.shape, int)
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                s += _shift(np.where(have, out, 0.0), dy, dx, 0.0)
                c += _shift(have, dy, dx, False)
            new = todo & ~have & (c > 0)
            out[new] = s[new] / c[new]
            have |= new
        return np.where(todo & have, out, values)

    # ---- bodies of their own, taken out of the maps before the levels are read ------------------------------------------------
    def round_bodies(self):
        """Round bodies lying at an angle (a spout, an eye with a cross hole), found from the holes the scan shows from
        the side. Their cells leave the maps: where the scan shows only the body, the part's outline ends; where
        something else lies under or over it, that face runs on as its neighbours have it."""
        L, S, m, res, lo = self.L, self.S, self.m, self.res, self.lo
        try:
            holes = S.side_holes(m, lambda s: None)
        except Exception:
            holes = []
        if not holes:
            return
        P, Np = S.sample(m['T'], m['N'], m['A'], 400000, seed=3)
        H, W = self.sil.shape
        yy, xx = np.mgrid[0:H, 0:W]
        cxy = np.stack([lo[0] + (xx + 0.5) * res, lo[1] + (yy + 0.5) * res], -1)
        for h in holes:
            ha, hp = np.asarray(h['a'], float), np.asarray(h['p'], float)
            if abs(ha[2]) > 0.6:
                continue
            d = P - hp
            t = d @ ha
            rv = d - t[:, None] * ha
            rd = np.linalg.norm(rv, axis=1)
            sel = (rd < min(3.2 * h['r'], h['r'] + 10.0)) & (np.abs(t) < h['len'] + 5.0)
            if sel.sum() < 400:
                continue
            Q, M = P[sel], Np[sel]
            outw = ((rv[sel] / np.maximum(rd[sel], 1e-9)[:, None]) * M).sum(1)
            w = (outw > 0.8) & (rd[sel] > h['r'] + 1.0)
            if w.sum() < 200:
                continue
            hh, he = np.histogram(rd[sel][w], bins=np.arange(h['r'] + 1.0, rd[sel].max() + 0.25, 0.25))
            if not len(hh):
                continue
            pk = he[int(np.argmax(hh))] + 0.125
            try:
                g = L._round_any(Q, M, w & (np.abs(rd[sel] - pk) < 0.6))
            except Exception as e:
                self.err.append('round body ' + str(e)[:40])
                g = None
            if g is None:
                continue
            if any(abs(float(np.dot(g['a'], q['a']))) > 0.97 and np.linalg.norm(np.cross(np.asarray(g['p']) - np.asarray(q['p']), q['a'])) < 3.0 for q in self.rounds):
                continue
            a, p = np.asarray(g['a'], float), np.asarray(g['p'], float)
            rmax = max([g['r']] + [c['r'] for c in g['collars']])
            ah = a[:2] / np.linalg.norm(a[:2])
            tt = ((cxy - p[:2]) @ ah) / np.linalg.norm(a[:2])
            zc = p[2] + tt * a[2]
            ac = (cxy - p[:2]) @ np.array([-ah[1], ah[0]])
            F = self.sil & (np.abs(ac) < rmax + 0.6) & (tt > g['t0'] - 0.5) & (tt < g['t1'] + 0.5)
            hz = np.sqrt(np.maximum(rmax ** 2 - np.minimum(np.abs(ac), rmax) ** 2, 0.0))
            tm = F & (np.abs(self.top - (zc + hz)) < 1.5)
            bm = F & (np.abs(self.bot - (zc - hz)) < 1.5)
            # a side on which the scan shows a flat face instead of the body's round one (a lug that is round only
            # underneath): that side's map stays as it is and the body is cut off flat at that face
            mid = F & (np.abs(ac) < 0.9 * rmax)
            for side, own_, surf, sg in (('zcap', tm, self.top, 1.0), ('zfoot', bm, self.bot, -1.0)):
                if mid.sum() < 50:
                    continue
                dev = np.abs(surf[mid] - (zc[mid] + sg * hz[mid]))
                lo_, hi_ = np.percentile(surf[mid], [10, 90])
                if np.percentile(dev, 80) > 1.0 and hi_ - lo_ < 1.0 and sg * (float(np.median(surf[mid])) - float(np.median(zc[mid]))) > 0.3 * rmax:
                    g = dict(g, **{side: float(np.median(surf[mid]))})
                    own_ &= False
            # a flat face lying over the body near its crown (a flange the body runs in under) is that face, not the
            # body's top, however close the two are: the level most of the cells over the body's upper half have
            cover = [np.zeros_like(F), np.zeros_like(F)]
            for ci_, (own_, surf, sg) in enumerate(((tm, self.top, 1.0), (bm, self.bot, -1.0))):
                over = F & ~own_ & (sg * (surf - zc) > 0.5 * rmax)
                if over.sum() >= 30:
                    hh_, he_ = np.histogram(surf[over], bins=np.arange(surf[over].min() - 0.1, surf[over].max() + 0.3, 0.2))
                    lc = float(np.median(surf[over][np.abs(surf[over] - (he_[int(np.argmax(hh_))] + 0.1)) < 0.3]))
                    lev_ = self.sil & (np.abs(surf - lc) < 0.35)
                    lev_ = S.dilate(S.erode(lev_, 3, S.RING), 3, S.RING) & lev_
                    cc_, n__ = self.comps(lev_)             # (only where that face runs on beyond the body's shadow)
                    out_ = np.unique(cc_[lev_ & (np.abs(ac) > rmax + 2.0)])
                    cv = lev_ & np.isin(cc_, out_)
                    # (a tongue of it reaching out along the body, narrower than 6 mm across, is the body's crown)
                    k_ = int(round(3.0 / res))
                    offs = sorted({(int(round(t_ * -ah[0])), int(round(t_ * ah[1]))) for t_ in range(-k_, k_ + 1)})   # (dy, dx) across the axis
                    er = cv.copy()
                    for dy, dx in offs:
                        er &= _shift(cv, dy, dx, False)
                    op = np.zeros_like(cv)
                    for dy, dx in offs:
                        op |= _shift(er, dy, dx, False)
                    cv = np.where(np.abs(ac) < rmax + 1.2, op & cv, cv)
                    cover[ci_] = cv
                    own_ &= ~cover[ci_]
            both = tm & bm
            # the free end: from one end of the body inward, the stretch where nearly the whole width shows only the
            # body. There the part's outline ends in one straight cut across the body; the rest of the body stands on
            # or runs into other material, and only its own faces leave the maps.
            edges = np.arange(g['t0'] - 0.5, g['t1'] + 0.5 + 1.0, 1.0)
            nb_ = len(edges) - 1
            bi = np.clip(((tt - edges[0]) / 1.0).astype(int), 0, nb_ - 1)
            tot = np.bincount(bi[F], minlength=nb_).astype(float)
            own = np.bincount(bi[both], minlength=nb_).astype(float)
            frac = np.where(tot > 0, own / np.maximum(tot, 1), 1.0)
            run0 = next((i for i in range(nb_) if frac[i] < 0.7), nb_)
            run1 = next((i for i in range(nb_) if frac[nb_ - 1 - i] < 0.7), nb_)
            strip = np.zeros_like(F)
            rloc = np.full(tt.shape, float(g['r']))             # (the body's own radius at each place: its collar only where the collar is)
            for cl_ in g['collars']:
                rloc[(tt > cl_['t0'] - 0.5) & (tt < cl_['t1'] + 0.5)] = cl_['r']
            wide = self.sil & (np.abs(ac) < (rmax + 1.2 if _off('castwide') else rloc + 0.9))
            if max(run0, run1) >= 3:
                free0 = run0 >= run1                         # which end stands free
                strip = wide & ((tt < edges[run0]) & (tt > g['t0'] - 3.0) if free0 else (tt > edges[nb_ - run1]) & (tt < g['t1'] + 3.0))
                # further in, the part's outline ends wherever the scan shows the body from above AND from below
                # (its round faces, or its flanks beside them): a flange over it, or a wall under it, stays
                shadow = wide & ((tt > g['t0'] - 3.0) & (tt < g['t1'] + 0.5) if free0 else (tt < g['t1'] + 3.0) & (tt > g['t0'] - 0.5))
                flank = np.abs(ac) >= rmax - 0.5
                sT = ((np.abs(self.top - (zc + hz)) < 1.5) | (flank & (self.top < zc + 0.5 * rmax))) & ~cover[0]
                sB = ((np.abs(self.bot - (zc - hz)) < 1.5) | (flank & (self.bot > zc - 0.5 * rmax))) & ~cover[1]
                own2 = shadow & sT & sB
                own2 = S.erode(S.dilate(own2, 2, S.RING), 2, S.RING) & shadow
                own2 = S.dilate(S.erode(own2, 2, S.RING), 2, S.RING) & shadow
                strip = strip | own2
                # the wall the body stands on runs straight on behind it: where the part's outline meets the body on
                # either side, the outline crosses the body's root in one straight line between those two places
                if not _off('castchord'):
                    wv = rloc + 0.9
                    sg_ = 1.0 if free0 else -1.0
                    cut_ = edges[run0] if free0 else edges[nb_ - run1]
                    ent = []
                    for sd in (1.0, -1.0):
                        bnd = self.sil & (sd * ac > wv) & (sd * ac < wv + 1.5) & (tt > g['t0'] - 3.0) & (tt < g['t1'] + 6.0)
                        if bnd.sum() >= 5:
                            ent.append(float(np.percentile(tt[bnd], 2 if free0 else 98)))
                    if len(ent) == 2 and all(abs(e_ - cut_) < 8.0 for e_ in ent):
                        wm = float(np.median(wv[wide])) if wide.any() else rmax + 0.9
                        tl = ent[1] + (ent[0] - ent[1]) * (ac + wm) / (2 * wm)
                        strip = wide & (sg_ * (tt - tl) < 0) & ((tt > g['t0'] - 3.0) if free0 else (tt < g['t1'] + 3.0))
                        g = dict(g, chord=(ent[0], ent[1]))
                        if os.environ.get('OAK_DBG'):
                            self.log(f'   the outline crosses the body at t {ent[0]:.1f} and {ent[1]:.1f} (free run ends at {cut_:.1f}, body {g["t0"]:.1f}..{g["t1"]:.1f})')
                # where the scan shows a face well under the body's top (a pocket behind the wall it runs into) there
                # is air: that region, as a prism from its face upward, is cut out of the body, which runs 4 mm on
                # into the part at that end
                top0, bot0 = self.top, self.bot
                RUN, AIRB = 4.0, 2.0
                if g.get('chord'):                           # (the body reaches the wall all across)
                    g = dict(g, **({'t1': max(g['t1'], max(g['chord']) + 1.0 - RUN)} if free0 else {'t0': min(g['t0'], min(g['chord']) - 1.0 + RUN)}))
                g = dict(g, **({'t1': g['t1'] + RUN} if free0 else {'t0': g['t0'] - RUN}), end=sorted(set(list(g['end']) + [1 if free0 else 0])))
                near = self.sil & (np.abs(ac) < rmax + 1.2) & ((tt > g['t1'] - RUN - AIRB) & (tt < g['t1'] + 1.0) if free0 else (tt < g['t0'] + RUN + AIRB) & (tt > g['t0'] - 1.0))
                airs = []
                for msk, zf in ((near & (top0 < zc + hz - 1.5), lambda c_: (float(np.median(top0[c_])), None)),
                                (near & (bot0 > zc - hz + 1.5), lambda c_: (None, float(np.median(bot0[c_]))))):
                    msk = S.dilate(S.erode(msk, 1, S.RING), int(os.environ.get('OAK_AIRD', 2)), S.RING) & self.sil
                    cc_, n__ = self.comps(msk)
                    for j_ in range(n__):
                        comp = cc_ == j_
                        if self.mm2(comp) < 3.0:
                            continue
                        for outer, _ in S.polys_of(comp, lo, res, min_area=2.0):
                            kk = S.simplify_closed(np.asarray(outer, float), 1.0)   # (a few straight cuts, not the cells' staircase)
                            airs.append((np.asarray(outer, float)[kk].tolist(),) + zf(comp))
                if airs:
                    g = dict(g, air=airs)
            if os.environ.get('OAK_DBGR'):
                np.savez(os.environ['OAK_DBGR'] + f'{len(self.rounds)}.npz', tt=tt, ac=ac, top=self.top, bot=self.bot, zc=zc, hz=hz, sil=self.sil, strip=strip, tm=tm, bm=bm, F=F, r=rmax)
            both = strip
            tm, bm = tm & ~strip, bm & ~strip
            src = self.sil & ~S.dilate(F, 2, S.RING)
            n_ = max(8, int(round(2.5 * rmax / res)))
            self.top = self.spread(self.top, tm, src, n_)
            self.bot = self.spread(self.bot, bm, src, n_)
            # (a neighbour's face beyond the body's middle, a flange drawn on over its top, is not taken: where the
            # scan shows the body itself, the face under it stays inside the body)
            ct = cb = True
            if g.get('chord'):                               # behind that straight line the wall is whole on a side where the
                Bq = wide & self.sil & ~strip & (np.abs(tt - 0.5 * (g['chord'][0] + g['chord'][1])) < 10.0)   # scan shows a face over the body there,
                if Bq.any():                                 # and open down to the body where it shows the body itself
                    ct, cb = (tm & Bq).sum() > 0.25 * Bq.sum(), (bm & Bq).sum() > 0.25 * Bq.sum()
                if os.environ.get('OAK_DBG'):
                    self.log(f'   behind the line: the body shows on {100 * (tm & Bq).sum() / max(1, Bq.sum()):.0f} % from above, {100 * (bm & Bq).sum() / max(1, Bq.sum()):.0f} % from below')
            def face_beside(H, up):
                """The flat face beside the body nearest its middle height on the body's side of it (a wall opened down
                to the body ends on a face the part already has, not on a new one at the middle height)."""
                if not g.get('chord') or _off('castbeside'):
                    return None
                rg = S.dilate(F, max(4, int(round(4.0 / res))), S.RING) & src
                if rg.sum() < 30:
                    return None
                zm = float(np.median(zc[F]))
                v = np.round(H[rg] / 0.2) * 0.2
                vals, cnt = np.unique(v, return_counts=True)
                okv = [float(a_) for a_, c_ in zip(vals, cnt) if c_ * res * res >= 4.0 and ((a_ <= zm + 0.5) if up else (a_ >= zm - 0.5)) and abs(a_ - zm) < rmax]
                return (max(okv) if up else min(okv)) if okv else None
            if ct:
                w_ = tm & (self.top > zc)
                fb = face_beside(self.top, True)
                self.top[w_] = zc[w_] if fb is None else fb
            if cb:
                w_ = bm & (self.bot < zc)
                fb = face_beside(self.bot, False)
                self.bot[w_] = zc[w_] if fb is None else fb
            self.sil = self.sil & ~both
            self.rounds.append(g)
            self.log(f"a round body lying along ({a[0]:.2f}, {a[1]:.2f}, {a[2]:.2f}), r {g['r']:.2f}, {g['t1'] - g['t0']:.1f} mm long"
                     + (f", collar r {g['collars'][0]['r']:.2f}" if g['collars'] else '') + (f", bore r {g['bore']['r']:.2f}" if g['bore'] else '')
                     + ('; flat on top' if g.get('zcap') is not None else '') + ('; flat underneath' if g.get('zfoot') is not None else '')
                     + f": added whole ({self.mm2(both):.0f} mm2 of the plan are its own)")
        if self.rounds:                                      # specks the cut-out leaves behind are no part of the outline
            cc, n = self.comps(self.sil)
            if n > 1:
                sz = np.bincount(cc[cc >= 0], minlength=n)
                self.sil = self.sil & np.isin(cc, np.nonzero(sz >= 0.02 * sz.max())[0])

    def thin_ribs(self):
        """Thin straight ribs on the top side: a centre line, one width and a side profile each (oak_levels.find_ribs);
        the map goes on as if they were not there."""
        L, res, lo = self.L, self.res, self.lo
        yy, xx = np.mgrid[0:self.sil.shape[0], 0:self.sil.shape[1]]
        try:
            found, floor = L.find_ribs(self.top, self.sil, res, lambda t: None)
        except Exception as e:
            self.err.append('ribs ' + str(e)[:40])
            return
        for g in found:
            c, d = np.asarray(g['c']), np.asarray(g['d'])
            px, py = (xx + 0.5) * res - c[0], (yy + 0.5) * res - c[1]
            s, o = px * d[0] + py * d[1], -px * d[1] + py * d[0]
            F = self.sil & (s >= g['s0'] - 0.3) & (s <= g['s1'] + 0.3) & (np.abs(o) < g['w'] / 2 + 0.9)
            self.top[F] = floor[F]
            self.ribs.append(dict(g, c=[float(lo[0] + c[0]), float(lo[1] + c[1])], up=1.0))
        if self.ribs:
            self.log(f"{len(self.ribs)} thin straight ribs, {min(g['w'] for g in self.ribs):.1f} to {max(g['w'] for g in self.ribs):.1f} mm wide: bodies of their own")

    # ---- levels and which level each cell is on -------------------------------------------------------------------------------
    def big_levels(self, A, min_area):
        S, res, sil = self.S, self.res, self.sil
        gy, gx = np.gradient(np.where(sil, A, np.nan), res)
        flat = S.erode(sil & (np.hypot(gx, gy) < 0.12), 1, S.RING)   # only cells that lie level count as a level's area
        v = A[flat]
        if len(v) < 20:
            return []
        e = np.arange(v.min() - 0.1, v.max() + 0.3, 0.1)
        h, _ = np.histogram(v, bins=e)
        a = np.convolve(h, np.ones(5))[2:2 + len(h)] * res * res   # mm2 within 0.25 mm of each height
        lv = []
        for i in np.argsort(-a):
            z = e[i] + 0.05
            if a[i] < min_area:
                break
            if all(abs(z - q) > 1.0 for q in lv):
                lv.append(float(np.median(v[np.abs(v - z) < 0.3])))
        return sorted(lv)

    def labels(self, A, lv, feet):
        """Each cell's level: the thresholds lie half way between levels, so a leaning wall or a rounded edge is cut by
        one smooth contour. Then the bands that are no face go to the face they belong to."""
        S, res, sil, CORE, EDGE = self.S, self.res, self.sil, self.CORE, self.EDGE
        mids = [(a + b) / 2 for a, b in zip(lv[:-1], lv[1:])]
        lab = np.searchsorted(np.asarray(mids), A).astype(int)
        lab[~sil] = -1
        if not _off('castedge'):
            # a narrow band along the outline that lies lower than the face inside it is the edge's round, or the
            # scan fading out at the edge: the face runs on to the outline
            band = sil & S.dilate(~sil, EDGE, S.RING)
            cur = np.where(sil & ~band, lab, -1)
            for _ in range(EDGE + 2):
                best = cur.copy()
                for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                    best = np.maximum(best, _shift(cur, dy, dx, -1))
                cur = np.where(band & (cur < 0), best, cur)
            up = band & (cur > lab)
            lab[up] = cur[up]
        for _ in range(8):
            ch = 0
            for k in range(len(lv) - 1, 0, -1):
                cand = lab == k
                if feet:
                    # what lies clear of everything higher is a body of its own (a plateau, a pin) and keeps the cells
                    # it reaches; the rest of the level is the foot of a wall or a rounded edge and goes down
                    free = cand & ~S.dilate(lab > k, CORE, S.RING)
                    fc, fn = self.comps(free)
                    if fn:
                        fs = np.bincount(fc[fc >= 0], minlength=fn)
                        free = free & np.isin(fc, np.nonzero(fs * res * res >= 4.0)[0])
                    keep = S.dilate(free, CORE + 1, S.RING) & cand
                    cc, n = self.comps(cand & ~keep)
                    if n == 0:
                        continue
                    near = S.dilate(keep, 1, S.RING)
                    sz = np.bincount(cc[cc >= 0], minlength=n)
                    badc = [j for j in range(n) if sz[j] * res * res >= 15.0 or not (near & (cc == j)).any()]
                else:
                    # (the underside: a band with no body of its own, and specks)
                    cc, n = self.comps(cand)
                    if n == 0:
                        continue
                    sz = np.bincount(cc[cc >= 0], minlength=n)
                    has = np.bincount(cc[S.erode(cand, 3, S.RING) & (cc >= 0)], minlength=n)
                    badc = [j for j in range(n) if has[j] == 0 or sz[j] * res * res < 15.0]
                for j in badc:                               # to the highest level below it that it touches
                    comp = cc == j
                    rg = S.dilate(comp, 1, S.RING) & ~comp & (lab >= 0) & (lab < k)
                    lab[comp] = int(lab[rg].max()) if rg.any() else k - 1
                ch += len(badc)
            if not ch:
                break
        return lab

    # ---- an outline as lines and arcs -----------------------------------------------------------------------------------------
    @staticmethod
    def proj(g, p):
        p = np.asarray(p, float)
        if g['kind'] == 'line':
            d = g['b'] - g['a']
            return g['a'] + (float((p - g['a']) @ d) / max(1e-12, float(d @ d))) * d
        v = p - g['c']
        return g['c'] + g['r'] * v / max(1e-9, float(np.hypot(*v)))

    @staticmethod
    def glen(g):
        return float(np.hypot(*(np.asarray(g['b'], float) - np.asarray(g['a'], float))))

    @staticmethod
    def cross(g1, g2, near):
        """Where the carriers of two pieces (line or circle) cross, the crossing nearest `near`; None when they do not."""
        near = np.asarray(near, float)

        def lin(g):
            a = np.asarray(g['a'], float)
            d = np.asarray(g['b'], float) - a
            return a, d / max(1e-9, float(np.hypot(*d)))
        if g1['kind'] == 'line' and g2['kind'] == 'line':
            a1, d1 = lin(g1)
            a2, d2 = lin(g2)
            den = d1[0] * d2[1] - d1[1] * d2[0]
            if abs(den) < 0.09:
                return None
            t = ((a2[0] - a1[0]) * d2[1] - (a2[1] - a1[1]) * d2[0]) / den
            return a1 + t * d1
        if g1['kind'] == 'line' or g2['kind'] == 'line':
            gl, gc = (g1, g2) if g1['kind'] == 'line' else (g2, g1)
            a, d = lin(gl)
            c, r = np.asarray(gc['c'], float), gc['r']
            f = a - c
            b_ = float(f @ d)
            q = b_ * b_ - (float(f @ f) - r * r)
            if q < 0:
                return None
            xs = [a + (-b_ + sg * math.sqrt(q)) * d for sg in (1, -1)]
            return min(xs, key=lambda x: float(np.hypot(*(x - near))))
        c1, c2 = np.asarray(g1['c'], float), np.asarray(g2['c'], float)
        dd = float(np.hypot(*(c2 - c1)))
        if dd < 1e-6 or dd > g1['r'] + g2['r'] or dd < abs(g1['r'] - g2['r']):
            return None
        a_ = (g1['r'] ** 2 - g2['r'] ** 2 + dd * dd) / (2 * dd)
        h_ = math.sqrt(max(0.0, g1['r'] ** 2 - a_ * a_))
        m_ = c1 + a_ * (c2 - c1) / dd
        n_ = np.array([-(c2 - c1)[1], (c2 - c1)[0]]) / dd
        return min([m_ + h_ * n_, m_ - h_ * n_], key=lambda x: float(np.hypot(*(x - near))))

    def bends(self, gs, own, xy, closed):
        """A round corner or a round ear that the fit drew in several pieces because the scan is ragged there is one
        arc: three or more straight pieces in a row that all turn the same way by a moderate angle, or an arc with the
        short straight pieces (or the other arcs) beside it, when one circle lies within 0.9 mm of all their points."""
        n = len(gs)
        if n < (4 if closed else 3):
            return gs, own
        ln = [self.glen(g) for g in gs]
        dr = [(np.asarray(g['b'], float) - np.asarray(g['a'], float)) / max(l_, 1e-9) if g['kind'] == 'line' else None for g, l_ in zip(gs, ln)]
        okp = [(g['kind'] == 'line' and 1.5 <= l_ <= 14.0) or (g['kind'] == 'arc' and g['r'] <= 80.0) for g, l_ in zip(gs, ln)]

        def turn(i, j):
            return math.degrees(math.atan2(dr[i][0] * dr[j][1] - dr[i][1] * dr[j][0], float(dr[i] @ dr[j])))

        def one(idx):
            """The one circle through these pieces, or None."""
            arcs = [gs[t] for t in idx if gs[t]['kind'] == 'arc']
            if not arcs:
                if len(idx) < 3:
                    return None
                ts = [turn(a_, b_) for a_, b_ in zip(idx[:-1], idx[1:])]
                if not all(8.0 <= abs(t) <= 60.0 for t in ts) or not (all(t > 0 for t in ts) or all(t < 0 for t in ts)) or not 30.0 <= sum(abs(t) for t in ts) <= 200.0:
                    return None
            Pq = np.concatenate([xy[own == t_] for t_ in idx] + [np.asarray([gs[idx[0]]['a'], gs[idx[-1]]['b']], float)])
            if len(Pq) < 8:
                return None
            c, r, rms, mx = self.S.fit_circle(Pq)
            if not (3.0 <= r <= 80.0 and mx <= 0.9 and rms <= 0.4) or sum(ln[t] for t in idx) > 1.9 * math.pi * r:
                return None
            if any(abs(q['r'] - r) > 0.35 * r or np.hypot(*(np.asarray(q['c'], float) - c)) > 0.35 * r for q in arcs):
                return None                                  # (not the arc that was there)
            if any(gs[t]['kind'] == 'line' and ln[t] > 1.2 * r for t in idx):
                return None                                  # (a straight wall running into a round one stays straight)
            return np.asarray(c, float), float(r)
        i, out, used = 0, [], 0
        while i < n:
            best = None
            if okp[i]:
                j = i
                while j + 1 < n and okp[j + 1] and j - i < 8:
                    j += 1
                    f = one(list(range(i, j + 1)))
                    if f is not None:
                        best = (j,) + f
            if best:
                j, c, r = best
                g = {'kind': 'arc', 'c': c, 'r': r}
                g['a'], g['b'] = self.proj(g, gs[i]['a']), self.proj(g, gs[j]['b'])
                out.append((g, list(range(i, j + 1))))
                used += j - i
                i = j + 1
            else:
                out.append((gs[i], [i]))
                i += 1
        if not used or (closed and len(out) < 2):
            return gs, own
        self.n['bends'] = self.n.get('bends', 0) + used
        g2, own2 = [g for g, _ in out], own.copy()
        for k, (_, idx) in enumerate(out):
            for t_ in idx:
                own2[own == t_] = k
        e0, e1 = np.asarray(gs[0]['a'], float), np.asarray(gs[-1]['b'], float)
        for k in range(len(g2) if closed else len(g2) - 1):  # neighbours meet in one point
            nx = g2[(k + 1) % len(g2)]
            if nx['kind'] == 'arc' and g2[k]['kind'] != 'arc':
                g2[k]['b'] = nx['a']
            else:
                nx['a'] = g2[k]['b']
        if not closed:
            g2[0]['a'], g2[-1]['b'] = e0, e1
        return g2, own2

    def straight_runs(self, gs, own, xy, closed):
        """Several pieces in a row whose points all lie within 0.7 mm of one straight line (a wall the print or the
        scan left wavy) are one line."""
        if len(gs) < (5 if closed else 2):
            return gs, own
        n, T = len(gs), 0.7
        e0, e1 = np.asarray(gs[0]['a'], float).copy(), np.asarray(gs[-1]['b'], float).copy()
        pts_of = [xy[own == i] for i in range(n)]

        def sag(g):
            if g['kind'] != 'arc':
                return 0.0
            h, r = self.glen(g) / 2, g['r']
            return r - math.sqrt(max(0.0, r * r - h * h)) if r > h else r

        def fit(idx):
            Pq = np.concatenate([pts_of[i] for i in idx] + [np.asarray([gs[idx[0]]['a'], gs[idx[-1]]['b']], float)])
            c = Pq.mean(0)
            d = np.linalg.svd(Pq - c)[2][0]
            return c, d, float(np.abs((Pq - c) @ np.array([-d[1], d[0]])).max())
        i, out = 0, []
        while i < n:
            best = None
            if sag(gs[i]) <= 0.35:
                j = i
                while j + 1 < n and sag(gs[j + 1]) <= 0.35:
                    c, d, dev = fit(list(range(i, j + 2)))
                    if dev > T:
                        break
                    j += 1
                    best = (j, c, d)
            if best and best[0] > i:
                j, c, d = best
                idx = list(range(i, j + 1))
                tot = sum(self.glen(gs[t]) for t in idx)
                a0, b0 = np.asarray(gs[i]['a'], float), np.asarray(gs[j]['b'], float)
                if tot >= 10.0 and any(gs[t]['kind'] == 'line' for t in idx) and float(np.hypot(*(b0 - a0))) > 0.9 * tot:
                    out.append(({'kind': 'line', 'a': c + float((a0 - c) @ d) * d, 'b': c + float((b0 - c) @ d) * d}, idx))
                    self.n['straight'] += len(idx) - 1
                    i = j + 1
                    continue
            out.append((gs[i], [i]))
            i += 1
        if len(out) == n or (closed and len(out) < 3):
            return gs, own
        mp = {}
        for k, (g, idx) in enumerate(out):
            for t in idx:
                mp[t] = k
        g2 = [g for g, _ in out]
        if not closed:                                       # (an open run keeps its two ends: they lie on walls drawn before)
            g2[0]['a'], g2[-1]['b'] = e0, e1
        for k in range(len(g2) if closed else len(g2) - 1):  # neighbours meet in one point again
            nx = (k + 1) % len(g2)
            X = self.cross(g2[k], g2[nx], g2[k]['b']) if (g2[k]['kind'] == 'line' or g2[nx]['kind'] == 'line') else None
            if X is not None and float(np.hypot(*(X - np.asarray(g2[k]['b'], float)))) < 1.5:
                g2[k]['b'] = X
            g2[nx]['a'] = g2[k]['b']
        return g2, np.array([mp[t] for t in own], int)

    def dented(self, gs, own, xy, closed):
        """A long straight wall with shallow dips or bumps in it (where a body was taken out beside it, a dent, a
        print's bulge) is one straight wall: lines that lie on one line, with shallow arcs between them, all within
        1.3 mm of it, 40 mm or more, at least 60 % of it drawn straight already."""
        n, T = len(gs), 1.3
        if n < 4:
            return gs, own
        pts_of = [xy[own == i] for i in range(n)]

        def shallow(g):
            if g['kind'] != 'arc':
                return True
            h, r = self.glen(g) / 2, g['r']
            return r > h and r - math.sqrt(max(0.0, r * r - h * h)) <= T

        def check(idx):
            li = [t for t in idx if gs[t]['kind'] == 'line']
            Pl = np.concatenate([np.asarray([gs[t]['a'], gs[t]['b']], float) for t in li] + [pts_of[t] for t in li])
            c = Pl.mean(0)
            d = np.linalg.svd(Pl - c)[2][0]
            nrm = np.array([-d[1], d[0]])
            for t in li:
                e = np.asarray(gs[t]['b'], float) - np.asarray(gs[t]['a'], float)
                if self.glen(gs[t]) >= 3.0 and abs(float(e @ nrm)) > 0.052 * float(np.hypot(*e)) + 0.3:
                    return None
            Pa = np.concatenate([pts_of[t] for t in idx] + [np.asarray([gs[idx[0]]['a'], gs[idx[-1]]['b']], float)])
            return (c, d) if float(np.abs((Pa - c) @ nrm).max()) <= T else None
        i, out, did = 0, [], 0
        while i < n:
            best = None
            if gs[i]['kind'] == 'line' and self.glen(gs[i]) >= 8.0:
                j = i
                while j + 1 < n and shallow(gs[j + 1]):
                    j += 1
                    if gs[j]['kind'] != 'line':
                        continue
                    cd = check(list(range(i, j + 1)))
                    if cd is None:
                        break
                    best = (j, cd)
            if best:
                j, (c, d) = best
                idx = list(range(i, j + 1))
                tot = sum(self.glen(gs[t]) for t in idx)
                lin = sum(self.glen(gs[t]) for t in idx if gs[t]['kind'] == 'line')
                if tot >= 40.0 and lin >= 0.6 * tot and any(gs[t]['kind'] == 'arc' for t in idx):
                    a0, b0 = np.asarray(gs[i]['a'], float), np.asarray(gs[j]['b'], float)
                    out.append(({'kind': 'line', 'a': c + float((a0 - c) @ d) * d, 'b': c + float((b0 - c) @ d) * d}, idx))
                    did += 1
                    i = j + 1
                    continue
            out.append((gs[i], [i]))
            i += 1
        if not did or (closed and len(out) < 3):
            return gs, own
        self.n['dents'] = self.n.get('dents', 0) + did
        mp = {}
        for k, (g, idx) in enumerate(out):
            for t in idx:
                mp[t] = k
        g2 = [g for g, _ in out]
        e0, e1 = np.asarray(gs[0]['a'], float).copy(), np.asarray(gs[-1]['b'], float).copy()
        if not closed:
            g2[0]['a'], g2[-1]['b'] = e0, e1
        for k in range(len(g2) if closed else len(g2) - 1):
            nx = (k + 1) % len(g2)
            X = self.cross(g2[k], g2[nx], g2[k]['b']) if (g2[k]['kind'] == 'line' or g2[nx]['kind'] == 'line') else None
            if X is not None and float(np.hypot(*(X - np.asarray(g2[k]['b'], float)))) < 1.5:
                g2[k]['b'] = X
            g2[nx]['a'] = g2[k]['b']
        return g2, np.array([mp[t] for t in own], int)

    def sharp(self, gs, own, xy, closed):
        """A straight piece drawn slantwise across a corner (the fit cut the corner because its tip is a little round):
        when every point of it lies within 0.8 mm of the two straight walls beside it, run on to their crossing, the
        walls meet there and the slanted piece is gone."""
        n = len(gs)
        if n < 4:
            return gs, own
        seg = lambda P, a, b: np.hypot(*(P - (a + np.clip(((P - a) @ (b - a)) / max(float((b - a) @ (b - a)), 1e-12), 0.0, 1.0)[:, None] * (b - a))).T)
        dead, to = set(), {}
        for i in (range(n) if closed else range(1, n - 1)):
            p, q = (i - 1) % n, (i + 1) % n
            A, B, C = gs[p], gs[i], gs[q]
            if p in dead or q in dead or p == q or not (A['kind'] == B['kind'] == C['kind'] == 'line'):
                continue
            lb = self.glen(B)
            if lb > 10.0 or self.glen(A) < 3.0 or self.glen(C) < 3.0:
                continue
            da, dc = A['b'] - A['a'], C['b'] - C['a']
            ang = abs(math.degrees(math.atan2(da[0] * dc[1] - da[1] * dc[0], float(da @ dc))))
            if not 30.0 <= ang <= 150.0:
                continue
            mid = 0.5 * (np.asarray(B['a'], float) + np.asarray(B['b'], float))
            X = self.cross(A, C, mid)
            if X is None or float(np.hypot(*(X - mid))) > max(1.5, 0.75 * lb):
                continue
            if float((X - A['a']) @ da) <= 0 or float((C['b'] - X) @ dc) <= 0:
                continue
            P = xy[own == i]
            if len(P) and float(np.minimum(seg(P, np.asarray(A['b'], float), X), seg(P, X, np.asarray(C['a'], float))).max()) > 0.8:
                continue
            A['b'], C['a'] = X, X
            dead.add(i)
            to[i] = q
            self.n['sharp'] = self.n.get('sharp', 0) + 1
        if not dead:
            return gs, own
        keep = [t for t in range(n) if t not in dead]
        new = {t: k for k, t in enumerate(keep)}
        return [gs[t] for t in keep], np.array([new[to.get(t, t)] for t in own], int)

    def vertices(self, gs, own, xy, closed):
        """A corner between two straight walls that the fit put beside the cells' own corner (one wall then runs
        slantwise to it): each wall is fitted again to its points away from the corner, and the corner moves to where
        those two lines cross when the points round it lie within 0.6 mm of them."""
        n = len(gs)
        seg = lambda P, a, b: np.hypot(*(P - (a + np.clip(((P - a) @ (b - a)) / max(float((b - a) @ (b - a)), 1e-12), 0.0, 1.0)[:, None] * (b - a))).T)
        own = own.copy()
        for i in (range(n) if closed else range(n - 1)):
            j = (i + 1) % n
            A, B = gs[i], gs[j]
            if i == j or A['kind'] != 'line' or B['kind'] != 'line' or self.glen(A) < 3.0 or self.glen(B) < 3.0:
                continue
            V = np.asarray(A['b'], float)
            da, db = A['b'] - A['a'], B['b'] - B['a']
            ang = abs(math.degrees(math.atan2(da[0] * db[1] - da[1] * db[0], float(da @ db))))
            if not 30.0 <= ang <= 150.0:
                continue
            fit = []
            for k in (i, j):
                P = xy[own == k]
                P = P[np.hypot(*(P - V).T) > 2.5] if len(P) else P
                if len(P) < 6 or float(np.ptp(P, axis=0).max()) < 2.5:
                    break
                c = P.mean(0)
                fit.append((c, np.linalg.svd(P - c)[2][0]))
            if len(fit) < 2:
                continue
            (c1, d1), (c2, d2) = fit
            den = d1[0] * d2[1] - d1[1] * d2[0]
            if abs(den) < 0.3:
                continue
            X = c1 + (((c2[0] - c1[0]) * d2[1] - (c2[1] - c1[1]) * d2[0]) / den) * d1
            mv = float(np.hypot(*(X - V)))
            if not 0.5 < mv < 4.0:
                continue
            w = ((own == i) | (own == j)) & (np.hypot(*(xy - V).T) < mv + 2.5)
            a0, b0 = np.asarray(A['a'], float), np.asarray(B['b'], float)
            if float((X - a0) @ da) <= 0 or float((b0 - X) @ db) <= 0:
                continue
            dA, dB = seg(xy[w], a0, X), seg(xy[w], X, b0)
            if not w.any() or float(np.minimum(dA, dB).max()) > 0.6:
                continue
            A['b'], B['a'] = X, X
            own[np.nonzero(w)[0]] = np.where(dA <= dB, i, j)
            self.n['vertices'] = self.n.get('vertices', 0) + 1
        return own

    @staticmethod
    def polyline(Pq, tol=0.5):
        """An open run the fit gave up on, as the few straight lines that stay within tol of its points (one line from
        end to end cut every corner of the run)."""
        keep = [0, len(Pq) - 1]
        todo = [(0, len(Pq) - 1)]
        while todo:
            i, j = todo.pop()
            if j - i < 2:
                continue
            a, b = Pq[i], Pq[j]
            d = b - a
            L_ = max(float(np.hypot(*d)), 1e-9)
            P = Pq[i + 1:j]
            dist = np.abs((P[:, 0] - a[0]) * d[1] - (P[:, 1] - a[1]) * d[0]) / L_ if L_ > 1e-6 else np.hypot(*(P - a).T)
            k = int(np.argmax(dist))
            if dist[k] > tol:
                keep.append(i + 1 + k)
                todo += [(i, i + 1 + k), (i + 1 + k, j)]
        keep = sorted(set(keep))
        gs = [{'kind': 'line', 'a': np.array(Pq[i], float), 'b': np.array(Pq[j], float)} for i, j in zip(keep[:-1], keep[1:])]
        own = np.zeros(len(Pq), int)
        for t, (i, j) in enumerate(zip(keep[:-1], keep[1:])):
            own[i:j + 1] = t
        return gs, own

    def corners(self, gs, own, closed):
        """One to three short pieces between two long ones are a rounded or cut corner, or a jog of the cells: the long
        pieces run on and meet. (Fillets are added last in CAD; they are listed as left out.)"""
        if not closed or len(gs) < 4:
            return gs, own
        SHORT, RUN = 2.6, 5.0
        small = lambda g: (g['kind'] == 'line' and self.glen(g) < SHORT) or (g['kind'] == 'arc' and g['r'] < 2.2 and self.glen(g) < 4.0)
        n = len(gs)
        alive, owner = [True] * n, list(range(n))
        start = next((j for j in range(n) if not small(gs[j])), None)
        if start is None:
            return gs, own
        order = [(start + j) % n for j in range(n)]
        j = 0
        while j < n:
            if not small(gs[order[j]]):
                j += 1
                continue
            k = j
            while k < n and small(gs[order[k]]):
                k += 1
            run = [order[t] for t in range(j, k)]
            p, q = order[j - 1], order[k % n]
            j = k
            if p == q or not alive[p] or not alive[q]:
                continue
            tot = sum(self.glen(gs[t]) for t in run)
            if tot > RUN or len(run) > 3 or self.glen(gs[p]) < 3.0 or self.glen(gs[q]) < 3.0:
                continue
            a, b = np.asarray(gs[run[0]]['a'], float), np.asarray(gs[run[-1]]['b'], float)
            mid = (a + b) / 2
            X = self.cross(gs[p], gs[q], mid)
            if X is None or float(np.hypot(*(X - mid))) > max(1.6, 0.9 * tot):
                continue
            # the long pieces must still run the same way after the move
            if float((X - np.asarray(gs[p]['a'], float)) @ (np.asarray(gs[p]['b'], float) - np.asarray(gs[p]['a'], float))) <= 0:
                continue
            if float((np.asarray(gs[q]['b'], float) - X) @ (np.asarray(gs[q]['b'], float) - np.asarray(gs[q]['a'], float))) <= 0:
                continue
            gs[p]['b'] = X
            gs[q]['a'] = X
            for ti, t in enumerate(run):
                alive[t] = False
                owner[t] = p if ti < (len(run) + 1) // 2 else q
            self.n['corners'] += len(run)
        keep = [t for t in range(n) if alive[t]]
        if len(keep) < 3 or len(keep) == n:
            return gs, own
        new = {t: i for i, t in enumerate(keep)}
        return [gs[t] for t in keep], np.array([new[owner[t]] for t in own], int)

    def fitted(self, xy, closed):
        """[pieces], [each point's piece]: oak_levels' own fit of the points, each piece as the geometry that is drawn."""
        pr = self.L.fit_chain(xy, closed, self.res, None)
        n = len(xy)
        if pr and len(pr) == 1 and pr[0]['kind'] == 'circle':
            gs = [{'kind': 'circle', 'c': np.asarray(pr[0]['c'], float), 'r': float(pr[0]['r'])}]
            if self.snapping:
                self.snap(gs, True)
            return gs, np.zeros(n, int)
        if not pr or (closed and len(pr) < 2):
            return None, None
        if not closed and not _off('castends'):              # the fit's last piece ends where its own line ends: a short leg
            pr = list(pr)                                    # round a corner after it is a piece of its own (drawn on to the
            v1 = np.asarray(pr[-1].get('v1', xy[-1]), float) # run's end, the last wall stood slantwise)
            if pr[-1]['kind'] == 'line' and float(np.hypot(*(v1 - xy[-1]))) > 0.75:
                pr.append({'kind': 'line', 'v0': v1, 'v1': xy[-1]})
            v0 = np.asarray(pr[0]['v0'], float)
            if pr[0]['kind'] == 'line' and float(np.hypot(*(v0 - xy[0]))) > 0.75:
                pr.insert(0, {'kind': 'line', 'v0': xy[0], 'v1': v0})
        at = [int(np.argmin(((xy - np.asarray(q['v0'], float)) ** 2).sum(1))) for q in pr]
        if not closed:
            at[0] = 0
        gs, own = [], np.zeros(n, int)
        for i, q in enumerate(pr):
            last = (i == len(pr) - 1)
            a = xy[0] if (not closed and i == 0) else np.asarray(q['v0'], float)
            b = (xy[-1] if not closed else np.asarray(pr[0]['v0'], float)) if last else np.asarray(pr[i + 1]['v0'], float)
            if q['kind'] == 'arc':
                c, r = np.asarray(q['c'], float), float(q['r'])
                g = {'kind': 'arc', 'c': c, 'r': r}
                g['a'], g['b'] = self.proj(g, a), self.proj(g, b)
            else:
                g = {'kind': 'line', 'a': a, 'b': b}
            gs.append(g)
            s0, s1 = at[i], (at[(i + 1) % len(pr)] if (closed or not last) else n)
            own[np.arange(s0, s1) if s1 > s0 else np.r_[np.arange(s0, n), np.arange(0, s1)]] = i
        for i in range(len(gs)):                             # neighbours meet in one point
            if closed or i + 1 < len(gs):
                gs[(i + 1) % len(gs)]['a'] = gs[i]['b']
        if not _off('caststr'):
            gs, own = self.straight_runs(gs, own, xy, closed)
        if not _off('castbend'):
            gs, own = self.bends(gs, own, xy, closed)
        if not _off('castdent'):
            gs, own = self.dented(gs, own, xy, closed)
        if not _off('castcorn'):
            gs, own = self.corners(gs, own, closed)
        if not _off('castsharp'):
            gs, own = self.sharp(gs, own, xy, closed)
        if not _off('castvert'):
            own = self.vertices(gs, own, xy, closed)
        if self.snapping:
            self.snap(gs, closed)
        return gs, own

    # ---- walls onto the scan ----------------------------------------------------------------------------------------------------
    def wall_points(self):
        """The scan's points on upright faces, in 1 mm boxes (a map cell knows a wall only to within a cell: any cell
        the wall touches is high, so outlines drawn from cells stand up to a cell outside the wall)."""
        if getattr(self, '_wp', None) is None:
            P, N = self.S.sample(self.m['T'], self.m['N'], self.m['A'], 300000, seed=5)
            w = np.abs(N[:, 2]) < 0.35
            P, N = P[w], N[w]
            nx = N[:, :2] / np.maximum(np.hypot(N[:, 0], N[:, 1]), 1e-9)[:, None]
            ij = np.floor(P[:, :2]).astype(np.int64)
            key = ij[:, 0] * 100003 + ij[:, 1]
            o = np.argsort(key, kind='stable')
            ks, st = np.unique(key[o], return_index=True)
            self._wp = (P[o], nx[o], {int(k): (int(a_), int(b_)) for k, a_, b_ in zip(ks, st, list(st[1:]) + [len(o)])})
        return self._wp

    def near_wall(self, pts):
        """Wall points in the boxes round these places."""
        P, nx, idx = self.wall_points()
        seen, out = set(), []
        for x, y in pts:
            i0, j0 = int(math.floor(x)), int(math.floor(y))
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    k = (i0 + di) * 100003 + (j0 + dj)
                    if k in idx and k not in seen:
                        seen.add(k)
                        out.append(np.arange(*idx[k]))
        ii = np.concatenate(out) if out else np.zeros(0, int)
        return P[ii], nx[ii]

    def snap(self, gs, closed):
        """Each long piece of an outline moves square to itself onto the scan's own wall points beside it (the middle
        of a leaning wall), a long straight piece also turns onto them, and exactly along the frame's own axes when
        it lies within a degree of one. Neighbours then meet where the moved pieces cross."""
        zr = getattr(self, 'zr', None)
        if zr is False:
            return
        if not hasattr(self, 'reg'):
            self.reg = {'line': [], 'round': []}
        moved = [False] * len(gs)
        old = [(np.array(g['a'], float), np.array(g['b'], float)) if g['kind'] != 'circle' else None for g in gs]
        for i, g in enumerate(gs):
            if g['kind'] == 'circle':
                th = np.linspace(0, 2 * math.pi, max(8, int(2 * math.pi * g['r'])), endpoint=False)
                Q, nq = self.near_wall(np.c_[g['c'][0] + g['r'] * np.cos(th), g['c'][1] + g['r'] * np.sin(th)])
                if len(Q) < 15:
                    continue
                v = Q[:, :2] - g['c']
                rr = np.hypot(v[:, 0], v[:, 1])
                ok = (np.abs(rr - g['r']) < 1.0) & (np.abs((v / np.maximum(rr, 1e-9)[:, None] * nq).sum(1)) > 0.8)
                if zr is not None:
                    ok &= (Q[:, 2] > zr[0]) & (Q[:, 2] < zr[1])
                if ok.sum() >= 15 and abs(float(np.median(rr[ok])) - g['r']) < 0.6:
                    g['r'] = float(np.median(rr[ok]))
                    self.same_round(g)
                continue
            a, b = old[i]
            ln = float(np.hypot(*(b - a)))
            if ln < 3.0:
                continue
            if g['kind'] == 'line':
                d = (b - a) / ln
                nrm = np.array([-d[1], d[0]])
                Q, nq = self.near_wall([a + d * t for t in np.arange(0.0, ln + 0.5, 1.0)])
                if len(Q) < 15:
                    continue
                t = (Q[:, :2] - a) @ d
                off = (Q[:, :2] - a) @ nrm
                ok = (t > 0.5) & (t < ln - 0.5) & (np.abs(off) < 1.3) & (np.abs(nq @ nrm) > 0.8)
                if zr is not None:
                    ok &= (Q[:, 2] > zr[0]) & (Q[:, 2] < zr[1])
                if ok.sum() < 15:
                    continue
                d2 = d
                if ln >= 10.0 and ok.sum() >= 60:            # its direction from the points too
                    co = np.polyfit(t[ok], off[ok], 1)
                    if abs(co[0]) < 0.026:
                        d2 = d + co[0] * nrm
                        d2 /= np.hypot(*d2)
                for ax in (np.array([1.0, 0.0]), np.array([0.0, 1.0])):
                    if ln >= 6.0 and abs(float(d2 @ ax)) > 0.99985:
                        d2 = ax * (1.0 if d2 @ ax > 0 else -1.0)
                n2 = np.array([-d2[1], d2[0]])
                mid = a + d * (ln / 2)
                o2 = (Q[ok, :2] - mid) @ n2
                dl = float(np.median(o2))
                if abs(dl) > 1.0:
                    continue
                c0 = mid + dl * n2
                for q_, e_ in self.reg['line']:              # a wall drawn before, at another level or from the other side:
                    if abs(d2[0] * e_[1] - d2[1] * e_[0]) < 0.012 and abs(float((c0 - q_) @ np.array([-e_[1], e_[0]]))) < 0.35:
                        d2 = e_ * (1.0 if d2 @ e_ > 0 else -1.0)   # the very same line
                        c0 = q_ + e_ * float((c0 - q_) @ e_)
                        break
                else:
                    self.reg['line'].append((c0.copy(), d2.copy()))
                g['a'], g['b'] = c0 - d2 * (ln / 2), c0 + d2 * (ln / 2)
                moved[i] = True
            else:
                c, r = g['c'], g['r']
                Q, nq = self.near_wall([a, b, 0.5 * (a + b)] + [c + r * np.array([math.cos(t_), math.sin(t_)]) for t_ in np.linspace(0, 2 * math.pi, max(8, int(2 * math.pi * r)), endpoint=False)])
                if len(Q) < 15:
                    continue
                v = Q[:, :2] - c
                rr = np.hypot(v[:, 0], v[:, 1])
                chord = (b - a) / ln
                tt_ = (Q[:, :2] - a) @ chord               # (between the piece's two ends, seen along its chord)
                ok = (np.abs(rr - r) < 1.0) & (tt_ > 0.3) & (tt_ < ln - 0.3) & (np.abs((v / np.maximum(rr, 1e-9)[:, None] * nq).sum(1)) > 0.8)
                ok &= (np.hypot(*(Q[:, :2] - 0.5 * (a + b)).T) < 0.75 * ln + 1.0)
                if zr is not None:
                    ok &= (Q[:, 2] > zr[0]) & (Q[:, 2] < zr[1])
                if ok.sum() < 15 or abs(float(np.median(rr[ok])) - r) > 0.6:
                    continue
                g['r'] = float(np.median(rr[ok]))
                self.same_round(g)
                moved[i] = True
        n = len(gs)
        for i in range(n):                                   # neighbours meet where the moved pieces cross
            j = (i + 1) % n
            if (not closed and i == n - 1) or not (moved[i] or moved[j]) or gs[i]['kind'] == 'circle':
                continue
            J0 = old[i][1]
            J = self.cross2(gs[i], gs[j], J0)
            if J is None or np.hypot(*(J - J0)) > 1.5:
                J = self.proj(gs[j] if gs[j]['kind'] == 'arc' else gs[i], J0)
            gs[i]['b'] = J
            gs[j]['a'] = J

    def same_round(self, g):
        """A round wall drawn before (another level, the other side) is the very same circle."""
        for c_, r_ in self.reg['round']:
            if np.hypot(*(g['c'] - c_)) < 0.35 and abs(g['r'] - r_) < 0.35:
                g['c'], g['r'] = c_.copy(), r_
                return
        self.reg['round'].append((np.array(g['c'], float), float(g['r'])))

    @staticmethod
    def cross2(g1, g2, near):
        """Where two pieces (lines as endless lines, arcs as whole circles) cross, nearest to a point; None when they do not."""
        def line(g):
            d = g['b'] - g['a']
            return g['a'], d / max(1e-12, float(np.hypot(*d)))
        if g1['kind'] == 'line' and g2['kind'] == 'line':
            (p, d), (q, e) = line(g1), line(g2)
            den = d[0] * e[1] - d[1] * e[0]
            if abs(den) < 0.09:                              # (nearly one line: no crossing worth the name)
                return None
            t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
            return p + t * d
        if g1['kind'] != 'line' and g2['kind'] != 'line':
            c1, r1, c2, r2 = g1['c'], g1['r'], g2['c'], g2['r']
            dd = float(np.hypot(*(c2 - c1)))
            if dd < 1e-6 or dd > r1 + r2 or dd < abs(r1 - r2):
                return None
            x = (dd * dd + r1 * r1 - r2 * r2) / (2 * dd)
            h = math.sqrt(max(0.0, r1 * r1 - x * x))
            u = (c2 - c1) / dd
            cands = [c1 + x * u + s_ * h * np.array([-u[1], u[0]]) for s_ in (1.0, -1.0)]
        else:
            gl, ga = (g1, g2) if g1['kind'] == 'line' else (g2, g1)
            p, d = line(gl)
            f = p - ga['c']
            bq, cq_ = float(f @ d), float(f @ f) - ga['r'] ** 2
            disc = bq * bq - cq_
            if disc < 0:
                return None
            cands = [p + (-bq + s_ * math.sqrt(disc)) * d for s_ in (1.0, -1.0)]
        return min(cands, key=lambda c_: float(np.hypot(*(c_ - np.asarray(near, float)))))

    def edge_of(self, g, a, b, mid=None, own=False):
        cq = self.cq
        if g['kind'] == 'circle':
            return cq.Edge.makeCircle(g['r'], self.V(g['c']), cq.Vector(0, 0, 1))
        if g['kind'] == 'line' or mid is None:
            return cq.Edge.makeLine(self.V(a), self.V(b))
        m_ = self.proj(g, mid)
        if np.hypot(*(np.asarray(b) - np.asarray(a))) < 0.3 or min(np.hypot(*(m_ - a)), np.hypot(*(m_ - b))) < 0.05:
            return cq.Edge.makeLine(self.V(a), self.V(b))
        try:
            e = cq.Edge.makeThreePointArc(self.V(a), self.V(m_), self.V(b))
        except Exception:
            return cq.Edge.makeLine(self.V(a), self.V(b))
        if own and not _off('casttrue'):                     # the piece is the circle that was drawn (its ends were moved to
            p1, p2, p3 = np.asarray(a, float), np.asarray(m_, float), np.asarray(b, float)   # meet the neighbours): an outline
            d_ = 2 * (p1[0] * (p2[1] - p3[1]) + p2[0] * (p3[1] - p1[1]) + p3[0] * (p1[1] - p2[1]))   # that shares it later
            if abs(d_) > 1e-9:                               # draws this very circle, not one a hair beside it
                q1, q2, q3 = p1 @ p1, p2 @ p2, p3 @ p3
                c_ = np.array([(q1 * (p2[1] - p3[1]) + q2 * (p3[1] - p1[1]) + q3 * (p1[1] - p2[1])) / d_,
                               (q1 * (p3[0] - p2[0]) + q2 * (p1[0] - p3[0]) + q3 * (p2[0] - p1[0])) / d_])
                r_ = float(np.hypot(*(p1 - c_)))
                if abs(r_ - g['r']) < 0.3 and float(np.hypot(*(c_ - g['c']))) < 0.3:
                    g['c'], g['r'] = c_, r_
        return e

    def wire(self, loop):
        """The closed outline through these grid corners as one wire. Where it runs along an outline drawn before (a
        higher level's wall), it takes that outline's very line, arc or circle, so the wall is one face. A wire that
        is not sound is drawn along the cells instead."""
        cq, S = self.cq, self.S
        xy = np.asarray(loop, float)
        n = len(xy)
        ks = [self.key(p) for p in xy]
        sh = [self.shared.get(k) for k in ks]
        if not _off('castown'):                              # a point counts as lying on a wall drawn before only when it
            by = {}                                          # does lie on it (a corner's points can be booked on the wall
            for t, g in enumerate(sh):                       # that ends there)
                if g is not None:
                    by.setdefault(id(g), (g, []))[1].append(t)
            for g, tl in by.values():
                P = xy[tl]
                if g['kind'] == 'line':
                    d = g['b'] - g['a']
                    dist = np.abs((P[:, 0] - g['a'][0]) * d[1] - (P[:, 1] - g['a'][1]) * d[0]) / max(float(np.hypot(*d)), 1e-9)
                else:
                    dist = np.abs(np.hypot(*(P - g['c']).T) - g['r'])
                for t in np.asarray(tl)[dist > 0.75]:
                    sh[t] = None
        flag = np.array([g is not None for g in sh])
        if flag.any() and not flag.all():                    # short shared runs (under 6 points) are no shared wall
            st = int(np.nonzero(~flag)[0][0])
            f2 = np.roll(flag, -st)
            i = 0
            while i < n:
                if f2[i]:
                    j = i
                    while j < n and f2[j]:
                        j += 1
                    if j - i < 6:
                        f2[i:j] = False
                    i = j
                else:
                    i += 1
            flag = np.roll(f2, st)

        def poly():
            kk = S.simplify_closed(xy, 0.3)
            return cq.Wire.makePolygon([self.V(p) for p in xy[kk]] + [self.V(xy[kk][0])])

        def sound(w):
            try:
                from OCP.ShapeAnalysis import ShapeAnalysis_Wire
                f = cq.Face.makeFromWires(w)
                pa = abs(S.area2(xy)) / 2
                ok = f.isValid() and abs(f.Area() - pa) < 0.05 * pa + 1.0 and not ShapeAnalysis_Wire(w.wrapped, f.wrapped, 1e-6).CheckSelfIntersection()
                if not ok and os.environ.get('OAK_DBG'):
                    self.log(f'   wire not sound: face valid {f.isValid()}, area {f.Area():.1f} against {pa:.1f}, crosses itself {bool(ShapeAnalysis_Wire(w.wrapped, f.wrapped, 1e-6).CheckSelfIntersection())}, {len(w.Edges())} edges')
                    if os.environ.get('OAK_DBGW') and n > int(os.environ.get('OAK_DBGWN', 1500)):
                        import pickle
                        pickle.dump({'xy': xy, 'flag': flag, 'edges': [[(e.startPoint().x, e.startPoint().y), (e.endPoint().x, e.endPoint().y), e.geomType(), (e.positionAt(0.5).x, e.positionAt(0.5).y)] for e in w.Edges()]}, open(os.environ['OAK_DBGW'] + f'{n}.pkl', 'wb'))
                return ok
            except Exception:
                return False
        for plain in ((False, True) if not _off('castplain') else (False,)):   # second try: the free runs as a few straight lines
            if plain and not flag.any():
                break
            nerr = len(self.err) - (1 if plain else 0)
            geo = [None] * n                                     # what is drawn through each point, for the outlines below
            try:
                if flag.all() and all(g is sh[0] for g in sh) and sh[0]['kind'] == 'circle':
                    self.n['whole'] += 1
                    return cq.Wire.assembleEdges([self.edge_of(sh[0], None, None)])
                ed = []
                if not flag.any():
                    gs, own = self.fitted(xy, True)
                    if gs is None:
                        raise ValueError('no fit')
                    for i, g in enumerate(gs):
                        idx = np.nonzero(own == i)[0]
                        if g['kind'] != 'circle' and np.hypot(*(g['b'] - g['a'])) < 1e-4:
                            continue
                        ed.append(self.edge_of(g, g.get('a'), g.get('b'), xy[idx[len(idx) // 2]] if len(idx) else None, own=True))
                    for i in range(n):
                        geo[i] = gs[own[i]]
                else:
                    st = 0 if flag.all() else int(np.nonzero(~flag & np.roll(flag, 1))[0][0])
                    order = [(st + i) % n for i in range(n)]
                    runs, i = [], 0                              # (shared?, [indices]) round the loop, starting at a free point
                    while i < n:
                        j = i
                        while j < n and flag[order[j]] == flag[order[i]] and (not flag[order[i]] or sh[order[j]] is sh[order[i]]):
                            j += 1
                        runs.append((bool(flag[order[i]]), [order[t] for t in range(i, j)]))
                        i = j
                    pts = []                                     # each run's two end points as drawn
                    for shd, idx in runs:
                        pts.append([self.proj(sh[idx[0]], xy[idx[0]]), self.proj(sh[idx[0]], xy[idx[-1]])] if shd else [None, None])
                    nr = len(runs)
                    for r_ in range(nr):                         # two shared runs on neighbouring pieces meet in the pieces' own corner
                        a_, b_ = runs[r_], runs[(r_ + 1) % nr]
                        if a_[0] and b_[0] and nr > 1:
                            g1, g2 = sh[a_[1][0]], sh[b_[1][0]]
                            for p in ([g1.get('a'), g1.get('b')] if g1['kind'] != 'circle' else []):
                                for q in ([g2.get('a'), g2.get('b')] if g2['kind'] != 'circle' else []):
                                    if p is not None and q is not None and np.hypot(*(p - q)) < 1e-6 and np.hypot(*(p - pts[r_][1])) < 1.5:
                                        pts[r_][1] = p
                                        pts[(r_ + 1) % nr][0] = p
                    gone = set()
                    if nr > 2 and not _off('castjoin'):          # two walls drawn before with a cell or two between them (or a
                        for r_ in range(nr):                     # hair's gap) meet where they cross: no sliver face between them
                            if runs[r_][0]:
                                r0, r1 = r_, (r_ + 1) % nr
                                if not runs[r1][0]:
                                    continue
                                mid = []
                            else:
                                r0, r1 = (r_ - 1) % nr, (r_ + 1) % nr
                                mid = [xy[t] for t in runs[r_][1]]
                            g1, g2 = sh[runs[r0][1][0]], sh[runs[r1][1][0]]
                            a, b = pts[r0][1], pts[r1][0]
                            if g1 is g2 or r0 == r1 or a is None or b is None:
                                continue
                            path = np.vstack([a[None]] + ([np.asarray(mid)] if mid else []) + [b[None]])
                            ln = float(np.hypot(*np.diff(path, axis=0).T).sum())
                            if not 1e-4 < ln < 1.0:
                                continue
                            X = self.cross2(g1 if g1['kind'] != 'circle' else dict(g1, kind='arc'), g2 if g2['kind'] != 'circle' else dict(g2, kind='arc'), (a + b) / 2)
                            if X is None or max(float(np.hypot(*(X - a))), float(np.hypot(*(X - b)))) > 1.2:
                                continue
                            if min(float(np.hypot(*(X - pts[r0][0]))), float(np.hypot(*(X - pts[r1][1])))) < 0.5:
                                continue                         # (it would eat one of the walls)
                            pts[r0][1] = pts[r1][0] = X
                            self.n['joined'] += 1
                            if mid:
                                gone.add(r_)
                    fits = {}
                    for r_, (shd, idx) in enumerate(runs):       # the free runs first: their end pieces, moved onto the scan's
                        if shd or r_ in gone:                    # wall points, meet the walls drawn before where they cross them
                            continue
                        a, b = pts[(r_ - 1) % nr][1], pts[(r_ + 1) % nr][0]
                        Pq = np.vstack([a[None], xy[idx], b[None]])
                        gs, own = (None, None) if plain else self.fitted(Pq, False)
                        if gs is None:
                            gs, own = self.polyline(Pq)
                        if self.snapping and nr > 2:
                            a2 = self.cross2(sh[runs[(r_ - 1) % nr][1][0]], gs[0], a)
                            if a2 is not None and np.hypot(*(a2 - a)) < 1.5:
                                a = pts[(r_ - 1) % nr][1] = a2
                            b2 = self.cross2(sh[runs[(r_ + 1) % nr][1][0]], gs[-1], b)
                            if b2 is not None and np.hypot(*(b2 - b)) < 1.5:
                                b = pts[(r_ + 1) % nr][0] = b2
                        gs[0]['a'], gs[-1]['b'] = a, b
                        fits[r_] = (gs, own, Pq)
                    for r_, (shd, idx) in enumerate(runs):
                        if shd:
                            g = sh[idx[0]]
                            a, b = pts[r_]
                            for t in idx:
                                geo[t] = g
                            if np.hypot(*(b - a)) > 1e-4:
                                ed.append(self.edge_of(g if g['kind'] != 'circle' else dict(g, kind='arc'), a, b, xy[idx[len(idx) // 2]]))
                            nxt = pts[(r_ + 1) % nr][0]
                            if nxt is not None and np.hypot(*(nxt - b)) > 1e-4:
                                ed.append(cq.Edge.makeLine(self.V(b), self.V(nxt)))
                        elif r_ not in gone:
                            gs, own, Pq = fits[r_]
                            for i, g in enumerate(gs):
                                ii = np.nonzero(own == i)[0]
                                if np.hypot(*(g['b'] - g['a'])) < 1e-4:
                                    continue
                                ed.append(self.edge_of(g, g['a'], g['b'], Pq[ii[len(ii) // 2]] if len(ii) else None, own=True))
                            for t_, t in enumerate(idx):
                                geo[t] = gs[own[t_ + 1]]
                    self.n['shared'] += sum(len(idx) for shd, idx in runs if shd)
                w = cq.Wire.assembleEdges(ed)
                if not sound(w):
                    self.err.append('wire not sound')
                else:
                    if plain:
                        del self.err[nerr:]
                        self.n['plain'] = self.n.get('plain', 0) + 1
                    for k, g in zip(ks, geo):
                        if g is not None:
                            self.shared.setdefault(k, g)
                    if os.environ.get('OAK_DBGS'):                # (every outline's cells and its drawn pieces, for a picture)
                        import pickle
                        self.dbgs = getattr(self, 'dbgs', []) + [(xy, [[(e.positionAt(t).x, e.positionAt(t).y) for t in np.linspace(0, 1, 9)] for e in ed], [e.geomType() for e in ed])]
                        pickle.dump(self.dbgs, open(os.environ['OAK_DBGS'], 'wb'))
                    return w
            except Exception as e:
                self.err.append(str(e)[:60])
        self.n['cells'] += 1
        if os.environ.get('OAK_DBG'):
            self.log(f"   cells outline: {n} points round ({xy[:, 0].mean() - self.lo[0]:.0f}, {xy[:, 1].mean() - self.lo[1]:.0f}), box {np.ptp(xy[:, 0]):.0f} x {np.ptp(xy[:, 1]):.0f}, shared {int(flag.sum())}, {self.err[-1] if self.err else ''}")
        return poly()

    def reach(self, body, g):
        """A rib that stops in the open, at full height, short of a boss or a wall (its last stretch drowned in the wide
        body beside it) runs on along its own line until it is inside the part, 10 mm at most."""
        c, d = np.asarray(g['c'], float), np.asarray(g['d'], float)
        top, flo = [list(q) for q in g['top']], [list(q) for q in g['floor']]
        ext = list(g['ext'])
        for k, e in ((0, -1.0), (-1, 1.0)):
            zt, zf, s0 = top[k][1], flo[k][1], top[k][0]
            if abs(zt - zf) < 1.0:                           # (it runs out into the floor here: a free end)
                continue
            zm = zf + 0.6 * (zt - zf)
            inside = lambda t: body.isInside(self.cq.Vector(*(c + (s0 + e * t) * d), zm), 1e-4)
            if inside(0.0) or inside(1.0):                   # (already in, or the 1.5 mm it always runs on will do)
                continue
            for t in np.arange(1.5, 10.01, 0.5):
                if inside(float(t)):
                    for pl in (top, flo):
                        pl[k][0] = s0 + e * (t + 0.5)
                    ext[0 if k == 0 else 1] = False
                    self.n['reach'] = self.n.get('reach', 0) + 1
                    break
        if os.environ.get('OAK_DBG'):
            self.log(f"   rib at ({c[0] - self.lo[0]:.0f}, {c[1] - self.lo[1]:.0f}) along ({d[0]:.2f}, {d[1]:.2f}): top {[[round(float(v), 1) for v in q] for q in g['top']]} -> {[[round(float(v), 1) for v in q] for q in top]}, floor {[[round(float(v), 1) for v in q] for q in g['floor']]}, ext {g['ext']}")
        return dict(g, top=top, floor=flo, ext=ext)

    # ---- sloping flat faces between two levels --------------------------------------------------------------------------------
    def ramps(self, h, lab, zs):
        """[(k, cells, (a, b, c))]: a sloping flat face h = a x + b y + c that leads from level k-1 up to level k, as
        the whole band of its plane between the two levels up to what stands higher."""
        S, res, lo, sil = self.S, self.res, self.lo, self.sil
        gy, gx = np.gradient(np.where(sil, h, np.nan), res)
        g = np.hypot(gx, gy)
        out = []
        ys, xs = np.mgrid[0:h.shape[0], 0:h.shape[1]]
        X, Y = lo[0] + (xs + 0.5) * res, lo[1] + (ys + 0.5) * res
        for k in range(1, len(zs)):
            if zs[k] - zs[k - 1] < 1.5:
                continue
            cand = sil & (h > zs[k - 1] + 0.4) & (h < zs[k] - 0.4) & (g < 1.2)
            cand = S.dilate(S.erode(cand, 2, S.RING), 2, S.RING)
            cc, n = self.comps(cand)
            for j in range(n):
                comp = cc == j
                if self.mm2(comp) < 100.0:
                    continue
                use, co, fit = S.erode(comp, 1, S.RING), None, None
                for _ in range(4):
                    if use.sum() < 150:
                        co = None
                        break
                    co = np.linalg.lstsq(np.c_[X[use], Y[use], np.ones(use.sum())], h[use], rcond=None)[0]
                    fit = co[0] * X + co[1] * Y + co[2]
                    use = comp & (np.abs(fit - h) < 0.25)
                if co is None or use.sum() < 0.6 * comp.sum() or self.mm2(use) < 100.0:
                    continue
                span = float(fit[use].max() - fit[use].min())
                if math.hypot(co[0], co[1]) < 0.05 or span < 0.5 * (zs[k] - zs[k - 1]):
                    continue                                 # (a level face a little off its level is no ramp)
                zone = sil & (h < fit + 0.6) & (h > fit - 0.8) & (fit > zs[k - 1] - 0.2) & (fit < zs[k] + 0.2)
                zone = S.dilate(S.erode(zone | use, 1, S.RING), 1, S.RING)
                c2, n2 = self.comps(zone)
                big = np.bincount(c2[use & (c2 >= 0)], minlength=n2).argmax()
                band = c2 == big
                if not _off('castfoot'):                     # the narrow strip between the band and what stands beside it
                    n4 = max(2, int(round(1.2 / res)))       # (a wall's rounded foot: the scan leaves the plane there) is
                    other = sil & ((lab == k) | (lab == k - 1)) & ~band & (fit > zs[k - 1] - 0.2) & (fit < zs[k] + 0.2)
                    strip = other & ~S.dilate(S.erode(other, n4, S.RING), n4, S.RING) & S.dilate(band, 2 * n4, S.RING)
                    sc, sn = self.comps(strip)               # the band too, up to the wall
                    tb = S.dilate(band, 1, S.RING)
                    for j_ in range(sn):
                        if (tb & (sc == j_)).any():
                            band = band | (sc == j_)
                out.append((k, band, (float(co[0]), float(co[1]), float(co[2]))))
        return out

    def ramp_cutter(self, cells, co, up):
        """The wedge of air over a ramp: the column over its band, on the air side of its plane."""
        cq, S = self.cq, self.S
        out = []
        sg = 1.0 if up else -1.0                             # real z of the plane = sg * (a x + b y + c)
        for o, _ in S.polys_of(cells, self.lo, self.res, min_area=1.0):
            Pq = np.asarray(o, float)
            Pq = Pq[S.simplify_closed(Pq, 0.3)]
            col = cq.Solid.extrudeLinear(cq.Face.makeFromWires(cq.Wire.makePolygon([self.V(p) for p in Pq] + [self.V(Pq[0])])),
                                         cq.Vector(0, 0, self.ZHI - self.ZLO + 20)).translate(cq.Vector(0, 0, self.ZLO - 10))
            p0 = np.array([Pq[0][0], Pq[0][1], sg * (co[0] * Pq[0][0] + co[1] * Pq[0][1] + co[2])])
            nreal = np.array([-sg * co[0], -sg * co[1], 1.0])
            nreal /= np.linalg.norm(nreal)
            air = nreal if up else -nreal
            xd = np.cross(air, [0.0, 1.0, 0.0])
            xd /= np.linalg.norm(xd)
            slab = self.tape.new(c_slab(p0, xd, air), ('slab', tuple(float(x) for x in p0), tuple(float(x) for x in xd), tuple(float(x) for x in air)))
            out.append(col.intersect(slab))
        return out

    # ---- one stack -------------------------------------------------------------------------------------------------------------
    def stack(self, A, lv, lab, up, RP=None):
        """up: material from far below up to each level (the part seen from above); else from each level up to far above."""
        cq, S, res, lo, sil = self.cq, self.S, self.res, self.lo, self.sil
        zs = lv if up else sorted(-z for z in lv)
        h = A if up else -A
        if RP is None:                                       # (the wedge reaches two cells past the band, into what stands beside it)
            RP = [] if _off('castramp') else [(k_, c_, co_, S.dilate(c_, 2, S.RING)) for k_, c_, co_ in self.ramps(h, lab, zs)]
        for k_, cells, _, _ in RP:                           # the upper level runs on over the ramp; the plane then cuts it down
            lab[cells & (lab < k_)] = k_
        if RP:
            self.log(f"{'top' if up else 'underside'}: {len(RP)} sloping flat face{'s' if len(RP) > 1 else ''} between two levels ({', '.join(f'{self.mm2(c_):.0f} mm2' for _, c_, _, _ in RP)})")
        # the outer outline and the through holes are drawn once, at the end: here the levels run on past them
        labx = lab.copy()
        for _ in range(4 * max(labx.shape)):                 # (to the map's border: every level's outline out there is the same few straight lines)
            if not (labx < 0).any():
                break
            best = np.full(labx.shape, -1)
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                best = np.maximum(best, _shift(labx, dy, dx, -1))
            labx = np.where(labx < 0, best, labx)
        hc, hn = self.comps(lab < 0)
        edge = set(hc[0]) | set(hc[-1]) | set(hc[:, 0]) | set(hc[:, -1])
        for j in range(hn):                                  # a through hole takes the level that most of its rim has
            if j in edge:
                continue
            comp = hc == j
            rg = S.dilate(comp, 1, S.RING) & (lab >= 0)
            if rg.any():
                labx[comp] = np.bincount(lab[rg]).argmax()
        body = None
        for k in range(len(zs) - 1, -1, -1):
            M = labx >= k
            if not M.any():
                continue
            if k:
                M = S.dilate(S.erode(M, 1, S.RING), 1, S.RING)
                if not _off('castspike'):                    # a spike under 1.8 mm wide that hangs on the face at one place
                    n3 = max(2, int(round(0.9 / res)))       # only (scraps beside a round body, a wall's ragged foot) is no
                    core = S.dilate(S.erode(M, n3, S.RING), n3, S.RING)   # part of the face; a thin bridge between two wide
                    pc, pn = self.comps(M & ~core)           # places stays
                    for j_ in range(pn):
                        comp = pc == j_
                        if self.mm2(comp) < 1.5:
                            continue
                        if self.comps(S.dilate(comp, 1, S.RING) & core)[1] <= 1:
                            M = M & ~comp
                            self.n['spikes'] = self.n.get('spikes', 0) + 1
            sol = []
            z = zs[k] if up else -zs[k]
            for outer, holes in S.polys_of(M, lo, res, min_area=4.0):
                try:
                    zo = (zs[k - 1] if up else -zs[k - 1]) if k else None   # the wall of this level stands between it and the level before
                    self.zr = False if zo is None else ((min(z, zo) + 0.3, max(z, zo) - 0.3) if os.environ.get('OAK_ON') == 'castz' else None)
                    f = cq.Face.makeFromWires(self.wire(outer), [self.wire(h_) for h_ in holes])
                    self.zr = False
                    s = cq.Solid.extrudeLinear(f, cq.Vector(0, 0, (z - self.ZLO) if up else (self.ZHI - z))).translate(cq.Vector(0, 0, self.ZLO if up else z))
                    if s.isValid():
                        sol.append(s)
                    else:
                        self.err.append('a level outline gave no sound prism')
                except Exception as e:
                    self.err.append('level ' + str(e)[:40])
            for k_, _, co, cells in RP:                      # the ramp's plane cuts the level's own simple prism, before it is joined
                if k_ != k:
                    continue
                try:
                    for cut in self.ramp_cutter(cells, co, up):
                        new, ok = [], False
                        for s in sol:
                            try:
                                s2 = s.cut(cut)
                                dv = s.Volume() - s2.Volume()
                                if not (s2.isValid() and -1e-3 <= dv < 1.001 * cut.Volume()):
                                    s2 = self.fresh(s).cut(self.fresh(cut))
                                    dv = s.Volume() - s2.Volume()
                                if s2.isValid() and -1e-3 <= dv < 1.001 * cut.Volume() and dv > 1.0:
                                    ok = True
                                    new += [q for q in s2.Solids() if q.Volume() > 20.0]
                                else:
                                    new.append(s)
                            except Exception:
                                new.append(s)
                        sol = new
                        if ok:
                            self.n['ramps'] += 1
                        else:
                            self.err.append('a sloping face could not be cut')
                except Exception as e:
                    self.err.append('ramp ' + str(e)[:40])
            for s in sol:
                body = s if body is None else self.safe_fuse(body, s)
        if body is None:
            return None
        body = self.tidy(body)
        # round pits and round bumps that are no level of their own (a boss's bore, a pin): a cylinder each
        lev = np.asarray(zs)[np.clip(lab, 0, None)]
        resid = np.where(sil & (lab >= 0), lev - h, 0.0)
        for sign in (1, -1):                                 # 1 = pit (the surface lies under its level), -1 = bump
            mask = S.dilate(S.erode(sign * resid > 1.5, 1, S.RING), 1, S.RING)
            cc, n = self.comps(mask)
            for j in range(n):
                comp = cc == j
                if not (6.0 < self.mm2(comp) < 500.0):
                    continue
                pl = S.polys_of(comp, lo, res, min_area=3.0)
                if len(pl) != 1 or pl[0][1]:
                    continue
                c0, r0, rms, mx = S.fit_circle(np.asarray(pl[0][0], float))
                if not (rms < 0.25 and mx < 0.8 and 1.0 < r0 < 14.0):
                    continue
                core = S.erode(comp, 1, S.RING)
                hv = float(np.median(h[core if core.any() else comp]))
                zr = hv if up else -hv
                z0, z1 = (zr, self.ZHI) if (sign == 1) == up else (self.ZLO, zr)
                cyl = cq.Solid.makeCylinder(float(r0), z1 - z0, cq.Vector(float(c0[0]), float(c0[1]), z0), cq.Vector(0, 0, 1))
                try:
                    nb = body.cut(cyl) if sign == 1 else body.fuse(cyl)
                    if nb.isValid() and len(nb.Solids()) == 1:
                        body = nb
                        self.n['pits' if sign == 1 else 'bumps'] += 1
                except Exception as e:
                    self.err.append('round ' + str(e)[:40])
        if not _off('castflat'):
            # small round flat places whose height is no level of the part (a boss's sunk top, a low pad): the scan
            # shows them flat at their own height, so each is a cylinder cut down to it or standing up to it
            gy, gx = np.gradient(np.where(sil, h, np.nan), res)
            flat = S.erode(sil & (np.hypot(gx, gy) < 0.12), 1, S.RING)
            cc, n = self.comps(flat & (lab >= 0) & (np.abs(resid) > 0.4) & (np.abs(resid) <= 1.5))
            for j in range(n):
                comp = cc == j
                if self.mm2(comp) < 8.0:
                    continue
                hv = float(np.median(h[comp]))
                gc, _ = self.comps(sil & (np.abs(h - hv) < 0.25))
                ids = np.unique(gc[comp & (gc >= 0)])
                if len(ids) != 1:
                    continue
                grown = gc == ids[0]
                if not (8.0 <= self.mm2(grown) < 500.0):
                    continue
                pl = S.polys_of(grown, lo, res, min_area=3.0)
                if len(pl) != 1:
                    continue
                c0, r0, rms, mx = S.fit_circle(np.asarray(pl[0][0], float))
                if not (rms < 0.25 and mx < 0.8 and 1.0 < r0 < 14.0):
                    continue
                r0 = float(r0) + res / 2                     # (the cell its wall runs through is not flat: the wall lies in it)
                sign = 1 if float(np.median(resid[comp])) > 0 else -1
                zr = hv if up else -hv
                z0, z1 = (zr, self.ZHI) if (sign == 1) == up else (self.ZLO, zr)
                cyl = cq.Solid.makeCylinder(float(r0), z1 - z0, cq.Vector(float(c0[0]), float(c0[1]), z0), cq.Vector(0, 0, 1))
                try:
                    nb = body.cut(cyl) if sign == 1 else body.fuse(cyl)
                    dv = nb.Volume() - body.Volume()
                    if nb.isValid() and len(nb.Solids()) == 1 and abs(dv) < 1.01 * cyl.Volume() and (dv < 0) == (sign == 1) and abs(dv) > 0.5:
                        body = nb
                        self.n['flats'] = self.n.get('flats', 0) + 1
                except Exception as e:
                    self.err.append('flat ' + str(e)[:40])
        return self.tidy(body)

    def plug(self, body):
        """Hair-thin openings through the part that the scan does not have (where a sloping face ends, one side's
        outline can pass the other's by a fraction of a millimetre): found with a line straight down through each
        cell round those borders, and closed with a small plate at the wall's own height there."""
        cq, S, res, lo = self.cq, self.S, self.res, self.lo
        cand = self.seams & S.erode(self.sil, 3, S.RING)
        if not cand.any() or _off('castplug'):
            return body
        try:
            from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
            from OCP.gp import gp_Lin, gp_Pnt, gp_Dir
            it = IntCurvesFace_ShapeIntersector()
            it.Load(body.wrapped, 1e-6)
            open_ = np.zeros_like(cand)
            for i, j in zip(*np.nonzero(cand)):
                it.Perform(gp_Lin(gp_Pnt(float(lo[0] + (j + 0.5) * res), float(lo[1] + (i + 0.5) * res), self.ZLO - 50.0), gp_Dir(0, 0, 1)), 0.0, self.ZHI - self.ZLO + 100.0)
                open_[i, j] = it.NbPnt() == 0
            cc, n = self.comps(open_)
            done = 0
            for j_ in range(n):
                comp = S.dilate(cc == j_, 2, S.RING)
                ring = S.dilate(cc == j_, 4, S.RING) & ~comp & self.sil & ~open_
                if not ring.any():
                    continue
                za, zb = float(np.percentile(self.zB_[ring], 90)), float(np.percentile(self.zT_[ring], 10))   # (inside the wall all round:
                if zb - za < 0.6:                            # a plate at the middle heights stood proud of a sloping face)
                    zm = 0.5 * (float(np.median(self.zB_[ring])) + float(np.median(self.zT_[ring])))
                    za, zb = zm - 0.3, zm + 0.3
                for outer, _ in S.polys_of(comp, lo, res, min_area=0.2):
                    Pq = np.asarray(outer, float)
                    Pq = Pq[S.simplify_closed(Pq, 0.3)]
                    f = cq.Face.makeFromWires(cq.Wire.makePolygon([self.V(p_) for p_ in Pq] + [self.V(Pq[0])]))
                    q = cq.Solid.extrudeLinear(f, cq.Vector(0, 0, zb - za)).translate(cq.Vector(0, 0, za))
                    nb = self.safe_fuse(body, q)
                    if nb is not body and nb.isValid() and len(nb.Solids()) == 1:
                        body, done = nb, done + 1
            if n:
                self.log(f'{n} hair-thin opening{"s" if n > 1 else ""} through the part where a sloping face ends ({self.mm2(open_):.1f} mm2): {done} closed')
            self.n['plugs'] = done
        except Exception as e:
            self.err.append('openings ' + str(e)[:40])
        return body

    # ---- the part ---------------------------------------------------------------------------------------------------------------
    def part(self):
        cq, S, L, res, lo = self.cq, self.S, self.L, self.res, self.lo
        if not _off('castround'):
            self.round_bodies()
        if not _off('castribs'):
            self.thin_ribs()
        sil, top, bot = self.sil, self.top, self.bot
        min_area = max(6.0, 0.003 * self.mm2(sil))
        if os.environ.get('OAK_CAST_AREA'):
            min_area = float(os.environ['OAK_CAST_AREA'])
        self.log(f'plan {self.mm2(sil):.0f} mm2; a level needs {min_area:.0f} mm2 of flat cells')
        ltop, lbot = self.big_levels(top, min_area), self.big_levels(bot, min_area)
        if not ltop or not lbot:
            raise ValueError('no flat levels to build from')
        self.ltop, self.lbot = ltop, lbot
        self.ZLO, self.ZHI = min(lbot) - 5.0, max(ltop) + 5.0
        self.log('levels seen from above: ' + ', '.join(f'{z:.2f}' for z in ltop) + '; from below: ' + ', '.join(f'{z:.2f}' for z in lbot))
        labT = self.labels(top, ltop, True)
        labB = self.labels(-bot, sorted(-z for z in lbot), False)
        zb_ = np.asarray(sorted(lbot, reverse=True))
        zT = np.asarray(ltop)[np.clip(labT, 0, None)]
        zB = zb_[np.clip(labB, 0, None)]
        n0 = int((sil & (zT - zB < 0.8)).sum())
        for _ in range(len(lbot)):                           # where the two stacks would leave no material, the underside steps down
            thin = sil & (zT - zB < 0.8) & (labB < len(lbot) - 1)
            if not thin.any():
                break
            labB[thin] += 1
            zB = zb_[np.clip(labB, 0, None)]
        if n0:
            self.log(f'{n0 * res * res:.0f} mm2 where the two sides would leave no wall: the underside steps down there')
        # sloping faces of both sides, and what each side's surface then is: where the two would leave no wall (one
        # side's slope runs on further than the other's) the other side's slope runs on too, or the slope ends there
        zsb = sorted(-z for z in lbot)
        RT = [] if _off('castramp') else [(k_, c_, co_, S.dilate(c_, 2, S.RING)) for k_, c_, co_ in self.ramps(top, labT, ltop)]
        RB = [] if _off('castramp') else [(k_, c_, co_, S.dilate(c_, 2, S.RING)) for k_, c_, co_ in self.ramps(-bot, labB, zsb)]
        ys_, xs_ = np.mgrid[0:sil.shape[0], 0:sil.shape[1]]
        X_, Y_ = lo[0] + (xs_ + 0.5) * res, lo[1] + (ys_ + 0.5) * res
        pl = lambda co: co[0] * X_ + co[1] * Y_ + co[2]

        def surface(lab, zs, RP):
            z = np.asarray(zs)[np.clip(lab, 0, None)]
            for k, cells, co, wedge in RP:                   # (the wedge reaches two cells past the band, and cuts level k there too)
                c_ = (cells & (lab <= k)) | (wedge & (lab == k))
                z = np.where(c_, np.maximum(np.minimum(zs[k], pl(co)), zs[k - 1]), z)
            return z
        if (RT or RB) and not _off('castthin'):
            for _ in range(3):
                thin = sil & (surface(labT, ltop, RT) + surface(labB, zsb, RB) < 0.8)
                if not thin.any():
                    break
                RT2 = []
                for k, cells, co, wedge in RT:
                    bad = thin & wedge
                    if os.environ.get('OAK_DBG'):
                        self.log(f'   thin under a top slope: {self.mm2(bad):.1f} mm2 of {self.mm2(cells):.0f}; all thin {self.mm2(thin):.1f}; thickness there {np.round(np.percentile((surface(labT, ltop, RT) + surface(labB, zsb, RB))[bad], [0, 50, 100]), 2).tolist() if bad.any() else None}; plane sums {[np.round(np.percentile((pl(co) + pl(cob))[bad], [0, 50, 100]), 2).tolist() for _, _, cob, _ in RB] if bad.any() else None}')
                    for i_, (kb, cb, cob, wb) in enumerate(RB):
                        fits = bad & (pl(co) + pl(cob) >= 0.8) & (pl(co) + pl(cob) <= 8.0)
                        if fits.any():
                            RB[i_] = (kb, cb | fits, cob, wb | fits)
                            bad = bad & ~fits
                    RT2.append((k, cells & ~bad, co, wedge & ~bad))
                RT = RT2
                thin = sil & (surface(labT, ltop, RT) + surface(labB, zsb, RB) < 0.8)
                RB = [(kb, cb & ~thin, cob, wb & ~thin) for kb, cb, cob, wb in RB]
        self.seams = np.zeros_like(sil)                      # round the sloping faces' borders the two sides' outlines can miss each other
        for _, _, _, w_ in RT + RB:
            self.seams |= S.dilate(w_, 3, S.RING) & ~S.erode(w_, 3, S.RING)
        self.zT_, self.zB_ = surface(labT, ltop, RT), -surface(labB, zsb, RB)
        T = self.stack(top, ltop, labT, True, RT)
        self.shared = {}
        B = self.stack(bot, lbot, labB, False, RB)
        if T is None or B is None:
            raise ValueError('a side gave no solid')
        zT = np.asarray(ltop)[np.clip(labT, 0, None)]
        zB = zb_[np.clip(labB, 0, None)]
        cellvol = float((np.minimum(zT, top + 0.5) - np.maximum(zB, bot - 0.5))[sil & (zT > zB)].sum() * res * res)
        Pb = None
        box = lambda: cq.Solid.makeBox(float(sil.shape[1] * res + 80), float(sil.shape[0] * res + 80), self.ZHI - self.ZLO + 20, cq.Vector(float(lo[0] - 40), float(lo[1] - 40), self.ZLO - 10))
        for name, mk in (('as built', lambda: T.intersect(B)), ('read back', lambda: self.fresh(T).intersect(self.fresh(B))),
                         ('by cutting', lambda: self.fresh(T).cut(self.fresh(box().cut(self.fresh(B)))))):
            try:
                c = mk()
                if len(c.Solids()) >= 1 and c.Volume() > 0.93 * cellvol:
                    Pb = c
                    break
            except Exception:
                pass
        if Pb is None:
            raise ValueError('the two sides gave no common solid')
        # the outer outline and the through holes, drawn once
        self.shared = {}
        sol = []
        for outer, holes in S.polys_of(sil, lo, res, min_area=4.0):
            self.zr = None                                   # (the outline: walls at every height)
            f = cq.Face.makeFromWires(self.wire(outer), [self.wire(h_) for h_ in holes])
            self.zr = False
            sol.append(cq.Solid.extrudeLinear(f, cq.Vector(0, 0, self.ZHI - self.ZLO + 20)).translate(cq.Vector(0, 0, self.ZLO - 10)))
        SIL = sol[0]
        for s in sol[1:]:
            SIL = self.safe_fuse(SIL, s)
        ok = False
        for mk in (lambda: Pb.intersect(SIL), lambda: self.fresh(Pb).intersect(self.fresh(SIL))):
            try:
                c = mk()
                if len(c.Solids()) >= 1 and 0.93 < c.Volume() / cellvol < 1.15:
                    Pb, ok = c, True
                    break
            except Exception:
                pass
        if not ok:
            raise ValueError('the part could not be cut to its outline')
        if len(Pb.Solids()) > 1:                             # crumbs the cut leaves
            big = max(Pb.Solids(), key=lambda q: q.Volume())
            if big.Volume() > 0.97 * Pb.Volume():
                Pb = big
        joined = 0
        for g in self.ribs:
            try:
                if not _off('castreach'):
                    g = self.reach(Pb, g)
                qs, gused = L._rib_solids(g), None
                if not all(q.isValid() for q in qs):         # its floor line crossed its top line at an end: plain ends, then a level floor
                    gused = _plain(dict(g, ext=[False, False]))
                    qs = L._rib_solids(gused)
                if not all(q.isValid() for q in qs):
                    zf = min(z for _, z in g['floor'])
                    gused = _plain(dict(g, ext=[False, False], floor=[[g['top'][0][0], zf], [g['top'][-1][0], zf]]))
                    qs = L._rib_solids(gused)
                gp = _plain(g)
                for j_, q in enumerate(qs):
                    q = self.tape.new(q, ('rib', gused if gused is not None else gp, j_))
                    nb = self.safe_fuse(Pb, q)
                    if nb is not Pb and nb.isValid() and len(nb.Solids()) == 1:
                        Pb = nb
                        joined += 1
                    elif os.environ.get('OAK_DBG'):
                        self.log(f"   rib at ({g['c'][0] - self.lo[0]:.0f}, {g['c'][1] - self.lo[1]:.0f}) along ({g['d'][0]:.2f}, {g['d'][1]:.2f}), s {g['s0']:.1f}..{g['s1']:.1f}, w {g['w']:.1f}, top {g['top']}, floor {g['floor']}: "
                                 + ('not joined at all' if nb is Pb else f'valid {nb.isValid()}, {len(nb.Solids())} solids') + f', rib valid {q.isValid()}, volume {q.Volume():.0f}')
            except Exception as e:
                self.err.append('rib ' + str(e)[:40])
        self.ribs_joined = joined
        Pb = self.plug(Pb)
        self.rounds_joined = 0
        for g in self.rounds:
            try:
                add, cut = L._round_any_solids(g)
                gp = {k_: v_ for k_, v_ in _plain(g).items() if k_ in ('a', 'p', 'r', 't0', 't1', 'end', 'collars', 'bore')}
                add = [self.tape.new(q, ('round', gp, 'add', j_)) for j_, q in enumerate(add)]
                cut = [self.tape.new(q, ('round', gp, 'cut', j_)) for j_, q in enumerate(cut)]
                for key, z0_, z1_ in (('zcap', -1e4, g.get('zcap')), ('zfoot', g.get('zfoot'), 1e4)):
                    if g.get(key) is not None:
                        slab = cq.Solid.makeBox(4e4, 4e4, float(z1_ - z0_), cq.Vector(-2e4, -2e4, float(z0_)))
                        add = [q.intersect(slab) for q in add]
                        add = [q for q in add if q.isValid() and q.Volume() > 1.0]
                        # ... and by that side's own faces all over (a pocket beside the flat face cuts it too)
                        stk, new = (T if key == 'zcap' else B), []
                        for q in add:
                            for mk in (lambda: q.intersect(stk), lambda: self.fresh(q).intersect(self.fresh(stk))):
                                try:
                                    q2 = mk()
                                    if q2.isValid() and len(q2.Solids()) == 1 and 0.3 * q.Volume() < q2.Volume() <= q.Volume() + 1e-6:
                                        q = q2.Solids()[0]
                                        break
                                except Exception:
                                    pass
                            new.append(q)
                        add = new
                for poly, z_from, z_to in ([] if _off('castair') else g.get('air', [])):   # air the scan shows beside the body
                    try:
                        f = cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(float(x), float(y), 0.0) for x, y in poly] + [cq.Vector(float(poly[0][0]), float(poly[0][1]), 0.0)]))
                        za, zb = (z_from, self.ZHI + 30.0) if z_from is not None else (self.ZLO - 30.0, z_to)
                        pr = cq.Solid.extrudeLinear(f, cq.Vector(0, 0, zb - za)).translate(cq.Vector(0, 0, za))
                        new = []
                        for q in add:
                            q2 = q.cut(pr)
                            new.append(max(q2.Solids(), key=lambda t_: t_.Volume()) if q2.isValid() and q2.Solids() and q2.Volume() > 0.3 * q.Volume() else q)
                        add = new
                    except Exception as e:
                        self.err.append('round body ' + str(e)[:40])
                nb = Pb
                for q in add:
                    nb = self.safe_fuse(nb, q)
                if nb is not Pb and nb.isValid() and len(nb.Solids()) == 1:
                    for q in cut:
                        c2 = nb.cut(q)
                        if not (c2.isValid() and len(c2.Solids()) == 1 and c2.Volume() < nb.Volume()):
                            c2 = self.fresh(nb).cut(self.fresh(q))
                        if c2.isValid() and len(c2.Solids()) == 1 and c2.Volume() < nb.Volume():
                            nb = c2
                    Pb = nb
                    self.rounds_joined += 1
            except Exception as e:
                self.err.append('round body ' + str(e)[:40])
        return self.tidy(Pb)


def build(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """The scan as a cast part (see the module's text). Returns what was built, shaped like oak_levels.build_sides'
    answer, or {'err': why}; nothing is written then."""
    import cadquery as cq
    import oak_levels as L
    import oak_skin as S
    t0 = time.time()
    try:
        m = S.maps(scan, frame, square=True)
    except Exception as e:
        return {'err': 'cast: ' + str(e)[:150], 'seconds': round(time.time() - t0, 1)}
    rng = np.random.default_rng(7)
    pick = rng.choice(len(m['T']), size=min(1500, len(m['T'])), p=m['A'] / m['A'].sum())
    got = []                                                 # the part with its walls moved onto the scan's wall points, and
    for snapping in ([True, False] if not _off('castsnap') else [False]):   # as the cells alone give it: a wall that moves
        try:                                                 # beside one that cannot leaves a narrow strip between them, so
            c = _Cast(L, S, cq, m, log)                      # the moved part is kept only when it has no more faces for it
            c.snapping = snapping
            body = c.part()
        except Exception as e:
            got.append((None, None, 0.0, 'cast: ' + str(e)[:150]))
            continue
        c.final, body = (body._i if isinstance(body, _Rec) else None), _raw(body)
        if body is None or not body.isValid() or len(body.Solids()) != 1:
            got.append((None, None, 0.0, 'cast: not one sound solid'))
            continue
        got.append((c, body, float(L.near_share(body, m['T'][pick].mean(1))), None))
    ok = [g for g in got if g[1] is not None]
    if not ok:
        return {'err': got[-1][3], 'seconds': round(time.time() - t0, 1)}
    c, body, near, _ = ok[0]
    if len(ok) == 2:
        f1, f2 = len(ok[0][1].Faces()), len(ok[1][1].Faces())
        keep = f1 <= 1.05 * f2 + 2 and ok[0][2] >= ok[1][2] - 0.005
        log(f"cast: walls moved onto the scan's wall points: {f1} faces, {100 * ok[0][2]:.1f} % within 0.3 mm; walls as the cells give them: {f2} faces, {100 * ok[1][2]:.1f} %: {'moved walls kept' if keep else 'cells kept'}")
        c, body, near, _ = ok[0] if keep else ok[1]
    if os.environ.get('OAK_DBGP'):                            # the part as built, before it is turned back into the scan's frame
        cq.exporters.export(cq.Workplane('XY').newObject([body]), os.environ['OAK_DBGP'] + '.step')
    Rf, Dturn = L._file_axes(m['R'])
    world = L.export(body, Rf, step, stl, Dturn)
    scripted = False
    if design:
        try:
            scripted = (c.tape.ok and c.final is not None and write_design(design, c, c.final, Rf, scan)) or False
        except Exception as e:
            log('cast: no design script (' + str(e)[:100] + ')')
        if not scripted and os.path.exists(design):
            os.remove(design)
        log('cast: ' + ('the design script makes the part step by step as it was built' if scripted else 'no design script for this part'))
    left = ['walls are drawn upright (a cast part\'s draft is not in it)', 'rounded edges and corners are drawn sharp']
    if c.n['corners']:
        left.append(f"{c.n['corners']} small corner rounds or chamfers in the outlines are drawn as sharp corners")
    if len(c.ribs) > c.ribs_joined:
        left.append(f'{len(c.ribs) - c.ribs_joined} of {len(c.ribs)} ribs could not be joined and are missing')
    if len(c.rounds) > c.rounds_joined:
        left.append(f'{len(c.rounds) - c.rounds_joined} round bodies lying at an angle could not be joined and are missing')
    if c.n['cells']:
        left.append(f"{c.n['cells']} outlines are drawn along the scan's cells, not as lines and arcs")
    for e in sorted(set(c.err))[:8]:
        log('cast: ' + e)
    log('cast: ' + str(c.n))
    info = {'axis': 'z', 'sides': 2, 'cast': 1, 'cell': m['info']['cell'] if isinstance(m.get('info'), dict) and 'cell' in m['info'] else c.res, 'on_level': 1.0,
            'levels': [len(c.ltop), len(c.lbot)], 'regions': len(c.ltop) + len(c.lbot), 'layers': '', 'layer_planes': 0,
            'surface_bodies': c.n['ramps'], 'bodies_left_out': (len(c.ribs) - c.ribs_joined) + (len(c.rounds) - c.rounds_joined),
            'ribs': c.ribs_joined, 'round_bodies': c.rounds_joined, 'ramps': c.n['ramps'],
            'valid': bool(world.isValid()) and len(world.Solids()) == 1, 'volume': round(float(world.Volume()), 1), 'round_holes': [],
            'side_holes': [], 'rounds': [], 'rounds_seen': [], 'drafts': [], 'warp': 0.0, 'drawn_as_cells': c.n['cells'], 'regions_merged': 0,
            'near03': round(float(near), 4), 'walls_moved': bool(c.snapping), 'left_out': left, **L.structure(world)}
    if scripted:
        info['design'], info['names'] = design, scripted
        L._script_turn(design, Dturn)
    if not np.allclose(Dturn, np.eye(3), atol=1e-12):
        info['file_turn'] = Dturn.tolist()
        info['file_shift'] = L.mid_shift(world, Dturn).tolist()
    info['seconds'] = round(time.time() - t0, 1)
    log(f"cast: {info['faces']} faces, volume {info['volume']:.0f}, {100 * near:.1f} % of the scan within 0.3 mm, {info['seconds']} s")
    return info


if __name__ == '__main__':
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import json
    fr = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else None    # (the app's frame, as OAK_LOGF writes it)
    print(build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None, frame=fr, log=print))
