# Oakbloom 2.87: the "levels" way of turning a scan into a solid, for parts made of flat faces at a few heights with
# upright walls between them (machined blocks, housings, plates, brackets, gears). Runs inside the CadQuery Python
# (numpy and OCP only).
#
# Someone who wants CAD from a scan wants the part as it was designed: few faces of the simplest kinds, sizes that can
# be changed. The skin (oak_skin.py) copies the scan as two free-form surfaces; the pieces follow the slices, and a
# hole drilled across them changes every slice it passes. Here the part is read the way it was made:
#   1. the two height maps (from above, from below) are cut into regions of one top level and one bottom level each;
#   2. the borders between regions are traced ONCE, as chains between the points where three regions meet, and each
#      chain is fitted as lines and arcs (a closed one as a circle when it is one);
#   3. every line and arc is moved to where the scan's own wall points are (a map's cells put a wall up to a cell out),
#      lines are turned to the part's main directions, and lines or circles that are nearly the same are made the same;
#   4. the solid is SEWN from level faces and walls that share those very edges: nothing is joined or cut, so there
#      is nothing for the kernel to refuse, and a wall shared by two levels is one face;
#   5. rounds between a level and a wall are measured in the scan and added as real rounds, and round holes drilled
#      from the side (oak_skin.side_holes) are cut as cylinders.
# A part that is not made of levels (a casting with draft everywhere, pressed sheet, a free-form shape) is told apart
# in a few seconds and left to the other two builds.
#   build(scan, step, stl, frame, design=...) -> writes the STEP, an STL of the same shape and the design script
# The first half of this file draws the solid from a plain recipe and is copied into the design script, so that the
# script runs alone; the second half reads the recipe from a scan.
import math
import os
import struct
import time

import numpy as np


# ---- the solid from its recipe (copied into the design script) -----------------------------------------------------
def _edge(p, z):
    import cadquery as cq
    V = lambda q: cq.Vector(float(q[0]), float(q[1]), float(z))
    if p[0] == 'circle':
        return cq.Edge.makeCircle(float(p[2]), V(p[1]), cq.Vector(0, 0, 1))
    if p[0] == 'line':
        return cq.Edge.makeLine(V(p[1]), V(p[2]))
    return cq.Edge.makeThreePointArc(V(p[1]), V(p[2]), V(p[3]))


def _walls(p, z0, z1):
    import cadquery as cq
    from OCP.BRepPrimAPI import BRepPrimAPI_MakePrism
    from OCP.gp import gp_Vec
    return cq.Shape.cast(BRepPrimAPI_MakePrism(_edge(p, z0).wrapped, gp_Vec(0, 0, float(z1 - z0))).Shape()).Faces()


def intervals(a, b):
    """Wall pieces along a border between material a = (bottom, top) and b (None = open air)."""
    if b is None:
        return [(a[0], a[1])]
    lo, hi = max(a[0], b[0]), min(a[1], b[1])
    if lo >= hi - 1e-9:                                      # the two do not touch: each has its own wall
        return [(a[0], a[1]), (b[0], b[1])]
    out = []
    if abs(a[0] - b[0]) > 1e-6:
        out.append((min(a[0], b[0]), max(a[0], b[0])))
    if abs(a[1] - b[1]) > 1e-6:
        out.append((min(a[1], b[1]), max(a[1], b[1])))
    return out


def _cross2(a, b):
    return float(a[0] * b[1] - a[1] * b[0])


def _circle3(p0, pm, p1):
    """Centre, radius and turn (+1 counter-clockwise) of the arc through three points."""
    a, b, c = (np.asarray(q, float) for q in (p0, pm, p1))
    d = 2 * _cross2(b - a, c - a)
    if abs(d) < 1e-12:
        return None
    ua, ub = (b - a) @ (b + a), (c - a) @ (c + a)
    cen = np.array([(ua * (c - a)[1] - ub * (b - a)[1]) / d, (ub * (b - a)[0] - ua * (c - a)[0]) / d])
    return cen, float(np.linalg.norm(a - cen)), (1.0 if d > 0 else -1.0)


def _offset(path, d):
    """A path of lines and arcs moved d to its left (to its right when d < 0); sharp corners stay sharp."""
    off = []
    for p in path:
        if p[0] == 'arc':
            cen, r, turn = _circle3(p[1], p[2], p[3])
            k = (r - turn * d) / r
            if k * r < 0.05:
                raise ValueError('the sheet is thicker than a bend is round')
            off.append(['arc'] + [cen + (np.asarray(v, float) - cen) * k for v in p[1:]])
        else:
            a, b = np.asarray(p[1], float), np.asarray(p[2], float)
            u = (b - a) / max(float(np.linalg.norm(b - a)), 1e-12)
            n = np.array([-u[1], u[0]]) * d
            off.append(['line', a + n, b + n])
    for a, b in zip(off[:-1], off[1:]):
        gap = float(np.linalg.norm(a[-1] - b[1]))
        if gap < 1e-9:
            continue
        if a[0] == 'line' and b[0] == 'line':
            da, db = a[2] - a[1], b[2] - b[1]
            cr = _cross2(da, db)
            if abs(cr) < 1e-9:
                raise ValueError("the sheet's sides do not meet")
            x = a[1] + _cross2(b[1] - a[1], db) / cr * da
        elif gap < 0.05:
            x = (a[-1] + b[1]) / 2
        else:
            raise ValueError("the sheet's sides do not meet")
        a[-1], b[1] = x, x
    return [tuple(q) for q in off]


def _bent(pts, radii):
    """A sheet's centre line: straight runs through the corner points, each corner rounded with its radius (a bend)."""
    pts = [np.asarray(q, float) for q in pts]
    out, cur = [], pts[0]
    for k in range(1, len(pts) - 1):
        X, r = pts[k], float(radii[k - 1])
        u, v = pts[k - 1] - X, pts[k + 1] - X
        u, v = u / np.linalg.norm(u), v / np.linalg.norm(v)
        phi = math.acos(max(-1.0, min(1.0, float(u @ v))))   # the angle between the two runs
        if r < 1e-6 or phi > math.pi - 1e-3:
            out.append(('line', cur, X))
            cur = X
            continue
        d = r / math.tan(phi / 2)
        if d > min(float(np.linalg.norm(cur - X)), float(np.linalg.norm(pts[k + 1] - X))) - 1e-6:
            raise ValueError('a bend is too round for the runs next to it')
        b = (u + v) / np.linalg.norm(u + v)
        cen = X + b * (r / math.sin(phi / 2))
        T1, T2 = X + u * d, X + v * d
        out += [('line', cur, T1), ('arc', T1, cen - b * r, T2)]
        cur = T2
    out.append(('line', cur, pts[-1]))
    return [q for q in out if float(np.linalg.norm(np.asarray(q[-1]) - np.asarray(q[1]))) > 1e-9]


def _sheet(path, t):
    """A sheet seen on edge: the outline that lies t / 2 to both sides of its centre line, with square ends."""
    A, B = _offset(path, t / 2), _offset(path, -t / 2)
    back = [tuple([q[0]] + list(q[:0:-1])) for q in B[::-1]]
    return A + [('line', A[-1][-1], back[0][1])] + back + [('line', back[-1][-1], A[0][1])]


def _span_of(rec, r):
    return (float(rec['bot'][rec['regions'][r][1]]), float(rec['top'][rec['regions'][r][0]]))


def _is_patch(rec, r):
    """A region whose top or bottom is a surface instead of a level: built as its own solid (_patch_solid)."""
    t, b = rec['regions'][r]
    ts, bs = rec.get('tsurf') or [], rec.get('bsurf') or []
    return bool((t < len(ts) and ts[t]) or (b < len(bs) and bs[b]))


def _walls_of(rec, c):
    a, b = c['pair']                                         # sorted: -1 (open air) first
    pa, pb = a >= 0 and _is_patch(rec, a), _is_patch(rec, b)
    if pb:
        return [] if a < 0 or pa else [_span_of(rec, a)]
    return intervals(_span_of(rec, b), None if a < 0 or pa else _span_of(rec, a))


def _lean_at(rec, c, z):
    """How far the chain's wall stands to the left of its drawn line at height z (0 without a draft). Each of its
    walls has its own lean [mm per mm of height, height where it is 0]; between and beyond them the nearest one's end."""
    dr = c.get('draft')
    if not dr:
        return 0.0
    best = None
    for (z0, z1), d in zip(_walls_of(rec, c), dr):
        gap = max(z0 - z, z - z1, 0.0)
        if best is None or gap < best[0] - 1e-9:
            best = (gap, 0.0 if not d else float(d[0]) * (min(max(z, z0), z1) - float(d[1])))
    return best[1] if best else 0.0


def _node_at(rec, key, z):
    """Where the chains that meet at a junction end at height z: moved with the leaning walls that arrive there (the
    point nearest to all of them, straight or round)."""
    nd = rec['nodes'][key]
    pos = np.asarray(nd['pos'], float)
    curves = []
    for ci, end in nd['ends']:
        c = rec['chains'][ci]
        p = c['pieces'][0 if end == 0 else -1]
        o = _lean_at(rec, c, z)
        if p[0] == 'line':
            a, b = np.asarray(p[1], float), np.asarray(p[2], float)
            L = float(np.linalg.norm(b - a))
            if L < 0.8:
                continue
            d = (b - a) / L
            n = np.array([-d[1], d[0]])
            if all(e[0] != 'line' or abs(_cross2(d, e[2])) > math.sin(math.radians(10)) or abs((a - e[1]) @ e[3]) > 0.3 for e in curves):
                curves.append(('line', a, d, n, o, L))
        elif p[0] == 'arc':
            cr = _circle3(p[1], p[2], p[3])
            if cr is None:
                continue
            cen, r, turn = cr
            if all(e[0] != 'arc' or np.linalg.norm(cen - e[1]) > 0.3 or abs(r - e[2]) > 0.3 for e in curves):
                curves.append(('arc', cen, r, turn, o, r))
    if not curves or all(abs(q[4]) < 1e-12 for q in curves):
        return pos

    def meet(lean):
        x = pos.copy()
        for _ in range(12):
            G, f = [], []
            for q in curves:
                o = q[4] if lean else 0.0
                if q[0] == 'line':
                    G.append(q[3])
                    f.append(float(q[3] @ (x - q[1])) - o)
                else:
                    w = x - q[1]
                    rr = max(float(np.linalg.norm(w)), 1e-9)
                    G.append(w / rr)
                    f.append(rr - (q[2] - q[3] * o))
            G, f = np.array(G), np.array(f)
            M = G.T @ G
            step = np.linalg.solve(M, G.T @ f) if np.linalg.eigvalsh(M)[0] > 0.03 else G[0] * f[0]
            x = x - step
            if float(np.linalg.norm(step)) < 1e-10:
                break
        return x
    x1, x0 = meet(True), meet(False)
    if float(np.linalg.norm(x1 - x0)) > 3.0:                 # ran away: stay
        return pos
    return pos + (x1 - x0)


def _pieces_at(rec, ci, z):
    """The chain's pieces at height z, one for each of its drawn pieces (a leaning wall's outline moves with height)."""
    c = rec['chains'][ci]
    ps = c['pieces']
    off = _lean_at(rec, c, z)
    if ps[0][0] == 'circle':
        r = float(ps[0][2]) - (off if c.get('ccw', True) else -off)
        return [('circle', ps[0][1], r if r > 0.05 else float(ps[0][2]))]
    ends = c.get('ends')
    n0 = _node_at(rec, ends[0], z) if ends else None
    n1 = _node_at(rec, ends[1], z) if ends else None
    if abs(off) < 1e-12 and (not ends or (np.allclose(n0, rec['nodes'][ends[0]]['pos']) and np.allclose(n1, rec['nodes'][ends[1]]['pos']))):
        return ps
    geo = []
    for p in ps:
        if p[0] == 'line':
            a, b = np.asarray(p[1], float), np.asarray(p[2], float)
            d = (b - a) / max(float(np.linalg.norm(b - a)), 1e-12)
            n = np.array([-d[1], d[0]])
            geo.append(('line', a + off * n, d, n, a))
        else:
            cr = _circle3(p[1], p[2], p[3])
            if cr is None:                                   # three points in a row: as a line
                a, b = np.asarray(p[1], float), np.asarray(p[3], float)
                d = (b - a) / max(float(np.linalg.norm(b - a)), 1e-12)
                n = np.array([-d[1], d[0]])
                geo.append(('line', a + off * n, d, n, a))
            else:
                cen, r, turn = cr
                r1 = r - turn * off
                geo.append(('arc', cen, r1 if r1 > 0.05 else r, turn, r))

    def joint(i, j, hint):
        A, B = geo[i], geo[j]
        if A[0] == 'line' and B[0] == 'line':
            cr = _cross2(A[2], B[2])
            if abs(cr) > math.sin(math.radians(3)):
                return A[1] + (_cross2(B[1] - A[1], B[2]) / cr) * A[2]
            return hint + off * A[3]
        if A[0] != B[0]:
            ln, ar = (A, B) if A[0] == 'line' else (B, A)
            foot0 = ln[4] + ((ar[1] - ln[4]) @ ln[2]) * ln[2]
            foot = ln[1] + ((ar[1] - ln[1]) @ ln[2]) * ln[2]
            if abs(float(np.linalg.norm(ar[1] - foot0)) - ar[4]) < 0.05:
                return foot                                  # the line runs into the arc smoothly, at any height
            dist = float(np.linalg.norm(ar[1] - foot))
            if dist < ar[2]:
                h = math.sqrt(ar[2] ** 2 - dist ** 2)
                x1, x2 = foot + h * ln[2], foot - h * ln[2]
                want = hint + off * ln[3]
                return x1 if np.linalg.norm(x1 - want) < np.linalg.norm(x2 - want) else x2
            return foot
        d = hint - A[1]
        return A[1] + d / max(float(np.linalg.norm(d)), 1e-9) * A[2]
    n = len(ps)
    end_of = lambda p: np.asarray(p[2] if p[0] == 'line' else p[3], float)
    V = [None] * (n + 1)
    for i in range(n - 1):
        V[i + 1] = joint(i, i + 1, end_of(ps[i]))
    if ends:
        V[0], V[n] = n0, n1
    else:
        V[0] = V[n] = joint(n - 1, 0, end_of(ps[n - 1]))
    out = []
    for i, p in enumerate(ps):
        if geo[i][0] == 'arc':
            d = np.asarray(p[2], float) - geo[i][1]
            pm = geo[i][1] + d / max(float(np.linalg.norm(d)), 1e-9) * geo[i][2]
            if abs(_cross2(V[i + 1] - V[i], pm - V[i])) > 1e-3 * max(1.0, float(np.linalg.norm(V[i + 1] - V[i]))):
                out.append(('arc', V[i], pm, V[i + 1]))
                continue
        out.append(('line', V[i], V[i + 1]))
    return out


def _wall_faces(pa, pb, z0, z1):
    """The wall between a piece at height z0 and the same piece at z1: a plane, a cylinder or a cone where it is one."""
    import cadquery as cq
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeRevol
    from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt
    flat = lambda p: [float(v) for q in p[1:] for v in (q if hasattr(q, '__len__') else [q])]
    if pa[0] == pb[0] and np.allclose(flat(pa), flat(pb), atol=1e-9):
        return _walls(pa, z0, z1) if not (pa[0] == 'line' and np.allclose(pa[1], pa[2], atol=1e-6)) else []
    V = lambda q, z: cq.Vector(float(q[0]), float(q[1]), float(z))
    if pa[0] == 'line' and pb[0] == 'line':
        pts = []
        for q in (V(pa[1], z0), V(pa[2], z0), V(pb[2], z1), V(pb[1], z1)):
            if not pts or (q - pts[-1]).Length > 1e-6:
                pts.append(q)
        if len(pts) > 1 and (pts[0] - pts[-1]).Length <= 1e-6:
            pts.pop()
        if len(pts) < 3:
            return []
        try:
            f = cq.Face.makeFromWires(cq.Wire.makePolygon(pts, close=True))
            if f.isValid() and f.Area() > 1e-9:
                return [f]
        except Exception:
            pass
    elif pa[0] == 'circle' and pb[0] == 'circle' and np.allclose(pa[1], pb[1], atol=1e-9):
        g = cq.Edge.makeLine(V((pa[1][0] + pa[2], pa[1][1]), z0), V((pb[1][0] + pb[2], pb[1][1]), z1))
        ax = gp_Ax1(gp_Pnt(float(pa[1][0]), float(pa[1][1]), 0.0), gp_Dir(0, 0, 1))
        return cq.Shape.cast(BRepPrimAPI_MakeRevol(g.wrapped, ax).Shape()).Faces()
    elif pa[0] == 'arc' and pb[0] == 'arc':
        ca, cb = _circle3(*pa[1:]), _circle3(*pb[1:])
        if ca and cb and np.allclose(ca[0], cb[0], atol=2e-5) and ca[2] == cb[2]:
            ang = lambda p, c: math.atan2(p[1] - c[1], p[0] - c[0])
            same = lambda u, v: abs(math.remainder(u - v, 2 * math.pi)) < 2e-5
            if same(ang(pa[1], ca[0]), ang(pb[1], cb[0])) and same(ang(pa[3], ca[0]), ang(pb[3], cb[0])):
                sweep = (ca[2] * (ang(pa[3], ca[0]) - ang(pa[1], ca[0]))) % (2 * math.pi)
                g = cq.Edge.makeLine(V(pa[1], z0), V(pb[1], z1))
                ax = gp_Ax1(gp_Pnt(float(ca[0][0]), float(ca[0][1]), 0.0), gp_Dir(0, 0, float(ca[2])))
                return cq.Shape.cast(BRepPrimAPI_MakeRevol(g.wrapped, ax, sweep).Shape()).Faces()
    if any(p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6) for p in (pa, pb)):
        return []
    return [cq.Face.makeRuledSurface(_edge(pa, z0), _edge(pb, z1))]


_ALONG = [0]                                               # outlines of patch regions drawn along the cells in the build under way


def sew(rec, log=lambda s: None):
    """The recipe's regions and chains as one solid, or (None, why). Also returns the regions whose level face failed."""
    import cadquery as cq
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.ShapeFix import ShapeFix_Solid
    from OCP.TopAbs import TopAbs_SHELL
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS
    top, bot, regs, chains = rec['top'], rec['bot'], rec['regions'], rec['chains']
    span = lambda r: (float(bot[regs[r][1]]), float(top[regs[r][0]]))
    leaning = any(d for c in chains for d in c.get('draft') or [])
    seen = {}

    def at(ci, z):                                           # the chain's pieces at a height (the same at every height without a draft)
        if not leaning:
            return chains[ci]['pieces']
        k = (ci, round(float(z), 6))
        if k not in seen:
            seen[k] = _pieces_at(rec, ci, z)
        return seen[k]
    drawn = lambda p: not (p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6))
    faces, bad = [], []
    for r in range(len(regs)):
        mine = [ci for ci, c in enumerate(chains) if r in c['pair']]
        if not mine:
            continue
        if _is_patch(rec, r):
            # 2.172: the ground of a region under a surface must be a sound face too (its outline crossing itself gave a
            # body that is not valid, and the region was left out of the part: the Prusa extruder's motor plate)
            if 'patchground' not in os.environ.get('OAK_OFF', ''):
                try:
                    ws = [w for w in cq.Wire.combine([_edge(p, 0.0) for ci in mine for p in chains[ci]['pieces'] if drawn(p)], tol=1e-4) if w.IsClosed()]
                    ws.sort(key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
                    if ws and not BRepCheck_Analyzer(cq.Face.makeFromWires(ws[0], ws[1:]).wrapped).IsValid():
                        bad.append(r)
                        log(f'ground of region {r} under a surface not made: its outline is not valid')
                        _ALONG[0] += 1
                except Exception:
                    pass
            continue
        want = rec['areas'][r] if rec.get('areas') else None
        for z in span(r):
            try:
                ws = [w for w in cq.Wire.combine([_edge(p, z) for ci in mine for p in at(ci, z) if drawn(p)], tol=1e-4) if w.IsClosed()]
                ws.sort(key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
                f = cq.Face.makeFromWires(ws[0], ws[1:])
                if not BRepCheck_Analyzer(f.wrapped).IsValid() or (want is not None and not (0.6 * want - 2 < f.Area() < 1.5 * want + 2)):
                    raise ValueError(f'not valid, area {f.Area():.1f}')
                faces.append(f)
            except Exception as e:
                bad.append(r)
                log(f'level face of region {r} at {z:.2f} not made: {str(e)[:80]}')
                if os.environ.get('OAK_DBG'):
                    es = [(ci, p) for ci in mine for p in at(ci, z) if drawn(p)]
                    wsa = cq.Wire.combine([_edge(p, z) for ci, p in es], tol=1e-4)
                    log(f'   chains {[(ci, chains[ci]["pair"], len(chains[ci]["pieces"]), bool(chains[ci].get("raw"))) for ci in mine]}')
                    for w in wsa:
                        try:
                            fa = cq.Face.makeFromWires(w); log(f'   wire closed {w.IsClosed()} edges {len(w.Edges())} area {fa.Area():.1f} valid {BRepCheck_Analyzer(fa.wrapped).IsValid()} at {w.Center().toTuple()}')
                        except Exception as e2:
                            log(f'   wire closed {w.IsClosed()} edges {len(w.Edges())} {e2}')
                break
    if bad:
        return None, 'level faces', sorted(set(bad))
    heights = sorted(set(float(z) for z in list(top) + list(bot)))
    for ci, c in enumerate(chains):
        for z0, z1 in _walls_of(rec, c):
            if not leaning:
                for p in c['pieces']:
                    faces += _walls(p, z0, z1)
                continue
            cuts = [z0]                                      # where another wall starts or ends, an edge can bend
            for z in heights:
                if cuts[-1] + 0.05 < z < z1 - 0.05:          # (two levels a hair apart: one cut)
                    cuts.append(z)
            cuts.append(z1)
            for za, zb in zip(cuts[:-1], cuts[1:]):
                for pa, pb in zip(at(ci, za), at(ci, zb)):
                    faces += _wall_faces(pa, pb, za, zb)
    s = BRepBuilderAPI_Sewing(1e-3)
    for f in faces:
        s.Add(f.wrapped)
    s.Perform()
    solids = []
    ex = TopExp_Explorer(s.SewedShape(), TopAbs_SHELL)
    while ex.More():
        try:
            so = cq.Shape.cast(ShapeFix_Solid().SolidFromShell(TopoDS.Shell_s(ex.Current())))
            if so.isValid() and so.Volume() > 1e-6:
                solids.append(so)
        except Exception:
            pass
        ex.Next()
    if not solids or s.NbFreeEdges():
        for i in range(1, min(s.NbFreeEdges(), 8) + 1):      # where, for whoever reads the log
            e = cq.Edge(s.FreeEdge(i))
            a, b = e.startPoint(), e.endPoint()
            log(f'open edge {e.geomType()} ({a.x:.2f}, {a.y:.2f}, {a.z:.2f}) to ({b.x:.2f}, {b.y:.2f}, {b.z:.2f})')
        return None, f'not closed ({s.NbFreeEdges()} open edges)', []
    body = max(solids, key=lambda q: q.Volume())
    if len(solids) > 1 and not rec.get('whole') and any(_is_patch(rec, r) for r in range(len(regs))):
        # an island inside a region under a surface (a pocket's floor inside its rounded rim) is its own solid until
        # that region's body joins it to the rest: kept
        return cq.Compound.makeCompound([q for q in solids if q.Volume() > 1.0]), '', []
    if rec.get('whole'):                                     # one side of a part seen from several: all of it, also where
        want = sum(a * (span(r)[1] - span(r)[0]) for r, a in enumerate(rec.get('areas') or []) if any(r in c['pair'] for c in chains))
        got = sum(q.Volume() for q in solids)
        if want and got < 0.85 * want:                       # bodies that only touch along an edge do not sew
            try:                                             # into shells: the kernel builds the volumes from the faces
                from OCP.BOPAlgo import BOPAlgo_MakerVolume
                from OCP.TopTools import TopTools_ListOfShape
                mv, ls = BOPAlgo_MakerVolume(), TopTools_ListOfShape()
                for f in faces:
                    ls.Append(f.wrapped)
                mv.SetArguments(ls)
                mv.SetIntersect(True)
                mv.SetAvoidInternalShapes(True)
                mv.Perform()
                v = None if mv.HasErrors() else cq.Shape.cast(mv.Shape())
                if v is not None and v.isValid() and got * 1.05 < v.Volume() < 1.15 * want:
                    return v, '', []
            except Exception:
                pass
        if len(solids) > 1:
            return cq.Compound.makeCompound(solids), '', []
    try:
        from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
        u = ShapeUpgrade_UnifySameDomain(body.wrapped, True, True, True)   # faces on one plane or one cylinder become one
        u.SetLinearTolerance(2e-3)                           # the design script holds its points with 4 decimals: a wall
        u.SetAngularTolerance(1e-3)                          # drawn in two pieces is still one wall
        u.Build()
        c = cq.Shape.cast(u.Shape())
        if c.isValid() and abs(c.Volume() - body.Volume()) < 1e-3 * body.Volume():
            body = c
    except Exception:
        pass
    return body, '', []


def sew_leaning(rec, log=lambda s: None):
    """sew() for a recipe with leaning walls: where a level face cannot be drawn from the leaning outlines (a small
    region between walls that lean different ways), the chains around it stand upright and it is sewn again; if it
    still does not close, everything stands upright."""
    chains = rec['chains']
    for _ in range(8):
        if not any(d for c in chains for d in c.get('draft') or []):
            break
        try:
            body, why, bad = sew(rec, lambda s: None)
        except Exception as e:
            body, why, bad = None, str(e)[:80], []
        if body is not None and body.isValid():
            return body, why, bad
        hit = [c for c in chains if any(c.get('draft') or []) and any(r in c['pair'] for r in bad)]
        if not hit:
            log(f'leaning walls did not sew ({why}): drawn upright')
            break
        for c in hit:
            c['draft'] = [None] * len(c['draft'])
    for c in chains:
        if c.get('draft'):
            c['draft'] = [None] * len(c['draft'])
    return sew(rec, log)


def _edge_mids(es):
    """The edges that have a middle, and those middles. 2.210: an edge of no length has none (the kernel raises), and
    one such edge in a part stopped the whole build where its edges were to be rounded."""
    ok_, mids = [], []
    for e in es:
        try:
            m = e.positionAt(0.5)
        except Exception:
            continue
        ok_.append(e)
        mids.append([m.x, m.y, m.z])
    return ok_, (np.array(mids) if mids else np.zeros((0, 3)))


def _same_edges(body, pts):
    """The body's edges whose middle is at one of the points."""
    es, mids = _edge_mids(body.Edges())
    out = []
    for q in pts:
        if not len(mids):
            break
        d = np.linalg.norm(mids - np.asarray(q, float), axis=1)
        k = int(np.argmin(d))
        if d[k] < 0.05 and es[k] not in out:
            out.append(es[k])
    return out


def add_rounds(body, rounds, log=lambda s: None):
    """Each {'r', 'at': [edge middles]} as a real round: the group at once, else each run of connected edges."""
    for g in rounds:
        g['built'] = 0
        es = _same_edges(body, g['at'])
        if not es:
            continue
        cut = (lambda b_, es_: b_.chamfer(float(g['r']), None, es_)) if g.get('chamfer') else (lambda b_, es_: b_.fillet(float(g['r']), es_))
        try:
            nb = cut(body, es)
            if nb.isValid() and len(nb.Solids()) == 1:
                body, g['built'] = nb, len(es)
                continue
        except Exception:
            pass
        key = lambda v: (round(v.x, 3), round(v.y, 3), round(v.z, 3))
        ends = [{key(e.startPoint()), key(e.endPoint())} for e in es]
        comp = list(range(len(es)))
        changed = True
        while changed:
            changed = False
            for i in range(len(es)):
                for j in range(i):
                    if comp[i] != comp[j] and ends[i] & ends[j]:
                        old = comp[i]
                        comp = [comp[j] if c == old else c for c in comp]
                        changed = True
        mids = [e.positionAt(0.5) for e in es]
        for cid in sorted(set(comp)):
            cur = _same_edges(body, [(mids[i].x, mids[i].y, mids[i].z) for i in range(len(es)) if comp[i] == cid])
            if not cur:
                continue
            try:
                nb = cut(body, cur)
                if nb.isValid() and len(nb.Solids()) == 1:
                    body = nb
                    g['built'] += len(cur)
            except Exception:
                pass
        if not g['built']:
            log(f"{'chamfer' if g.get('chamfer') else 'round'} of {g['r']} mm on {len(es)} edges not built")
    return body


def round_edges(body, rounds, log=lambda s: None, seconds=60.0, share=0.0):
    """Rounds on a finished part, one edge at a time, the biggest radius and the longest edge first (2.98). Each
    {'r', 'inside', 'at': [edge middles]} gets 'built' = how many of its edges were rounded. An edge whose round the
    kernel cannot build (mostly a very short edge next to its end) stays sharp, and so does the rest once the time is up.
    With share, a size is given up as soon as fewer than that share of its edges can still be rounded."""
    import time
    t0 = time.time()
    jobs = sorted(((float(g['r']), k, i) for k, g in enumerate(rounds) for i in range(len(g['at']))), key=lambda q: -q[0])
    for g in rounds:
        g['built'], g['done'] = 0, []
    left = [len(g['at']) for g in rounds]
    for r, k, i in jobs:
        left[k] -= 1
        if rounds[k]['built'] + left[k] + 1 < share * len(rounds[k]['at']):
            continue
        if time.time() - t0 > seconds:
            log(f'rounds: out of time after {seconds:.0f} s, the rest stay sharp')
            break
        q = np.asarray(rounds[k]['at'][i], float)
        es, mids = _edge_mids([e for e in body.Edges() if e.geomType() == 'LINE'])
        if not es:
            break
        d = np.linalg.norm(mids - q, axis=1)
        j = int(np.argmin(d))
        if d[j] > 0.5:
            continue
        try:
            nb = body.fillet(r, [es[j]])
            if nb.isValid() and len(nb.Solids()) == 1 and abs(nb.Volume() - body.Volume()) < r * r * es[j].Length() + 1e-6:   # a round takes 0.215 r2 per mm; it may run on along the edges in line with it
                body = nb.Solids()[0]
                rounds[k]['built'] += 1
                rounds[k]['done'].append(i)
        except Exception:
            pass
    return body


def _on_sides(c, sides):
    """A point given by its place along each side's own direction (the levels of that side), in the part's frame."""
    Z = np.array([np.asarray(r['R'], float)[2] for r in sides[:3]])
    return np.linalg.solve(Z, np.asarray(c, float)).tolist()


def cut_side_holes(body, holes, log=lambda s: None):
    import cadquery as cq
    for h in holes:
        h['cut'] = False
        p, a = np.asarray(h['p'], float), np.asarray(h['a'], float)
        whole = body
        if h.get('plug'):                                    # an opening drawn with corners where the scan has a round hole: closed, then drilled
            try:
                pb = body.fuse(cq.Solid.makeCylinder(float(h['plug']), float(h['len']), cq.Vector(*p.tolist()), cq.Vector(*a.tolist()))).clean()
                if not (pb.isValid() and len(pb.Solids()) == 1):
                    continue
                body = pb.Solids()[0]
            except Exception:
                continue
        more0 = more1 = 0.0
        if h['through'] and not h.get('plug') and 'holethrough' not in os.environ.get('OAK_OFF', ''):
            # 2.210: a hole that goes through its wall goes through it whatever the wall's thickness: after a size
            # was changed in the design script (the wall made 10 mm thicker) the hole stopped inside the wall, at
            # its old length. Where the part is solid on the hole's axis past an end, the hole runs on to the air.
            try:
                ins_ = lambda t: body.isInside(cq.Vector(*(p + t * a).tolist()))
                L_ = float(h['len'])
                if h.get('air') is None:                     # (the build itself: which ends came out into the air is kept with the hole; an end against other material stays there)
                    h['air'] = [not ins_(-0.6), not ins_(L_ + 0.6)]
                elif h['air'][1] and ins_(L_ + 0.6):
                    more1 = 0.6
                    while more1 < 80.0 and ins_(L_ + more1 + 0.25):
                        more1 += 0.25
                if h['air'][0] and ins_(-0.6):
                    more0 = 0.6
                    while more0 < 80.0 and ins_(-more0 - 0.25):
                        more0 += 0.25
                if more0 or more1:
                    log(f"side hole d {2 * h['r']:.2f} goes through its wall: run on {more0 + more1:.1f} mm to where the part ends now")
            except Exception:
                more0 = more1 = 0.0
        for e0, e1, dr in ((0.5, 0.5 if h['through'] else 0.0, 0.0), (0.9, 0.3 if h['through'] else 0.0, 0.0), (0.5, 0.5 if h['through'] else 0.0, 0.02)):
            try:
                e0, e1 = e0 + more0, e1 + more1
                cyl = cq.Solid.makeCylinder(float(h['r']) + dr, float(h['len']) + e0 + e1, cq.Vector(*(p - e0 * a).tolist()), cq.Vector(*a.tolist()))
                nb = body.cut(cyl)
                if nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume() and (not h.get('plug') or len(nb.Faces()) <= len(whole.Faces())):
                    body, h['cut'] = nb.Solids()[0], True
                    break
            except Exception:
                pass
        if not h['cut']:
            body = whole
            if not h.get('plug'):
                log(f"side hole left out, its cut failed: d {2 * h['r']:.2f}, depth {h['len']:.1f}")
    return body


def add_studs(body, rec, log=lambda s: None):
    """Round things that stand on a face or are sunk into one (a stud, a round boss, a round pocket), each added or cut
    as one cylinder between two of the part's levels: {'c', 'r', 'side' (0 top, 1 bottom), 'lo', 'hi' (levels)}."""
    import cadquery as cq
    for g in rec.get('studs') or []:
        g['built'] = False
        zs = rec['bot' if g['side'] else 'top']
        z0, z1 = sorted((float(zs[g['lo']]), float(zs[g['hi']])))
        add = (zs[g['hi']] > zs[g['lo']]) != bool(g['side'])  # stands out of the part (else: sunk into it)
        try:
            cyl = cq.Solid.makeCylinder(float(g['r']), z1 - z0, cq.Vector(float(g['c'][0]), float(g['c'][1]), z0), cq.Vector(0, 0, 1))
            nb = body.fuse(cyl).clean() if add else body.cut(cyl)
            if nb.isValid() and len(nb.Solids()) == 1 and (nb.Volume() > body.Volume() if add else 0 < nb.Volume() < body.Volume()):
                body, g['built'] = nb.Solids()[0], True
        except Exception:
            pass
        if not g['built']:
            log(f"round {'stud' if add else 'pocket'} of d {2 * g['r']:.2f} left out: it would not join")
    return body


SEATS = 'seats' not in os.environ.get('OAK_OFF', '')


def seat_holes(reg, regs, tz, bz, m, P, Np, log=lambda s: None):
    """Upright round holes with a seat: a counterbore (a wider, flat-floored step at the mouth) or a countersink (a cone
    at the mouth), at one end or both. A seat is a ring a few tenths wide, less than the map's cells show: as levels it
    came out as a pocket of the wrong size, with or without its hole (2.128). Read from the scan's own points instead:
    every wall point's normal points at its hole's axis, so the axes are where those lines cross; about each axis the
    points give the radii, where each starts and ends, and the cone. A hole with a seat is a feature of its own, as a
    designer makes it (one hole with its seat): its cells go back to the face it is drilled in, and it is cut as
    cylinders and cones. Returns (reg, [{'c', 'r', 'top', 'bot' (the levels of the face it is in), 'depth', 'through',
    'open' (1: from the top, -1: from underneath), 'seats': [{'end', 'kind' ('cb', 'cs'), 'r' (at the face), 'depth'}]}])."""
    S = _S()
    if not SEATS:
        return reg, []
    res, lo = m['res'], m['lo']
    reg, out = reg.copy(), []
    h2 = np.hypot(Np[:, 0], Np[:, 1])
    ok = h2 > 0.4                                            # walls and cones (a cone's normal leans up to 65 degrees)
    Q, Z, NZ = P[ok, :2], P[ok, 2], Np[ok, 2]
    N2 = Np[ok, :2] / h2[ok, None]
    up = np.abs(NZ) < 0.2
    g = 0.2
    ny, nx = int(math.ceil(reg.shape[0] * res / g)) + 2, int(math.ceil(reg.shape[1] * res / g)) + 2
    o = np.array([lo[0] - res, lo[1] - res])
    acc = np.zeros(ny * nx)
    for t in np.arange(0.5, 8.01, 0.15):                     # where the normals of wall points cross: axes of holes (of any radius, and of all of a hole's steps)
        ij = np.floor((Q[up] + t * N2[up] - o) / g).astype(int)
        k = (ij[:, 0] >= 0) & (ij[:, 0] < nx) & (ij[:, 1] >= 0) & (ij[:, 1] < ny)
        acc += np.bincount(ij[k, 1] * nx + ij[k, 0], minlength=ny * nx)
    acc = acc.reshape(ny, nx)
    sm = sum(np.roll(np.roll(acc, a, 0), b, 1) for a in (-1, 0, 1) for b in (-1, 0, 1))
    cand = []
    lim = max(60.0, 6.0 * float(np.median(sm[sm > 0])) if (sm > 0).any() else 60.0)
    work = sm.copy()
    while len(cand) < 300:
        i, j = np.unravel_index(int(work.argmax()), work.shape)
        if work[i, j] < lim:
            break
        cand.append(o + (np.array([j, i]) + 0.5) * g)
        work[max(i - 5, 0):i + 6, max(j - 5, 0):j + 6] = 0
    top, bot = m['top'], m['bot']
    ii, jj = np.indices(reg.shape)
    X, Y = lo[0] + (jj - 0.5) * res, lo[1] + (ii - 0.5) * res
    nope_ = []
    for c in cand:
        w = Q - c
        d = np.hypot(*w.T)
        near = (d < 9.0) & (d > 0.3)
        if near.sum() < 60:
            continue
        idx = np.where(near)[0]
        inw = -(N2[idx] * w[idx]).sum(1) / d[idx] > 0.97
        idx = idx[inw]
        if up[idx].sum() < 50:
            continue
        iu = idx[up[idx]]
        hist = np.bincount(np.round(d[iu] / 0.05).astype(int), minlength=200)
        k0 = int(hist.argmax())
        on = iu[np.abs(d[iu] - k0 * 0.05) < 0.12]
        if len(on) < 40:
            continue
        cc, r0, rms, _ = S.fit_circle(Q[on])
        if math.hypot(*(cc - c)) > 0.4 or rms > 0.1:
            continue
        if any(math.hypot(*(cc - c0_)) < r0_ for c0_, r0_ in nope_):
            continue
        w = Q - cc                                           # again about the fitted axis
        d = np.hypot(*w.T)
        idx = np.where((d < 9.0) & (d > 0.3))[0]
        idx = idx[-(N2[idx] * w[idx]).sum(1) / d[idx] > 0.985]
        ang = np.arctan2(w[idx, 1], w[idx, 0])
        full = lambda sel: len(np.unique(np.floor((ang[sel] + math.pi) / (2 * math.pi) * 24).astype(int) % 24)) >= 23
        u_ = up[idx]
        steps = []                                           # the cylinders about this axis: radius, from, to
        hist = np.bincount(np.round(d[idx][u_] / 0.05).astype(int), minlength=200).astype(float)
        hs = hist + np.roll(hist, 1) + np.roll(hist, -1)
        used = np.zeros(len(idx), bool)
        for _ in range(4):
            kb = int(hs.argmax())
            if hs[kb] < 30:
                break
            sel = u_ & (np.abs(d[idx] - kb * 0.05) < 0.1) & ~used
            hs[max(kb - 4, 0):kb + 5] = 0
            if sel.sum() < 30 or not full(sel):
                continue
            r_ = float(np.median(d[idx][sel]))
            sel = u_ & (np.abs(d[idx] - r_) < 0.08) & ~used
            if sel.sum() < 30 or not full(sel) or float(np.std(d[idx][sel])) > 0.05:
                continue
            za, zb_ = np.percentile(Z[idx][sel], [1, 99])
            if zb_ - za < 0.25:
                continue
            used |= sel
            steps.append([r_, float(za), float(zb_)])
        if not steps or len(steps) > 3:
            continue
        steps.sort(key=lambda s_: s_[0])
        drill = steps[0]
        if drill[0] > 8.0 or drill[0] < 0.5:
            continue
        rmax = max(s_[0] for s_ in steps)
        ring = (np.hypot(X - cc[0], Y - cc[1]) > rmax + 1.5 * res) & (np.hypot(X - cc[0], Y - cc[1]) < rmax + 4.5 * res) & (reg >= 0)
        if ring.sum() < 8:
            continue
        ks, cn = np.unique(reg[ring], return_counts=True)
        r_host = int(ks[np.argmax(cn)])
        if cn.max() < 0.8 * ring.sum():                      # in one face of the part, not across a step
            continue
        zt, zb0 = float(tz[regs[r_host][0]]), float(bz[regs[r_host][1]])
        seats, bad = [], False
        z_lo, z_hi = drill[1], drill[2]
        for s_ in steps[1:]:                                 # a wider step: a counterbore, from one of the host face's two sides
            if abs(s_[2] - zt) < 0.3 and abs(s_[1] - z_hi) < 0.4 and not any(q['end'] == 1 for q in seats):
                seats.append({'end': 1, 'kind': 'cb', 'r': s_[0], 'depth': zt - s_[1]})
                z_hi = zt
            elif abs(s_[1] - zb0) < 0.3 and abs(s_[2] - z_lo) < 0.4 and not any(q['end'] == -1 for q in seats):
                seats.append({'end': -1, 'kind': 'cb', 'r': s_[0], 'depth': s_[2] - zb0})
                z_lo = zb0
            else:
                bad = True
        if bad:
            continue
        cone = ~u_ & (np.abs(NZ[idx]) < 0.95) & (d[idx] > drill[0] - 0.1) & (d[idx] < 3.0 * drill[0] + 3.0)
        for end, zf, ze in ((1, zt, z_hi), (-1, zb0, z_lo)):  # a cone between the hole and the face: a countersink (a chamfered mouth is a small one)
            if any(q['end'] == end for q in seats):
                continue
            sel = cone & (np.sign(NZ[idx]) == end) & (end * (Z[idx] - ze) > -0.15) & (end * (zf - Z[idx]) > -0.15)
            if sel.sum() < 30 or not full(sel):
                continue
            a_, b_ = np.polyfit(Z[idx][sel], d[idx][sel], 1)  # r = a z + b
            if not (0.25 < end * a_ < 4.0) or float(np.std(d[idx][sel] - a_ * Z[idx][sel] - b_)) > 0.08:
                continue
            r_m = a_ * zf + b_
            dep = (r_m - drill[0]) / abs(a_)
            if r_m - drill[0] < 0.25 or dep < 0.2 or dep > abs(zf - (z_lo if end == 1 else z_hi)) + 0.3:
                continue
            # 2.172: the cone's own points must reach the face. A chamfered mouth at the floor of a counterbore that is
            # open to one side (no step found) was drawn on up to the face 4 mm above: a countersink of d 12 (the motor plate)
            if 'seatreach' not in os.environ.get('OAK_OFF', '') and float(np.min(end * (zf - Z[idx][sel]))) > max(0.3, 0.25 * dep):
                continue
            if abs(math.degrees(math.atan(abs(a_))) - 45.0) < 1.5:   # a countersink of 90 degrees, as nearly all are
                dep = r_m - drill[0]
            seats.append({'end': end, 'kind': 'cs', 'r': float(r_m), 'depth': float(dep)})
            if end == 1:
                z_hi = zt
            else:
                z_lo = zb0
        if not seats:
            continue
        opens_top, opens_bot = abs(z_hi - zt) < 0.3, abs(z_lo - zb0) < 0.3
        if not (opens_top or opens_bot):
            continue
        if opens_top != opens_bot and 'seatfloor' not in os.environ.get('OAK_OFF', ''):
            # 2.172: a hole that ends in the part, with a level floor around that end and none in it: it opens into a
            # pocket this reading knows nothing of (a counterbore open to one side). The levels draw that hole and its pocket
            ze_ = z_lo if opens_top else z_hi
            dd_ = np.hypot(P[:, 0] - cc[0], P[:, 1] - cc[1])
            lv_ = (np.abs(Np[:, 2]) > 0.9) & (np.abs(P[:, 2] - ze_) < 0.8)   # (the wall ends where a chamfered mouth begins)
            per_ = float(m['A'].sum()) / len(P)
            in_ = int((lv_ & (dd_ < 0.7 * drill[0])).sum()) * per_ / (math.pi * (0.7 * drill[0]) ** 2)
            ar_ = int((lv_ & (dd_ > drill[0] + 0.4) & (dd_ < drill[0] + 1.2)).sum()) * per_ / (math.pi * ((drill[0] + 1.2) ** 2 - (drill[0] + 0.4) ** 2))
            if in_ < 0.3 and ar_ > 0.5:
                nope_.append((cc, float(drill[0])))          # (and no other reading of this hole either)
                continue
        g_ = {'c': [float(cc[0]), float(cc[1])], 'r': float(drill[0]), 'top': int(regs[r_host][0]), 'bot': int(regs[r_host][1]), 'depth': float(z_hi - z_lo),
              'through': bool(opens_top and opens_bot), 'open': 1 if opens_top else -1, 'seats': seats}
        if any(math.hypot(g_['c'][0] - h['c'][0], g_['c'][1] - h['c'][1]) < g_['r'] + h['r'] + 0.5 for h in out):
            continue
        rs = max([g_['r']] + [q['r'] for q in seats])
        reg[(np.hypot(X - cc[0], Y - cc[1]) < rs + 1.5 * res) & (np.hypot(X - cc[0], Y - cc[1]) < rmax + 4.5 * res)] = r_host
        out.append(g_)
    for key in ('r',):                                       # holes of one size are one size, and so are their seats
        vals = sorted(out, key=lambda h: h['r'])
        i = 0
        while i < len(vals):
            j = i
            while j + 1 < len(vals) and vals[j + 1]['r'] - vals[i]['r'] < 0.06:
                j += 1
            same = [h for h in vals[i:j + 1]]
            sig = lambda h: tuple(sorted((q['end'] if h['through'] else 0, q['kind']) for q in h['seats']))
            for sg in {sig(h) for h in same}:
                grp = [h for h in same if sig(h) == sg]
                if all(abs(a['r'] - b['r']) < 0.08 and abs(a['depth'] - b['depth']) < 0.12 for h in grp for a in h['seats'] for b in grp[0]['seats'] if a['kind'] == b['kind'] and a['end'] == b['end']):
                    rm = float(np.mean([h['r'] for h in grp]))
                    for h in grp:
                        h['r'], h['size'] = rm, out.index(grp[0]) + 1
                    for q0 in grp[0]['seats']:
                        qs = [q for h in grp for q in h['seats'] if (q['kind'], q['end']) == (q0['kind'], q0['end'])]
                        rr, dd = float(np.mean([q['r'] for q in qs])), float(np.mean([q['depth'] for q in qs]))
                        for q in qs:
                            q['r'], q['depth'] = rr, dd
            i = j + 1
    for ax in (0, 1):                                        # centres in a row are in a row
        vals = sorted(out, key=lambda h: h['c'][ax])
        i = 0
        while i < len(vals):
            j = i
            while j + 1 < len(vals) and vals[j + 1]['c'][ax] - vals[i]['c'][ax] < 0.08:
                j += 1
            mean = float(np.mean([h['c'][ax] for h in vals[i:j + 1]]))
            for h in vals[i:j + 1]:
                h['c'][ax] = mean
            i = j + 1
    for h in out:
        log(f"a hole of d {2 * h['r']:.2f} with " + ' and '.join(f"a {'counterbore' if q['kind'] == 'cb' else 'countersink'} of d {2 * q['r']:.2f}, {q['depth']:.2f} deep, {'on top' if q['end'] == 1 else 'underneath'}" for q in h['seats'])
            + (', through the part' if h['through'] else f", {h['depth']:.2f} deep") + ': a feature of its own')
    return reg, out


def add_bores(body, rec, log=lambda s: None):
    """Holes with a seat (seat_holes): the drill as a cylinder, a counterbore as a wider cylinder, a countersink as a cone."""
    import cadquery as cq
    V = cq.Vector
    for g in rec.get('bores') or []:
        g['built'] = False
        try:
            x, y = float(g['c'][0]), float(g['c'][1])
            z0, z1, r = float(rec['bot'][g['bot']]), float(rec['top'][g['top']]), float(g['r'])
            if not g['through']:
                z0, z1 = (z1 - float(g['depth']), z1) if g['open'] == 1 else (z0, z0 + float(g['depth']))
            a0 = z0 - (0.5 if g['through'] or g['open'] == -1 else 0.0)
            a1 = z1 + (0.5 if g['through'] or g['open'] == 1 else 0.0)
            cut = cq.Solid.makeCylinder(r, a1 - a0, V(x, y, a0), V(0, 0, 1))
            for q in g['seats']:
                zf, e = (z1 if q['end'] == 1 else z0), float(q['end'])
                R, dp = float(q['r']), float(q['depth'])
                if q['kind'] == 'cb':
                    t = cq.Solid.makeCylinder(R, dp + 0.5, V(x, y, zf - e * dp), V(0, 0, e))
                else:
                    t = cq.Solid.makeCone(r, R, dp, V(x, y, zf - e * dp), V(0, 0, e)).fuse(cq.Solid.makeCylinder(R, 0.5, V(x, y, zf), V(0, 0, e)))
                cut = cut.fuse(t)
            nb = body.cut(cut).clean()
            if nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume():
                body, g['built'] = nb.Solids()[0], True
        except Exception:
            pass
        if not g['built']:
            log(f"hole of d {2 * g['r']:.2f} with its seat left out: the cut failed")
    return body


def add_leans(body, rec, log=lambda s: None):
    """Round faces whose axis leans a few degrees from the direction the levels stand along (leaning_rounds): a
    cylinder through 'o' along 'a' with radius 'r', cut through the whole part."""
    import cadquery as cq
    for g in rec.get('leans') or []:
        g['built'] = False
        try:
            bb = body.BoundingBox()
            if 'n' in g:                                     # a flat wall leaning along the same axis: the wedge beyond it
                n, d = np.array(g['n'], float), float(g['d'])
                h = math.hypot(n[0], n[1])
                us, ut = np.array([n[0], n[1], 0.0]) / h, np.array([-n[1], n[0], 0.0]) / h
                try:                                         # the wall starts on the outline's own wall when it ends within 0.02 of it (no hair-thin strip)
                    best_ = 0.0
                    for f in body.Faces():
                        if f.geomType() != 'PLANE' or f.Area() < 0.01:
                            continue
                        nf, cf = f.normalAt(), f.Center()
                        if abs(nf.x * us[0] + nf.y * us[1]) < 0.99999 or abs(nf.z) > 1e-4:
                            continue
                        tf = cf.x * ut[0] + cf.y * ut[1]
                        if not min(g['t']) - 0.5 <= tf <= max(g['t']) + 0.5:
                            continue
                        sf = cf.x * us[0] + cf.y * us[1]
                        for z_ in (bb.zmin, bb.zmax):
                            se = (d - n[2] * z_) / h
                            v = (sf - se) * (1.0 if float(g['s1']) > se else -1.0)
                            if -0.02 < v < -1e-7:            # (this wall would be left standing as a strip)
                                best_ = min(best_, v)
                    if best_ < 0:
                        d = d + (best_ - 0.001) * (1.0 if float(g['s1']) > (d - n[2] * bb.zmin) / h else -1.0) * h
                        g['d'] = round(float(d), 6)
                except Exception:
                    pass
                zb, zt = bb.zmin - 1.0, bb.zmax + 1.0
                at = lambda s_, z_: cq.Vector(*(s_ * us + float(g['t'][0]) * ut + np.array([0.0, 0.0, z_])))
                w = cq.Wire.makePolygon([at((d - n[2] * zb) / h, zb), at(float(g['s1']), zb), at(float(g['s1']), zt), at((d - n[2] * zt) / h, zt), at((d - n[2] * zb) / h, zb)])
                tool = cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(*((float(g['t'][1]) - float(g['t'][0])) * ut)))
                nb = body.cut(tool).clean()
                sol = sorted(nb.Solids(), key=lambda s: -s.Volume())
                if nb.isValid() and sol and sol[0].Volume() > 0.98 * nb.Volume() and nb.Volume() < body.Volume():
                    body, g['built'] = sol[0], True
                continue
            o, a, r = np.array(g['o'], float), np.array(g['a'], float), float(g['r'])
            if 'len' in g:                                   # a wall hollowed to a round along a level axis: that length of it
                nb = body.cut(cq.Solid.makeCylinder(r, float(g['len']), cq.Vector(*o), cq.Vector(*a))).clean()
                sol = sorted(nb.Solids(), key=lambda s: -s.Volume())
                if nb.isValid() and sol and sol[0].Volume() > 0.98 * nb.Volume() and nb.Volume() < body.Volume():
                    body, g['built'] = sol[0], True
                continue
            L_ = 2.0 * (bb.DiagonalLength + 10.0)
            p0 = o - a * L_ / 2
            nb = body.cut(cq.Solid.makeCylinder(r, L_, cq.Vector(*p0), cq.Vector(*a))).clean()
            sol = sorted(nb.Solids(), key=lambda s: -s.Volume())
            if nb.isValid() and sol and sol[0].Volume() > 0.98 * nb.Volume() and nb.Volume() < body.Volume():
                body, g['built'] = sol[0], True              # (a crumb beyond the round is none of the part's)
        except Exception:
            pass
        if not g['built']:
            log('leaning face left out: the cut failed')
    return body


def _hull(pts):
    """The convex outline of these plan points, counter-clockwise (monotone chain)."""
    p = sorted(set(map(tuple, np.round(pts, 6).tolist())))
    if len(p) < 3:
        return p
    cr = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for q in p:
        while len(lo) >= 2 and cr(lo[-2], lo[-1], q) <= 0:
            lo.pop()
        lo.append(q)
    for q in reversed(p):
        while len(up) >= 2 and cr(up[-2], up[-1], q) <= 0:
            up.pop()
        up.append(q)
    return lo[:-1] + up[:-1]


def add_turns(body, rec, log=lambda s: None):
    """Turned seats that lie in the part (lying_seats): the outline 'pts' ([along the axis, radius]) turned about the
    axis ('ax' 0: along x, 1: along y; through 'c' = [the other plan coordinate, height]) and cut out as one shape."""
    import cadquery as cq
    V = cq.Vector
    for g in rec.get('turns') or []:
        g['built'] = False
        try:
            h, z = float(g['c'][0]), float(g['c'][1])
            if 'dir' in g:                                   # the axis' direction in plan, degrees; 'c'[0] across it (2.168)
                ca, sa = math.cos(math.radians(float(g['dir']))), math.sin(math.radians(float(g['dir'])))
                at = lambda t, r: V(t * ca - h * sa, t * sa + h * ca, z + r)
            else:
                at = (lambda t, r: V(t, h, z + r)) if int(g['ax']) == 0 else (lambda t, r: V(h, t, z + r))
            pp = [(float(t), float(r)) for t, r in g['pts']]
            w = cq.Wire.makePolygon([at(pp[0][0], 0.0)] + [at(t, r) for t, r in pp] + [at(pp[-1][0], 0.0), at(pp[0][0], 0.0)])
            tool = cq.Solid.revolve(w, [], 360.0, at(0.0, 0.0), at(1.0, 0.0))
            nb = body.cut(tool).clean()
            if nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume():
                body, g['built'] = nb.Solids()[0], True
        except Exception:
            pass
        if not g['built']:
            log('turned seat left out: the cut failed')
    return body


def add_roofs(body, rec, log=lambda s: None):
    """Flat faces that slope gently, on top of one flat level of the part (a shallow roof of two planes that meet in a
    ridge): the level's block is cut by each plane. {'side' (0 top, 1 bottom), 'planes' [[a, b, c]: z = a x + b y + c],
    'pts' (a point of each plane's face, in plan), 'convex' (a ridge; else a valley)}. With 'lo' (a level's number) it
    is a ramp from that level up to the face: one plane, and the block is cut only down to that level."""
    import cadquery as cq
    for g in rec.get('roofs') or []:
        g['built'] = False
        up = -1.0 if g['side'] else 1.0
        try:
            flat = [f for f in body.Faces() if f.geomType() == 'PLANE' and abs(abs(f.normalAt().z) - 1.0) < 1e-9]
            faces = []
            for x, y in g['pts']:
                on = [f for f in flat if f.distance(cq.Vertex.makeVertex(float(x), float(y), f.Center().z)) < 1e-6]
                if on:
                    f = max(on, key=lambda f: up * f.Center().z)
                    if not any(f.isSame(q) for q in faces):
                        faces.append(f)
            if not faces:
                continue
            zc = up * max(up * f.Center().z for f in faces)
            bb = body.BoundingBox()
            x0, x1, y0, y1 = bb.xmin - 5.0, bb.xmax + 5.0, bb.ymin - 5.0, bb.ymax + 5.0
            hs = [a * x + b * y + c for a, b, c in g['planes'] for x in (x0, x1) for y in (y0, y1)]
            far = max(abs(zc - h) for h in hs) + 10.0
            col = None
            for f in faces:                                  # the block under each of the level's faces
                cf = cq.Face.makeFromWires(f.outerWire(), f.innerWires())
                # (a ramp, 'lo': only down to the level at its foot, so that what lies past the foot ends flush with that level)
                deep = far if g.get('lo') is None else abs(zc - float(rec['bot' if g['side'] else 'top'][g['lo']]))
                pr = cq.Solid.extrudeLinear(cf.moved(cq.Location(cq.Vector(0, 0, up * 0.5))), cq.Vector(0, 0, -up * (deep + 0.5)))
                col = pr if col is None else col.fuse(pr)
            halves = []
            for a, b, c in g['planes']:                      # all that lies beyond the plane
                w = cq.Wire.makePolygon([cq.Vector(x, y, a * x + b * y + c) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0))])
                halves.append(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 0, up * 2.0 * far)))
            if g['convex']:
                nb = body
                for h in halves:
                    nb = nb.cut(col.intersect(h))
            else:
                cut = col
                for h in halves:
                    cut = cut.intersect(h)
                nb = body.cut(cut)
            nb = nb.clean()
            if nb.isValid() and len(nb.Solids()) == 1 and 0.5 * body.Volume() < nb.Volume() < body.Volume():
                body, g['built'] = nb.Solids()[0], True
                log((f"a ramp: the block under the level's face cut by its plane, part now {len(body.Faces())} faces") if g.get('lo') is not None else
                    f"a face of {len(g['planes'])} flat faces that slope gently and meet in a {'ridge' if g['convex'] else 'valley'}: the level's block cut by each plane, part now {len(body.Faces())} faces")
        except Exception as e:
            log(f'gently sloping faces: {str(e)[:80]}')
        if not g['built']:
            log('gently sloping faces left flat: the cut failed')
    return body


def poly_corners(c_):
    """The corners of an opening of equal flat walls {'p' start, 'a' along, 'u' towards the middle of one wall, 'n' walls,
    'af' across the flats, 'len'}, at its start."""
    p_, a_, u_ = (np.asarray(c_[q], float) for q in ('p', 'a', 'u'))
    v_ = np.cross(a_, u_)
    n_ = int(c_['n'])
    rc = 0.5 * float(c_['af']) / math.cos(math.pi / n_)
    return [p_ + rc * (math.cos(t) * u_ + math.sin(t) * v_) for t in (math.pi / n_ + 2 * math.pi * k / n_ for k in range(n_))]


def poly_tool(cq, c_):
    pts = [cq.Vector(*q.tolist()) for q in poly_corners(c_)]
    return cq.Solid.extrudeLinear(cq.Face.makeFromWires(cq.Wire.makePolygon(pts + [pts[0]])), cq.Vector(*(np.asarray(c_['a'], float) * float(c_['len'])).tolist()))


def seat_ends(body, c_):
    """A nut's seat (flat_seats) as it lies in this body: its fill and its cut end on the flat faces of the body that
    the hole ends on, to the last digit (a hair off leaves slivers), and run along the way those faces look."""
    p_, a_, u_ = (np.asarray(c_[q], float) for q in ('p', 'a', 'u'))
    r_, t_, l_ = (float(v) for v in c_['plug'])
    s0, s1 = t_, t_ + l_
    m0, m1 = s0, float(c_['len']) - s1                       # how far the cut runs on past each end (into the air at a mouth)
    flat = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    at = lambda n_, q_: float((q_ - p_) @ n_) / float(a_ @ n_)
    hit = [(n_, q_) for n_, q_ in flat if abs(float(n_ @ a_)) > 0.999999 and min(abs(at(n_, q_) - s0), abs(at(n_, q_) - s1)) < 0.02]
    # (2.156: the face the hole itself ends on, not a second seat's floor a hair off the same height: the nearest to the axis first)
    hit.sort(key=lambda h_: float(np.linalg.norm((h_[1] - p_) - ((h_[1] - p_) @ a_) * a_)))
    if hit:
        n_ = hit[0][0]
        a_ = n_ if float(n_ @ a_) > 0 else -n_
        u_ = u_ - (u_ @ a_) * a_
        u_ /= np.linalg.norm(u_)
        e0 = e1 = None
        for n2, q2 in hit:
            s = at(n2, q2)
            if abs(s - s0) < 0.02 and e0 is None:
                s0, e0 = s, (n2 if float(n2 @ a_) > 0 else -n2)
            elif abs(s - s1) < 0.02 and e1 is None:
                s1, e1 = s, (n2 if float(n2 @ a_) > 0 else -n2)
        ends = [e0, e1]
    else:
        ends = [None, None]
    # 'ends': the way each end face looks (two faces of one body are parallel to a millionth only: the fill ends on each as it lies)
    return dict(c_, p=(p_ + (s0 - m0) * a_).tolist(), a=a_.tolist(), u=u_.tolist(), len=s1 + m1 - s0 + m0, plug=[r_, m0, s1 - s0], ends=ends)


def dome_cut(cq, body, c_):
    """2.204: a round boss cut to a ball between its flat end and the face it stands on: {'c': the ball's centre, 'r',
    'a': from the centre towards the flat end, 't0' / 't1': how far along a the flat end and the foot lie}. What the
    ball has outside the boss as drawn is added as a ring, and what the boss has outside the ball is taken away."""
    c, a = np.asarray(c_['c'], float), np.asarray(c_['a'], float)
    R, t0, t1 = float(c_['r']), float(c_['t0']), float(c_['t1'])
    ra, rb = math.sqrt(max(R * R - t0 * t0, 0.0)), math.sqrt(max(R * R - t1 * t1, 0.0))
    V = lambda q: cq.Vector(*np.asarray(q, float).tolist())
    ball = cq.Solid.makeSphere(R, V(c), cq.Vector(0, 0, 1), -90, 90, 360)
    slab = lambda r: cq.Solid.makeCylinder(r, t0 - t1, V(c + t1 * a), V(a))
    ring = ball.intersect(slab(rb + 1.0)).cut(cq.Solid.makeCylinder(ra, (t0 - t1) + 2.0, V(c + (t1 - 1.0) * a), V(a)))
    return body.fuse(ring).cut(slab(rb + 0.5).cut(ball)).clean()


def room_tool(cq, g, fills=None, keeps=None):
    """The tool for a box cut {'lo', 'hi'} with its optional 'turn' about z and (2.204) 'fillets': roundings left
    standing in the box's corners along one of its edges, each {'j': the axis square to the wall, 'at': 0 or 1 for the
    wall at lo or hi of it, 'q': the axis the rounding turns towards, 'end': 0 or 1 for that end, 'r'}. 'stay': the
    roundings of the boxes beside it, each with its own 'lo' and 'hi': they are not cut away where the boxes cross
    (two rooms meeting in a corner: each one's rounding runs on to the other's)."""
    lo, hi = np.asarray(g['lo'], float), np.asarray(g['hi'], float)
    tool = cq.Solid.makeBox(*(hi - lo).tolist(), cq.Vector(*lo.tolist()))

    def fill(lo, hi, fl):
        j, q, r = int(fl['j']), int(fl['q']), float(fl['r'])
        w = 3 - j - q
        sj, sq = (1.0 if not fl['at'] else -1.0), (1.0 if not fl['end'] else -1.0)
        cj, cq_ = (lo[j] if not fl['at'] else hi[j]), (lo[q] if not fl['end'] else hi[q])
        a0, a1 = np.zeros(3), np.zeros(3)
        a0[j], a0[q], a0[w] = min(cj, cj + sj * r), min(cq_, cq_ + sq * r), lo[w]
        a1[j], a1[q], a1[w] = max(cj, cj + sj * r), max(cq_, cq_ + sq * r), hi[w]
        c = np.zeros(3)
        c[j], c[q], c[w] = cj + sj * r, cq_ + sq * r, lo[w] - 0.5
        d = np.zeros(3)
        d[w] = 1.0
        return cq.Solid.makeBox(*(a1 - a0).tolist(), cq.Vector(*a0.tolist())).cut(cq.Solid.makeCylinder(r, hi[w] - lo[w] + 1.0, cq.Vector(*c.tolist()), cq.Vector(*d.tolist())))
    wide_ = 'roomwide' not in os.environ.get('OAK_OFF', '')
    prisms, quads = [], []
    for fl in g.get('fillets') or []:
        tool = tool.cut(fill(lo, hi, fl))
        if keeps is not None:
            keeps.append(fill(lo, hi, fl))
        if fills is not None and wide_ and (abs(float(fl['r']) - (hi[int(fl['j'])] - lo[int(fl['j'])])) <= 0.01 or (float(fl['r']) < hi[int(fl['j'])] - lo[int(fl['j'])] and 'roomfill' not in os.environ.get('OAK_OFF', ''))):
            l2, h2 = lo.copy(), hi.copy()                    # (not in the wide corners: there the rounding is turned)
            for f2 in g['fillets']:
                if int(f2['j']) == int(fl['j']) and f2['at'] == fl['at'] and int(f2['q']) == 3 - int(fl['j']) - int(fl['q']) and float(f2['r']) > hi[int(fl['j'])] - lo[int(fl['j'])] + 0.01:
                    if not f2['end']:
                        l2[int(f2['q'])] += float(f2['r'])
                    else:
                        h2[int(f2['q'])] -= float(f2['r'])
            if 'endflush' not in os.environ.get('OAK_OFF', ''):
                # 1.7: where the wall ends rounded at a gap ('ends'), the rounding under the lip runs half a millimetre on
                # past the gap's wall: no lip is over it there, and fill_hangs cuts it off at the part's own wall. Ended
                # at the room's end it stood a few millionths short of that wall, and a face that narrow was left.
                w2, q2 = 3 - int(fl['j']) - int(fl['q']), int(fl['q'])
                for en in g.get('ends') or []:
                    if int(en['j']) == int(fl['j']) and en['at'] == fl['at'] and int(en['q']) == w2 and en.get('et') is not None and q2 == 3 - int(en['j']) - int(en['q']):
                        ca, cb = ((lo[q2], lo[q2] + float(fl['r'])) if not fl['end'] else (hi[q2] - float(fl['r']), hi[q2]))
                        if ca >= float(en['z0']) - 0.01 and cb <= float(en['z1']) + 0.01:
                            if not en['end']:
                                l2[w2] = min(l2[w2], float(en['et']) - 0.5)
                            else:
                                h2[w2] = max(h2[w2], float(en['et']) + 0.5)
            if (h2 - l2).min() > 0.01:
                prisms.append(fill(l2, h2, fl))              # (2.206: a rounding that reaches past the box, on into the opening: what of it the opening lacks is put there, 'fills')
    for fl in g.get('stay') or []:
        tool = tool.cut(fill(np.asarray(fl['lo'], float), np.asarray(fl['hi'], float), fl))
        if keeps is not None:
            keeps.append(fill(np.asarray(fl['lo'], float), np.asarray(fl['hi'], float), fl))
    # 2.206: a rounding wider than the box is deep (the corner of a pocket milled with a wide cutter, where two rooms
    # meet): the box alone leaves what stands between the two boxes and the rounding. The corner is one turned shape:
    # the rounding's own cylinder, with the roundings at the wall's two ends (floor, lip) carried round it.
    for fl in g.get('fillets') or []:
        j, q, r = int(fl['j']), int(fl['q']), float(fl['r'])
        if r <= hi[j] - lo[j] + 0.01 or not wide_:
            continue
        w = 3 - j - q
        sj, sq = (1.0 if not fl['at'] else -1.0), (1.0 if not fl['end'] else -1.0)
        cj, cq_ = (lo[j] if not fl['at'] else hi[j]), (lo[q] if not fl['end'] else hi[q])
        L = float(hi[w] - lo[w])
        re = [0.0, 0.0]
        for f2 in g['fillets']:
            if int(f2['j']) == j and f2['at'] == fl['at'] and int(f2['q']) == w:
                re[int(f2['end'])] = min(float(f2['r']), r - 0.05)
        if re[0] + re[1] > L - 0.05 or 'roomfill' in os.environ.get('OAK_OFF', ''):   # (2.210: only when the two do not both fit in the height: a low room under a gap has one, and it is the wall's own size)
            re = [min(v_, 0.5 * L - 0.05) for v_ in re]
        c, x, y = np.zeros(3), np.zeros(3), np.zeros(3)
        c[j], c[q], c[w] = cj + sj * r, cq_ + sq * r, lo[w]
        x[j], y[w] = -sj, 1.0
        pl = cq.Plane(origin=tuple(c.tolist()), xDir=tuple(x.tolist()), normal=tuple(np.cross(x, y).tolist()))
        k = 1.0 - math.sqrt(0.5)
        wp = cq.Workplane(pl).moveTo(0.0, 0.0).lineTo(r - re[0], 0.0)
        wp = wp.threePointArc((r - re[0] * k, re[0] * k), (r, re[0])) if re[0] else wp
        wp = wp.lineTo(r, L - re[1])
        wp = wp.threePointArc((r - re[1] * k, L - re[1] * k), (r - re[1], L)) if re[1] else wp
        rnd = wp.lineTo(0.0, L).close().revolve(360.0, (0, 0, 0), (0, 1, 0)).val()
        a0, a1 = np.zeros(3), np.zeros(3)
        a0[j], a0[q], a0[w] = min(cj, cj + sj * r), min(cq_, cq_ + sq * r), lo[w]
        a1[j], a1[q], a1[w] = max(cj, cj + sj * r), max(cq_, cq_ + sq * r), hi[w]
        quad = cq.Solid.makeBox(*(a1 - a0).tolist(), cq.Vector(*a0.tolist()))
        tool = tool.cut(quad).fuse(rnd.intersect(quad)).clean()
        quads.append(quad)
        if fills is not None:                                # (the rounding at the floor or under the lip, carried round the corner: down to where it meets the floor in the opening)
            for e_ in (0, 1):
                if re[e_]:
                    b0, b1 = a0.copy(), a1.copy()
                    b0[w], b1[w] = (lo[w], lo[w] + re[e_]) if not e_ else (hi[w] - re[e_], hi[w])
                    if g.get('low') and 'roomfill' not in os.environ.get('OAK_OFF', ''):   # (2.210: a low room under a gap, over its whole height: there the corner stands in the open, and what lay between its round wall and the part's straight one above the rounding was left as a strip 0.02 wide)
                        b0[w], b1[w] = lo[w], hi[w]
                    fills.append(quad.cut(rnd).intersect(cq.Solid.makeBox(*(b1 - b0).tolist(), cq.Vector(*b0.tolist()))))
        # the wall it turns into, when that is only a stub with no room of its own ('stub': how long): cut as deep as this box
        if fl.get('stub'):
            t, dp = float(fl['stub']), float(hi[j] - lo[j])
            b0, b1 = np.zeros(3), np.zeros(3)
            b0[j], b0[q], b0[w] = min(cj + sj * r, cj + sj * (r + t)), min(cq_, cq_ + sq * dp), lo[w]
            b1[j], b1[q], b1[w] = max(cj + sj * r, cj + sj * (r + t)), max(cq_, cq_ + sq * dp), hi[w]
            sb = cq.Solid.makeBox(*(b1 - b0).tolist(), cq.Vector(*b0.tolist()))
            for e_ in (0, 1):
                if re[e_]:
                    f2 = fill(b0, b1, {'j': q, 'at': 0 if sq > 0 else 1, 'q': w, 'end': e_, 'r': re[e_]})
                    sb = sb.cut(f2)
                    if fills is not None and re[e_] > dp - 0.01:
                        fills.append(f2)
            tool = tool.fuse(sb).clean()
    if fills is not None:
        fills += prisms
    for en in g.get('ends') or []:                           # 2.211: the wall's end at a gap, rounded: what stands outside that rounding goes too
        j, q, r = int(en['j']), int(en['q']), float(en['r'])
        sj, sg = (1.0 if not en['at'] else -1.0), (1.0 if en['end'] else -1.0)
        l2, h2 = np.zeros(3), np.zeros(3)
        l2[j], h2[j] = sorted((float(en['c']), float(en['c']) - sj * r))
        et = float(en.get('et', en['e']))
        l2[q], h2[q] = sorted((et, et - sg * r))
        l2[3 - j - q], h2[3 - j - q] = float(en['z0']), float(en['z1'])
        pc = fill(l2, h2, {'j': j, 'at': 1 if sj > 0 else 0, 'q': q, 'end': en['end'], 'r': r})
        if en.get('et') is not None:                         # (2.212: and on past the gap's wall, into the gap's air: the piece then has no face lying on that wall)
            s0, s1 = l2.copy(), h2.copy()
            s0[q], s1[q] = sorted((et, et + sg * 0.5))
            pc = pc.fuse(cq.Solid.makeBox(*(s1 - s0).tolist(), cq.Vector(*s0.tolist()))).clean()
        tool = tool.fuse(pc)
        try:
            tool = tool.clean()
        except Exception:
            pass
    for p_ in g.get('posts') or []:                          # 2.206: round posts that stand in the room
        d = np.zeros(3)
        d[int(p_['a'])] = 1.0
        tool = tool.cut(cq.Solid.makeCylinder(float(p_['r']), float(p_['len']), cq.Vector(*[float(q) for q in p_['c']]), cq.Vector(*d.tolist())))
    if g.get('turn'):                                        # (a box square to faces that stand turned about the levels' direction)
        tool = tool.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), float(g['turn']))
        if fills:
            fills[:] = [f_.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), float(g['turn'])) for f_ in fills]
    return tool


def fill_hangs(cq, body, f_):
    """2.212: a rounding put back at a room's floor or under its lip ('fills' of room_tool) stands only where the part
    has material right under or right over it. A strip of it along one side with neither (the rounding under a lip,
    carried round a corner into a gap where no lip is) is cut off at the part's own flat wall there. The fill, what
    is left of it, or None."""
    try:
        B = f_.BoundingBox()
        box = [(B.xmin, B.xmax), (B.ymin, B.ymax)]
        ins = lambda x, y, z: body.isInside(cq.Vector(float(x), float(y), float(z)))
        for a in (0, 1):
            o = 1 - a
            ts = np.arange(box[a][0] + 0.125, box[a][1], 0.25)
            ss = np.arange(box[o][0] + 0.125, box[o][1], 0.25)
            if len(ts) < 3 or len(ss) < 2:
                continue
            xy = lambda t, s_: (t, s_) if a == 0 else (s_, t)
            held = [any(ins(*xy(t, s_), B.zmax + 0.25) or ins(*xy(t, s_), B.zmin - 0.25) for s_ in ss) for t in ts]
            if all(held) or not any(held):
                continue
            for side in (0, 1):                              # (a strip at the low or the high side)
                seq = held if not side else held[::-1]
                k = next(i for i, h_ in enumerate(seq) if h_)
                k9 = next(i for i, h_ in enumerate(seq[::-1]) if h_)   # (1.7: a strip at the other side too, a wall between two gaps, is no reason to leave this one)
                if 'endflush' in os.environ.get('OAK_OFF', ''):
                    k9 = 0
                if k == 0 or not all(seq[k:len(seq) - k9]):
                    continue
                edge = (box[a][0] + 0.25 * k) if not side else (box[a][1] - 0.25 * k)
                hit = None                                   # the part's flat wall that stands at the strip's edge
                for fc in body.Faces():
                    if fc.geomType() != 'PLANE':
                        continue
                    n_ = fc.normalAt()
                    if abs((n_.x, n_.y)[a]) < 0.9999:
                        continue
                    c_ = fc.Center()
                    x_ = fc.BoundingBox()
                    if abs((c_.x, c_.y)[a] - edge) < 0.3 and x_.zmax > B.zmin and x_.zmin < B.zmax and (x_.xmin, x_.ymin)[o] < box[o][1] and (x_.xmax, x_.ymax)[o] > box[o][0]:
                        if hit is None or abs((c_.x, c_.y)[a] - edge) < abs((hit[0].x, hit[0].y)[a] - edge):
                            hit = (c_, n_)
                if hit is None:
                    continue
                c_, n_ = hit
                out = -1.0 if not side else 1.0              # (towards the strip)
                sgn = 1.0 if (n_.x, n_.y)[a] * out > 0 else -1.0
                pl = cq.Plane(origin=(c_.x, c_.y, c_.z), normal=(sgn * n_.x, sgn * n_.y, sgn * n_.z))
                off = cq.Workplane(pl).rect(400.0, 400.0).extrude(50.0).val()
                f2 = f_.cut(off)
                if f2.isValid() and 1e-4 < f_.Volume() - f2.Volume():
                    f_ = f2 if f2.Volume() > 1e-4 else None
                    if f_ is None:
                        return None
                    if len(f_.Solids()) != 1:
                        f_ = max(f_.Solids(), key=lambda q: q.Volume())
                    else:
                        f_ = f_.Solids()[0]
    except Exception:
        pass
    return f_


def fill_up(cq, body, f_):
    """2.212: a rounding put back at a room's floor ends flat at the rounding's top. Where a level face of the part
    lies less than a millimetre above that top (the floor of a gap beside the pocket's corner), the part's own wall
    between the two stands a hundredth beside the room's, and the fill's top showed as a ledge that wide. The fill's
    flat top is drawn up to that face."""
    try:
        B = f_.BoundingBox()
        tops = [fc for fc in f_.Faces() if fc.geomType() == 'PLANE' and fc.normalAt().z > 0.999999 and abs(fc.Center().z - B.zmax) < 1e-6]
        if not tops:
            return f_
        zt = None
        for fc in body.Faces():
            if fc.geomType() != 'PLANE' or abs(fc.normalAt().z) < 0.999999:
                continue
            x_ = fc.BoundingBox()
            z_ = float(fc.Center().z)
            if B.zmax + 0.01 < z_ <= B.zmax + 1.0 and x_.xmin < B.xmax and x_.xmax > B.xmin and x_.ymin < B.ymax and x_.ymax > B.ymin and (zt is None or z_ < zt):
                zt = z_
        if zt is None:
            return f_
        f2 = f_
        for fc in tops:
            f2 = f2.fuse(cq.Solid.extrudeLinear(fc, cq.Vector(0, 0, zt - B.zmax)))
        f2 = f2.clean()
        if f2.isValid() and len(f2.Solids()) == 1 and f2.Volume() > f_.Volume():
            return f2.Solids()[0]
    except Exception:
        pass
    return f_


def room_whole(cq, body, g):
    """2.206: the round posts that stand in a room under a lip ('posts' of its cut) made whole: the part of each post's
    wall that looks into the room ('in': the walls' planes, each [axis, place, side]) over the height the scan shows
    it ('z0', 'z1'), as a ring 'ring' thick, joined on. What the levels drew of the post through the opening was a
    chord or a step; a hole in the post is further in than the ring and stays."""
    if g.get('fillets') and g.get('grp') and 'roomwide' not in os.environ.get('OAK_OFF', ''):
        try:
            fills = []
            room_tool(cq, g, fills)
            for f_ in fills:
                if f_.Volume() < 1e-4:
                    continue
                if 'fillhang' not in os.environ.get('OAK_OFF', ''):
                    f_ = fill_hangs(cq, body, f_)
                    if f_ is None or f_.Volume() < 1e-4:
                        continue
                if 'fillup' not in os.environ.get('OAK_OFF', ''):
                    f_ = fill_up(cq, body, f_)
                for tol_ in (None, 1e-4, 1e-3):              # (a join the kernel gets wrong comes back as next to nothing)
                    nb = (body.fuse(f_) if tol_ is None else body.fuse(f_, tol=tol_)).clean()
                    if nb.isValid() and len(nb.Solids()) == 1 and body.Volume() - 1e-6 <= nb.Volume() <= body.Volume() + f_.Volume() + 1e-6:
                        body = nb.Solids()[0]
                        break
        except Exception:
            pass
    keeps = []
    if any(p_.get('ring') for p_ in g.get('posts') or []) and (g.get('fillets') or g.get('stay')):
        try:
            room_tool(cq, dict(g, turn=0, posts=[]), None, keeps)
        except Exception:
            keeps = []
    for p_ in g.get('posts') or []:
        if not p_.get('ring'):
            continue
        try:
            a, r, t = int(p_['a']), float(p_['r']), float(p_['ring'])
            c, d = [float(q) for q in p_['c']], [0.0, 0.0, 0.0]
            c[a], d[a] = float(p_['z0']), 1.0
            L = float(p_['z1']) - float(p_['z0'])
            ring = cq.Solid.makeCylinder(r, L, cq.Vector(*c), cq.Vector(*d)).cut(cq.Solid.makeCylinder(r - t, L + 1.0, cq.Vector(*[c[i] - 0.5 * d[i] for i in range(3)]), cq.Vector(*d)))
            for ax, at, sd in p_.get('in') or []:
                lo, hi = [c[i] - r - 1.0 for i in range(3)], [c[i] + r + 1.0 for i in range(3)]
                lo[a], hi[a] = c[a] - 1.0, c[a] + L + 1.0
                if sd > 0:
                    lo[int(ax)] = float(at)
                else:
                    hi[int(ax)] = float(at)
                if hi[int(ax)] - lo[int(ax)] < 0.01:
                    ring = None
                    break
                ring = ring.intersect(cq.Solid.makeBox(*[hi[i] - lo[i] for i in range(3)], cq.Vector(*lo)))
            if ring is None or ring.Volume() < 0.01:
                continue
            # (what the levels drew of the post just outside its wall, a step or a chord, is cleared first)
            # (over the room's own height only: above it the lip stands round the post)
            ca = list(c)
            ca[a] = float(p_['c'][a]) + 0.5
            La = float(p_['len']) - 1.0
            air = cq.Solid.makeCylinder(r + 0.6, La, cq.Vector(*ca), cq.Vector(*d)).cut(cq.Solid.makeCylinder(r - 0.01, La + 1.0, cq.Vector(*[ca[i] - 0.5 * d[i] for i in range(3)]), cq.Vector(*d)))
            for ax, at, sd in p_.get('in') or []:
                lo, hi = [c[i] - r - 2.0 for i in range(3)], [c[i] + r + 2.0 for i in range(3)]
                lo[a], hi[a] = ca[a] - 1.0, ca[a] + La + 1.0
                if sd > 0:
                    lo[int(ax)] = float(at) + 0.3
                else:
                    hi[int(ax)] = float(at) - 0.3
                air = air.intersect(cq.Solid.makeBox(*[hi[i] - lo[i] for i in range(3)], cq.Vector(*lo)))
            for k_ in keeps:                                 # (the roundings at the floor and under the lip stand where they run into the post)
                air = air.cut(k_)
            if g.get('turn'):
                ring = ring.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), float(g['turn']))
                air = air.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), float(g['turn']))
            b2 = body.cut(air).clean()
            if not (b2.isValid() and len(b2.Solids()) == 1 and b2.Volume() > body.Volume() - air.Volume() - 1e-3):
                b2 = body
            for tol_ in (None, 1e-4, 1e-3):                  # (a join the kernel gets wrong comes back as next to nothing)
                nb = (b2.fuse(ring) if tol_ is None else b2.fuse(ring, tol=tol_)).clean()
                if nb.isValid() and len(nb.Solids()) == 1 and b2.Volume() - 1e-6 <= nb.Volume() <= b2.Volume() + ring.Volume() + 1e-6:
                    body = nb.Solids()[0]
                    break
            else:
                body = b2.Solids()[0] if b2 is not body else body
        except Exception:
            pass
    return body


def hair_faces(b_):
    """How many faces of a body are slivers: under 0.5 mm2 and under 0.05 mm wide."""
    n_ = 0
    for f_ in b_.Faces():
        if f_.Area() < 0.5:
            x_ = f_.BoundingBox()
            n_ += f_.Area() < 0.05 * max(x_.xlen, x_.ylen, x_.zlen, 1e-9)
    return n_


def cut_tidy(body, tool, fuzz=None, again=True):
    """body minus tool. When the plain cut brings faces under 0.5 mm2 (a face of no area where the tool's end lies
    on the floor), it is made again with a hair's width (0.001) counted as touching. 2.210, `fuzz`: the kernel is
    told to take faces closer than that as one (on a real scan the hidden faces lie a few hundredths off the
    part's own, and each such pair left a sliver)."""
    if fuzz:
        return body.copy().cut(tool.copy(), tol=fuzz).clean()   # (on copies: a cut with a tolerance leaves that tolerance on the edges of what it was given, and the next try on the same part then went another way)
    thin_ = lambda b_: sum(1 for f_ in b_.Faces() if f_.Area() < 0.5)
    nb = body.cut(tool).clean()
    if not nb.isValid() or thin_(nb) <= thin_(body) or not again:
        return nb
    try:
        n2 = body.copy().cut(tool.copy(), tol=1e-3).clean()
        if n2.isValid() and len(n2.Solids()) == 1 and abs(n2.Volume() - nb.Volume()) < 0.05 and thin_(n2) < thin_(nb):
            nb = n2
    except Exception:
        pass
    return nb


def strip_fix(body, h0=0):
    """Add-on 1.7: faces that are strips of next to no width (up to a hundredth of a millimetre: what is left where two
    drawings of one wall lie a hair apart) taken out by the kernel's own repair for small faces, which closes the
    faces beside them over the strip. Kept only when the part is valid, one solid, the same volume within 0.02 mm3
    and has fewer such faces. The part, mended or as it was."""
    if 'stripfix' in os.environ.get('OAK_OFF', ''):
        return body
    try:
        n0 = hair_faces(body)
        if n0 <= h0:
            return body
        from OCP.ShapeFix import ShapeFix_FixSmallFace
        import cadquery as cq_
        for pr in (1e-3, 1e-2):
            fx = ShapeFix_FixSmallFace()
            fx.Init(body.wrapped)
            fx.SetPrecision(pr)
            fx.Perform()
            nb = cq_.Shape.cast(fx.FixShape())
            if nb.ShapeType() not in ('Solid', 'Compound') or not nb.isValid() or len(nb.Solids()) != 1:
                continue
            nb = nb.Solids()[0]
            if abs(nb.Volume() - body.Volume()) >= 0.02 and hair_faces(nb) < n0:
                # (the repair can leave a face's own 2D curves stale: the shape is right, as its triangles and its STEP
                # file show, but the kernel then measures its volume some tenths of a mm3 off. Written and read back
                # as STEP, which is how the part is handed over anyway, it is measured again)
                import tempfile
                fd_, tn_ = tempfile.mkstemp(suffix='.step')
                os.close(fd_)
                try:
                    cq_.exporters.export(cq_.Workplane(obj=nb), tn_)
                    rb = cq_.importers.importStep(tn_).val()
                    if rb.isValid() and len(rb.Solids()) == 1:
                        nb = rb.Solids()[0]
                finally:
                    try:
                        os.remove(tn_)
                    except Exception:
                        pass
            if abs(nb.Volume() - body.Volume()) < 0.02 and hair_faces(nb) < n0:
                body, n0 = nb, hair_faces(nb)
                if n0 <= h0:
                    break
    except Exception:
        pass
    return body


def room_group(cq, body, gs):
    """2.206: the rooms under one lip ('grp') cut as ONE shape: their tools joined first, so that where two rooms meet
    (a wide corner rounding, a post in the corner) no seam is left between two cuts; then what room_whole adds. The
    new body, or None."""
    zs_ = [float(f_.Center().z) for f_ in body.Faces() if f_.geomType() == 'PLANE' and abs(f_.normalAt().z) > 0.999999]
    g2s, tool = [], None
    cyl_ = []                                                # the body's own upright round walls that bulge out (posts): x, y, r
    for f_ in body.Faces():
        if f_.geomType() == 'CYLINDER':
            try:
                y_ = f_._geomAdaptor().Cylinder()
                if abs(y_.Axis().Direction().Z()) > 0.999999 and (f_.normalAt().x * (f_.Center().x - y_.Location().X()) + f_.normalAt().y * (f_.Center().y - y_.Location().Y())) > 0:
                    cyl_.append((float(y_.Location().X()), float(y_.Location().Y()), float(y_.Radius())))
            except Exception:
                pass
    if os.environ.get('OAK_LDBG'):
        for g in gs:
            os.write(2, str.encode('room is: lo %s hi %s low %s %s\n' % (np.round(g['lo'], 3).tolist() if g.get('lo') is not None else None, np.round(g['hi'], 3).tolist() if g.get('hi') is not None else None, g.get('low'), [(fl['q'], fl['end'], fl['r']) for fl in g.get('fillets') or []])))
    for g in gs:                                             # (level ends onto this body's own faces, as for one room)
        g2 = dict(g, lo=list(g['lo']), hi=list(g['hi']), stay=[dict(t_, lo=list(t_['lo']), hi=list(t_['hi'])) for t_ in g.get('stay') or []])
        for d_ in [g2] + g2['stay']:
            for e_ in ('lo', 'hi'):
                n_ = min(zs_, key=lambda z: abs(z - d_[e_][2]), default=None)
                if n_ is not None and abs(n_ - d_[e_][2]) < (0.003 if 'roomown' in os.environ.get('OAK_OFF', '') else 0.06):   # (2.210: a few hundredths off on a real scan)
                    d_[e_][2] = n_
        if g2.get('posts'):
            g2['posts'] = [dict(p_) for p_ in g2['posts']]
            for p_ in g2['posts']:
                for e_ in ('z0', 'z1'):
                    n_ = min(zs_, key=lambda z: abs(z - p_[e_]), default=None) if p_.get(e_) is not None and int(p_['a']) == 2 else None
                    if n_ is not None and abs(n_ - p_[e_]) < 0.5:   # (a post's ends are where its scan points end: half a millimetre short of the face is that face)
                        p_[e_] = n_
                if 'postown' not in os.environ.get('OAK_OFF', '') and int(p_['a']) == 2:
                    # (2.210: the part has this post already, drawn through the opening, a few hundredths beside the
                    # scan's reading of it: two round walls that close left crescents. The part's own round wall is it.)
                    for f_ in cyl_:
                        if abs(f_[2] - float(p_['r'])) < 0.15 and math.hypot(f_[0] - float(p_['c'][0]), f_[1] - float(p_['c'][1])) < 0.15:
                            p_['c'] = [f_[0], f_[1], float(p_['c'][2])]
                            p_['r'] = f_[2]
                            break
        g2s.append(g2)
        g3 = g2
        if 'roompast' not in os.environ.get('OAK_OFF', ''):
            # 2.210: a room's end that lies flush on a wall of the part with air (or another room) behind it runs
            # 0.5 mm past it, as the room's open side always did. The part's walls stand a hair off each other's
            # direction, and an end 0.001 mm short of such a wall left a skin that thick standing.
            try:
                g3 = dict(g2, lo=list(g2['lo']), hi=list(g2['hi']))
                tr_ = math.radians(float(g2.get('turn') or 0.0))
                ct_, st_ = math.cos(tr_), math.sin(tr_)
                free_ = lambda p_: (not body.isInside(cq.Vector(ct_ * p_[0] - st_ * p_[1], st_ * p_[0] + ct_ * p_[1], p_[2]))
                                    or any(h is not g and h.get('lo') is not None and all(h['lo'][a_] - 1e-6 <= p_[a_] <= h['hi'][a_] + 1e-6 for a_ in range(3))
                                           and not any(int(fl['q']) < 2 and (p_[int(fl['q'])] > h['hi'][int(fl['q'])] - float(fl['r']) - 0.3 if fl['end'] else p_[int(fl['q'])] < h['lo'][int(fl['q'])] + float(fl['r']) + 0.3)
                                                       for fl in h.get('fillets') or [])     # (not in that room's rounded corner: material stands there)
                                           for h in gs))
                for q in range(2):
                    for e_, sg in (('lo', -1.0), ('hi', 1.0)):
                        if any(int(fl['q']) == q and bool(fl['end']) == (e_ == 'hi') for fl in g2.get('fillets') or []) or g2.get('posts'):
                            continue
                        o1, o2 = [a_ for a_ in range(3) if a_ != q]
                        if min(g2['hi'][o1] - g2['lo'][o1], g2['hi'][o2] - g2['lo'][o2]) < 0.8:
                            continue
                        pts = []
                        for u_ in np.linspace(g2['lo'][o1] + 0.3, g2['hi'][o1] - 0.3, 5):
                            for v_ in np.linspace(g2['lo'][o2] + 0.3, g2['hi'][o2] - 0.3, 5):
                                for d_ in (0.25, 0.65):          # (also beyond where the end will be: a thin crescent of air before a rounded wall is not open)
                                    p_ = [0.0, 0.0, 0.0]
                                    p_[q], p_[o1], p_[o2] = g2[e_][q] + d_ * sg, float(u_), float(v_)
                                    pts.append(p_)
                        if all(free_(p_) for p_ in pts):
                            g3[e_][q] = g2[e_][q] + 0.5 * sg
                            if os.environ.get('OAK_LDBG'):
                                os.write(2, b'room past: ' + str.encode('%s %d %s lo %s hi %s low %s\n' % (e_, q, [fl for fl in g2.get('fillets') or []], np.round(g2['lo'], 3).tolist(), np.round(g2['hi'], 3).tolist(), g2.get('low'))))
            except Exception:
                g3 = g2
        t_ = room_tool(cq, g3)
        tool = t_ if tool is None else tool.fuse(t_)
    _mk = lambda s_: os.write(2, str.encode('room cut step at %.0f s: %s\n' % (time.time(), s_))) if os.environ.get('OAK_LDBG') else None   # (test runs: which step a stopped build was in)
    _mk('tool fused, %d faces; clean next' % len(tool.Faces()))
    try:
        tool = tool.clean()
        _mk('tool clean ok, %d faces' % len(tool.Faces()))
    except Exception as e_:
        _mk('tool clean FAILED %s' % str(e_)[:60])
    best, h0 = None, hair_faces(body)
    # 2.212: a wall's rounded end at a gap touches the gap's own wall along a line (tangent). A cut with a tolerance
    # takes two faces that touch so as lying on each other over a strip, and the kernel then ran away: 1 GB to
    # everything the computer had in seconds, on a real scan and on a made-up one. With such ends the cut is made
    # the plain way only; a sliver it leaves sends the rooms to their next reading as before.
    touch = any(g.get('ends') for g in gs) and 'touchplain' not in os.environ.get('OAK_OFF', '')
    for fz in (None,) if 'cutfuzz' in os.environ.get('OAK_OFF', '') or touch else (None, 1e-2, 3e-2):   # (2.210: closer faces taken as one only when the cut ends with slivers)
        _mk('cut with fuzz %s (best so far %s)' % (fz, None if best is None else best[0]))
        try:
            nb = cut_tidy(body, tool, fz, again=not touch)
            if not (nb.isValid() and len(nb.Solids()) == 1):
                continue
            nb = nb.Solids()[0]
            for g2 in g2s:
                nb = room_whole(cq, nb, g2)
            if not (nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume()):
                continue
            if best is not None and abs(nb.Volume() - best[1].Volume()) > 0.05 + 0.002 * abs(body.Volume() - best[1].Volume()):
                continue
            nb = strip_fix(nb, h0)
            h_ = hair_faces(nb)
            if best is None or h_ < best[0]:
                best = (h_, nb)
            if h_ <= h0:
                break
        except Exception:
            if fz is None:
                raise
    if best and os.environ.get('OAK_LDBG'):
        for f_ in best[1].Faces():
            if f_.Area() < 0.5:
                x_ = f_.BoundingBox()
                if f_.Area() < 0.05 * max(x_.xlen, x_.ylen, x_.zlen, 1e-9):
                    os.write(2, str.encode('HAIR %s area %.4f x %.3f..%.3f y %.3f..%.3f z %.3f..%.3f\n' % (f_.geomType(), f_.Area(), x_.xmin, x_.xmax, x_.ymin, x_.ymax, x_.zmin, x_.zmax)))
    return best[1] if best else None


def foot_cut(cq, body, c_):
    """2.204: the rounded foot of a round boss, where it meets the face it stands on: {'c': the point of the boss's
    axis on that face, 'a': along the boss away from the face, 'rb': the boss's radius, 'r': the rounding}. The
    corner between boss and face is filled up to the rounding, and what stands in the rounding's air (a chamfer
    drawn there) is taken away. Both are turned outlines round the boss's axis."""
    c, a = np.asarray(c_['c'], float), np.asarray(c_['a'], float)
    rb, R = float(c_['rb']), float(c_['r'])
    u = np.cross(a, [1.0, 0.0, 0.0] if abs(a[0]) < 0.9 else [0.0, 1.0, 0.0])
    u /= np.linalg.norm(u)
    pl = cq.Plane(origin=tuple(c.tolist()), xDir=tuple(u.tolist()), normal=tuple(np.cross(u, a).tolist()))   # (x: out from the axis, y: along it)
    mid = (rb + R - R * math.sqrt(0.5), R - R * math.sqrt(0.5))
    turn = lambda w: w.close().revolve(360.0, (0, 0, 0), (0, 1, 0)).val()
    # 'was': the boss as it was drawn ('off': how far its axis stood from this one), 'top': its height above the face.
    # A boss drawn wider or narrower than the scan has it (its outline was read on the rounding) is made the scan's
    # size up to its end. The corner is cleared first and then filled, so that the rounding is one face.
    was, off, top = float(c_.get('was', rb)), float(c_.get('off', 0.0)), float(c_.get('top', R))
    ext = abs(was - rb) + off > 0.02 and top > R + 0.05
    # the face it stands on and the boss's end as this body has them (a body built again from its recipe can stand a
    # few ten-thousandths off: that left hair faces)
    lv = [float((np.array(f.Center().toTuple()) - c) @ a) for f in body.Faces() if f.geomType() == 'PLANE' and float(np.array(f.normalAt().toTuple()) @ a) > 0.999999]
    d0 = min((q for q in lv if abs(q) < 0.005), key=abs, default=0.0)
    d1 = min((q for q in lv if abs(q - top) < 0.005), key=lambda q: abs(q - top), default=top)
    if d0 or d1 != top:
        c, top = c + d0 * a, d1 - d0
        pl = cq.Plane(origin=tuple(c.tolist()), xDir=tuple(u.tolist()), normal=tuple(np.cross(u, a).tolist()))
    inner, outer = min(float(c_.get('was0', was)) - off, rb) - 0.2, max(was + off, rb) + 0.05   # ('was0': its narrow end, when it was drawn sloping)
    clear = cq.Workplane(pl).moveTo(inner, 0.0).lineTo(rb + R, 0.0).lineTo(rb + R, R)
    clear = turn(clear.lineTo(outer, R).lineTo(outer, top).lineTo(inner, top) if ext else clear.lineTo(inner, R))
    if c_.get('holes'):                                      # (with holes under the rounding the fill reaches into the part only under the boss itself: a skirt under the rounding would close them)
        fill = cq.Workplane(pl).moveTo(inner, -0.2).lineTo(rb - 0.05, -0.2).lineTo(rb - 0.05, 0.0).lineTo(rb + R, 0.0).threePointArc(mid, (rb, R))
    else:
        fill = cq.Workplane(pl).moveTo(inner, -0.2).lineTo(rb + R, -0.2).lineTo(rb + R, 0.0).threePointArc(mid, (rb, R))
    fill = turn(fill.lineTo(rb, top).lineTo(inner, top) if ext else fill.lineTo(inner, R))
    for h in c_.get('holes') or []:                          # holes that open in the face under the rounding stay open
        fill = fill.cut(cq.Solid.makeCylinder(float(h[3]), max(R, top if ext else R) + 0.2, cq.Vector(*(np.asarray(h[:3], float) + d0 * a).tolist()), cq.Vector(*a.tolist())))
    return mended(body.cut(clear).fuse(fill).clean())        # (a hole through the fill can leave a face the kernel calls not valid: the part is right)


def seat_cut(cq, body, c_):
    """The body with a nut's seat cut (flat_seats): its flat walls are cut, and where the hole drawn there reaches
    past them, the ring between them and a round is filled ('plug': the round's size, from where along the seat, how long)."""
    if not c_.get('plug'):
        return body.cut(poly_tool(cq, c_)).clean()
    c_ = seat_ends(body, c_)
    p_, a_ = np.asarray(c_['p'], float), np.asarray(c_['a'], float)
    r_, t_, l_ = c_['plug']
    plug = cq.Solid.makeCylinder(r_, l_, cq.Vector(*(p_ + t_ * a_).tolist()), cq.Vector(*a_.tolist()))
    e0, e1 = c_.get('ends') or [None, None]
    if e0 is not None or e1 is not None:                     # 2.156: each end of the fill lies in its own end face
        try:
            pl2 = cq.Solid.makeCylinder(r_, l_ + 1.0, cq.Vector(*(p_ + (t_ - 0.5) * a_).tolist()), cq.Vector(*a_.tolist()))
            for e_, s_, sg in ((e0, t_, -1.0), (e1, t_ + l_, 1.0)):
                at_ = p_ + s_ * a_
                if e_ is None:
                    e_ = a_
                pl2 = pl2.cut(cq.Solid.makeCylinder(r_ + 5.0, 5.0, cq.Vector(*at_.tolist()), cq.Vector(*(sg * np.asarray(e_, float)).tolist())))
            if pl2.isValid() and abs(pl2.Volume() - plug.Volume()) < 0.01 * plug.Volume():
                plug = pl2
        except Exception:
            pass
    tool = poly_tool(cq, c_)
    nb = None
    for way in (lambda: body.cut(tool).fuse(plug.cut(tool)).clean(), lambda: body.fuse(plug.cut(tool)).cut(tool).clean(), lambda: body.fuse(plug).cut(tool).clean()):   # (the kernel does not always manage the first)
        try:
            nb = way()
            if nb.isValid() and len(nb.Solids()) == 1 and abs(nb.Volume() - body.Volume()) < plug.Volume():
                break
        except Exception:
            pass
    return nb


def cut_gaps(body, rec, log=lambda s: None):
    """The gaps found by gap_cuts cut again: a region's outline, taken away between two heights."""
    for g in rec.get('gaps') or []:
        g['cut'] = False
        try:
            nb = body.cut(_patch_solid(rec, list(g['regions']), float(g['lo']), float(g['hi']))).clean()
            if nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume():
                body, g['cut'] = nb.Solids()[0], True
        except Exception:
            pass
        if not g['cut']:
            log(f"gap from {g['lo']:.2f} to {g['hi']:.2f} left out: the cut failed")
    return body


def cut_boxes(body, boxes, log=lambda s: None):
    """Pockets with a flat floor and square walls, cut from another side than the levels': {'lo', 'hi'} corners of a box."""
    import cadquery as cq
    grp_ = {}
    for g in boxes or []:
        if id(g) in grp_:                                    # (2.206: cut with the first room of its group)
            g['cut'] = grp_[id(g)]
            continue
        g['cut'] = False
        try:
            if g.get('grp') and g.get('lo') is not None:
                mates = [h for h in boxes if h.get('grp') == g['grp'] and h.get('lo') is not None]
                nb = None
                try:
                    nb = room_group(cq, body, mates)
                except Exception:
                    pass
                if nb is not None:
                    body = nb
                for h in mates:
                    grp_[id(h)] = h['cut'] = nb is not None
                continue
            if g.get('cyl'):                                 # (the round roof of a slot closed at both ends: a cylinder between its end walls)
                c_ = g['cyl']
                if c_.get('plug'):                           # (2.210: a small hole drawn to another depth than the scan shows: closed first; r, from where, how long)
                    try:
                        r_, t_, l_ = (float(v) for v in c_['plug'])
                        nb = body.fuse(cq.Solid.makeCylinder(r_, l_, cq.Vector(*(np.asarray(c_['p'], float) + t_ * np.asarray(c_['a'], float)).tolist()), cq.Vector(*c_['a']))).clean()
                        if nb.isValid() and len(nb.Solids()) == 1:
                            body = nb.Solids()[0]
                    except Exception:
                        pass
                tool = cq.Solid.makeCylinder(float(c_['r']), float(c_['len']), cq.Vector(*c_['p']), cq.Vector(*c_['a']))
            elif g.get('poly') and g['poly'].get('plug'):    # (2.154: a nut's seat where a round hole was drawn)
                nb = seat_cut(cq, body, g['poly'])
                if nb.isValid() and len(nb.Solids()) == 1:
                    body, g['cut'] = nb.Solids()[0], True
                continue
            elif g.get('dome'):                              # (2.204: a round boss whose flank is part of a ball)
                nb = dome_cut(cq, body, g['dome'])
                if nb.isValid() and len(nb.Solids()) == 1:
                    body, g['cut'] = nb.Solids()[0], True
                continue
            elif g.get('foot'):                              # (2.204: the rounded foot of a round boss)
                nb = foot_cut(cq, body, g['foot'])
                if nb.isValid() and len(nb.Solids()) == 1:
                    body, g['cut'] = nb.Solids()[0], True
                continue
            elif g.get('poly'):                              # (2.150: an opening of equal flat walls, a nut's hexagon: its prism)
                tool = poly_tool(cq, g['poly'])
            elif g.get('seat'):                              # (2.168: a turned seat lying in the part: its outline turned about its axis)
                c_ = g['seat']
                o_, a_, u_ = (np.asarray(c_[q_], float) for q_ in 'oau')
                at_ = lambda t, r: cq.Vector(*(o_ + t * a_ + r * u_).tolist())
                pp_ = [(float(t), float(r)) for t, r in c_['pts']]
                w_ = cq.Wire.makePolygon([at_(pp_[0][0], 0.0)] + [at_(t, r) for t, r in pp_] + [at_(pp_[-1][0], 0.0), at_(pp_[0][0], 0.0)])
                tool = cq.Solid.revolve(w_, [], 360.0, at_(0.0, 0.0), at_(1.0, 0.0))
            elif g.get('slope'):                             # (2.145: what lies beyond a sloping flat face, between two ends along one axis)
                c_ = g['slope']
                o_, n_, j_ = np.asarray(c_['o'], float), np.asarray(c_['n'], float), int(c_['axis'])
                n_ = n_ / np.linalg.norm(n_)
                bb_ = body.BoundingBox()
                big_ = 2.0 * bb_.DiagonalLength + 10.0
                e_ = np.zeros(3)
                e_[j_] = 1.0
                x_ = e_ - (e_ @ n_) * n_
                x_ /= np.linalg.norm(x_)
                half_ = cq.Workplane(cq.Plane(origin=tuple(o_.tolist()), xDir=tuple(x_.tolist()), normal=tuple(n_.tolist()))).box(big_, big_, big_, centered=(True, True, False)).val()
                lo_ = [bb_.xmin - 1.0, bb_.ymin - 1.0, bb_.zmin - 1.0]
                hi_ = [bb_.xmax + 1.0, bb_.ymax + 1.0, bb_.zmax + 1.0]
                lo_[j_], hi_[j_] = float(c_['lo']), float(c_['hi'])
                for q_, v_ in (c_.get('from') or {}).items():   # (where the face runs into the part: nothing is cut below its foot there)
                    if n_[int(q_)] > 0:
                        lo_[int(q_)] = float(v_)
                    else:
                        hi_[int(q_)] = float(v_)
                tool = half_.intersect(cq.Solid.makeBox(*[v - u for u, v in zip(lo_, hi_)], cq.Vector(*lo_)))
            elif g.get('round'):                             # (2.136: a body rounded about an axis along another side: what lies outside the round, over the angle the scan shows it)
                c_ = g['round']
                p_, a_, u_ = (np.asarray(c_[q], float) for q in ('p', 'a', 'u'))
                v_ = np.cross(a_, u_)
                r_, sw_, L_ = float(c_['r']), math.radians(float(c_['sweep'])), float(c_['len'])
                n_ = max(2, int(math.ceil(sw_ / math.radians(30.0))))
                ro_ = (r_ * 1.4143 + 0.5) / math.cos(0.5 * sw_ / n_)
                pts = [cq.Vector(*p_.tolist())] + [cq.Vector(*(p_ + ro_ * (math.cos(t) * u_ + math.sin(t) * v_)).tolist()) for t in np.linspace(0.0, sw_, n_ + 1)]
                tool = cq.Solid.extrudeLinear(cq.Face.makeFromWires(cq.Wire.makePolygon(pts + [pts[0]])), cq.Vector(*(a_ * L_).tolist()))
                tool = tool.cut(cq.Solid.makeCylinder(r_, L_ + 2.0, cq.Vector(*(p_ - a_).tolist()), cq.Vector(*a_.tolist())))
            else:
                g2 = g
                if g.get('fillets'):                         # (its level ends onto this body's own faces: a body built again can stand a few ten-thousandths off)
                    zs_ = [float(f_.Center().z) for f_ in body.Faces() if f_.geomType() == 'PLANE' and abs(f_.normalAt().z) > 0.999999]
                    g2 = dict(g, lo=list(g['lo']), hi=list(g['hi']), stay=[dict(t_, lo=list(t_['lo']), hi=list(t_['hi'])) for t_ in g.get('stay') or []])
                    for d_ in [g2] + g2['stay']:
                        for e_ in ('lo', 'hi'):
                            n_ = min(zs_, key=lambda z: abs(z - d_[e_][2]), default=None)
                            if n_ is not None and abs(n_ - d_[e_][2]) < (0.003 if 'roomown' in os.environ.get('OAK_OFF', '') else 0.06):   # (2.210: a few hundredths off on a real scan)
                                d_[e_][2] = n_
                tool = room_tool(cq, g2)
            if g.get('fillets'):                             # (as lip_room made it: a face of no area where the tool's end lies on the floor)
                nb = cut_tidy(body, tool, again=not g.get('ends'))
            else:
                nb = body.cut(tool).clean()
            if (g.get('posts') or g.get('fillets')) and g.get('lo') is not None and nb.isValid():
                nb = room_whole(cq, nb, g2)
            if (g.get('slope') or g.get('seat')) and not (nb.isValid() and len(nb.Solids()) == 1):
                # (2.145: a crumb the cut leaves loose beside the face is no part of the part; a face it leaves untidy is mended)
                sol = sorted(nb.Solids(), key=lambda q: -q.Volume())
                if len(sol) > 1 and sum(q.Volume() for q in sol[1:]) < 0.005 * sol[0].Volume():
                    log(f"a {'turned seat cut' if g.get('seat') else 'sloping face cut to its plane'}: {len(sol) - 1} loose crumbs dropped ({sum(q.Volume() for q in sol[1:]):.2f} mm3)")
                    nb = sol[0]
                nb = mended(nb, log, 'the part with a turned seat cut' if g.get('seat') else 'the part with a sloping face cut to its plane')
            if nb.isValid() and len(nb.Solids()) == 1 and 0 < nb.Volume() < body.Volume():
                body, g['cut'] = nb.Solids()[0], True
        except Exception:
            pass
    return body


def mended(body, log=lambda s: None, what='the part'):
    """2.138: a body the kernel calls not valid, mended when that is all it takes (OAK_OFF=mend). A wall on a round
    or a hole with a seat can leave one face whose edges are not written out on it: the part is right and its file
    reads back valid, but the build was thrown away as not valid (3 of 14 parts never seen before). Kept only when
    the mended body is valid, one solid, and of the same volume within 1 %."""
    try:
        if body is None or body.isValid() or 'mend' in os.environ.get('OAK_OFF', ''):
            return body
        from OCP.BRepTools import BRepTools
        BRepTools.Clean_s(body.wrapped)                      # 2.138.1: a stale mesh kept on an edge is no fault of the part
        if body.isValid():
            log(f'{what}: called not valid for a mesh left on one of its edges; nothing wrong with the part')
            return body
        b2 = body.fix()
        sol = b2.Solids()
        if len(sol) == 1 and sol[0].isValid() and abs(sol[0].Volume() - body.Volume()) <= 0.01 * abs(body.Volume()) and len(sol[0].Faces()) <= len(body.Faces()):
            log(f'{what}: one or more faces were not valid and were mended (volume {body.Volume():.1f} -> {sol[0].Volume():.1f} mm3)')
            return sol[0]
    except Exception as e:
        log(f'{what}: not mended ({str(e)[:80]})')
    return body


def sound(shape, step=None):
    """Valid, a mesh left on it by writing the STL set aside (2.138.1: such a mesh on one edge made the kernel call a
    sound part not valid; its file read back valid). A part that needs this is believed only when its written file
    reads back as one valid solid too: the Voron foot passes here with a rotten corner that its file shows."""
    if shape.isValid():
        return True
    try:
        from OCP.BRepTools import BRepTools
        BRepTools.Clean_s(shape.wrapped)
        if not shape.isValid():
            return False
        if step and os.path.exists(step):
            back = reread(step)
            return bool(back.isValid() and len(back.Solids()) == 1)
        return True
    except Exception:
        return False


def solid_from(rec, log=lambda s: None):
    """The whole part from its recipe: sewn levels and walls, then the rounds, then the holes from the side."""
    body, why, _ = sew_leaning(rec, log)
    if body is None:
        raise ValueError('the levels could not be sewn into a solid: ' + why)
    body = mended(body, log, 'levels and walls')
    body = add_patches(rec, body, log)
    body = add_studs(body, rec, log)
    body = add_roofs(body, rec, log)
    body = add_rounds(body, rec.get('rounds') or [], log)    # before the holes: a hole's mouth near an edge stops the round
    body = mended(add_bores(body, rec, log), log, 'holes with a seat')
    if rec.get('turns'):
        body = mended(add_turns(body, rec, log), log, 'turned seats')
    if rec.get('leans'):
        body = mended(add_leans(body, rec, log), log, 'leaning round faces')
    return mended(cut_gaps(cut_boxes(cut_side_holes(body, rec.get('holes') or [], log), rec.get('cuts') or [], log), rec, log), log)


def _surf_z(sd, X, Y):
    """Height of a surface at plan points (nan where it has none)."""
    k = sd['kind']
    if k == 'plane':
        return sd['a'] * X + sd['b'] * Y + sd['c']
    if k == 'sphere':
        q = sd['r'] ** 2 - (X - sd['c'][0]) ** 2 - (Y - sd['c'][1]) ** 2
        z = sd['c'][2] + sd['up'] * np.sqrt(np.where(q >= 0, q, np.nan))
        if sd.get('cut'):                                    # only the part of the ball beyond a plane
            (px, py, pz), (nx, ny, nz) = sd['cut']
            with np.errstate(invalid='ignore'):
                z = np.where((X - px) * nx + (Y - py) * ny + (z - pz) * nz >= 0, z, np.nan)
        return z
    if k == 'cone':
        return sd['z0'] + sd['k'] * np.hypot(X - sd['c'][0], Y - sd['c'][1])
    if k == 'cyl':
        t = (X - sd['p'][0]) * -sd['d'][1] + (Y - sd['p'][1]) * sd['d'][0]
        q = sd['r'] ** 2 - t ** 2
        return sd['z'] + sd['up'] * np.sqrt(np.where(q >= 0, q, np.nan))
    if k == 'gcone':                                         # a cone in any direction: the upper of the two places a plumb line meets it
        v, ax = sd['v'], sd['a']
        c2 = math.cos(sd['ang']) ** 2
        dx, dy = X - v[0], Y - v[1]
        qa = dx * ax[0] + dy * ax[1]
        A_, B_, C_ = ax[2] ** 2 - c2, 2 * qa * ax[2], qa * qa - c2 * (dx * dx + dy * dy)
        with np.errstate(invalid='ignore', divide='ignore'):
            D_ = np.sqrt(np.where(B_ * B_ - 4 * A_ * C_ >= 0, B_ * B_ - 4 * A_ * C_, np.nan))
            best = np.full(np.shape(X), np.nan)
            for t in ((-B_ + D_) / (2 * A_), (-B_ - D_) / (2 * A_)):
                ok = np.isfinite(t) & (qa + t * ax[2] > 0) & (qa + t * ax[2] < (sd.get('len') or 1e9))
                best = np.where(ok & (np.isnan(best) | (t > best)), t, best)
        return v[2] + best
    if k == 'multi':                                         # several round bodies grown together: the highest of them
        zs = np.array([_surf_z(q, X, Y) for q in sd['parts']])
        with np.errstate(invalid='ignore'):
            return np.where(np.isfinite(zs).any(0), np.nanmax(np.where(np.isfinite(zs), zs, -1e9), axis=0), np.nan)
    S = _S()
    return S.bilinear(sd['F'], (Y - sd['lo'][1]) / sd['res'] - 0.5, (X - sd['lo'][0]) / sd['res'] - 0.5)


def _bound(body, sd, top, box):
    """body kept under (top) or over (not top) a surface. box = (x0, y0, x1, y1, z0, z1) around the body."""
    import cadquery as cq
    x0, y0, x1, y1, z0, z1 = box
    V = cq.Vector
    k = sd['kind']
    H = (z1 - z0) + 20.0
    up = 1.0 if top else -1.0                                # the side that is cut away
    slab = lambda za, zb: cq.Solid.makeBox(x1 - x0 + 20, y1 - y0 + 20, zb - za, V(x0 - 10, y0 - 10, za))
    if k == 'plane':
        f = lambda x, y: sd['a'] * x + sd['b'] * y + sd['c']
        c = [(x0 - 10, y0 - 10), (x1 + 10, y0 - 10), (x1 + 10, y1 + 10), (x0 - 10, y1 + 10)]
        w = cq.Wire.makePolygon([V(x, y, f(x, y)) for x, y in c] + [V(c[0][0], c[0][1], f(*c[0]))])
        return body.cut(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), V(0, 0, up * H)))
    if k == 'sphere':
        c, r = sd['c'], sd['r']
        ball = cq.Solid.makeSphere(r, V(*c), V(0, 0, 1), -90, 90, 360)
        if sd['up'] * up > 0:                                # the ball is material (a dome from above, a bowl from below)
            rest = slab(z0 - 5, c[2]) if top else slab(c[2], z1 + 5)
            keep = ball if (z0 >= c[2] - 1e-6 if top else z1 <= c[2] + 1e-6) else ball.fuse(rest)
            return body.intersect(keep)
        out = body.cut(ball)                                 # the ball is air (a pit from above, a hollow from below)
        if (z1 > c[2] + 1e-6) if top else (z0 < c[2] - 1e-6):
            out = out.cut(cq.Solid.makeCylinder(r, H, V(c[0], c[1], c[2]), V(0, 0, up)))
        return out
    if k == 'cone':
        (cx, cy), a, kk = sd['c'], sd['z0'], sd['k']
        if kk * up < 0:                                      # material inside the cone (a peak from above, a funnel's body from below)
            zb = (z0 - 5) if top else (z1 + 5)
            tool, cut_ = cq.Solid.makeCone((zb - a) / kk, 0.0, abs(a - zb), V(cx, cy, zb), V(0, 0, up)), False
        else:
            ze = (z1 + 5) if top else (z0 - 5)               # air inside the cone (a funnel from above)
            tool, cut_ = cq.Solid.makeCone(0.0, (ze - a) / kk, abs(ze - a), V(cx, cy, a), V(0, 0, up)), True
        got = None
        for turn_ in (0.0, 97.0, 193.0, 281.0):              # (2.172: the kernel can fail where the cone's own seam line meets
            t_ = tool if not turn_ else tool.rotate(V(cx, cy, 0), V(cx, cy, 1), turn_)   # an edge of the body: the cone turned about its axis is the same cone)
            try:
                nb = body.cut(t_) if cut_ else body.intersect(t_)
            except Exception:
                continue
            got = got or nb
            if nb.isValid() and len(nb.Solids()) >= 1:
                return nb
        if got is None:
            raise ValueError('the cone did not cut')
        return got
    if k == 'cyl':
        d = np.array([sd['d'][0], sd['d'][1]], float)
        L = float(np.hypot(x1 - x0, y1 - y0)) * 2 + 40
        p = np.array(sd['p'], float) - d * L / 2
        cyl = cq.Solid.makeCylinder(sd['r'], L, V(p[0], p[1], sd['z']), V(d[0], d[1], 0))
        if sd['up'] * up > 0:
            rest = slab(z0 - 5, sd['z']) if top else slab(sd['z'], z1 + 5)
            keep = cyl if (z0 >= sd['z'] - 1e-6 if top else z1 <= sd['z'] + 1e-6) else cyl.fuse(rest)
            return body.intersect(keep)
        return body.cut(cyl)
    S = _S()                                                 # free form: a smooth surface through the measured heights
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    samp = lambda gx, gy: _surf_z(sd, *np.meshgrid(gx, gy))
    if sd.get('box'):                                        # the same surface for every region under it: their faces join
        x0, y0, x1, y1 = min(x0, sd['box'][0]), min(y0, sd['box'][1]), max(x1, sd['box'][2]), max(y1, sd['box'][3])
        if not (x0 < sd['box'][0] or y0 < sd['box'][1] or x1 > sd['box'][2] or y1 > sd['box'][3]):
            x0, y0, x1, y1 = sd['box']
    surf = S.smooth_surface(x0 - 3, x1 + 3, y0 - 3, y1 + 3, sd.get('h', 2.0), samp)
    face = cq.Face(BRepBuilderAPI_MakeFace(surf, 1e-6).Face())
    return body.cut(cq.Solid.extrudeLinear(face, V(0, 0, up * H)))


def _round_bodies(sd, reach):
    """The whole solid of a ball, a cone, or several of them grown together (a cone ends inside the ball it runs into)."""
    import cadquery as cq
    V = cq.Vector
    parts = sd['parts'] if sd['kind'] == 'multi' else [sd]
    out = None
    for q in parts:
        if q['kind'] == 'sphere':
            b = cq.Solid.makeSphere(q['r'], V(*q['c']), V(0, 0, 1), -90, 90, 360)
            if q.get('cut'):
                b = b.intersect(cq.Solid.makeCylinder(3 * q['r'], 3 * q['r'], V(*q['cut'][0]), V(*q['cut'][1])))
        else:
            v, ax, ta = np.array(q['v'], float), np.array(q['a'], float), math.tan(q['ang'])
            L = float(q.get('len') or reach)
            b = cq.Solid.makeCone(0.0, L * ta, L, V(*v), V(*ax))
        out = b if out is None else out.fuse(b)
    return out


def _patch_solid(rec, r, z0=None, z1=None, ts=None, bs=None):
    """A region under (or over) its surface: its outline pushed up through the surface's heights, then cut by it."""
    import cadquery as cq
    chains = rec['chains']
    if z0 is None:
        z0, z1 = _span_of(rec, r)
        t, b = rec['regions'][r]
        tl, bl = rec.get('tsurf') or [], rec.get('bsurf') or []
        ts, bs = (tl[t] if t < len(tl) else None), (bl[b] if b < len(bl) else None)
    drawn = lambda p: not (p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6))
    rs = set(r) if isinstance(r, (list, tuple, set)) else {r}   # several regions under the same surfaces: one outline around all
    ws = [w for w in cq.Wire.combine([_edge(p, z0) for c in chains if (c['pair'][0] in rs) != (c['pair'][1] in rs) for p in c['pieces'] if drawn(p)], tol=1e-4) if w.IsClosed()]
    ws.sort(key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
    from OCP.BRepClass import BRepClass_FaceClassifier
    from OCP.TopAbs import TopAbs_IN
    from OCP.gp import gp_Pnt
    outer = []                                               # [wire, its face, the holes in it]: islands stay apart
    for w in ws:
        v_ = w.Vertices()[0]
        pt_ = gp_Pnt(v_.X, v_.Y, v_.Z)
        host = next((o for o in outer if BRepClass_FaceClassifier(o[1].wrapped, pt_, 1e-6).State() == TopAbs_IN), None)
        if host:
            host[2].append(w)
        else:
            outer.append([w, cq.Face.makeFromWires(w), []])
    body = None
    for w, _, hs_ in outer:
        pr = cq.Solid.extrudeLinear(cq.Face.makeFromWires(w, hs_), cq.Vector(0, 0, z1 - z0))
        body = pr if body is None else body.fuse(pr)
    bb = body.BoundingBox()
    box = (bb.xmin, bb.ymin, bb.xmax, bb.ymax, z0, z1)
    if ts:
        body = _bound(body, ts, True, box)
    if bs:
        body = _bound(body, bs, False, box)
    zl = rec.get('zlim')
    # 2.172: a sloping or round face runs on past the scan's own lowest (highest) height where the region's drawn outline
    # lies a little outside its cells: a fin under the part's flat bottom. Nothing of the part lies beyond the scan
    if zl and 'zlim' not in os.environ.get('OAK_OFF', '') and ((bs and z0 < zl[0] - 0.1) or (ts and z1 > zl[1] + 0.1)):   # (0.1: fitted planes meet in a ridge a few hundredths off, and trimming that leaves a strip face along it)
        try:
            tl_, bl_ = rec.get('tsurf') or [], rec.get('bsurf') or []
            lo_ = [float(rec['bot'][b_]) for _, b_ in rec['regions'] if not (b_ < len(bl_) and bl_[b_])]   # (on the part's own flat level there, to the hair)
            hi_ = [float(rec['top'][t_]) for t_, _ in rec['regions'] if not (t_ < len(tl_) and tl_[t_])]
            zl = [min(lo_ + [zl[0]], key=lambda v: (abs(v - zl[0]) > 0.05, abs(v - zl[0]))), min(hi_ + [zl[1]], key=lambda v: (abs(v - zl[1]) > 0.05, abs(v - zl[1])))]
            bz_ = body.BoundingBox()
            lo_z, hi_z = (zl[0] if bs else bz_.zmin - 1.0), (zl[1] if ts else bz_.zmax + 1.0)   # (only a side that ends in a surface: the other is the level's own, drawn as it is)
            nb = body.intersect(cq.Solid.makeBox(bb.xlen + 20, bb.ylen + 20, hi_z - lo_z, cq.Vector(bb.xmin - 10, bb.ymin - 10, lo_z)))
            if ((bs and bz_.zmin < zl[0] - 0.1) or (ts and bz_.zmax > zl[1] + 0.1)) and nb.isValid() and nb.Volume() > 1e-3 and body.Volume() - nb.Volume() > 0.01:   # (a hair's worth is no fin: it only leaves sliver faces)
                body = nb
        except Exception:
            pass
    return body


def layer_patches(rec, log=lambda s: None):
    """The solids of a layers side's regions that lie under or over a surface (in the side's own frame)."""
    import cadquery as cq
    out, groups = [], {}
    for r, q in sorted((rec.get('lpatch') or {}).items()):      # one body per pair of surfaces, whatever else stands in its cells
        groups.setdefault((id(q.get('top')), id(q.get('bot')), None if q.get('bot') else round(q['z0'], 3), None if q.get('top') else round(q['z1'], 3)), []).append((int(r), q))
    lv_ = [float(z) for z in rec.get('levels') or []]
    on_ = lambda z: min(lv_, key=lambda v: abs(v - z)) if lv_ and min(abs(v - z) for v in lv_) < 0.05 else z   # (a level may have moved a hair since)
    for g_ in groups.values():
        r, q = [a_ for a_, _ in g_], g_[0][1]
        try:
            p = _patch_solid(rec, r, on_(min(b_['z0'] for _, b_ in g_)), on_(max(b_['z1'] for _, b_ in g_)), q.get('top'), q.get('bot'))
            for ft_ in rec.get('feet') or []:                # where the body runs on into the material beside it
                if ft_.get('top') is not q.get('top') or ft_.get('bot') is not q.get('bot'):
                    continue
                for loops in ft_['loops']:
                    try:
                        ws = [cq.Wire.makePolygon([cq.Vector(x, y, ft_['z0']) for x, y in l] + [cq.Vector(l[0][0], l[0][1], ft_['z0'])]) for l in loops]
                        pr = cq.Solid.extrudeLinear(cq.Face.makeFromWires(ws[0], ws[1:]), cq.Vector(0, 0, ft_['z1'] - ft_['z0']))
                        bb = pr.BoundingBox()
                        for sd_, top_ in ((ft_.get('top'), True), (ft_.get('bot'), False)):
                            if sd_:
                                pr = _bound(pr, sd_, top_, (bb.xmin, bb.ymin, bb.xmax, bb.ymax, ft_['z0'], ft_['z1']))
                        if pr.isValid() and pr.Volume() > 1e-3:
                            new = p.fuse(pr).clean()
                            if new.isValid() and len(new.Solids()) == 1:
                                p = new
                    except Exception as e:
                        log(f'foot not built: {str(e)[:100]}')
            if not p.isValid() or p.Volume() < 1e-3:
                raise ValueError('not a solid')
            out.append(p)
        except Exception as e:
            log(f'region {r}: surface patch not built: {str(e)[:120]}')
            try:                                             # never an opening where the scan has material: flat, at its middle heights
                zm = [b_['zm'] for _, b_ in g_ if b_.get('zm')]
                za, zb = float(np.mean([z_[0] for z_ in zm])), float(np.mean([z_[1] for z_ in zm]))
                if zb - za < 0.3:
                    raise ValueError('no thickness')
                p = _patch_solid(rec, r, za, zb, None, None)
                if not p.isValid() or p.Volume() < 1e-3:
                    raise ValueError('not a solid')
                out.append(p)
                rec.setdefault('flat_instead', []).append(r)
                log(f'region {r}: drawn flat instead, from {za:.2f} to {zb:.2f}')
            except Exception as e2:
                log(f'region {r}: not drawn flat either: {str(e2)[:80]}')
                try:                                         # its cells' own outline, under its surfaces when that works
                    def prism(za_, zb_):
                        o_ = None
                        for _, b_ in g_:
                            for loops in b_.get('cells') or []:
                                ws = [cq.Wire.makePolygon([cq.Vector(x, y, za_) for x, y in l] + [cq.Vector(l[0][0], l[0][1], za_)]) for l in loops if len(l) >= 3]
                                pr = cq.Solid.extrudeLinear(cq.Face.makeFromWires(ws[0], ws[1:]), cq.Vector(0, 0, zb_ - za_))
                                o_ = pr if o_ is None else o_.fuse(pr)
                        return o_
                    p = None
                    try:
                        z0_, z1_ = on_(min(b_['z0'] for _, b_ in g_)), on_(max(b_['z1'] for _, b_ in g_))
                        p = prism(z0_, z1_)
                        bb = p.BoundingBox()
                        for sd_, top_ in ((q.get('top'), True), (q.get('bot'), False)):
                            if sd_:
                                p = _bound(p, sd_, top_, (bb.xmin, bb.ymin, bb.xmax, bb.ymax, z0_, z1_))
                        if not p.isValid() or p.Volume() < 1e-3:
                            p = None
                    except Exception:
                        p = None
                    how = 'under its surfaces'
                    if p is None:
                        zm = [b_['zm'] for _, b_ in g_ if b_.get('zm')]
                        p, how = prism(float(np.mean([z_[0] for z_ in zm])), float(np.mean([z_[1] for z_ in zm]))), 'flat'
                    if p is None or not p.isValid() or p.Volume() < 1e-3:
                        raise ValueError('not a solid')
                    out.append(p)
                    rec.setdefault('flat_instead', []).append(r)
                    log(f"region {r}: drawn from its cells' own outline, {how} ({p.Volume():.0f} mm3)")
                except Exception as e3:
                    rec['left_out'] = rec.get('left_out', 0) + 1
                    log(f'region {r}: not drawn from its cells either: {str(e3)[:80]}')
    return out


def _tidy(body, ang=None):
    """The kernel's merge of faces that lie on one surface; the body as it was when the merge leaves it not valid.
    ang: how far two faces' directions may differ to count as one surface (the kernel's own bar is 1e-12: walls drawn
    from numbers written out and read back miss it)."""
    try:
        if ang:
            import cadquery as cq
            from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
            u = ShapeUpgrade_UnifySameDomain(body.wrapped, True, True, True)
            u.SetAngularTolerance(ang)
            u.SetLinearTolerance(1e-6)
            u.Build()
            c = cq.Shape.cast(u.Shape())
        else:
            c = body.clean()
        if c.isValid() or not body.isValid():
            return c
    except Exception:
        pass
    return body


def _fuse_soft(body, p):
    """body + p as one valid solid, or None: the kernel's plain answer first, then with a small tolerance (two bodies
    that only share a curved wall can stay two solids for it)."""
    import cadquery as cq
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Fuse
    for fz in (0.0, 0.02, 0.1):
        try:
            if fz:
                op = BRepAlgoAPI_Fuse(body.wrapped, p.wrapped)
                op.SetFuzzyValue(fz)
                op.Build()
                new = cq.Shape.cast(op.Shape())
            else:
                new = body.fuse(p)
            new = _tidy(new)
            if new.isValid() and len(new.Solids()) <= max(1, len(body.Solids())) and new.Volume() >= body.Volume() + 0.5 * p.Volume():
                return new
        except Exception:
            pass
    return None


FSTRIPS = 'facetstrips' not in os.environ.get('OAK_OFF', '')  # a facet runs on to its cut line with the next one where the border is the other side's


def _in_poly(poly, x, y):
    """Which of the points (arrays x, y) lie inside the polygon."""
    P = np.asarray(poly, float)
    ins = np.zeros(np.shape(x), bool)
    for (x0, y0), (x1, y1) in zip(P, np.roll(P, -1, axis=0)):
        if y0 == y1:
            continue
        hit = ((y0 > y) != (y1 > y)) & (x < x0 + (y - y0) * (x1 - x0) / (y1 - y0))
        ins ^= hit
    return ins


def facet_strips(rec, m, log=lambda s: None):
    """Borders of the facet regions where the faces of one side (top or bottom) change, but that are drawn where the
    OTHER side's border runs (a thin shell: the two lie about a wall's thickness apart). Between such a border and the
    cut line of the two planes the far region's face is the one the scan shows: it runs on as far as that line.
    rec['fstrips'] = [[side 0 top / 1 bottom, the strip's outline, the face it belongs to, the face it is taken from]]."""
    regs, out = rec['regions'], []
    fac = lambda sd: bool(sd) and sd.get('kind') == 'plane' and sd.get('facet') is not None
    res, lo = m['res'], m['lo']
    for k, l, zs, Z in ((0, rec.get('tsurf') or [], rec['top'], m['top']), (1, rec.get('bsurf') or [], rec['bot'], m['bot'])):
        sf = lambda i: l[i] if i < len(l) else None
        for c in rec['chains']:
            a, b = c['pair']
            if a < 0 or c['closed'] or regs[a][k] == regs[b][k] or not c.get('pieces') or any(p[0] != 'line' for p in c['pieces']):
                continue
            if not any(fac(sf(regs[r][k])) for r in (a, b)):
                continue
            pl = []
            for i in (regs[a][k], regs[b][k]):
                sd = sf(i)
                if sd is None:
                    pl.append((0.0, 0.0, float(zs[i])))
                elif sd.get('kind') == 'plane' and 'c' in sd:
                    pl.append((float(sd['a']), float(sd['b']), float(sd['c'])))
            if len(pl) < 2:
                continue
            da, db, dc = pl[0][0] - pl[1][0], pl[0][1] - pl[1][1], pl[0][2] - pl[1][2]
            g = math.hypot(da, db)
            if g < 0.03:
                continue
            pts = [np.asarray(c['pieces'][0][1], float)[:2]] + [np.asarray(p[2], float)[:2] for p in c['pieces']]
            pts = [q for j, q in enumerate(pts) if j == 0 or float(np.hypot(*(q - pts[j - 1]))) > 1e-6]
            if len(pts) < 2:
                continue
            P = np.array(pts)
            d = (da * P[:, 0] + db * P[:, 1] + dc) / g
            if np.abs(d).max() < 0.3 or np.abs(d).max() > 4.0 or (d.min() < -0.02 and d.max() > 0.02) or float(np.hypot(*(P[-1] - P[0]))) < 1.0:
                continue                                     # (drawn on the cut line already; no cut line near; or it crosses)
            nrm = np.array([da / g, db / g])
            poly = list(pts) + [q - dd * nrm for q, dd in list(zip(P, d))[::-1] if abs(dd) > 0.02]
            if len(poly) < 3:
                continue
            x0, y0 = np.min(poly, axis=0)
            x1, y1 = np.max(poly, axis=0)
            ix0, ix1 = max(0, int((x0 - lo[0]) / res) - 1), min(Z.shape[1], int((x1 - lo[0]) / res) + 2)
            iy0, iy1 = max(0, int((y0 - lo[1]) / res) - 1), min(Z.shape[0], int((y1 - lo[1]) / res) + 2)
            gx, gy = np.meshgrid(lo[0] + (np.arange(ix0, ix1) + 0.5) * res, lo[1] + (np.arange(iy0, iy1) + 0.5) * res)
            z = Z[iy0:iy1, ix0:ix1]
            ins = _in_poly(poly, gx, gy) & np.isfinite(z) & m['sil'][iy0:iy1, ix0:ix1]
            if ins.sum() < 6:
                continue
            ea, eb = (np.abs(q[0] * gx[ins] + q[1] * gy[ins] + q[2] - z[ins]) for q in pl)
            for to, frm, e1, e2 in ((a, b, ea, eb), (b, a, eb, ea)):   # the scan there lies on one of the two faces: its strip
                if float((e1 < 0.3).mean()) >= 0.7 and float(np.median(e2)) > 2 * float(np.median(e1)) + 0.2:
                    dr = np.array([-nrm[1], nrm[0]])         # (its two ends a little further out along the cut line: the part's outline rarely ends it squarely)
                    e0 = -1.0 * dr if float((P[-1] - P[0]) @ dr) > 0 else 1.0 * dr
                    Q = [P[0] + e0] + list(P) + [P[-1] - e0]
                    dq = [d[0]] + list(d) + [d[-1]]
                    own = Q + [q - dd * nrm for q, dd in list(zip(Q, dq))[::-1] if abs(dd) > 0.02]
                    out.append([k, [[float(x), float(y)] for x, y in own], int(regs[to][k]), int(regs[frm][k])])
    if out:
        log(f'{len(out)} flat faces run on under the border of the other side, as far as their cut line with the next face')
    return out


def _facet_body(rec, rs, log=lambda s: None):
    """The regions whose top or bottom is a face of facets, as ONE body: what lies under the top faces (each flat face
    over all the regions it tops, side by side) and over the bottom faces, in common. Region by region every piece
    would be cut by a top and a bottom plane of its own and joined to the others along slivers."""
    tl, bl = rec.get('tsurf') or [], rec.get('bsurf') or []
    regs = rec['regions']
    sf = lambda l, i: l[i] if i < len(l) else None
    fac = lambda sd: bool(sd) and sd.get('kind') == 'plane' and sd.get('facet') is not None
    frs = [r for r in rs if fac(sf(tl, regs[r][0])) or fac(sf(bl, regs[r][1]))]
    if len(frs) < 2 or any((sf(tl, regs[r][0]) or {'kind': 'plane'}).get('kind') != 'plane' or (sf(bl, regs[r][1]) or {'kind': 'plane'}).get('kind') != 'plane' for r in frs):
        return None, []
    sp = [_span_of(rec, r) for r in frs]
    zlo, zhi = min(a for a, _ in sp) - 1.0, max(b for _, b in sp) + 1.0
    import cadquery as cq
    halves = []
    fset = set(frs)
    for k, l, zs in ((0, tl, rec['top']), (1, bl, rec['bot'])):
        whole = None
        cols = []
        span = lambda i: ((zlo, zhi if sf(l, i) else float(zs[i])) if k == 0 else (zlo if sf(l, i) else float(zs[i]), zhi))
        strips = [q for q in rec.get('fstrips') or [] if q[0] == k] if FSTRIPS else []
        col = {}
        for i in sorted({regs[r][k] for r in frs}):
            grp = [r for r in frs if regs[r][k] == i]
            sd = sf(l, i)
            z0, z1 = span(i)
            col[i] = _patch_solid(rec, grp, z0, z1, sd if k == 0 else None, None if k == 0 else sd)
        for _, poly, to, frm in strips:                      # a face runs on under the next one as far as the two planes' cut line
            if to not in col or frm not in col:
                continue
            try:
                both = {}
                w = cq.Wire.makePolygon([cq.Vector(x, y, zlo) for x, y in poly] + [cq.Vector(poly[0][0], poly[0][1], zlo)])
                pr = cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), cq.Vector(0, 0, zhi - zlo))
                mv = _patch_solid(rec, [r for r in frs if regs[r][k] == frm], zlo, zhi, None, None).intersect(pr)   # the ground that changes face
                if mv.Volume() < 1e-3:
                    continue
                bb = mv.BoundingBox()
                z0, z1 = span(to)
                if sf(l, to):
                    add = _bound(mv, sf(l, to), k == 0, (bb.xmin, bb.ymin, bb.xmax, bb.ymax, z0, z1))
                else:
                    add = mv.intersect(cq.Solid.makeBox(bb.xlen + 2, bb.ylen + 2, z1 - z0, cq.Vector(bb.xmin - 1, bb.ymin - 1, z0)))
                for i, new in ((frm, col[frm].cut(pr)), (to, col[to].fuse(add))):
                    new = _tidy(new)
                    if not (new.isValid() and new.Solids() and new.Volume() > 1e-3):
                        raise ValueError(f"strip {'cut' if i == frm else 'add'} valid {new.isValid()} solids {len(new.Solids())}")
                    both[i] = new
                col.update(both)
            except Exception:                                # (the two faces stay as the border has them)
                pass
        for i in sorted(col):
            if not col[i].isValid() or col[i].Volume() < 1e-3:
                raise ValueError(f"{'top' if k == 0 else 'bottom'} face {i}: not a solid")
            cols.append(col[i])
        whole, wait, moved = cols[0], cols[1:], True
        while wait and moved:                                # side by side: each joins what is already there
            moved, rest = False, []
            for col in wait:
                new = _fuse_soft(whole, col)
                if new is None:
                    rest.append(col)
                else:
                    whole, moved = new, True
            wait = rest
        if wait:
            raise ValueError(f"the {'top' if k == 0 else 'bottom'} faces did not join")
        halves.append(whole)
    body = _tidy(halves[0].intersect(halves[1]), 1e-8)
    if not body.isValid() or len(body.Solids()) != 1:
        raise ValueError(f'not one solid ({len(body.Solids())})')
    return body.Solids()[0], frs


def _patch_open(rec):
    """How many regions with a surface for a top or a bottom have an outline that does not close (as _patch_solid
    draws it): such a region cannot be built."""
    import cadquery as cq
    n = 0
    drawn = lambda p: not (p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6))
    for r in range(len(rec['regions'])):
        if not _is_patch(rec, r) or not any(r in c['pair'] for c in rec['chains']):
            continue
        try:
            es = [_edge(p, 0.0) for c in rec['chains'] if (c['pair'][0] == r) != (c['pair'][1] == r) for p in c['pieces'] if drawn(p)]
            n += not any(w.IsClosed() for w in cq.Wire.combine(es, tol=1e-4))
        except Exception:
            n += 1
    return n


def add_patches(rec, body, log=lambda s: None):
    """The regions with a surface for a top or a bottom, joined to the sewn part."""
    todo = [r for r in range(len(rec['regions'])) if _is_patch(rec, r) and any(r in c['pair'] for c in rec['chains'])] + [None]
    try:                                                     # regions under and over faces of facets: built as one body
        fb, frs = _facet_body(rec, [r for r in todo if r is not None], log)
        if fb is not None:
            new = _fuse_soft(body, fb)
            if new is not None:
                body = new
                todo = [r for r in todo if r not in frs]
                log(f'{len(frs)} regions between faces of facets: one body of {len(fb.Faces())} faces ({fb.Volume():.0f} mm3), joined')
            else:
                log('the body between faces of facets did not join: its regions one by one')
    except Exception as e:
        log(f'the body between faces of facets not built ({str(e)[:100]}): its regions one by one')
    later, joined, last = [], False, False                   # a region that touches only regions not yet built waits for them
    while todo:
        r = todo.pop(0)
        if r is None:                                        # (the end of a round)
            if later:
                todo, last = later + [None], not joined
                later, joined = [], False
            continue
        try:
            p = _patch_solid(rec, r)
            if not p.isValid() or p.Volume() < 1e-3:
                raise ValueError('not a solid')
            new = _fuse_soft(body, p)
            if new is None and not last:
                later.append(r)
                continue
            joined = joined or new is not None
            if new is None:
                raise ValueError(f'did not join ({body.Volume():.0f} + {p.Volume():.0f} mm3)')
            body = new
            log(f'region {r}: surface patch joined ({p.Volume():.0f} mm3, {len(p.Faces())} faces)')
        except Exception as e:
            log(f'region {r}: surface patch not built: {str(e)[:120]}')
            try:                                             # never a hole where the scan has material: the region flat, at its middle heights
                zm = (rec.get('zmed') or [])[r]
                if zm[1] - zm[0] < 0.3:
                    raise ValueError('no thickness')
                p = _patch_solid(rec, r, zm[0], zm[1], None, None)
                new = _fuse_soft(body, p)
                if new is None:
                    raise ValueError('did not join')
                body = new
                rec.setdefault('flat_instead', []).append(r)
                log(f'region {r}: drawn flat instead, from {zm[0]:.2f} to {zm[1]:.2f}')
            except Exception as e2:
                log(f'region {r}: not drawn flat either: {str(e2)[:80]}')
                if os.environ.get('OAK_LOGF'):
                    try:
                        bb = p.BoundingBox()
                        log(f'   zmed {(rec.get("zmed") or [])[r]}, span {_span_of(rec, r)}, levels {rec["regions"][r]}, body box x {bb.xmin:.1f} {bb.xmax:.1f} y {bb.ymin:.1f} {bb.ymax:.1f} z {bb.zmin:.2f} {bb.zmax:.2f}, vol {p.Volume():.0f}; neighbours {sorted({(x, tuple(np.round(_span_of(rec, x), 2)) if x >= 0 else None) for c in rec["chains"] if r in c["pair"] for x in c["pair"] if x != r})}')
                    except Exception as e3:
                        log(f'   {e3}')
    import cadquery as cq
    if len(body.Solids()) > 1:                               # an island that nothing joined to the rest
        parts_ = sorted(body.Solids(), key=lambda q: -q.Volume())
        log(f'{len(parts_) - 1} loose pieces left out ({sum(q.Volume() for q in parts_[1:]):.0f} mm3)')
        body = parts_[0]
    elif body.ShapeType() == 'Compound':
        body = body.Solids()[0]
    for i, h in enumerate(rec.get('hosted') or []):          # bosses on a level and pits in it
        try:
            zl = float(rec['top'][h['lo']])
            zh = float(rec['top'][h['hi']]) if h.get('hi') is not None else h['zmax'] + 1.0
            if h.get('cap') is not None:
                zh = float(h['cap'])
            new, did = body, []
            if not h['loops'] and h['surf']['kind'] in ('multi', 'gcone'):   # round bodies on a level: whole, above the level
                x0, y0, x1, y1 = h['surf']['box']
                reach = math.hypot(x1 - x0, y1 - y0) + 10.0
                half = cq.Solid.makeBox(x1 - x0 + 2 * reach, y1 - y0 + 2 * reach, 2 * reach, cq.Vector(x0 - reach, y0 - reach, zl))
                pr = _round_bodies(h['surf'], reach).intersect(half)
                if not pr.isValid() or pr.Volume() < 1e-3:
                    raise ValueError('its bodies are not a solid')
                new = new.fuse(pr)
                did.append(f'+{pr.Volume():.0f}')
            if not h['loops'] and h['surf']['kind'] == 'sphere':   # a ball on a level: the whole ball, above the level or below it
                c, r = h['surf']['c'], h['surf']['r']
                ball = cq.Solid.makeSphere(r, cq.Vector(*c), cq.Vector(0, 0, 1), -90, 90, 360)
                half = cq.Solid.makeBox(4 * r, 4 * r, 2 * r + 1, cq.Vector(c[0] - 2 * r, c[1] - 2 * r, zl if h['surf']['up'] > 0 else zl - 2 * r - 1))
                pr = ball.intersect(half)
                new = new.fuse(pr) if h['surf']['up'] > 0 else new.cut(pr)
                did.append(f"{'+' if h['surf']['up'] > 0 else '-'}{pr.Volume():.0f}")
            for loops in h['loops']:
                if isinstance(loops, dict):
                    cx_, cy_, r_ = loops['circle']
                    face = cq.Face.makeFromWires(cq.Wire.makeCircle(r_, cq.Vector(cx_, cy_, 0.0), cq.Vector(0, 0, 1)))
                else:
                    ws = [cq.Wire.makePolygon([cq.Vector(x, y, 0.0) for x, y in l] + [cq.Vector(l[0][0], l[0][1], 0.0)]) for l in loops]
                    face = cq.Face.makeFromWires(ws[0], ws[1:])
                bb = face.BoundingBox()
                if zh > zl + 0.05 and h['zmax'] > zl + 0.3:
                    pr = cq.Solid.extrudeLinear(face.moved(cq.Location(cq.Vector(0, 0, zl))), cq.Vector(0, 0, zh - zl))
                    pr = _bound(pr, h['surf'], True, (bb.xmin, bb.ymin, bb.xmax, bb.ymax, zl, zh))
                    if pr.isValid() and pr.Volume() > 1e-3:
                        new = new.fuse(pr)
                        did.append(f'+{pr.Volume():.0f}')
                if h['zmin'] < zl - 0.3 and not (h['zmax'] > zl + 0.3 and zl - h['zmin'] < 0.25 * (h['zmax'] - zl)):   # (a body's foot dipping a little is no pit)
                    z0 = h['zmin'] - 1.0
                    pr = cq.Solid.extrudeLinear(face.moved(cq.Location(cq.Vector(0, 0, z0))), cq.Vector(0, 0, zl - z0))
                    pr = _bound(pr, h['surf'], False, (bb.xmin, bb.ymin, bb.xmax, bb.ymax, z0, zl))
                    if pr.isValid() and pr.Volume() > 1e-3:
                        new = new.cut(pr)
                        did.append(f'-{pr.Volume():.0f}')
            new = _tidy(new)
            if not new.isValid() or len(new.Solids()) != 1 or not did:
                raise ValueError(f'did not join ({len(new.Solids())} solids, valid {new.isValid()}, {did}, loops {len(h["loops"])}, z {h["zmin"]:.2f} {h["zmax"]:.2f}, level {zl:.2f} {zh:.2f})')
            body = new
            log(f"patch {i} ({h['surf']['kind']}): {' '.join(did)} mm3, part now {len(body.Faces())} faces")
        except Exception as e:
            log(f"patch {i} ({h['surf']['kind']}) not built: {str(e)[:120]}")
    return body


def write_stl(path, tri, turn=None):
    """turn (2.123): the small turn between the frame the caller gave and the squared axes the part is written in. It
    goes into the file's 80 free bytes, so that Oakbloom's comparison with the scan lays the part where it was built."""
    tri = np.asarray(tri, np.float32)
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-30)[:, None]
    rows = np.zeros(len(tri), dtype=[('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
    rows['n'], rows['v'] = n, tri
    with open(path, 'wb') as f:
        head = b'Oakbloom levels'.ljust(80, b' ')
        if turn is not None and not np.allclose(np.asarray(turn, float), np.eye(3), atol=1e-12):
            head = (b'OAKTURN1' if 'turnmid' in os.environ.get('OAK_OFF', '') else b'OAKTURN2') + struct.pack('<9d', *np.asarray(turn, float).ravel())   # (2: the turn is about the middle of the part's box)
        f.write(head + struct.pack('<I', len(tri)) + rows.tobytes())


def _to_frame(body, R):
    """The body turned back from the build's axes into the frame the caller gave."""
    import cadquery as cq
    from OCP.gp import gp_Trsf
    from OCP.TopLoc import TopLoc_Location
    u, _, vt = np.linalg.svd(np.asarray(R, float))           # written with 9 decimals in a design script: square again
    Ri = (u @ vt).T
    tr = gp_Trsf()
    tr.SetValues(*[float(v) for row in Ri for v in (*row, 0.0)])
    return cq.Shape.cast(body.wrapped.Moved(TopLoc_Location(tr)))


def _spans(bits, zs):
    """The stretches of height in which a region has material: bit k of bits = material between zs[k] and zs[k + 1]."""
    out, k, n = [], 0, len(zs) - 1
    while k < n:
        if bits >> k & 1:
            j = k
            while j + 1 < n and bits >> (j + 1) & 1:
                j += 1
            out.append((float(zs[k]), float(zs[j + 1])))
            k = j + 1
        else:
            k += 1
    return out


def _one_only(a, b):
    """The heights at which exactly one of two lists of stretches has material: there stands a wall between them."""
    ev = sorted(set(z for sp in a + b for z in sp))
    inside = lambda q, z: any(lo < z < hi for lo, hi in q)
    out = []
    for z0, z1 in zip(ev[:-1], ev[1:]):
        zm = (z0 + z1) / 2
        if inside(a, zm) != inside(b, zm):
            if out and abs(out[-1][1] - z0) < 1e-9:
                out[-1] = (out[-1][0], z1)
            else:
                out.append((z0, z1))
    return out


def sew_layers(rec, log=lambda s: None):
    """A side whose regions have material in several stretches of height ({'levels', 'layers' (bits per region),
    'chains', 'areas'}): a level face at every end of a stretch, walls where one neighbour has material and the other
    has not, and the kernel builds the volumes these faces close. Returns (body, why, regions whose face failed)."""
    import cadquery as cq
    from OCP.BOPAlgo import BOPAlgo_MakerVolume
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.TopTools import TopTools_ListOfShape
    chains, zs = rec['chains'], [float(z) for z in rec['levels']]
    spans = [_spans(int(v), zs) for v in rec['layers']]
    drawn = lambda p: not (p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6))
    faces, bad, want = [], [], 0.0
    for r in range(len(spans)):
        mine = [c for c in chains if r in c['pair']]
        if not mine or not spans[r]:
            continue
        area = rec['areas'][r] if rec.get('areas') else None  # a design script gives none: its sizes may have been changed
        try:
            ws = [w for w in cq.Wire.combine([_edge(p, 0.0) for c in mine for p in c['pieces'] if drawn(p)], tol=1e-4) if w.IsClosed()]
            ws.sort(key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
            f = cq.Face.makeFromWires(ws[0], ws[1:])
            if not BRepCheck_Analyzer(f.wrapped).IsValid() or (area is not None and not (0.6 * area - 2 < f.Area() < 1.5 * area + 2)):
                raise ValueError('not valid')
        except Exception:
            bad.append(r)
            continue
        want += (area if area is not None else abs(f.Area())) * sum(hi - lo for lo, hi in spans[r])
        for z in sorted(set(z for sp in spans[r] for z in sp)):
            faces.append(f.translate(cq.Vector(0, 0, z)))
    if bad:
        return None, 'level faces', sorted(set(bad))
    for c in chains:
        a, b = c['pair']
        for z0, z1 in _one_only(spans[b], [] if a < 0 else spans[a]):
            for p in c['pieces']:
                if drawn(p):
                    faces += _walls(p, z0, z1)
    sw = BRepBuilderAPI_Sewing(1e-3)
    sw.SetNonManifoldMode(True)
    for f in faces:
        sw.Add(f.wrapped)
    sw.Perform()
    sewn = cq.Shape.cast(sw.SewedShape()).Faces()
    body = None
    for cut in (False, True):                                # the sewn faces first; else the kernel cuts the faces itself
        mv, ls = BOPAlgo_MakerVolume(), TopTools_ListOfShape()
        for f in (faces if cut else sewn):
            ls.Append(f.wrapped)
        mv.SetArguments(ls)
        mv.SetIntersect(cut)
        mv.SetAvoidInternalShapes(True)
        mv.Perform()
        if mv.HasErrors():
            continue
        v = cq.Shape.cast(mv.Shape())
        if v.isValid() and abs(v.Volume() - want) < 0.15 * want:
            body = v
            break
    if body is None:
        where = []
        for i in range(1, sw.NbFreeEdges() + 1):
            q = cq.Edge(sw.FreeEdge(i)).Center()
            where.append((q.x, q.y))
        return None, 'not closed', where
    try:
        from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
        u = ShapeUpgrade_UnifySameDomain(body.wrapped, True, True, True)
        u.SetLinearTolerance(2e-3)
        u.SetAngularTolerance(1e-3)
        u.Build()
        c = cq.Shape.cast(u.Shape())
        if c.isValid() and abs(c.Volume() - body.Volume()) < 1e-3 * body.Volume():
            body = c
    except Exception:
        pass
    return body, '', []


_GIVE_UP = [None]                                        # when a try that is only for a tidier part stops (2.153)


def _common(a, b):
    """What two solids both hold, or None. The kernel's answer for solids whose faces all but coincide can be invalid
    or, with a tolerance, plain wrong (a tenth of the volume; round 299: a cut that gave back more than the whole
    part). Tried as it is; then with a small fuzzy tolerance, and that answer counts only when it adds up: what a
    holds inside b and what it holds outside b together are a."""
    import cadquery as cq
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut
    if _GIVE_UP[0] and time.time() > _GIVE_UP[0]:            # (2.153: a second try of a part that has run out of its time)
        raise TimeoutError('this try of the part takes too long')

    def both(fuzzy):
        out = []
        for op in (BRepAlgoAPI_Common(a.wrapped, b.wrapped), BRepAlgoAPI_Cut(a.wrapped, b.wrapped)):
            op.SetFuzzyValue(fuzzy)
            op.Build()
            out.append(cq.Shape.cast(op.Shape()))
        return out
    try:                                                     # as before 2.99 where the kernel's own answer is valid
        c = a.intersect(b)
        if c.isValid() and c.Volume() > 1e-6:
            return c
    except Exception:
        pass
    va = a.Volume()
    for fuzzy in (1e-5, 1e-4, 1e-3):
        try:
            c, rest = both(fuzzy)
            vc, vr = c.Volume(), sum(q.Volume() for q in rest.Solids())
            if c.isValid() and vc > 1e-6 and vc <= va * (1 + 1e-6) and abs(vc + vr - va) < 1e-3 * va:
                return c
        except Exception:
            pass
    try:                                                     # the same two solids written to a STEP file and read back: the
        a2, b2 = _fresh(a), _fresh(b)                        # kernel then takes what it refused (their edges' own tolerances gone)
        c = a2.intersect(b2)
        if c.isValid() and 1e-6 < c.Volume() <= va * (1 + 1e-6) and abs(a2.Volume() - va) < 1e-4 * va:
            return c
    except Exception:
        pass
    return None


def _fresh(body):
    """The solid as a STEP file holds it."""
    import tempfile
    import cadquery as cq
    f = tempfile.NamedTemporaryFile(suffix='.step', delete=False)
    f.close()
    try:
        cq.exporters.export(cq.Workplane(obj=body), f.name)
        return cq.importers.importStep(f.name).val()
    finally:
        try:
            os.remove(f.name)
        except OSError:
            pass


def _trimmed(body, others, th):
    """body without what the other solids do not hold, in pieces thicker than th mm (a thinner piece is the same face
    drawn a hair apart by two sides)."""
    for b in others:
        for d in sorted(body.cut(b).Solids(), key=lambda q: -q.Volume()):
            if 2 * d.Volume() < th * d.Area():
                continue
            try:
                nb = body.cut(d)
                if nb.isValid() and nb.Volume() > 0.5 * body.Volume():
                    body = nb
            except Exception:
                pass
    return body


def _unpack(o, seen=None):
    """The extra data of a side as the design script holds it (see _pack): arrays, and dicts with number keys, back.
    A surface that several regions share is one object again (bodies are grouped by it)."""
    import base64
    import zlib
    seen = {} if seen is None else seen
    if isinstance(o, dict):
        if '__ref__' in o:
            return seen[o['__ref__']]
        if '__def__' in o:
            seen[o['__def__']] = _unpack(o['v'], seen)
            return seen[o['__def__']]
        if '__nd__' in o:
            a = np.frombuffer(zlib.decompress(base64.b64decode(o['__nd__'])), dtype=o['t']).reshape(o['shape'])
            return np.cumsum(a.astype(np.int64), axis=-1) / float(o['q']) if o.get('q') else a.copy()
        if '__d__' in o:
            return {_unpack(k, seen): _unpack(v, seen) for k, v in o['__d__']}
        if '__f__' in o:
            return float(o['__f__'])
        return {k: _unpack(v, seen) for k, v in o.items()}
    if isinstance(o, list):
        return [_unpack(v, seen) for v in o]
    return o


def onto_planes(body, planes, log=lambda s: None):
    """Flat faces of the part that all lie on one plane of the scan (within 0.8 mm) become that one plane: a sloping
    face that the leading side could not see comes out of it as strips a hair apart, while another side sees the face
    whole and knows its plane. planes: [{'n': unit normal, 'd': offset, 'z': the direction it was seen from}]. Over
    the strips' joined outline, seen along z, what stands above the plane is cut away and a skin under it is filled."""
    import cadquery as cq
    from OCP.BRep import BRep_Tool
    from OCP.BRepTools import BRepTools_WireExplorer
    for g in planes:
        g['done'] = False
        n, d, z = np.asarray(g['n'], float), float(g['d']), np.asarray(g['z'], float)
        if n @ z < 0:
            n, d = -n, -d
        # the direction exactly as the part's own upright walls have it (in a design script they stand a billionth of
        # a degree off the direction written down, and the outline's walls then miss their neighbours)
        ws = []
        for f in body.Faces():
            if f.geomType() == 'PLANE':
                q = f.normalAt()
                q = np.array([q.x, q.y, q.z])
                if abs(q @ z) < 1e-4 and (not ws or abs(q @ ws[0]) < 0.9):
                    ws.append(q)
                    if len(ws) == 2:
                        break
        if len(ws) == 2:
            zc = np.cross(ws[0], ws[1])
            z = zc / np.linalg.norm(zc) * (1.0 if zc @ z > 0 else -1.0)
        e1 = np.cross(z, [0.0, 1.0, 0.0]) if abs(z[1]) < 0.9 else np.cross(z, [1.0, 0.0, 0.0])
        e1 = e1 / np.linalg.norm(e1)
        e2 = np.cross(z, e1)

        def plan(w):
            ex, q = BRepTools_WireExplorer(w.wrapped), []
            while ex.More():
                v = BRep_Tool.Pnt_s(ex.CurrentVertex())
                v = np.array([v.X(), v.Y(), v.Z()])
                q.append((float(v @ e1), float(v @ e2)))
                ex.Next()
            return q

        try:
            pieces = []
            for f in body.Faces():
                vs = np.array([[v.X, v.Y, v.Z] for v in f.Vertices()])
                if f.geomType() != 'PLANE' or len(vs) < 3 or np.abs(vs @ n - d).max() > 0.8 or any(e.geomType() != 'LINE' for e in f.Edges()):
                    continue
                q = plan(f.outerWire())
                if len(q) < 3 or abs(sum(q[i][0] * q[(i + 1) % len(q)][1] - q[(i + 1) % len(q)][0] * q[i][1] for i in range(len(q)))) < 2e-3:
                    continue                                 # (a riser between two strips, seen edge-on)
                sl = cq.Workplane('XY').polyline(q).close().extrude(1.0).val()
                for w in f.innerWires():                     # a hole in the face stays a hole
                    h = plan(w)
                    if len(h) >= 3:
                        sl = sl.cut(cq.Workplane('XY').polyline(h).close().extrude(1.0).val())
                pieces.append(sl)
            if len(pieces) < 2:
                continue
            u = pieces[0]
            for q in pieces[1:]:
                u = u.fuse(q)
            u = u.clean()
            pr = None
            for s_ in u.Solids():
                top = [f for f in s_.Faces() if abs(f.normalAt().z) > 0.99 and f.Center().z > 0.5][0]
                col = cq.Solid.extrudeLinear(top.moved(cq.Location(cq.Vector(0, 0, -501))), cq.Vector(0, 0, 1000))
                pr = col if pr is None else pr.fuse(col)
            pr = _to_frame(pr, np.array([e1, e2, z]))
            xd = np.cross(n, [0.0, 1.0, 0.0]) if abs(n[1]) < 0.9 else np.cross(n, [1.0, 0.0, 0.0])
            pl = cq.Plane(origin=tuple((n * d).tolist()), xDir=tuple((xd / np.linalg.norm(xd)).tolist()), normal=tuple(n.tolist()))
            above = cq.Workplane(pl).rect(4000, 4000).extrude(600).val()
            under = cq.Workplane(pl).rect(4000, 4000).extrude(-1.2).val()
            nb = body.cut(pr.intersect(above)).fuse(pr.intersect(under))
            try:
                nb = nb.clean()
            except Exception:
                pass
            if nb.isValid() and len(nb.Solids()) == 1 and len(nb.Faces()) < len(body.Faces()) and abs(nb.Volume() - body.Volume()) < 0.01 * body.Volume():
                log(f'{len(pieces)} flat faces on one plane of the scan are that one plane: {len(body.Faces())} -> {len(nb.Faces())} faces')
                body, g['done'] = nb.Solids()[0], True
            else:
                log(f'{len(pieces)} flat faces on one plane of the scan left as they are (valid {nb.isValid()}, {len(nb.Solids())} solids, {len(body.Faces())} -> {len(nb.Faces())} faces)')
        except Exception as e:
            log(f'faces onto a plane of the scan: {str(e)[:80]}')
    return body


def solid_sides(sides, log=lambda s: None):
    """A part seen from two or three sides: each side's recipe ({'top', 'bot', 'regions', 'chains', 'R'}) is sewn into
    a solid that holds the whole part, and what all of them hold is the part. Returns it in the caller's frame.
    A side marked 'lead' is the part as it stands, and the other sides only take away what they remove from it in
    pieces thicker than 'lead' mm: where two sides describe the same face a hair apart, the leading side's face stays
    whole instead of being cut into strips."""
    bodies, kept = [], []
    has_lead = any(sd.get('lead') for sd in sides)
    for sd in sides:
        b, why, _ = sew_layers(sd, log) if 'layers' in sd else sew(dict(sd, whole=True), log)
        if b is None:
            # 2.109.1: a side that only trims the leading side and no longer closes (a changed height moved one of its
            # walls across another) is left out: the leading side is the part as it stands.
            if has_lead and not sd.get('lead'):
                log(f'a side that only trims could not follow ({why}): left out')
                continue
            raise ValueError('a side could not be sewn into a solid: ' + why)
        bodies.append(_to_frame(b, sd['R']))
        kept.append(sd)
    sides = kept
    lead = sorted((k for k, sd in enumerate(sides) if sd.get('lead')), key=lambda k: 'layers' not in sides[k])
    if lead:
        body, th = bodies[lead[0]], float(sides[lead[0]]['lead'])
        others_ = [b for k, b in enumerate(bodies) if k != lead[0]]
        got_ = _trimmed(body, others_, th)
        if not body.isValid() and (not got_.isValid() or got_.Volume() < 1e-6):   # (a leading side the kernel calls not valid and
            try:                                             # cannot trim: once more as its STEP file holds it)
                alt_ = _fresh(body)
                log(f'the leading side is not valid as sewn; as its file holds it: {alt_.isValid()}, {alt_.Volume():.0f} mm3 (was {body.Volume():.0f})')
                if alt_.isValid() and abs(alt_.Volume() - body.Volume()) < 0.05 * abs(body.Volume()):   # (the volume of a solid that is not valid is itself a few percent off)
                    got_ = _trimmed(alt_, others_, th)
            except Exception as e:
                log(f'mending failed: {str(e)[:80]}')
        body = got_
        if not body.isValid() or body.Volume() < 1e-6:
            raise ValueError('the sides do not meet in one valid solid')
    else:
        # 2.98: the kernel's common volume can come out invalid where two sides' faces all but coincide (a made-up
        # bracket with a 2 mm round seen face-on). Then the sides in another order.
        import itertools
        body = None
        for order in itertools.permutations(range(len(bodies))):
            cur = None
            for k in order:
                cur = bodies[k] if cur is None else _common(cur, bodies[k])
                if cur is None:
                    break
            if cur is not None:
                body = cur
                break
        if body is None:
            # (2.98.0 kept the smallest side here, less what the others leave out in thick pieces. Round 299: a hole's
            # plug joined to the thin skins around it counts as thin, so a hole could stay filled, and differently in
            # the design script than in the build. Taken out again: such a part is left to the other builds.)
            raise ValueError('the sides do not meet in one valid solid')
    try:
        c = body.clean()
        if c.isValid() and abs(c.Volume() - body.Volume()) < 1e-3 * body.Volume():
            body = c
    except Exception:
        pass
    parts = sorted(body.Solids(), key=lambda q: -q.Volume())
    if len(parts) > 1 and parts[0].Volume() > 0.97 * body.Volume() and not any(sd.get('round_any') for sd in sides):   # crumbs where the sides meet in a sliver (a lug that hangs on a round body added below is no crumb)
        body = parts[0]
    late_ = []
    for sd in sides:                                         # regions under a surface (a sloping arm, a dome): joined last
        sd.pop('left_out', None)
        for p in (layer_patches(sd, log) if sd.get('lpatch') else []):
            try:
                p = _to_frame(p, sd['R'])
                if os.environ.get('OAK_DBGP'):
                    n_ = len([f for f in os.listdir(os.environ['OAK_DBGP']) if f.startswith('pb')])
                    p.exportStep(os.path.join(os.environ['OAK_DBGP'], f'pb{n_}.step'))
                    body.exportStep(os.path.join(os.environ['OAK_DBGP'], f'pbase{n_}.step'))
                new = body.fuse(p)
                new = _tidy(new)
                fz_ = float(os.environ.get('OAK_FUZZY', '0.15') or 0)
                if fz_ > 0:                                  # a hair's step between the body and the part is closed by the kernel (OAK_FUZZY=0: off)
                    try:
                        import cadquery as cq
                        from OCP.BRepAlgoAPI import BRepAlgoAPI_Fuse
                        op = BRepAlgoAPI_Fuse(body.wrapped, p.wrapped)
                        op.SetFuzzyValue(fz_)
                        op.Build()
                        alt = cq.Shape.cast(op.Shape())
                        alt = _tidy(alt)
                        log(f'fuzzy join {fz_}: valid {alt.isValid()}, {len(alt.Solids())} solids, {alt.Volume():.0f} mm3, {len(alt.Faces())} faces (plain {len(new.Faces())}, {new.Volume():.0f})')
                        if alt.isValid() and len(alt.Solids()) <= len(new.Solids()) and abs(alt.Volume() - new.Volume()) < 0.005 * new.Volume() and len(alt.Faces()) < len(new.Faces()):
                            new = alt
                    except Exception as e:
                        log(f'fuzzy join failed: {str(e)[:80]}')
                if not new.isValid() or len(new.Solids()) > max(1, len(body.Solids())) or new.Volume() < body.Volume() + 0.5 * p.Volume():   # (a base in pieces: the bodies are what joins them)
                    raise ValueError(f'did not join ({len(new.Solids())} solids, {new.Volume():.0f} mm3 from {body.Volume():.0f} + {p.Volume():.0f})')
                log(f'surface patch joined: {p.Volume():.0f} mm3, {len(p.Faces())} faces; part {len(body.Faces())} -> {len(new.Faces())} faces')
                body = new
            except Exception as e:
                sd['left_out'] = sd.get('left_out', 0) + 1
                log(f'surface patch not joined: {str(e)[:120]}')
                late_.append((sd, p))
    for sd in sides:                                         # ribs: side profile pushed out to the rib's width
        for g in sd.get('ribs') or []:
            try:
                new = body
                for q in _rib_solids(g):
                    new = new.fuse(_to_frame(q, sd['R']))
                new = _tidy(new)
                if not new.isValid() or len(new.Solids()) > max(1, len(body.Solids())) or new.Volume() < body.Volume():
                    raise ValueError(f'did not join ({len(new.Solids())} solids, valid {new.isValid()})')
                log(f"rib joined ({g['s1'] - g['s0']:.1f} long, {g['w']:.2f} wide): part {len(body.Faces())} -> {len(new.Faces())} faces, {body.Volume():.0f} -> {new.Volume():.0f} mm3")
                body = new
            except Exception as e:
                sd['left_out'] = sd.get('left_out', 0) + 1
                log(f'rib not joined: {str(e)[:120]}')
    cuts_ = []
    for sd in sides:                                         # round bodies lying in any direction: added whole, bored last
        for g in sd.get('round_any') or []:
            try:
                add, cut = _round_any_solids(g)
                new = body
                for q in add:
                    new = new.fuse(_to_frame(q, sd['R']))
                new = _tidy(new)
                if not new.isValid() or len(new.Solids()) > max(1, len(body.Solids())) or new.Volume() < body.Volume():
                    raise ValueError(f'did not join ({len(new.Solids())} solids, valid {new.isValid()})')
                log(f'round body joined: part {len(body.Faces())} -> {len(new.Faces())} faces, {body.Volume():.0f} -> {new.Volume():.0f} mm3')
                body = new
                cuts_ += [_to_frame(q, sd['R']) for q in cut]
            except Exception as e:
                sd['left_out'] = sd.get('left_out', 0) + 1
                log(f'round body not joined: {str(e)[:120]}')
    for sd, p in (late_ if cuts_ or any(sd_.get('round_any') for sd_ in sides) else []):   # a body that touches only a round body: once more
        try:
            new = body.fuse(p)
            new = _tidy(new)
            if new.isValid() and len(new.Solids()) <= max(1, len(body.Solids())) and new.Volume() >= body.Volume() + 0.5 * p.Volume():
                log(f'surface patch joined after the round bodies: {p.Volume():.0f} mm3; part {len(body.Faces())} -> {len(new.Faces())} faces')
                body = new
                sd['left_out'] = sd.get('left_out', 1) - 1
                if sd['left_out'] <= 0:
                    sd.pop('left_out')
        except Exception:
            pass
    if len(body.Solids()) > 1 and any(sd.get('lpatch') or sd.get('round_any') for sd in sides):   # pieces that nothing joined to the rest
        ps_ = sorted(body.Solids(), key=lambda q: -q.Volume())
        log(f'{len(ps_) - 1} loose pieces left out ({sum(q.Volume() for q in ps_[1:]):.0f} mm3 of {body.Volume():.0f})')
        body = ps_[0]
        sides[0]['left_out'] = sides[0].get('left_out', 0) + len(ps_) - 1
    for q in cuts_:
        try:
            new = body.cut(q)
            new = _tidy(new)
            if new.isValid() and len(new.Solids()) == 1 and new.Volume() < body.Volume():
                log(f'bore of a round body cut: {body.Volume() - new.Volume():.0f} mm3')
                body = new
            else:
                log('bore of a round body not cut')
        except Exception as e:
            log(f'bore of a round body not cut: {str(e)[:80]}')
    if any(sd.get('crumbs') for sd in sides):
        body = no_crumbs(body, log)
    if any(sd.get('lead') for sd in sides):
        body = _merged(body, log)
    hull = [g for sd in sides for g in sd.get('hull') or []]
    if hull:                                                 # 2.137: the sloping flat faces that the whole part lies under
        from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
        from OCP.BRepPrimAPI import BRepPrimAPI_MakeHalfSpace
        from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
        import cadquery as cq
        done = 0
        for g in hull:
            try:
                n, d = np.asarray(g['n'], float), float(g['d'])
                fc = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(*(n * d).tolist()), gp_Dir(*n.tolist()))).Face()
                new = body.cut(cq.Shape.cast(BRepPrimAPI_MakeHalfSpace(fc, gp_Pnt(*(n * (d + 10.0)).tolist())).Solid()))
                if new.isValid() and len(new.Solids()) == 1 and new.Volume() > 0.5 * body.Volume():
                    body, done = new.Solids()[0], done + 1
            except Exception as e:
                log(f'cut by a plane the part lies under: {str(e)[:80]}')
        try:
            body = body.clean()
        except Exception:
            pass
        log(f'cut by {done} of {len(hull)} planes that the whole part lies under: {len(body.Faces())} faces')
    return body


def _merged(body, log=lambda s: None):
    """Faces on one surface the kernel would not merge in the solid as it was built, merged in the solid as a STEP file
    holds it (a round boss in three pieces on one cylinder: one face)."""
    if 'fresh' in os.environ.get('OAK_OFF', ''):
        return body
    try:
        import cadquery as cq
        from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
        f = _fresh(body)                                     # (its volume, not the built solid's: that one can be 0.2 % off)
        okf, vf = f.isValid(), f.Volume()
        u = ShapeUpgrade_UnifySameDomain(f.wrapped, True, True, True)
        u.SetLinearTolerance(2e-3)                           # (a design script holds its numbers to 7 places: pieces of one
        u.SetAngularTolerance(1e-3)                          # circle are then circles a millionth apart)
        u.Build()
        c = cq.Shape.cast(u.Shape())
        if not c.isValid():
            c = _fresh(c)
        if okf and c.isValid() and len(c.Solids()) == 1 and abs(c.Volume() - vf) < 1e-4 * vf and len(c.Faces()) < len(body.Faces()):
            log(f'faces on one surface merged in the solid as its file holds it: {len(body.Faces())} -> {len(c.Faces())} faces')
            return c
    except Exception:
        pass
    return body


def no_crumbs(body, log=lambda s: None, limit=2.0, tries=160):
    """The part without its smallest faces (under `limit` mm2): where a body under a surface joins the rest, the two
    miss each other by a hair and leave strips. The kernel takes one face away at a time and closes the gap with the
    faces around it; a removal counts only when the part stays valid, keeps its volume and has fewer faces."""
    import cadquery as cq
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Defeaturing
    v0, n0, skip, done = body.Volume(), len(body.Faces()), set(), 0
    mark = lambda f: (round(f.Area(), 4), round(f.Center().x, 2), round(f.Center().y, 2), round(f.Center().z, 2))
    for _ in range(tries):
        small = [f for f in body.Faces() if f.Area() < limit and mark(f) not in skip]
        if not small:
            break
        f = min(small, key=lambda q: q.Area())
        new = None
        try:
            d = BRepAlgoAPI_Defeaturing()
            d.SetShape(body.wrapped)
            d.AddFaceToRemove(f.wrapped)
            d.Build()
            if d.IsDone():
                r = cq.Shape.cast(d.Shape())
                if r.isValid() and len(r.Solids()) == 1 and abs(r.Volume() - body.Volume()) < 1e-3 * v0 and len(r.Faces()) < len(body.Faces()):
                    new = r.Solids()[0] if r.ShapeType() != 'Solid' else r
        except Exception:
            new = None
        if new is None:
            skip.add(mark(f))
        else:
            body, done = new, done + 1
    if done:
        log(f'smallest faces taken away: {n0} -> {len(body.Faces())} faces ({len(skip)} stay), volume {v0:.0f} -> {body.Volume():.0f}')
    return body


def mid_shift(world, turn):
    """2.204: the small turn the written part leaves out (turn: a point p of the caller's frame lies at D p) is a turn
    about the file's origin, so a part lying far from it came out moved (0.06 degrees at 140 mm: 0.12 mm beside its
    scan, though its walls were right). The part is moved so that the turn is one about the middle of its own box:
    this is that move, for a part as it stands after the turn."""
    if turn is None or np.allclose(np.asarray(turn, float), np.eye(3), atol=1e-12) or 'turnmid' in os.environ.get('OAK_OFF', ''):
        return np.zeros(3)
    bb = world.BoundingBox()
    c0 = np.array([0.5 * (bb.xmin + bb.xmax), 0.5 * (bb.ymin + bb.ymax), 0.5 * (bb.zmin + bb.zmax)])
    return (np.asarray(turn, float).T - np.eye(3)) @ c0


def export(body, R, step, stl, turn=None):
    """Back into the frame the caller gave, and onto disk."""
    import cadquery as cq
    world = _to_frame(body, R)
    sh = mid_shift(world, turn)
    if float(np.abs(sh).max()) > 1e-9:
        world = world.translate(cq.Vector(*sh.tolist()))
    return rewrite(world, step, stl, turn)


def rewrite(world, step, stl, turn=None):
    """The finished part, as it stands in the caller's frame, onto disk again."""
    world.exportStep(step)
    if stl:
        v, t = world.tessellate(0.03, 0.2)
        V = np.array([[p.x, p.y, p.z] for p in v])
        write_stl(stl, V[np.array(t)], turn)
    return world


def reread(step):
    """The part as it was written (a cut into the written part gives the same faces wherever it is made)."""
    import cadquery as cq
    return cq.importers.importStep(step).val()


def cut_hollows(world, hollows, log=lambda s: None):
    """Free-form hollows in the part's flat faces (2.119: the cavity of a mould block): each is one smooth face, seen
    along the flat face's own direction, and all above it is cut out of the finished part. {'axes' (rows: two directions
    in the flat face, then its normal), 'box' (x0, x1, y0, y1 in those axes), 'h' (the surface's mesh, mm), 'heights'
    (the surface's control heights along the normal), 'deep' (how far it reaches under the flat face)}."""
    import cadquery as cq
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.gp import gp_Trsf
    S = _S()
    for h in hollows or []:
        h['built'] = False
        try:
            if 'rect' in h:                                  # a square step at the flat face's edge
                x0, x1, y0, y1 = h['rect']
                tool = cq.Solid.makeBox(x1 - x0, y1 - y0, float(h['deep']) + 20.0, cq.Vector(x0, y0, float(h['top']) - float(h['deep'])))
                Rt = np.asarray(h['axes'], float).T
                tr = gp_Trsf()
                tr.SetValues(Rt[0, 0], Rt[0, 1], Rt[0, 2], 0, Rt[1, 0], Rt[1, 1], Rt[1, 2], 0, Rt[2, 0], Rt[2, 1], Rt[2, 2], 0)
                nb = world.cut(tool.moved(cq.Location(tr)))
                if nb.isValid() and len(nb.Solids()) == 1 and len(nb.Faces()) <= len(world.Faces()) + 6 and 0.9 * world.Volume() < nb.Volume() < world.Volume():
                    log(f"a square step of {h.get('area', 0):.0f} mm2, {h['deep']:.2f} mm deep, cut at a flat face's edge: {len(world.Faces())} -> {len(nb.Faces())} faces")
                    world, h['built'] = nb.Solids()[0], True
                else:
                    log(f'a square step not cut: valid {nb.isValid()}, {len(nb.Solids())} solids, {len(nb.Faces())} faces')
                continue
            Z = np.asarray(h['heights'], float)
            x0, x1, y0, y1 = h['box']
            surf = S.smooth_surface(x0, x1, y0, y1, h['h'], lambda gx, gy: Z)
            face = cq.Face(BRepBuilderAPI_MakeFace(surf, 1e-6).Face())
            tool = cq.Solid.extrudeLinear(face, cq.Vector(0, 0, float(h['deep']) + 20.0))
            Rt = np.asarray(h['axes'], float).T
            tr = gp_Trsf()
            tr.SetValues(Rt[0, 0], Rt[0, 1], Rt[0, 2], 0, Rt[1, 0], Rt[1, 1], Rt[1, 2], 0, Rt[2, 0], Rt[2, 1], Rt[2, 2], 0)
            nb = world.cut(tool.moved(cq.Location(tr)))
            if nb.isValid() and len(nb.Solids()) == 1 and len(nb.Faces()) <= len(world.Faces()) + 3 and nb.Volume() < world.Volume():
                log(f"a free-form hollow of {h.get('area', 0):.0f} mm2, {h['deep']:.1f} mm deep, cut as one smooth face: {len(world.Faces())} -> {len(nb.Faces())} faces")
                world, h['built'] = nb.Solids()[0], True
            else:
                log(f'a free-form hollow not cut: valid {nb.isValid()}, {len(nb.Solids())} solids, {len(nb.Faces())} faces')
        except Exception as e:
            log(f'a free-form hollow not cut: {str(e)[:80]}')
    return world


def structure(body):
    """How the solid is built: its faces by kind and the share of its surface on simple ones."""
    area, count = {}, {}
    for f in body.Faces():
        k = f.geomType()
        area[k] = area.get(k, 0.0) + f.Area()
        count[k] = count.get(k, 0) + 1
    tot = sum(area.values()) or 1.0
    simple = ('PLANE', 'CYLINDER', 'CONE', 'SPHERE', 'TORUS')
    return {'faces': sum(count.values()), 'kinds': count, 'simple_area': round(100 * sum(area.get(k, 0.0) for k in simple) / tot, 1)}


def _round_any_solids(g):
    """(what to add, what to cut) for a round body lying in any direction."""
    import cadquery as cq
    a, p = np.asarray(g['a'], float), np.asarray(g['p'], float)
    cyl = lambda r_, ta, tb: cq.Solid.makeCylinder(r_, tb - ta, cq.Vector(*(p + ta * a)), cq.Vector(*a))
    add = [cyl(g['r'], g['t0'] - (0.0 if 0 in g['end'] else 2.0), g['t1'] + (0.0 if 1 in g['end'] else 2.0))]
    for cl in g['collars']:
        ta = g['t0'] if abs(cl['t0'] - g['t0']) < 1.5 else cl['t0']
        tb = g['t1'] if abs(cl['t1'] - g['t1']) < 1.5 else cl['t1']
        if tb - ta > 0.3:
            add.append(cyl(cl['r'], ta, tb))
    cut = []
    if g['bore']:
        b_ = g['bore']
        ta = g['t0'] - 3.5 if (0 in g['end'] and b_['t0'] < g['t0'] + 2.5) else b_['t0']   # out through a flat end it comes near
        tb = g['t1'] + 3.5 if (1 in g['end'] and b_['t1'] > g['t1'] - 2.5) else b_['t1']
        cut.append(cyl(b_['r'], ta, tb))
    return add, cut


def _rib_solids(g):
    """A rib as its side profile (top lines over the floor's lines, a little into the floor) pushed out to its width."""
    import cadquery as cq
    c, d, w = np.asarray(g['c'], float), np.asarray(g['d'], float), g['w']
    n = np.array([-d[1], d[0]])
    top, flo = [list(q) for q in g['top']], [list(q) for q in g['floor']]
    up = 1.0 if g.get('up', 1) > 0 else -1.0
    for k, e in ((0, -1.0), (-1, 1.0)):
        if g['ext'][0 if k == 0 else 1]:                     # on into what it runs against, along its own lines
            for pl in (top, flo):
                a, b = (pl[0], pl[1]) if k == 0 else (pl[-1], pl[-2])
                sl = (a[1] - b[1]) / (a[0] - b[0]) if abs(a[0] - b[0]) > 1e-6 else 0.0
                a[1] += sl * e * 1.5
                a[0] += e * 1.5
    prof = [(s_, z_) for s_, z_ in top] + [(s_, z_ - up * g.get('sink', 1.0)) for s_, z_ in reversed(flo)]
    pts = [cq.Vector(*(c + s_ * d - w / 2 * n), z_) for s_, z_ in prof]
    face = cq.Face.makeFromWires(cq.Wire.makePolygon(pts + [pts[0]]))
    return [cq.Solid.extrudeLinear(face, cq.Vector(*(w * n), 0.0))]


# ---- ANALYSIS: the recipe from a scan (not copied into the design script) ----------------------------------------------
TOL = 0.15                                                   # mm a cell may be off its level
SLOPE = 0.08                                                 # a level's cells are flatter than this (mm per mm)
ON_LEVEL = float(os.environ.get('OAK_ONLEVEL', 0.88))                                              # share of the maps that must lie on levels
MAX_LEVELS = 12


def structure_of(step):
    """structure() of a STEP file on disk (Oakbloom compares its own builds with it)."""
    import cadquery as cq
    if not isinstance(step, str) or not os.path.isfile(step):
        return {'err': 'step: the full path of a STEP file'}
    return structure(cq.importers.importStep(step).val())


def _S():
    import oak_skin
    return oak_skin


def find_levels(field, sil, res, min_area):
    """[(height, mm2)] of the flat levels of a map, lowest first."""
    gy, gx = np.gradient(field)
    v = field[sil & (np.hypot(gx, gy) / res < SLOPE)]
    out = []
    if not len(v):
        return out
    left = np.ones(len(v), bool)
    for _ in range(40):
        if left.sum() * res * res < min_area:
            break
        h, e = np.histogram(v[left], bins=np.arange(v.min() - 0.05, v.max() + 0.1, 0.05))
        k = int(np.argmax(h + np.r_[h[1:], 0] + np.r_[0, h[:-1]]))
        near = left & (np.abs(v - (e[k] + e[k + 1]) / 2) < 2 * TOL)
        if near.sum() * res * res < min_area:
            break
        z = float(np.median(v[near]))
        near = left & (np.abs(v - z) < 2 * TOL)
        out.append((z, float(near.sum() * res * res)))
        left &= ~near
    out.sort()
    return out


def components(img):
    """A number per cell: cells of one value that touch along an edge share it (numbered from 0; -1 where img < 0)."""
    H, W = img.shape
    idx = np.arange(H * W).reshape(H, W)
    ok = img >= 0
    h = ok[:, :-1] & (img[:, :-1] == img[:, 1:])
    v = ok[:-1, :] & (img[:-1, :] == img[1:, :])
    ea = np.r_[idx[:, :-1][h], idx[:-1, :][v]]
    eb = np.r_[idx[:, 1:][h], idx[1:, :][v]]
    lab = np.arange(H * W)
    while True:
        new = lab.copy()
        np.minimum.at(new, ea, lab[eb])
        np.minimum.at(new, eb, lab[ea])
        new = new[new]
        if np.array_equal(new, lab):
            break
        lab = new
    lab = lab.reshape(H, W)
    uk, inv = np.unique(lab[ok], return_inverse=True)
    out = np.full((H, W), -1)
    out[ok] = inv
    return out, len(uk)


def _fill(lab, cost, dirs=None):
    """Cells marked -2 take a neighbour's number, the cheapest by cost(neighbour numbers) first, working inwards.
    dirs: only from these neighbours ((dy, dx) steps); cells they do not reach stay -2."""
    S = _S()
    for _ in range(600):
        todo = lab == -2
        if not todo.any():
            break
        best = np.full(lab.shape, -2)
        bd = np.full(lab.shape, np.inf)
        for dy, dx in (dirs or S.CROSS):
            nb = S._shift(lab, dy, dx, -1)
            d = np.where(todo & (nb >= 0), cost(np.maximum(nb, 0)), np.inf)
            k = d < bd
            best[k], bd[k] = nb[k], d[k]
        if not (best >= 0).any():
            if dirs:
                break
            lab = np.where(todo, -1, lab)
            break
        lab = np.where(todo & (best >= 0), best, lab)
    return lab


def _fit_surface(x, y, z, PATCH_RMS=None):
    """The simplest surface through the cells of a patch: (description, rms) or (None, rms of the best)."""
    best = None
    strict = PATCH_RMS is None
    if PATCH_RMS is None:
        PATCH_RMS = globals()['PATCH_RMS']
    A = np.c_[x, y, np.ones_like(x)]
    co = np.linalg.lstsq(A, z, rcond=None)[0]
    e = z - A @ co
    # (2.117) how far the cells lie from the plane, not how far above it: a steep ramp's cells lie as close as a gentle one's
    steep = 1.0 if not strict or 'rampfit' in os.environ.get('OAK_OFF', '') else math.sqrt(1.0 + float(co[0]) ** 2 + float(co[1]) ** 2)
    if e.std() / steep < PATCH_RMS:
        return {'kind': 'plane', 'a': float(co[0]), 'b': float(co[1]), 'c': float(co[2])}, float(e.std())
    A = np.c_[x, y, z, np.ones_like(x)]                      # a ball
    q = np.linalg.lstsq(A, -(x * x + y * y + z * z), rcond=None)[0]
    c = -q[:3] / 2
    r2 = float(c @ c - q[3])
    if 1.0 < r2 < 500.0 ** 2:
        for _ in range(8):                                   # exact distances
            d = np.c_[x - c[0], y - c[1], z - c[2]]
            n = np.maximum(np.linalg.norm(d, axis=1), 1e-9)
            J = np.c_[-d / n[:, None], -np.ones(len(n))]
            st = np.linalg.lstsq(J, -(n - math.sqrt(r2)), rcond=None)[0]
            c, r2 = c + st[:3], (math.sqrt(r2) + st[3]) ** 2
        d = np.c_[x - c[0], y - c[1], z - c[2]]
        e = np.linalg.norm(d, axis=1) - math.sqrt(r2)
        up = 1.0 if np.median(z) > c[2] else -1.0
        if e.std() < PATCH_RMS and ((z - c[2]) * up > -0.02 * math.sqrt(r2)).all():
            return {'kind': 'sphere', 'c': [float(v) for v in c], 'r': math.sqrt(r2), 'up': up}, float(e.std())
        best = e.std()
    cx, cy = float(x.mean()), float(y.mean())                # a cone that stands upright: height = z0 + k * distance from its axis
    par = None
    for x0_, y0_ in ((cx, cy),) + tuple((cx + dx, cy + dy) for dx in (-6, 6) for dy in (-6, 6)):
        q = np.array([x0_, y0_, float(z.mean()), 0.0])
        for it in range(25):
            d = np.maximum(np.hypot(x - q[0], y - q[1]), 1e-6)
            if it == 0:
                kk, z0_ = np.polyfit(d, z, 1)
                q[2], q[3] = z0_, kk
            e = z - (q[2] + q[3] * d)
            J = np.c_[q[3] * (x - q[0]) / d, q[3] * (y - q[1]) / d, -np.ones(len(d)), -d]
            st = np.linalg.lstsq(J, -e, rcond=None)[0]
            q = q + np.clip(st, -3, 3)
        d = np.hypot(x - q[0], y - q[1])
        e = z - (q[2] + q[3] * d)
        if par is None or e.std() < par[1]:
            par = (q, float(e.std()))
    q, rms = par
    if rms < PATCH_RMS and 0.08 < abs(q[3]) < 8:
        return {'kind': 'cone', 'c': [float(q[0]), float(q[1])], 'z0': float(q[2]), 'k': float(q[3])}, rms
    best = rms if best is None else min(best, rms)
    cyl = None                                               # a cylinder that lies down
    for th in np.radians(np.arange(0, 180, 3.0)):
        t = -x * math.sin(th) + y * math.cos(th)
        A = np.c_[t, z, np.ones_like(t)]
        q = np.linalg.lstsq(A, -(t * t + z * z), rcond=None)[0]
        ct, cz = -q[0] / 2, -q[1] / 2
        r2 = ct * ct + cz * cz - q[2]
        if r2 <= 1:
            continue
        e = np.hypot(t - ct, z - cz) - math.sqrt(r2)
        if cyl is None or e.std() < cyl[0]:
            cyl = (float(e.std()), th, ct, cz, math.sqrt(r2))
    if cyl and cyl[0] < PATCH_RMS and cyl[4] < 500:
        _, th, ct, cz, r = cyl
        d = [math.cos(th), math.sin(th)]
        return {'kind': 'cyl', 'p': [-ct * d[1], ct * d[0]], 'd': d, 'z': float(cz), 'r': float(r), 'up': 1.0 if np.median(z) > cz else -1.0}, cyl[0]
    return None, float(min(best, cyl[0]) if cyl else best)


def _ball_ls(P):
    A = np.c_[P, np.ones(len(P))]
    q = np.linalg.lstsq(A, -(P * P).sum(1), rcond=None)[0]
    c = -q[:3] / 2
    r2 = float(c @ c - q[3])
    if not 1.0 < r2 < 500.0 ** 2:
        return None
    r = math.sqrt(r2)
    for _ in range(6):
        d = P - c
        n = np.maximum(np.linalg.norm(d, axis=1), 1e-9)
        st = np.linalg.lstsq(np.c_[-d / n[:, None], -np.ones(len(n))], -(n - r), rcond=None)[0]
        c, r = c + st[:3], r + st[3]
    return {'kind': 'sphere', 'c': [float(v) for v in c], 'r': float(r), 'up': 1.0}


def _cone_d(q, P):
    v, ax, ang = np.array(q['v']), np.array(q['a']), q['ang']
    d = P - v
    h = d @ ax
    rho = np.linalg.norm(d - h[:, None] * ax, axis=1)
    return rho * math.cos(ang) - h * math.sin(ang)


def _cone_ls(P, N):
    """A cone in any direction through points with their normals: every normal makes the same angle with the axis,
    and every tangent plane passes through the tip."""
    M = np.c_[N, np.ones(len(N))]
    w = np.linalg.svd(M, full_matrices=False)[2][-1]
    n_ = np.linalg.norm(w[:3])
    if n_ < 1e-6:
        return None
    ax, sn = w[:3] / n_, w[3] / n_
    if sn < 0:
        ax, sn = -ax, -sn
    if not 0.03 < sn < 0.98:
        return None
    v = np.linalg.lstsq(N, (N * P).sum(1), rcond=None)[0]
    q = {'kind': 'gcone', 'v': [float(t) for t in v], 'a': [float(t) for t in ax], 'ang': float(math.asin(sn))}
    if np.median((P - v) @ ax) <= 0:                         # the points lie behind the tip: a hollow, not a body
        return None

    def pack(x):
        a_ = np.array([math.sin(x[3]) * math.cos(x[4]), math.sin(x[3]) * math.sin(x[4]), math.cos(x[3])])
        return {'kind': 'gcone', 'v': [float(x[0]), float(x[1]), float(x[2])], 'a': [float(t) for t in a_], 'ang': float(x[5])}
    x = np.array([*v, math.acos(max(-1.0, min(1.0, ax[2]))), math.atan2(ax[1], ax[0]), q['ang']])
    if abs(math.sin(x[3])) < 0.05:                           # (an upright cone has its own kind)
        return None
    Ps = P[:: max(1, len(P) // 4000)]
    for _ in range(12):
        e = _cone_d(pack(x), Ps)
        J = np.empty((len(Ps), 6))
        for j in range(6):
            dx = np.zeros(6)
            dx[j] = 1e-4
            J[:, j] = (_cone_d(pack(x + dx), Ps) - e) / 1e-4
        st = np.linalg.lstsq(J, -e, rcond=None)[0]
        x = x + np.clip(st, -2.0, 2.0) * np.array([1, 1, 1, 0.1, 0.1, 0.1])
        if not 0.03 < x[5] < 1.4:
            return None
    return pack(x)


def _fit_parts(P, N, min_cells, log=lambda s: None):
    """A patch that is no single surface, as round bodies grown together (a ball, a cone in any direction): the list of
    them, or None. Each must hold a good share of the cells within 0.3 mm, and little may be left over."""
    n = len(P)
    left = np.ones(n, bool)
    parts = []
    c0 = P[:, :2].mean(0)
    main = np.linalg.svd(P[:, :2] - c0, full_matrices=False)[2][0]
    t = (P[:, :2] - c0) @ main
    for _ in range(3):
        best = None
        cuts = np.percentile(t[left], [0, 33, 50, 67, 100])
        starts = [left] + [left & (t >= a_) & (t <= b_) for a_, b_ in ((cuts[0], cuts[2]), (cuts[2], cuts[4]), (cuts[0], cuts[1]), (cuts[3], cuts[4]))]
        for kind in ('sphere', 'gcone'):
            for st in starts:
                idx, q = st, None
                for _it in range(6):
                    if idx.sum() < max(100, min_cells):
                        q = None
                        break
                    q = _ball_ls(P[idx]) if kind == 'sphere' else _cone_ls(P[idx], N[idx])
                    if q is None:
                        break
                    e = (np.linalg.norm(P - np.array(q['c']), axis=1) - q['r']) if kind == 'sphere' else _cone_d(q, P)
                    new = left & (np.abs(e) < 0.3)
                    if kind == 'gcone':
                        new &= (P - np.array(q['v'])) @ np.array(q['a']) > 0
                    if (new == idx).all():
                        break
                    idx = new
                if q is None or idx.sum() < max(min_cells, 0.15 * n):
                    continue
                if kind == 'sphere' and np.median(((P[idx] - np.array(q['c'])) * N[idx]).sum(1)) <= 0:
                    continue                                 # a hollow
                if kind == 'sphere' and q['r'] > 300.0:          # (a flat face that the part's warp has bent is no ball)
                    continue
                rms = float(np.sqrt((e[idx] ** 2).mean()))
                if rms < 0.16 and (best is None or idx.sum() > 1.1 * best[1].sum()):
                    best = (q, idx, rms)
        if best is None:
            break
        parts.append(best[0])
        left &= ~best[1]
        log(f"   part of a patch: {best[0]['kind']}, {int(best[1].sum())} of {n} cells within 0.3 mm, rms {best[2]:.2f}")
        if left.sum() < 0.08 * n:
            break
    if not parts or left.sum() > 0.15 * n:
        log(f'   round bodies: {len(parts)} found, {int(left.sum())} of {n} cells left over')
        return None
    reach = float(np.linalg.norm(np.ptp(P, axis=0))) + 10.0
    th = np.linspace(0, 2 * math.pi, 24, endpoint=False)
    for q in parts:                                          # a cone ends where its whole circle lies deepest inside a ball
        if q['kind'] != 'gcone':
            continue
        v, ax, ta = np.array(q['v']), np.array(q['a']), math.tan(q['ang'])
        e1 = np.cross(ax, [0, 0, 1.0] if abs(ax[2]) < 0.9 else [1.0, 0, 0])
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(ax, e1)
        hs = np.linspace(0.02 * reach, reach, 400)
        q['len'] = float(((P - v) @ ax).max() + 1.0)
        for bl in parts:
            if bl['kind'] != 'sphere':
                continue
            dist = np.array([np.linalg.norm(v + h * ax + h * ta * (np.cos(th)[:, None] * e1 + np.sin(th)[:, None] * e2) - np.array(bl['c']), axis=1) - bl['r'] for h in hs])
            deep, on = dist.max(1), np.abs(dist).mean(1)
            # two ways the two can be grown together: the whole ball with the cone ending inside it, or the cone as far
            # as the circle it shares with the ball and the ball only beyond that circle; the one closer to the scan stays
            ways = []
            if deep.min() < 1.0:
                ways.append((float(hs[int(np.argmin(deep))]), None))
            for i_ in range(1, len(hs) - 1):                 # (the cone's circle lies on the ball at two heights)
                if on[i_] < 1.5 and on[i_] <= on[i_ - 1] and on[i_] <= on[i_ + 1]:
                    L_ = float(hs[i_])
                    ways.append((L_, [[float(t) for t in v + L_ * ax], [float(t) for t in ax]]))
            best = None
            for L_, cut in ways:
                q2, b2 = dict(q, len=L_), dict(bl)
                if cut:
                    b2['cut'] = cut
                else:
                    b2.pop('cut', None)
                z_ = _surf_z({'kind': 'multi', 'parts': [b2, q2]}, P[:, 0], P[:, 1])
                e_ = float(np.nanmean(np.minimum(np.abs(np.where(np.isfinite(z_), z_, 1e3) - P[:, 2]), 3.0)))
                log(f"   {'ball beyond the shared circle' if cut else 'whole ball'}: cone {L_:.1f} mm long, cells {e_:.2f} mm off on average")
                if best is None or e_ < best[0]:
                    best = (e_, L_, cut)
            if best:
                q['len'] = best[1]
                if best[2]:
                    bl['cut'] = best[2]
    return parts


MULTI = 'multi' not in os.environ.get('OAK_OFF', '')             # a patch that is no single surface: a ball and cones grown together
PATCHES = 'patches' not in os.environ.get('OAK_OFF', '')
TIDY = 'tidy' not in os.environ.get('OAK_OFF', '')
PATCH_RMS = 0.12                                             # a surface is the patch's when the cells lie this close to it (mm, rms)
PATCH_AREA = 30.0                                            # mm2
PATCH_WIDE = 1.8                                             # a sloping band narrower than twice this is the rim of a rounded edge (mm)
ROUNDHOST = 'roundhost' in os.environ.get('OAK_ON', '')       # trial, off: an arm that meets a round boss ends on the boss's circle (race: more faces, 2 % more volume)
SQUARE = 'square' not in os.environ.get('OAK_OFF', '')           # short lines nearly along a main direction are along it
JOINTS = 'joints' not in os.environ.get('OAK_OFF', '')           # a free-form body's joint with other material: one straight line
ONCIRCLE = 'oncircle' not in os.environ.get('OAK_OFF', '')       # a round boss's outline under a rib stays on the boss's circle
FLAT = 'flat' not in os.environ.get('OAK_OFF', '')               # an arc that hardly bends is a straight line
MIRROR = 'mirror' not in os.environ.get('OAK_OFF', '')           # outlines that mirror each other are drawn alike
FOOT = 'foot' not in os.environ.get('OAK_OFF', '')               # a sloping flat face leaves a level along the two planes' own cut line
RIM = 'rim' not in os.environ.get('OAK_OFF', '')               # thin strips along the outline are the rim of a rounded edge, not a level
PLATE = 'plate' not in os.environ.get('OAK_OFF', '')           # a sloping plate: its two faces are one plane moved over; pieces of one plane are one surface
SMALLFIT = 'smallfit' not in os.environ.get('OAK_OFF', '')     # a small patch is a cone or a ball when it lies within 0.25 mm of one
BLEND = 'blend' not in os.environ.get('OAK_OFF', '')           # a free-form band between two levels is a rounded step: drawn sharp
FEET = 'feet' in os.environ.get('OAK_ON', '')                   # (trial: bodies overlapping the material they run into; made more faces)


CREST = 'crest' not in os.environ.get('OAK_OFF', '')             # nearly level cells that round off a big curved face belong to it
SMOOTHFACE = 'smoothface' not in os.environ.get('OAK_OFF', '')   # a big free-form face that one smooth surface fits counts as a plain face of the part
GENTLE = 'gentleplanes' not in os.environ.get('OAK_OFF', '')   # a big exact plane that slopes 2.5 to 4.5 degrees is a face of its own


FACETS = 'facets' not in os.environ.get('OAK_OFF', '')           # a face of many sloping flat faces (facets) is those planes, not one free-form face
_FACETS_NOW = [False]                                             # (looked for only in a second try, when the plain build is none or weak)


def _facet_planes(X, Y, f0, mk, res, S, log=lambda s: None):
    """A smooth area that no single surface fits, as the flat faces it may be made of (the facets of a moulded cover, a
    gusset's webs): planes found one by one in its cells, the fullest first. Returns [(a, b, c, cells)] when at least two
    planes hold nine tenths of the area, else None."""
    area = float(mk.sum()) * res * res
    need = max(8.0, min(30.0, 0.01 * area))                  # mm2 of one facet
    w = max(2, int(round(0.8 / res)))
    rng = np.random.default_rng(11)
    free, found = mk.copy(), []
    for _ in range(40):
        ys, xs = np.nonzero(free)
        if len(ys) * res * res < need:
            break
        best = None
        for j in rng.choice(len(ys), min(len(ys), 120), replace=False):
            y0, x0 = int(ys[j]), int(xs[j])
            sl = (slice(max(0, y0 - w), y0 + w + 1), slice(max(0, x0 - w), x0 + w + 1))
            ok = free[sl]
            if ok.sum() < 0.8 * (2 * w + 1) ** 2:
                continue
            q = np.linalg.lstsq(np.c_[X[sl][ok], Y[sl][ok], np.ones(int(ok.sum()))], f0[sl][ok], rcond=None)[0]
            with np.errstate(invalid='ignore'):
                inl = free & (np.abs(f0 - (q[0] * X + q[1] * Y + q[2])) < 0.08)
            cl, _ = components(np.where(S.dilate(inl, 2), 0, -1))   # (the piece around the seed: the same plane elsewhere is another face)
            inl = inl & (cl == cl[y0, x0])
            if best is None or inl.sum() > best[0]:
                best = (int(inl.sum()), q, inl, (y0, x0))
        if best is None or best[0] * res * res < need:
            break
        q, inl, (y0, x0) = best[1], best[2], best[3]
        for _r in range(3):                                  # the plane of all its cells
            q = np.linalg.lstsq(np.c_[X[inl], Y[inl], np.ones(int(inl.sum()))], f0[inl], rcond=None)[0]
            with np.errstate(invalid='ignore'):
                inl = free & (np.abs(f0 - (q[0] * X + q[1] * Y + q[2])) < 0.08)
            cl, _ = components(np.where(S.dilate(inl, 2), 0, -1))
            if cl[y0, x0] < 0:
                break
            inl = inl & (cl == cl[y0, x0])
        free &= ~inl
        if inl.sum() * res * res >= need and math.hypot(float(q[0]), float(q[1])) <= 2.0:
            found.append((float(q[0]), float(q[1]), float(q[2]), inl))
    k = 0                                                    # two pieces of one plane that touch are one face
    while k < len(found):
        a0, b0, c0, i0 = found[k]
        hit = None
        for j in range(k + 1, len(found)):
            a1, b1, c1, i1 = found[j]
            if math.hypot(a0 - a1, b0 - b1) > 0.02:
                continue
            both = S.dilate(i0, 3) & S.dilate(i1, 3)
            if both.sum() >= 3 and float(np.abs((a0 - a1) * X[both] + (b0 - b1) * Y[both] + c0 - c1).max()) < 0.12:
                hit = j
                break
        if hit is None:
            k += 1
            continue
        inl = i0 | found[hit][3]
        q = np.linalg.lstsq(np.c_[X[inl], Y[inl], np.ones(int(inl.sum()))], f0[inl], rcond=None)[0]
        found[k] = (float(q[0]), float(q[1]), float(q[2]), inl)
        found.pop(hit)
    if len(found) < 2 or len(found) > 12:                    # (a dome is many small flats: no face of facets)
        return None
    lab = np.full(mk.shape, -1)
    for i, (_, _, _, inl) in enumerate(found):
        lab[inl] = i
    Zs = [a * X + b * Y + c for a, b, c, _ in found]
    for _ in range(max(3, int(round(2.0 / res)))):           # the rounded creases between them: to the plane beside that fits better
        todo = mk & (lab < 0)
        if not todo.any():
            break
        best_e, best_i = np.full(mk.shape, np.inf), np.full(mk.shape, -1)
        for i in range(len(found)):
            near = S.dilate(lab == i, 1) & todo
            with np.errstate(invalid='ignore'):
                e = np.where(near, np.abs(f0 - Zs[i]), np.inf)
            tk = e < best_e
            best_e[tk], best_i[tk] = e[tk], i
        tk = todo & (best_i >= 0) & (best_e < 0.5)
        if not tk.any():
            break
        lab[tk] = best_i[tk]
    held = float((lab >= 0).sum()) / max(1, int(mk.sum()))
    w = max(1, int(round(0.6 / res)))                        # a thin tongue of one face along the crease of two others is theirs
    thin = np.zeros(mk.shape, bool)
    for i in range(len(found)):
        own = lab == i
        thin |= own & ~S.dilate(S.erode(own, w), w)
    if thin.any():
        lab[thin] = -1
        for _ in range(4 * w + 2):
            todo = thin & (lab < 0)
            if not todo.any():
                break
            new = lab.copy()
            for i in range(len(found)):
                new[S.dilate(lab == i, 1) & todo & (new < 0)] = i
            lab = new
    if held < 0.9:
        log(f'   {len(found)} flat faces found in it, but they hold only {100 * held:.0f} % of it: not a face of facets')
        return None
    nrm = [np.array([-a, -b, 1.0]) / math.sqrt(a * a + b * b + 1.0) for a, b, _, _ in found]
    bends = []                                               # a curved face is many strips too, each bent a little against the next
    for i in range(len(found)):
        gi = S.dilate(lab == i, 1)
        for j in range(i + 1, len(found)):
            if (gi & (lab == j)).sum() * res >= 1.5:
                bends.append(math.degrees(math.acos(min(1.0, float(nrm[i] @ nrm[j])))))
    if len(found) >= 4 and bends and float(np.median(bends)) < 8.0:
        log(f'   {len(found)} flat faces found in it, each bent {np.median(bends):.0f} degrees against the next: a curved face, no facets')
        return None
    return [(a, b, c, lab == i) for i, (a, b, c, _) in enumerate(found) if (lab == i).any()]


def _round_share(X, Y, f0, msk, res, S, min_area):
    """The one round face (cone, ball) that holds a good share of a patch which is no single face:
    (description, rms, its cells) or None. Looked for from windows of the patch: the face a window's cells give, then
    all the patch's cells within 0.12 mm of it that hang together with the window."""
    ys, xs = np.nonzero(msk)
    wn = max(6, int(round(7.0 / res)))
    best = None
    for y0 in range(ys.min(), ys.max() + 1, wn // 2):
        for x0 in range(xs.min(), xs.max() + 1, wn // 2):
            wm = np.zeros(msk.shape, bool)
            wm[y0:y0 + wn, x0:x0 + wn] = msk[y0:y0 + wn, x0:x0 + wn]
            if wm.sum() * res * res < max(min_area, 20.0):
                continue
            inl, sd, rms = wm, None, None
            for _ in range(3):
                sd_, rms_ = _fit_surface(X[inl], Y[inl], f0[inl])
                if sd_ is None or sd_['kind'] not in ('cone', 'sphere'):   # (no cylinders: a part's big rounded edges are lying cylinders, and each one as a face of its own gave a part of thousands of faces)
                    break
                with np.errstate(invalid='ignore'):
                    near = msk & (np.abs(_surf_z(sd_, X, Y) - f0) < 0.12)
                cl, _ = components(np.where(near, 0, -1))
                ids = np.unique(cl[wm & near])
                new = np.isin(cl, ids[ids >= 0])
                if new.sum() < wm.sum() * 0.8:
                    break
                sd, rms = sd_, rms_
                if (new == inl).all():
                    break
                inl = new
            if sd is not None and (best is None or inl.sum() > best[2].sum()):
                best = (sd, rms, inl)
    if best is None or best[2].sum() < 0.3 * msk.sum() or best[2].sum() * res * res < max(2 * min_area, 60.0):
        return None
    return best


def patches(m, log=lambda s: None, min_area=PATCH_AREA):
    """The areas of the two maps that are smooth but on no level: {'top', 'bot' (a patch number per cell, -1 = none),
    'surf' (per patch: its side and the simplest surface that fits), 'Z' (that surface's height at every cell)}."""
    S = _S()
    res, sil, lo = m['res'], m['sil'], m['lo']
    Hh, Ww = sil.shape
    X, Y = np.meshgrid(lo[0] + (np.arange(Ww) + 0.5) * res, lo[1] + (np.arange(Hh) + 0.5) * res)
    out = {'top': np.full(sil.shape, -1), 'bot': np.full(sil.shape, -1), 'surf': [], 'Z': []}
    if m['info'].get('flat_side'):
        sides = ('top',) if m['info']['flat_side'] == 'bottom' else ('bot',)
    else:
        sides = ('top', 'bot')
    kw = max(2, int(math.ceil(PATCH_WIDE / res)))
    for side in sides:
        f0 = m[side]
        f = S.smooth141(S.median3(f0))
        gy, gx = np.gradient(f, res)
        sl = np.hypot(gx, gy)
        seed = sil & (sl > 0.08) & (sl < 1.5)
        core = S.dilate(S.erode(seed, kw), kw) & seed
        lab, n = components(np.where(core, 0, -1))
        todo_ = [(lab == k, False) for k in range(n)]
        while todo_:
            msk, rest_ = todo_.pop(0)                        # (rest_: what is left of a patch whose round face was taken out)
            if msk.sum() * res * res < min_area:
                continue
            sd, rms = _fit_surface(X[msk], Y[msk], f0[msk])
            if sd is None and 'roundshare' not in os.environ.get('OAK_OFF', '') and msk.sum() * res * res >= 2 * min_area:
                # 2.172: one round face with other faces grown onto it (a cone around an opening with a channel running
                # out of it): the round face is a patch of its own, and what is left is looked at as patches again
                got = _round_share(X, Y, f0, msk, res, S, min_area)
                if got:
                    cl_, n_ = components(np.where(S.dilate(S.erode(msk & ~got[2], 1), 1) & msk & ~got[2], 0, -1))
                    todo_ += [(cl_ == i_, True) for i_ in range(n_)]
                    log(f"   {side}: a {got[0]['kind']} of {got[2].sum() * res * res:.0f} mm2 in a patch of {msk.sum() * res * res:.0f} mm2 that is no single face: a patch of its own")
                    sd, rms, msk = got
                    rest_ = True
            if sd is None and msk.sum() * res * res < 400.0 and SMALLFIT:   # a small pit or boss: the scan's roughness counts for more
                sd, rms = _fit_surface(X[msk], Y[msk], f0[msk], 0.25)
                if sd and (sd['kind'] == 'plane' or (rest_ and sd['kind'] == 'cyl' and sd['r'] < 8.0)):
                    sd = None
            if sd and sd['kind'] == 'cyl' and sd['r'] < 8.0:     # the rim of a rounded edge
                continue
            if sd is None and FACETS and (_FACETS_NOW[0] or rest_) and msk.sum() * res * res >= 60.0:   # (before round bodies: a big ball fits gentle facets to 0.3 mm)
                grow = sil & (sl > 0.05) & (sl < 2.0)
                mk = msk
                for _ in range(int(4.0 / res)):
                    mk = S.dilate(mk, 1) & grow
                mk = S.erode(S.dilate(mk, 2), 2) & sil
                fc = _facet_planes(X, Y, f0, mk & (out[side] < 0), res, S, log) if mk.sum() * res * res >= 100.0 else None
                if fc:                                       # a face of facets: each flat face a patch of its own
                    for a_, b_, c_, cells_ in fc:
                        sdf = {'kind': 'plane', 'a': a_, 'b': b_, 'c': c_, 'side': side, 'facet': len(out['surf']) - 0}
                        out[side][cells_] = len(out['surf'])
                        out['surf'].append(sdf)
                        out['Z'].append(_surf_z(sdf, X, Y))
                    log(f"{side}: a face of {len(fc)} flat faces (facets), {sum(int(c_.sum()) for _, _, _, c_ in fc) * res * res:.0f} mm2: " + ', '.join(f'{int(c_.sum()) * res * res:.0f}' for _, _, _, c_ in fc) + ' mm2')
                    continue
            if sd is None and MULTI and side == 'top' and msk.sum() * res * res >= 400.0:
                try:
                    nn = np.c_[-gx[msk], -gy[msk], np.ones(int(msk.sum()))]
                    nn /= np.linalg.norm(nn, axis=1)[:, None]
                    parts = _fit_parts(np.c_[X[msk], Y[msk], f0[msk]], nn, int(min_area / res ** 2), log)
                except Exception as e_:
                    log(f'   round bodies not looked for ({str(e_)[:80]})')
                    parts = None
                if parts:
                    sd = parts[0] if len(parts) == 1 and parts[0]['kind'] == 'sphere' else {'kind': 'multi', 'parts': parts}
                    rms = 0.0
            if sd is None:
                grow = sil & (sl > 0.05) & (sl < 2.0)
                mk = msk
                for _ in range(int(4.0 / res)):
                    mk = S.dilate(mk, 1) & grow
                mk = S.erode(S.dilate(mk, 2), 2) & sil
                src = msk
                if CREST and mk.sum() * res * res >= 400.0:  # the crest of a big curved face is nearly level: no seed, and no level either
                    rest = sil & ~mk & (out[side] < 0) & (sl < 0.5)
                    cl_, n_ = components(np.where(rest, 0, -1))
                    d_ = S.dilate(mk, 2)
                    for i_ in np.unique(cl_[d_ & rest]):
                        c_ = cl_ == i_
                        if i_ < 0 or (d_ & c_).sum() < 20 or c_.sum() >= mk.sum():
                            continue
                        v_ = f0[c_]
                        on_ = float(np.percentile(v_, 98) - np.percentile(v_, 2)) > 0.6    # (a level is flat to a few tenths)
                        if not on_ and c_.sum() < 0.25 * mk.sum():
                            # flat to a few tenths, yet it lies on the smooth surface through the curved face's own cells:
                            # the place where that face runs level (the top of an S-shaped bulge)
                            xs_, ys_ = X[mk], Y[mk]
                            mx_, my_, sx_, sy_ = xs_.mean(), ys_.mean(), max(xs_.std(), 1e-6), max(ys_.std(), 1e-6)
                            pw_ = lambda x_, y_: np.stack([((x_ - mx_) / sx_) ** a_ * ((y_ - my_) / sy_) ** b_ for a_ in range(6) for b_ in range(6 - a_)], 1)
                            st_ = max(1, int(mk.sum() // 20000))
                            co_ = np.linalg.lstsq(pw_(xs_[::st_], ys_[::st_]), f0[mk][::st_], rcond=None)[0]
                            e0_ = f0[mk][::st_] - pw_(xs_[::st_], ys_[::st_]) @ co_
                            e1_ = v_ - pw_(X[c_], Y[c_]) @ co_
                            on_ = bool(e0_.std() <= 0.25 and np.sqrt((e1_ ** 2).mean()) <= 0.25)
                        if on_:
                            mk = mk | c_
                            src = src | c_
                            log(f'   {c_.sum() * res * res:.0f} mm2 of nearly level cells are the crest of the curved face beside them')
                    mk = S.erode(S.dilate(mk, 2), 2) & sil
                F = _spread(f0, S.erode(src, 1), max(1, int(1.0 / res)))
                ys_, xs_ = np.nonzero(S.dilate(mk, int(8.0 / res)))
                sd = {'kind': 'free', 'lo': [float(lo[0]), float(lo[1])], 'res': float(res), 'F': F, 'h': 2.0,
                      'box': [float(X[0, xs_.min()]), float(Y[ys_.min(), 0]), float(X[0, xs_.max()]), float(Y[ys_.max(), 0])]}
                Z = F
            else:
                Z = _surf_z(sd, X, Y)
                with np.errstate(invalid='ignore'):
                    cand = sil & (np.abs(Z - f0) < (0.25 if sd['kind'] != 'multi' else 0.6))
                if sd['kind'] == 'multi':                    # (with the crease between its bodies, which the cells round off)
                    cand = S.erode(S.dilate(cand | msk, 2), 2) & sil
                cl, _ = components(np.where(cand, 0, -1))
                ids = np.unique(cl[msk & cand])
                mk = np.isin(cl, ids[ids >= 0])
                if sd['kind'] in ('multi', 'gcone'):
                    ys_, xs_ = np.nonzero(mk)
                    sd['box'] = [float(X[0, xs_.min()]), float(Y[ys_.min(), 0]), float(X[0, xs_.max()]), float(Y[ys_.max(), 0])]
            mk &= out[side] < 0
            sd['side'] = side
            same_ = None                                     # (2.172) more of a round face that is a patch already: that patch
            if rest_ and sd['kind'] in ('cone', 'sphere', 'cyl') and mk.any():
                for j_, q_ in enumerate(out['surf']):
                    if q_.get('side') == side and q_['kind'] == sd['kind'] and (out[side] == j_).any():
                        both_ = mk | (out[side] == j_)       # (one face through the cells of both: each part alone gives it a little differently)
                        s2_, r2_ = _fit_surface(X[both_], Y[both_], f0[both_])
                        if s2_ is not None and s2_['kind'] == sd['kind']:
                            s2_['side'] = side
                            out['surf'][j_], out['Z'][j_] = s2_, _surf_z(s2_, X, Y)
                            same_ = j_
                            break
            if same_ is not None:
                out[side][mk] = same_
                log(f"{side}: {mk.sum() * res * res:.0f} mm2 more of patch {same_}'s {sd['kind']}")
                continue
            out[side][mk] = len(out['surf'])
            out['surf'].append(sd)
            out['Z'].append(Z)
            e = (Z - f0)[mk]
            log(f"{side} patch {len(out['surf']) - 1}: {sd['kind']}, {mk.sum() * res * res:.0f} mm2, rms {rms:.2f} (all its cells {np.nanstd(e):.2f}) " + ' '.join(f'{a} {round(b, 2) if isinstance(b, float) else b}' for a, b in sd.items() if a in ('r', 'k', 'up')))
    # gently sloping flat faces (2.5 to 4.5 degrees, the two halves of a shallow roof): too little slope for the seeds
    # above, and a level bent by the scan's warp looks the same, so only a true plane counts: big, and exact
    for side in (sides if GENTLE else ()):
        f0 = m[side]
        f = S.smooth141(S.median3(f0))
        gy, gx = np.gradient(f, res)
        sl = np.hypot(gx, gy)
        seed = sil & (sl > 0.045) & (sl <= 0.09) & (out[side] < 0)
        core = S.dilate(S.erode(seed, kw), kw) & seed
        lab, n = components(np.where(core, 0, -1))
        for k in range(n):
            msk = lab == k
            if msk.sum() * res * res < max(min_area, 300.0):
                continue
            A_ = np.c_[X[msk], Y[msk], np.ones(int(msk.sum()))]
            co, *_ = np.linalg.lstsq(A_, f0[msk], rcond=None)
            e = f0[msk] - A_ @ co
            if float(np.sqrt((e ** 2).mean())) > 0.05 or float(np.percentile(np.abs(e), 98)) > 0.15 or np.ptp(A_ @ co) < 1.5:
                continue
            sd = {'kind': 'plane', 'a': float(co[0]), 'b': float(co[1]), 'c': float(co[2]), 'side': side, 'gentle': True}
            Z = _surf_z(sd, X, Y)
            cand = sil & (np.abs(Z - f0) < 0.25) & (out[side] < 0)
            cl, _ = components(np.where(cand, 0, -1))
            ids = np.unique(cl[msk & cand])
            mk = np.isin(cl, ids[ids >= 0])
            out[side][mk] = len(out['surf'])
            out['surf'].append(sd)
            out['Z'].append(Z)
            log(f"{side} patch {len(out['surf']) - 1}: plane, gently sloping ({math.degrees(math.atan(math.hypot(co[0], co[1]))):.1f} degrees), {mk.sum() * res * res:.0f} mm2, rms {float(np.sqrt((e ** 2).mean())):.2f}")
    # steep flat faces (a web, a deep chamfer: up to about 78 degrees): the cells' heights are rough there, so only a
    # plane is looked for, and it is fitted to the scan's own points over those cells
    Pp = None
    steep = []
    for side in sides:
        f0 = m[side]
        f = S.smooth141(S.median3(f0))
        gy, gx = np.gradient(f, res)
        sl = np.hypot(gx, gy)
        seed = sil & (sl >= 1.5) & (sl < 6.0) & (out[side] < 0)
        k2 = max(2, kw // 2)                                 # (seen from above a steep face is narrow)
        core = S.dilate(S.erode(seed, k2), k2) & seed
        lab, n = components(np.where(core, 0, -1))
        for k in range(n):
            msk = lab == k
            if msk.sum() * res * res < min_area / 3:
                continue
            if Pp is None:
                Pp, Nn = S.sample(m['T'], m['N'], m['A'], 600000, seed=5)
                cx = np.clip(((Pp[:, 0] - lo[0]) / res).astype(int), 0, Ww - 1)
                cy = np.clip(((Pp[:, 1] - lo[1]) / res).astype(int), 0, Hh - 1)
            sg = 1.0 if side == 'top' else -1.0
            sel = msk[cy, cx] & (Nn[:, 2] * sg > 0.15) & (np.abs(Pp[:, 2] - f0[cy, cx]) < 1.5 * res * 5.0)
            Q = Pp[sel]
            if len(Q) < 200:
                continue
            c0 = Q.mean(0)
            nrm = np.linalg.svd(Q - c0, full_matrices=False)[2][2]
            d = (Q - c0) @ nrm
            keep_ = np.abs(d) < 0.4
            if keep_.sum() < 0.85 * len(Q):
                continue
            c0 = Q[keep_].mean(0)
            nrm = np.linalg.svd(Q[keep_] - c0, full_matrices=False)[2][2]
            d = (Q[keep_] - c0) @ nrm
            if d.std() > 0.15 or abs(nrm[2]) < 0.15:
                continue
            sd = {'kind': 'plane', 'a': float(-nrm[0] / nrm[2]), 'b': float(-nrm[1] / nrm[2]), 'side': side}
            sd['c'] = float(c0[2] - sd['a'] * c0[0] - sd['b'] * c0[1])
            Z = _surf_z(sd, X, Y)
            slope = math.hypot(sd['a'], sd['b'])
            cand = sil & (np.abs(Z - f0) < 0.3 * math.sqrt(1 + slope ** 2) + slope * res) & (sl > 0.5 * slope) & (out[side] < 0)
            cl, _ = components(np.where(cand, 0, -1))
            ids = np.unique(cl[msk & cand])
            mk = np.isin(cl, ids[ids >= 0])
            out[side][mk] = len(out['surf'])
            out['surf'].append(sd)
            out['Z'].append(Z)
            steep.append(sd)
            log(f"{side} patch {len(out['surf']) - 1}: steep plane, {mk.sum() * res * res:.0f} mm2 in plan, {math.degrees(math.atan(slope)):.1f} degrees, {len(Q)} scan points within {d.std():.2f} mm rms")
    # A steep flat face has a mate on the part's other side when a web or a wall of one thickness leans: the same slope.
    # The mate may be too rough for a plane of its own (the sagging underside of a printed web); it is taken as the
    # found plane moved over, where the other side's cells lie along that.
    for o in (list(steep) if MATES else []):
        side = 'bot' if o['side'] == 'top' else 'top'
        if side not in sides:
            continue
        f0 = m[side]
        f = S.smooth141(S.median3(f0))
        gy, gx = np.gradient(f, res)
        sl = np.hypot(gx, gy)
        slope = math.hypot(o['a'], o['b'])
        g = math.sqrt(1 + slope ** 2)
        along = (gx * o['a'] + gy * o['b']) / slope            # the cells climb the way the plane does
        cells = sil & (out[side] < 0) & (along > 0.5 * slope) & (sl < 8.0)
        if cells.sum() * res * res < min_area / 3:
            continue
        d = (f0 - o['a'] * X - o['b'] * Y)[cells]
        hist, edges = np.histogram(d, bins=np.arange(d.min() - 0.5, d.max() + 1.0, 0.5))
        k = int(np.argmax(hist[:-1] + hist[1:]))
        c = float(np.median(d[(d >= edges[k]) & (d < edges[k + 2])]))
        if abs(c - o['c']) / g < 1.0:
            continue
        sd = {'kind': 'plane', 'a': o['a'], 'b': o['b'], 'c': c, 'side': side}
        Z = _surf_z(sd, X, Y)
        cand = cells & (np.abs(Z - f0) < 1.0 * g + slope * res)
        cand = S.dilate(S.erode(cand, 1), 1) & cand
        cl, n = components(np.where(cand, 0, -1))
        own = np.nonzero(out[o['side']] == [i_ for i_, q in enumerate(out['surf']) if q is o][0])
        mk = np.zeros(sil.shape, bool)
        for i_ in range(n):
            comp = cl == i_
            if comp.sum() * res * res < min_area / 3:
                continue
            ys_, xs_ = np.nonzero(comp)                      # beside the face it mates: within three thicknesses in plan
            reach = 3.0 * abs(c - o['c']) / g / res + 3
            if len(own[0]) and abs(ys_.mean() - own[0].mean()) < reach + np.ptp(own[0]) / 2 and abs(xs_.mean() - own[1].mean()) < reach + np.ptp(own[1]) / 2:
                mk |= comp
        if not mk.any():
            continue
        out[side][mk] = len(out['surf'])
        out['surf'].append(sd)
        out['Z'].append(Z)
        log(f"{side} patch {len(out['surf']) - 1}: steep plane along the one on the other side, {mk.sum() * res * res:.0f} mm2 in plan, {abs(c - o['c']) / g:.2f} mm from it, cells {np.abs(Z - f0)[mk].mean() / g:.2f} mm off on average")
    if PLATE:
        # a sloping plate of one thickness: the other side's cells under a sloping flat face, when they run along it at
        # one distance, are the same plane moved over (they come out as free form where ribs and rounds touch them)
        for i, sd in enumerate(out['surf']):
            if sd['kind'] != 'free':
                continue
            k = out[sd['side']] == i
            if k.sum() < 20:
                continue
            for j, o in enumerate(out['surf']):
                if o['kind'] != 'plane' or o['side'] == sd['side']:
                    continue
                d = (m[sd['side']] - out['Z'][j])[k]
                md = float(np.median(d))
                if 0.8 < abs(md) < 8.0 and (np.abs(d - md) < 0.3).mean() > 0.8:
                    out['surf'][i] = {'kind': 'plane', 'a': o['a'], 'b': o['b'], 'c': o['c'] + md, 'side': sd['side']}
                    out['Z'][i] = _surf_z(out['surf'][i], X, Y)
                    log(f"{sd['side']} patch {i}: runs along the sloping flat face {j} of the other side, {abs(md) / math.sqrt(1 + o['a'] ** 2 + o['b'] ** 2):.2f} mm from it: the same plane moved over")
                    break
        # flat faces that are one plane (a face that ribs cut into pieces): one surface
        keep = list(range(len(out['surf'])))
        for i, sd in enumerate(out['surf']):
            if sd['kind'] != 'plane' or keep[i] != i:
                continue
            ki = out[sd['side']] == i
            if not ki.any():
                continue
            for j in range(i + 1, len(out['surf'])):
                o = out['surf'][j]
                kj = out[o['side']] == j
                if o['kind'] != 'plane' or o['side'] != sd['side'] or keep[j] != j or not kj.any():
                    continue
                if abs(o['a'] - sd['a']) < 0.02 and abs(o['b'] - sd['b']) < 0.02 and abs(float(np.median((out['Z'][i] - out['Z'][j])[kj]))) < 0.25:
                    keep[j] = i
        if any(keep[j] != j for j in range(len(keep))):
            for j, i in enumerate(keep):
                if i != j:
                    side = out['surf'][j]['side']
                    out[side][out[side] == j] = i
            for i in sorted(set(keep)):
                sd = out['surf'][i]
                if sd['kind'] == 'plane' and any(keep[j] == i and j != i for j in range(len(keep))):
                    k = out[sd['side']] == i
                    co = np.linalg.lstsq(np.c_[X[k], Y[k], np.ones(int(k.sum()))], m[sd['side']][k], rcond=None)[0]
                    if abs(co[0] - sd['a']) < 0.03 and abs(co[1] - sd['b']) < 0.03:
                        sd['a'], sd['b'], sd['c'] = float(co[0]), float(co[1]), float(co[2])
                        out['Z'][i] = _surf_z(sd, X, Y)
                    log(f"{sd['side']} patch {i}: one plane with {[j for j in range(len(keep)) if keep[j] == i and j != i]}, {k.sum() * res * res:.0f} mm2")
            order = sorted(set(keep))                        # the list without the ones that went into another
            new_id = {old: n_ for n_, old in enumerate(order)}
            for side in ('top', 'bot'):
                lab = out[side]
                out[side] = np.where(lab >= 0, np.vectorize(lambda v: new_id.get(int(v), -1))(np.maximum(lab, 0)), -1)
            out['surf'], out['Z'] = [out['surf'][i] for i in order], [out['Z'][i] for i in order]
    return out


def _spread(z, core, k):
    """The heights of the core cells carried outwards over the whole map and smoothed over (2k+1) cells."""
    def box(a, k_):
        c = np.cumsum(np.cumsum(np.pad(a, ((k_ + 1, k_), (k_ + 1, k_))), 0), 1)
        n = 2 * k_ + 1
        return c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]
    v, w = np.where(core, z, 0.0), core.astype(float)
    for _ in range(400):
        s_, n_ = box(v, 2), box(w, 2)
        new = (w == 0) & (n_ > 0)
        if not new.any():
            break
        v, w = np.where(new, s_ / np.maximum(n_, 1e-9), v), np.where(new, 1.0, w)
    return box(v, k) / (2 * k + 1) ** 2


def _roofs(m, top, bot, pt, log):
    """Gently sloping flat faces that together are the top (or the bottom) of one block: their cells become one flat level
    just beyond them, and the block is cut by the planes once the part is built (add_roofs). Returns the maps and the
    patch numbers without those cells, and the roofs."""
    S = _S()
    res, sil, lo = m['res'], m['sil'], m['lo']
    Hh, Ww = sil.shape
    X, Y = np.meshgrid(lo[0] + (np.arange(Ww) + 0.5) * res, lo[1] + (np.arange(Hh) + 0.5) * res)
    top, bot = top.copy(), bot.copy()
    pt = dict(pt, top=pt['top'].copy(), bot=pt['bot'].copy())
    roofs = []
    for si, side in enumerate(('top', 'bot')):
        f, up = (top if side == 'top' else bot), (1.0 if side == 'top' else -1.0)
        ids = [i for i, sd in enumerate(pt['surf']) if sd['kind'] == 'plane' and 'c' in sd and sd['side'] == side
               and math.hypot(sd['a'], sd['b']) <= 0.15 and (pt[side] == i).sum() * res * res >= 100.0]
        msk = {i: pt[side] == i for i in ids}
        par = {i: i for i in ids}

        def find(i):
            while par[i] != i:
                i = par[i]
            return i
        for i in ids:
            d = S.dilate(msk[i], max(3, int(round(1.5 / res))))
            for j in ids:
                if j < i and (d & msk[j]).any():
                    par[find(i)] = find(j)
        for r in sorted(set(find(i) for i in ids)):
            g = [i for i in ids if find(i) == r]
            if not any(pt['surf'][i].get('gentle') for i in g):
                continue
            cells = np.zeros(sil.shape, bool)
            for i in g:
                cells |= msk[i]
            Zs = np.stack([pt['surf'][i]['a'] * X + pt['surf'][i]['b'] * Y + pt['surf'][i]['c'] for i in g])
            cv, cc = (Zs.min(0), Zs.max(0)) if side == 'top' else (Zs.max(0), Zs.min(0))
            e_cv, e_cc = float(np.abs(f[cells] - cv[cells]).mean()), float(np.abs(f[cells] - cc[cells]).mean())
            convex = e_cv <= e_cc
            surf = cv if convex else cc
            if min(e_cv, e_cc) > 0.1:
                continue
            with np.errstate(invalid='ignore'):              # the rounded ridge between them belongs to the same face
                cells |= S.dilate(cells, max(3, int(round(2.0 / res)))) & sil & (np.abs(f - surf) < 0.5) & (pt[side] < 0)
            pts = []
            for i in g:                                      # a point well inside each plane's face
                k = msk[i]
                for _ in range(400):
                    k2 = S.erode(k, 2)
                    if not k2.any():
                        break
                    k = k2
                ys, xs = np.nonzero(k)
                pts.append([float(X[0, xs[len(xs) // 2]]), float(Y[ys[len(ys) // 2], 0])])
            f[cells] = float((up * surf[cells]).max()) * up + up * 0.5
            pt[side][cells] = -1
            roofs.append({'side': si, 'planes': [[float(pt['surf'][i][q]) for q in 'abc'] for i in g], 'pts': pts, 'convex': bool(convex)})
            log(f"{side}: {len(g)} gently sloping flat faces are the {'top' if side == 'top' else 'bottom'} of one block ({cells.sum() * res * res:.0f} mm2, a {'ridge' if convex else 'valley'}, cells {min(e_cv, e_cc):.2f} mm off)")
    return top, bot, pt, roofs


def _marks(lab, zs, nl, up, sil, res, log, areas):
    """Pressed-in lettering and marks on one side of the maps (lab: a level number per cell, zs their heights, nl how
    many are real levels, up +1 for the maps seen from above). A patch of cells under 3 mm wide that lies at most
    0.85 mm deeper than the face around it and does not reach the part's outline is one, when its own outline is no plain
    strip (under 0.8 of its box, or with an eye), or when it is a plain strip beside at least two shapes that are none (the I in a
    word): its cells join that face. Straight shallow grooves stay, however many (cable-tie slots), and so does a ring
    around a hole or a boss (a washer's seat: what it encloses is not the face itself). areas: the mm2 left out are appended."""
    S = _S()
    img = np.where(sil & (lab >= 0), lab, -1)
    cc, n = components(img)
    if n < 2:
        return lab
    sizes = np.bincount(cc[cc >= 0], minlength=n)
    wr = max(2, int(math.ceil(1.5 / res)))
    wide = np.zeros(img.shape, bool)
    for v in np.unique(img[img >= 0]):
        wide |= S.erode(img == v, wr, S.RING)
    edge = S.dilate(~sil, 1, S.RING) & sil
    thin = (np.bincount(cc[wide & (cc >= 0)], minlength=n) == 0) & (np.bincount(cc[edge & (cc >= 0)], minlength=n) < 3)   # (a groove that runs out to the part's edge is the design's own)
    if not thin.any():
        return lab
    val = np.zeros(n, int)
    val[cc[cc >= 0]] = img[cc >= 0]
    pa = np.r_[np.c_[cc[:, :-1].ravel(), cc[:, 1:].ravel()], np.c_[cc[:-1, :].ravel(), cc[1:, :].ravel()]]
    pa = pa[(pa[:, 0] >= 0) & (pa[:, 1] >= 0) & (pa[:, 0] != pa[:, 1])]
    pa = np.r_[pa, pa[:, ::-1]]
    pa = pa[thin[pa[:, 0]]]
    host = {}
    for c_ in np.unique(pa[:, 0]):
        q_ = pa[pa[:, 0] == c_, 1]                           # the face around it: one level (the eye of an O is the same face)
        nb2, cn = np.unique(val[q_], return_counts=True)     # (its own eyes are thin patches of the face's level: they count as the face)
        if cn.max() < 0.6 * len(q_):
            continue
        h_ = int(nb2[np.argmax(cn)])
        if not (~thin[q_] & (val[q_] == h_)).any():
            continue
        if val[c_] >= nl or h_ >= nl:
            continue
        deep = up * (zs[h_] - zs[val[c_]])
        if 0.1 < deep <= 0.85:
            host.setdefault(h_, []).append((int(c_), float(deep)))
    lab = lab.copy()
    for h_, cs in host.items():
        plain, keep = [], []                                 # (straight grooves, however many, are the design's own: cable-tie slots)
        for c_, d_ in cs:
            ys, xs = np.nonzero(cc == c_)
            y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
            k = np.pad(cc[y0:y1, x0:x1] == c_, 1)
            out = ~k                                         # what the shape encloses: not reached from its box's rim
            out[1:-1, 1:-1] = False
            for _ in range(k.size):
                o2 = out.copy()
                o2[1:] |= out[:-1]; o2[:-1] |= out[1:]; o2[:, 1:] |= out[:, :-1]; o2[:, :-1] |= out[:, 1:]
                o2 &= ~k
                if (o2 == out).all():
                    break
                out = o2
            eye = (~k & ~out)[1:-1, 1:-1]
            if (eye & (img[y0:y1, x0:x1] != h_)).sum() > max(2, 0.5 * eye.sum()):   # a ring around a hole or a boss is a seat, no letter (an O's eye is the face itself)
                continue
            keep.append((c_, d_))
            plain.append(bool(sizes[c_] >= 0.8 * (y1 - y0) * (x1 - x0)) and not eye.any())   # (a blocky R fills 0.64 of its box)
        cs = keep
        if not (len(cs) - sum(plain) >= 2 and 2 * sum(plain) <= len(cs)):   # a plain strip goes only as the smaller part of a line of letters
            cs = [q_ for q_, pl_ in zip(cs, plain) if not pl_]
        area = float(sum(sizes[c_] for c_, d_ in cs) * res * res)
        if cs and area >= 4.0:
            for c_, d_ in cs:
                lab[cc == c_] = h_
            areas.append(area)
            log(f'pressed-in lettering or marks left out: {len(cs)} thin shapes, {area:.0f} mm2, {max(d_ for c_, d_ in cs):.2f} mm deep')
    return lab


def regions(m, holes, log, free=False):
    """The maps as regions of one top and one bottom level: {'reg' (a number per cell), 'top', 'bot' (level heights),
    'regions' [(top index, bottom index)], 'fit' (share of the maps on a level), 'warp'} or None."""
    S = _S()
    res, top, bot, sil = m['res'], m['top'], m['bot'], m['sil']
    min_area = max(4.0, 0.002 * float(sil.sum() * res * res))
    pt = m.get('patch') or {'top': np.full(sil.shape, -1), 'bot': np.full(sil.shape, -1), 'surf': [], 'Z': []}
    roofs = []
    if GENTLE and pt['surf']:
        top, bot, pt, roofs = _roofs(m, top, bot, pt, log)
    tl, bl = find_levels(top, sil & (pt['top'] < 0), res, min_area), find_levels(bot, sil & (pt['bot'] < 0), res, min_area)
    if not tl or not bl:
        return None
    tz, bz = np.array([z for z, _ in tl]), np.array([z for z, _ in bl])
    near = lambda f, zs: np.where(sil, np.argmin(np.abs(f[..., None] - zs[None, None]), axis=2), -1)
    tlab, blab = near(top, tz), near(bot, bz)
    inner = S.erode(sil, 2, S.RING)
    on = lambda f, zs, lab, pl: ((np.abs(f - zs[np.maximum(lab, 0)]) < 2 * TOL) & inner & (pl < 0)).sum()
    fit = float(on(top, tz, tlab, pt['top']) + on(bot, bz, blab, pt['bot'])) / max(1, int((inner & (pt['top'] < 0)).sum() + (inner & (pt['bot'] < 0)).sum()))
    # whether the part is one of flat levels at all is judged on the whole maps, patches counted as off their level
    on0 = lambda f, zs, lab: ((np.abs(f - zs[np.maximum(lab, 0)]) < 2 * TOL) & inner).sum()
    fit0 = float(on0(top, tz, tlab) + on0(bot, bz, blab)) / max(1, 2 * int(inner.sum()))
    if GENTLE and pt['surf']:                                # (a flat face that slopes is as plain as a level one)
        pl_ = [i for i, sd_ in enumerate(pt['surf']) if sd_['kind'] == 'plane' and 'c' in sd_]
        with np.errstate(invalid='ignore'):
            off_t, off_b = (np.abs(top - tz[np.maximum(tlab, 0)]) >= 2 * TOL), (np.abs(bot - bz[np.maximum(blab, 0)]) >= 2 * TOL)
            more = sum(int(((pt[sd_] == i) & inner & off & (np.abs(pt['Z'][i] - f) < 2 * TOL)).sum())
                       for i in pl_ for sd_, f, off in (('top', top, off_t), ('bot', bot, off_b)) if pt['surf'][i]['side'] == sd_)
        fit0 += float(more) / max(1, 2 * int(inner.sum()))
    if SMOOTHFACE and pt['surf']:                            # one big smooth curved face (a bulge, a scoop) is one face a designer drew: plain too
        Hh_, Ww_ = sil.shape
        X_, Y_ = np.meshgrid(np.arange(Ww_) * res, np.arange(Hh_) * res)
        more = 0
        for i, sd_ in enumerate(pt['surf']):
            k_ = (pt[sd_['side']] == i) & inner
            if sd_['kind'] != 'free' or k_.sum() * res * res < 400.0:
                continue
            x_, y_, z_ = X_[k_], Y_[k_], (top if sd_['side'] == 'top' else bot)[k_]
            x_, y_ = (x_ - x_.mean()) / max(x_.std(), 1e-6), (y_ - y_.mean()) / max(y_.std(), 1e-6)
            A_ = np.stack([x_ ** a_ * y_ ** b_ for a_ in range(6) for b_ in range(6 - a_)], 1)
            e_ = z_ - A_ @ np.linalg.lstsq(A_, z_, rcond=None)[0]
            rms_ = float(e_.std())
            log(f"   patch {i} (free, {k_.sum() * res * res:.0f} mm2): {'one smooth face' if rms_ <= 0.25 else 'no single smooth face'} (a surface of degree 5 fits it within {rms_:.2f} mm)")
            if rms_ <= 0.25:
                more += int(k_.sum())
        fit0 += float(more) / max(1, 2 * int(inner.sum()))
    if m.get('rimmed'):
        fit0 = max(fit0, float(m['rimmed']))
    if not free and fit0 < ON_LEVEL and 'rimround' not in os.environ.get('OAK_OFF', ''):
        # (2.129) a small part with big rounds along its edges: seen along the direction it was pushed through, the
        # rounds are a band along the outline and take a large share of the maps, yet all that lies further in is on a
        # level. Judged on what lies further in from the outline than the band is wide.
        for d_ in (1.0, 1.5, 2.0, 2.5, 3.0):
            c_ = S.erode(sil, int(round(d_ / res)), S.RING)
            if c_.sum() < 0.15 * sil.sum():
                break
            f_ = float((((np.abs(top - tz[np.maximum(tlab, 0)]) < 2 * TOL) & c_).sum() + ((np.abs(bot - bz[np.maximum(blab, 0)]) < 2 * TOL) & c_).sum())) / max(1, 2 * int(c_.sum()))
            if f_ >= 0.97:
                log(f'{100 * fit0:.0f} % of the maps on a level, but {100 * f_:.0f} % of what lies more than {d_} mm in from the outline: the rest is a rounded rim')
                if m.get('patch') and m['patch'].get('surf'):  # the rim is no curved face to build: the levels without it
                    rg_ = regions(dict(m, patch=None, rimmed=f_), holes, log, free)
                    if rg_ is not None:
                        rg_['rimmed'] = True
                    return rg_
                fit0 = f_
                break
    if (not free and fit0 < ON_LEVEL) or max(len(tz), len(bz)) > (60 if free else MAX_LEVELS):
        return {'fit': min(fit, fit0), 'top': tz, 'bot': bz, 'reg': None}
    # levels that run into each other without a step are one face that the part's warp has bent: one level, drawn flat
    warp = 0.0
    for name in ('top', 'bot'):
        f0, lab, zs = (top, tlab, tz) if name == 'top' else (bot, blab, bz)
        n = len(zs)
        lab = np.where(pt[name] >= 0, -1, lab)               # a surface patch between two levels does not make them one
        if n < 2:
            continue
        f = S.smooth141(S.smooth141(S.median3(f0)))          # the scan's own roughness must not look like steps
        gy, gx = np.gradient(f)
        calm = np.hypot(gx, gy) / res < 0.2                  # not on a wall or a ramp
        gap = np.abs(zs[:, None] - zs[None, :])
        smooth, total = np.zeros((n, n)), np.zeros((n, n))
        Hh, Ww = lab.shape
        for dy, dx in ((0, 1), (1, 0)):
            a_, b_ = lab[:Hh - dy, :Ww - dx], lab[dy:, dx:]
            k = (a_ >= 0) & (b_ >= 0) & (a_ != b_) & calm[:Hh - dy, :Ww - dx] & calm[dy:, dx:]
            np.add.at(total, (a_[k], b_[k]), 1)
            np.add.at(smooth, (a_[k], b_[k]), np.abs(f[:Hh - dy, :Ww - dx][k] - f[dy:, dx:][k]) < 0.35 * gap[a_[k], b_[k]])
        total, smooth = total + total.T, smooth + smooth.T
        parent = list(range(n))

        def find(i):
            while parent[i] != i:
                i = parent[i]
            return i
        for i in range(n):
            for j in range(i):
                if abs(zs[i] - zs[j]) < 2.0 and total[i, j] * res >= 6.0 and smooth[i, j] > 0.75 * total[i, j]:
                    parent[find(i)] = find(j)
        roots = sorted(set(find(i) for i in range(n)), key=lambda r: zs[r])
        if len(roots) < n:
            new, nz = np.full(lab.shape, -1), []
            for k_, r in enumerate(roots):
                msk = np.isin(lab, [i for i in range(n) if find(i) == r])
                v = f0[msk & calm]
                nz.append(float(np.median(v)) if len(v) else float(zs[r]))
                if len(v) > 50:
                    warp = max(warp, float(np.percentile(v, 98) - np.percentile(v, 2)))
                new[msk] = k_
            log(f'{name}: {n} levels are {len(roots)} faces (bent by up to {warp:.2f} mm in the scan, drawn flat)')
            if name == 'top':
                tlab, tz = new, np.array(nz)
            else:
                blab, bz = new, np.array(nz)
    nt, nb_ = len(tz), len(bz)                               # surface patches: numbered after the levels
    tsurf, bsurf = [None] * nt, [None] * nb_
    tZ, bZ = [], []
    hosted = []
    mg = max(2, int(round(1.0 / res)))
    gy_, gx_ = np.gradient(S.smooth141(S.median3(top)), res)
    calm_top = np.hypot(gx_, gy_) < 0.15
    for p, sd in enumerate(pt['surf']):
        k = pt['top' if sd['side'] == 'top' else 'bot'] == p
        if not k.any():
            continue
        if sd['side'] == 'top':                              # a boss on a level or a pit in it: the level runs on under it,
            k &= sil                                         # and the surface is added to (or cut from) the part afterwards
            ring = S.dilate(k, max(4, int(math.ceil(3.0 / res))), S.RING) & ~k
            on = ring & sil & (pt['top'] < 0) & (tlab >= 0) & calm_top
            ids, cnt = np.unique(tlab[on], return_counts=True)
            big = ids[cnt >= 0.1 * max(1, on.sum())]
            if len(big) == 3 and sd['kind'] == 'free' and 'tallround' not in os.environ.get('OAK_OFF', ''):
                # (2.116) a level well under the band's own lowest cells is not one it runs between: the floor of a
                # counterbore beside the rounded foot of a boss
                low_ = float(np.percentile(top[k], 2))
                keep_ = big[tz[big] > low_ - 1.0]
                if len(keep_) == 2:
                    on = on & np.isin(tlab, keep_)
                    ids, cnt = np.unique(tlab[on], return_counts=True)
                    big = keep_
            if sd['kind'] == 'plane' and len(ids) >= 2 and 'rampends' not in os.environ.get('OAK_OFF', ''):
                # a ramp runs between the level at its own foot and the level at its own top, however few cells of them lie
                # round it (a boss with a sloping end: far more of the plate beside it than of the boss's top)
                p2r, p98r = np.percentile(top[k], [2, 98])
                ok_ = ids[cnt >= 20]
                if len(ok_) >= 2 and p98r - p2r > 1.5:
                    il = ok_[np.argmin(np.abs(tz[ok_] - p2r))]
                    ih = ok_[np.argmin(np.abs(tz[ok_] - p98r))]
                    if il != ih and abs(tz[il] - p2r) < 0.8 and abs(tz[ih] - p98r) < 0.8 and set(big.tolist()) != {int(il), int(ih)}:
                        on = on & np.isin(tlab, [il, ih])
                        ids, cnt = np.unique(tlab[on], return_counts=True)
                        big = np.array([il, ih])
                        log(f'patch {p}: a ramp from the level {tz[il]:.2f} to the level {tz[ih]:.2f}')
            if 'dimple' not in os.environ.get('OAK_OFF', '') and len(ids) >= 2:
                # a pit in the top of a boss: the boss's top is only a narrow rim round the pit, far fewer cells than the
                # face the boss stands on. The pit belongs to the level its own rim is.
                j_ = int(np.argmax(tz[ids]))
                i_top = int(ids[j_])
                if (i_top not in big or len(big) > 1) and cnt[j_] >= 20 and top[k].max() < tz[i_top] + 0.3 and np.percentile(top[k], 98) > tz[i_top] - 0.6:
                    near_ = S.dilate(k, max(2, int(round(0.9 / res))), S.RING) & ~k & sil
                    if os.environ.get('OAK_LOGF'):
                        log(f'   patch {p}: {float((tlab[near_] == i_top).mean()) if near_.any() else 0:.2f} of the cells right beside it are the level {tz[i_top]:.2f}')
                    if near_.any() and float((tlab[near_] == i_top).mean()) >= 0.75:
                        ring = near_
                        on = near_ & (tlab == i_top)
                        ids, cnt = np.array([i_top]), np.array([int(on.sum())])
                        big = ids
                        log(f'patch {p}: a pit in the top of a boss, its rim is the level {tz[i_top]:.2f}')
            air = int((ring & ~sil).sum())
            log(f'patch {p}: ring {int(ring.sum())}, air {air}, flat {int(on.sum())}, levels {[(round(float(tz[i]), 2), int(c)) for i, c in zip(ids, cnt)]}')
            if (air <= 0.03 * ring.sum() or (len(big) == 1 and top[k].max() < tz[big[0]] + 0.3)) and on.sum() >= 0.15 * ring.sum() and cnt[np.isin(ids, big)].sum() >= 0.9 * on.sum() and 1 <= len(big) <= 2:
                lo_i = int(big[np.argmin(tz[big])])
                hi_i = int(big[np.argmax(tz[big])]) if len(big) == 2 else None
                p2_, p98_ = np.percentile(top[k], [2, 98])
                cap = None
                if sd['kind'] == 'cone' and sd['k'] < 0:     # a cone cut off flat: the flat cells its ring of cells encloses
                    Hh_, Ww_ = sil.shape
                    Xc, Yc = np.meshgrid(m['lo'][0] + (np.arange(Ww_) + 0.5) * res, m['lo'][1] + (np.arange(Hh_) + 0.5) * res)
                    dd = np.hypot(Xc - sd['c'][0], Yc - sd['c'][1])
                    ins = (dd < np.percentile(dd[k], 25)) & ~k & sil & (top > p98_ - 0.8)
                    ins = S.dilate(S.erode(ins, 1), 1) & ins
                    if ins.sum() * res * res >= 4.0:
                        v_ = top[ins]
                        zc = float(np.median(v_))
                        if np.percentile(np.abs(v_ - zc), 80) < 0.25 and zc > p98_ - 0.8:
                            cap = zc
                            k = k | ins
                            hi_i = None
                            log(f'patch {p}: a cone cut off flat at {zc:.2f}')
                if os.environ.get('OAK_LOGF'):
                    log(f'   patch {p}: heights {p2_:.2f} to {p98_:.2f}, cells left 4 mm inside {int(S.erode(k, max(2, int(round(4.0 / res)))).sum())}')
                foot_ = False
                if BLEND and hi_i is not None and sd['kind'] == 'free' and 'tallround' not in os.environ.get('OAK_OFF', '') and p2_ > tz[lo_i] - 0.4 \
                        and p98_ < tz[lo_i] + 0.5 * (tz[hi_i] - tz[lo_i]):
                    # the rounded foot of a tall wall (2.116): a band that starts on the lower level, ends well under the
                    # upper one and lies wholly within about twice its own height of the upper face's edge
                    reach_ = max(4.0, 2.2 * float(p98_ - p2_))
                    foot_ = bool((k & ~S.dilate(tlab == hi_i, int(math.ceil(reach_ / res)), S.RING)).sum() < 0.02 * k.sum())
                if BLEND and hi_i is not None and sd['kind'] == 'free' and (foot_ or S.erode(k, max(2, int(round(4.0 / res)))).sum() < 0.02 * k.sum()) \
                        and p2_ > tz[lo_i] - 0.4 and p98_ < tz[hi_i] + 0.4:
                    tlab = np.where(k, np.where(np.abs(top - tz[lo_i]) < np.abs(top - tz[hi_i]), lo_i, hi_i), tlab)
                    log(f'patch {p}: a band between the levels {tz[lo_i]:.2f} and {tz[hi_i]:.2f} = a rounded step, drawn sharp')
                    continue
                G = k if hi_i is None else (S.dilate(k, mg, S.RING) & sil & ((tlab == lo_i) | (tlab == hi_i) | k))
                if hi_i is None and sd['kind'] in ('sphere', 'multi', 'gcone'):   # the whole body is drawn: all it stands on is the level
                    Zp = pt['Z'][p]
                    with np.errstate(invalid='ignore'):
                        foot = np.isfinite(Zp) & ((Zp > tz[lo_i]) if np.median(top[k]) > tz[lo_i] else (Zp < tz[lo_i])) & sil
                    foot = S.dilate(foot, mg, S.RING) & sil & (pt['top'] < 0) | k
                    cl_, _ = components(np.where(foot, 0, -1))
                    ids_ = np.unique(cl_[k])
                    G = np.isin(cl_, ids_[ids_ >= 0])
                ramp_ = hi_i is not None and sd['kind'] == 'plane' and 'rampends' not in os.environ.get('OAK_OFF', '')
                if ramp_:
                    # a ramp with walls at its sides: its body runs on only past its foot and its top, where the plane has
                    # left the space between the two levels; beside it the plane would stand over the lower face
                    Zp = pt['Z'][p]
                    with np.errstate(invalid='ignore'):
                        past = np.isfinite(Zp) & ((Zp <= tz[lo_i] + 0.05) | ((Zp >= tz[hi_i] - 0.05) & (tlab == hi_i)))
                    # (cells of the lower face along the line where the plane meets it lie on the plane too: not the ramp's)
                    kc = S.dilate(S.erode(k, 2), 2) & k
                    cl_, n_ = components(np.where(kc, 0, -1))
                    if n_ > 1:
                        kc = cl_ == int(np.argmax(np.bincount(cl_[kc])))
                    if kc.any():
                        tlab = np.where(k & ~kc, lo_i, tlab)
                        k = kc
                    G = k | (S.dilate(k, mg, S.RING) & G & past)
                    # the ramp's cells are the upper level's: its outline is drawn with the boss's own walls, and the block
                    # under that face is cut by the plane once the part is built (add_roofs), down to the lower level
                    ky_, kx_ = np.nonzero(S.erode(k, 2) if S.erode(k, 2).any() else k)
                    j_ = int(np.argmin((ky_ - ky_.mean()) ** 2 + (kx_ - kx_.mean()) ** 2))
                    tlab = np.where(G, hi_i, tlab)
                    roofs.append({'side': 0, 'planes': [[float(sd[q]) for q in 'abc']], 'convex': True, 'lo': int(lo_i),
                                  'pts': [[float(m['lo'][0] + (kx_[j_] + 0.5) * res), float(m['lo'][1] + (ky_[j_] + 0.5) * res)]]})
                    log(f'patch {p} (plane): a ramp, drawn with the face at its top and cut by its plane afterwards')
                    continue
                tlab = np.where(G, lo_i, tlab)
                G2 = S.dilate(G, mg, S.RING)
                if ramp_:
                    G2 = G | (G2 & past)
                if top[k].max() > tz[lo_i] + 0.3:            # (material is added: never outside the part's outline)
                    G2 &= sil
                loops = []
                for outer, inner in ([] if sd['kind'] in ('sphere', 'multi', 'gcone') and hi_i is None else S.polys_of(G2, m['lo'], res, min_area=2.0)):
                    simp = lambda l: [[float(a_), float(b_)] for a_, b_ in np.asarray(l)[S.simplify_closed(np.asarray(l), 0.3)]]
                    loops.append([simp(outer)] + [simp(h_) for h_ in inner])
                if hi_i is None and sd['kind'] == 'free':    # a round boss or pit with a shaped end: its outline is a circle
                    own = S.polys_of(k, m['lo'], res, min_area=2.0)
                    own = sorted(own, key=lambda o_: -len(o_[0]))
                    if own:
                        cc_, rr_, rms_, far_ = S.fit_circle(np.asarray(own[0][0], float))
                        if os.environ.get('OAK_LOGF'):
                            log(f'   patch {p}: {len(own)} outlines, circle r {rr_:.2f}, cells within {far_:.2f}, area {k.sum() * res * res:.0f} of {math.pi * rr_ ** 2:.0f}')
                    if own and k.sum() * res * res > 0.93 * math.pi * rr_ ** 2:
                        if far_ < max(0.6, 1.5 * res) and rr_ > 2.0:
                            loops = [{'circle': [float(cc_[0]), float(cc_[1]), float(rr_)]}]
                            log(f'patch {p}: its outline is a circle of {2 * rr_:.2f} mm (cells within {far_:.2f})')
                hosted.append({'surf': sd, 'lo': lo_i, 'hi': hi_i, 'zmin': float(p2_), 'zmax': float(p98_), 'loops': loops, 'cap': cap})
                log(f"patch {p} ({sd['kind']}) stands on level {tz[lo_i]:.2f}" + (f' and ends at level {tz[hi_i]:.2f}' if hi_i is not None else ''))
                continue
            tlab = np.where(k & sil, len(tsurf), tlab)
            tsurf.append(sd); tZ.append(pt['Z'][p]); tz = np.r_[tz, float(top[k].max()) + 1.0]
        else:
            blab = np.where(k & sil, len(bsurf), blab)
            bsurf.append(sd); bZ.append(pt['Z'][p]); bz = np.r_[bz, float(bot[k].min()) - 1.0]

    def hz(ids, zs, n, Zs):
        z = zs[np.minimum(ids, len(zs) - 1)]
        for p, Zp in enumerate(Zs):
            z = np.where(ids == n + p, np.where(np.isfinite(Zp), Zp, 1e6), z)
        return z
    left_marks = []
    if 'marks' not in os.environ.get('OAK_OFF', ''):         # 2.156: pressed-in lettering is no part of the design's shape
        tlab = _marks(tlab, tz, nt, 1.0, sil, res, log, left_marks)
        blab = _marks(blab, bz, nb_, -1.0, sil, res, log, left_marks)
    comb = np.where(sil, tlab * 1000 + blab, -1)
    # free (one side of a part seen from several): a cell never joins a region that would cut into the part
    out = (lambda d: np.where(d > -2 * TOL, np.abs(d), 1e3 + np.abs(d))) if free else np.abs
    by_height = lambda c: lambda nb: out(hz(c[nb] // 1000, tz, nt, tZ) - top) + out(bot - hz(c[nb] % 1000, bz, nb_, bZ))
    ident = np.arange(max(1000 * len(tz) + len(bz), 1))      # comb values are their own key
    if holes:                                                # where a hole from the side opens into a map, the map shows its pit: not a level
        H, W = sil.shape
        X, Y = np.meshgrid(m['lo'][0] + (np.arange(W) + 0.5) * res, m['lo'][1] + (np.arange(H) + 0.5) * res)
        pit = np.zeros(sil.shape, bool)
        each = []
        for h_ in holes:
            ph = np.zeros(sil.shape, bool)
            for f in (top, bot):
                ph |= S.in_holes([h_], np.c_[X.ravel(), Y.ravel(), f.ravel()], grow=0.45).reshape(sil.shape)
            ph = S.dilate(ph & sil, 1, S.RING) & sil
            each.append(ph)
            pit |= ph
        if pit.any() and pit.sum() < 0.5 * sil.sum():
            comb = np.where(pit, -2, comb)
            if 'pitside' not in os.environ.get('OAK_OFF', ''):
                # 2.109.1: a groove (a hole from the side open to the map) takes the faces on its two sides, never the
                # face its end runs into: filled from the end, the pocket around it got a V notch at each end.
                for h_, ph in zip(holes, each):
                    ax, ay = abs(float(h_['a'][0])), abs(float(h_['a'][1]))
                    if max(ax, ay) > 3 * min(ax, ay) and max(ax, ay) > 0.5:
                        mine = np.where(ph | (comb != -2), comb, -3)
                        got = _fill(mine, by_height(ident), dirs=[(1, 0), (-1, 0)] if ax > ay else [(0, 1), (0, -1)])
                        comb = np.where(ph & (got >= 0), got, comb)
            comb = _fill(comb, by_height(ident))
    min_cells = max(12, int(min_area / 2 / res ** 2))
    for _ in range(6):                                       # specks and one-cell-wide strips (a wall's ramp) join their neighbours
        cc, n = components(comb)
        if n == 0:
            return None
        sizes = np.bincount(cc[cc >= 0], minlength=n)
        solid = np.zeros(comb.shape, bool)
        for v in np.unique(comb[comb >= 0]):
            solid |= S.erode(comb == v, 1, S.RING)
        core = np.bincount(cc[solid & (cc >= 0)], minlength=n)
        bad = (sizes < min_cells) | (core < 0.15 * sizes)
        if RIM and not free:                                 # a strip under 3 mm wide along the part's outline: the rim of a rounded edge
            wr = max(2, int(math.ceil(1.25 / res)))
            wide = np.zeros(comb.shape, bool)
            for v in np.unique(comb[comb >= 0]):
                wide |= S.erode(comb == v, wr, S.RING)
            edge = S.dilate(~sil, 1, S.RING) & sil
            rim = (np.bincount(cc[wide & (cc >= 0)], minlength=n) == 0) & (np.bincount(cc[edge & (cc >= 0)], minlength=n) >= 0.2 * sizes)
            if rim.any() and 'deepstrip' not in os.environ.get('OAK_OFF', ''):
                # 2.172: a rounded edge's rim lies no further below its face than it is wide. A strip 3 mm or more below
                # (above) the face beside it is a face of its own: the floor of a counterbore around a hole (the motor plate)
                # when it is wide enough to have cells of its own inside (a hair-thin strip is a wall's ramp)
                for i_ in np.flatnonzero(rim & ~bad):
                    c_ = cc == i_
                    nb_ = S.dilate(c_, 2, S.RING) & ~c_ & sil & (comb >= 0)
                    flat_ = all(float(np.nanmedian(np.abs(f_[c_] - np.nanmedian(f_[c_])))) < 0.1 for f_ in (top, bot))   # (a floor is level)
                    if nb_.sum() >= 4 and flat_ and S.erode(c_, 1, S.RING).sum() >= 0.3 * c_.sum() and all(max(abs(float(np.nanmedian(f_[c_]) - np.nanmedian(f_[nb_ & (comb == v_)]))) for f_ in (top, bot)) >= 3.0
                                              for v_ in np.unique(comb[nb_])):
                        rim[i_] = False              # (every face beside it lies that far off)
                        if _ == 0:
                            log(f'   a thin strip of {c_.sum() * res * res:.0f} mm2 along the outline, 3 mm or more from every face beside it: a face of its own')
            if rim.any() and not (bad | rim).all():
                if _ == 0:
                    log(f'{int((rim & ~bad).sum())} thin strips along the outline (rims of a rounded edge) join the face beside them')
                bad |= rim
        if RIM and CREST and not free and nt < len(tsurf):   # the same beside a big curved face: the strip is its rounded shoulder
            wr = max(2, int(math.ceil(1.25 / res)))
            wide = np.zeros(comb.shape, bool)
            for v in np.unique(comb[comb >= 0]):
                wide |= S.erode(comb == v, wr, S.RING)
            by = S.dilate((comb >= 0) & (comb // 1000 >= nt), 2, S.RING)
            sh = (np.bincount(cc[wide & (cc >= 0)], minlength=n) == 0) & (np.bincount(cc[by & (cc >= 0) & (comb // 1000 < nt)], minlength=n) >= 0.2 * sizes)
            if sh.any() and not (bad | sh).all():
                if _ == 0:
                    log(f'{int((sh & ~bad).sum())} thin strips beside a curved face (its rounded shoulder) join the face beside them')
                bad |= sh
        if not bad.any():
            break
        if bad.all():
            return None
        comb = _fill(np.where((cc >= 0) & bad[np.maximum(cc, 0)], -2, comb), by_height(ident))
    cc, n = components(comb)
    regs = []
    for r in range(n):
        v = int(comb[cc == r][0])
        regs.append((v // 1000, v % 1000))
    return {'reg': cc, 'regions': regs, 'top': tz, 'bot': bz, 'fit': fit, 'warp': round(warp, 2), 'tsurf': tsurf, 'bsurf': bsurf, 'hosted': hosted, 'roofs': roofs, 'marks': left_marks}


def unpinch(reg):
    """Where a region touches itself only across a corner (two cells on a diagonal, the other two of the square not
    its own), its outline would pass that corner twice and no face can be drawn from it: one of the other two cells
    joins it. Outside touching outside across a corner: one of the two becomes material."""
    reg = reg.copy()
    for _ in range(20):
        a, b, c, d = reg[:-1, :-1], reg[:-1, 1:], reg[1:, :-1], reg[1:, 1:]
        k1, k2 = (a == d) & (b != a) & (c != a), (b == c) & (a != b) & (d != b)
        if not (k1.any() or k2.any()):
            break
        for y, x in zip(*np.nonzero(k1)):
            q = reg[y, x]
            if reg[y + 1, x + 1] != q or reg[y, x + 1] == q or reg[y + 1, x] == q:
                continue                                     # already undone by a neighbour's fix
            if q >= 0:
                reg[y, x + 1] = q
            else:
                reg[y, x] = reg[y, x + 1] if reg[y, x + 1] >= 0 else reg[y + 1, x]
        for y, x in zip(*np.nonzero(k2)):
            q = reg[y, x + 1]
            if reg[y + 1, x] != q or reg[y, x] == q or reg[y + 1, x + 1] == q:
                continue
            if q >= 0:
                reg[y, x] = q
            else:
                reg[y, x + 1] = reg[y, x] if reg[y, x] >= 0 else reg[y + 1, x + 1]
    return reg


def trace(reg):
    """The borders between regions as chains of grid corners: [{'pts', 'pair' (the two regions, -1 = outside), 'closed'}]."""
    Lp = np.pad(reg, 1, constant_values=-1)
    adj = {}

    def add(c0, c1, a, b):
        adj.setdefault(c0, []).append((c1, a, b))
        adj.setdefault(c1, []).append((c0, a, b))
    ys, xs = np.nonzero(Lp[:, :-1] != Lp[:, 1:])
    for i, j in zip(ys.tolist(), xs.tolist()):
        add((i, j + 1), (i + 1, j + 1), int(Lp[i, j]), int(Lp[i, j + 1]))
    ys, xs = np.nonzero(Lp[:-1, :] != Lp[1:, :])
    for i, j in zip(ys.tolist(), xs.tolist()):
        add((i + 1, j), (i + 1, j + 1), int(Lp[i, j]), int(Lp[i + 1, j]))
    seen, out = set(), []

    def walk(c0, step):
        c1, a, b = step
        pts = [c0, c1]
        seen.add(frozenset((c0, c1)))
        pair = frozenset((a, b))
        while len(adj[c1]) == 2 and c1 != pts[0]:
            nx = [s for s in adj[c1] if frozenset((c1, s[0])) not in seen]
            if not nx or frozenset((nx[0][1], nx[0][2])) != pair:
                break
            seen.add(frozenset((c1, nx[0][0])))
            c1 = nx[0][0]
            pts.append(c1)
        return pts, tuple(sorted(pair))
    for c in [c for c, l in adj.items() if len(l) != 2]:     # from every junction first
        for s in adj[c]:
            if frozenset((c, s[0])) not in seen:
                pts, pair = walk(c, s)
                out.append({'pts': pts, 'pair': pair, 'closed': False})
    for c, l in adj.items():                                 # what is left are closed loops
        for s in l:
            if frozenset((c, s[0])) not in seen:
                pts, pair = walk(c, s)
                closed = pts[0] == pts[-1]
                out.append({'pts': pts[:-1] if closed else pts, 'pair': pair, 'closed': closed})
    return out


def line_fit(pts):
    c = pts.mean(0)
    d = np.linalg.svd(pts - c)[2][0]
    return c, d, float(np.abs((pts - c) @ np.array([-d[1], d[0]])).max())


def smooth_open(p, k=2):
    if len(p) < 2 * k + 3:
        return p.copy()
    q = p.copy()
    w = np.ones(2 * k + 1) / (2 * k + 1)
    q[k:-k, 0] = np.convolve(p[:, 0], w, 'valid')
    q[k:-k, 1] = np.convolve(p[:, 1], w, 'valid')
    for i in range(1, k):                                    # less and less towards the fixed ends
        q[i] = p[:2 * i + 1].mean(0)
        q[-1 - i] = p[len(p) - 1 - 2 * i:].mean(0)
    return q


def dp_open(p, tol):
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        d = p[b] - p[a]
        L = math.hypot(*d)
        q = p[a + 1:b] - p[a]
        dist = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / L if L > 1e-12 else np.hypot(*q.T)
        k = int(np.argmax(dist))
        if dist[k] > tol:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return np.nonzero(keep)[0]


def _cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def _join(q, p):
    """Two lines along one direction as one (q is changed)."""
    w0, w1 = q['len'], p['len']
    d = q['d'] * w0 + p['d'] * w1
    q.update(p=(q['p'] * w0 + p['p'] * w1) / (w0 + w1), d=d / np.linalg.norm(d), len=w0 + w1)


SOFT = float(os.environ.get('OAK_SOFT', '0.6'))                # the same for the edge of a free-form body
LOOSE = float(os.environ.get('OAK_LOOSE', '0.2'))             # mm an outline's lines and arcs may leave the cells' border


STRAIGHT = 'straight' not in os.environ.get('OAK_OFF', '')       # a run of lines with small jogs between them is one straight line


def straighten(prims):
    """A long wall a hair off the cells' direction is traced as a staircase: three or more long straight pieces, every
    step the same way, all ends within 0.8 mm of one line. They are that one line, with the short straight pieces
    before and after that lie along it."""
    if not STRAIGHT or not prims or len(prims) < 3:
        return prims
    ends = lambda q: (np.asarray(q['p'], float) - np.asarray(q['d'], float) * q['len'] / 2, np.asarray(q['p'], float) + np.asarray(q['d'], float) * q['len'] / 2)
    is_line = lambda q: q.get('kind') == 'line'
    out, i = [], 0
    while i < len(prims):
        best = None
        if is_line(prims[i]):
            j = i + 1
            while j < len(prims) and is_line(prims[j]):
                j += 1
            for e in range(j, i + 2, -1):                    # the longest run first
                run = prims[i:e]
                pts = np.array([t for q in run for t in ends(q)])
                c0 = pts.mean(0)
                d = np.linalg.svd(pts - c0, full_matrices=False)[2][0]
                nrm = np.array([-d[1], d[0]])
                if np.abs((pts - c0) @ nrm).max() >= 0.8 or sum(q['len'] for q in run) <= 20.0:
                    continue
                if not all(q['len'] < 3.0 or abs(float(np.asarray(q['d'], float) @ d)) > 0.9986 for q in run):
                    continue
                mids = np.array([(np.asarray(q['p'], float) - c0) @ nrm for q in run if q['len'] >= 3.0])
                steps = np.diff(mids)
                if len(mids) < 3 or not ((steps > -0.05).all() or (steps < 0.05).all()):
                    continue
                near = lambda q: is_line(q) and q['len'] < 20.0 and all(abs((t - c0) @ nrm) < (1.0 if q['len'] < 3.0 else 0.6) for t in ends(q))
                while e < len(prims) and near(prims[e]):
                    e += 1
                while out and near(out[-1]):
                    run = [out.pop()] + run
                run = run + [q for q in prims[i:e] if not any(q is r_ for r_ in run)]
                a_, b_ = ends(run[0])[0], ends(run[-1])[1]
                if (b_ - a_) @ d < 0:
                    d = -d
                ta, tb = (a_ - c0) @ d, (b_ - c0) @ d
                best = (e, dict(run[0], p=c0 + (ta + tb) / 2 * d, d=d, len=float(tb - ta), v1=run[-1].get('v1', run[0].get('v1'))))
                break
        if best:
            out.append(best[1])
            i = best[0]
        else:
            out.append(prims[i])
            i += 1
    return out


SLOTS = 'slots' not in os.environ.get('OAK_OFF', '')


def _fit_slot(xy, tol, dbg=None):
    """A closed outline that is a slot: two straight sides of equal length joined by two half circles (a hole for a
    screw that can be moved, a key way). Its four pieces in the outline's own direction, or None. The middle line, its
    length and the radius are fitted to all of the outline's points at once."""
    xy = np.asarray(xy, float)
    if len(xy) < 16:
        return None
    seg = np.hypot(*(np.roll(xy, -1, axis=0) - xy).T)
    w = (seg + np.roll(seg, 1)) / 2                          # each point stands for the outline on both its sides
    c = (xy * w[:, None]).sum(0) / w.sum()
    q = (xy - c) * np.sqrt(w)[:, None]
    u = np.linalg.svd(q, full_matrices=False)[2][0]
    ang = math.atan2(u[1], u[0])
    s_ = (xy - c) @ u
    t_ = (xy - c) @ np.array([-u[1], u[0]])
    r0 = float(np.percentile(np.abs(t_), 90))
    a = max(0.0, float(np.abs(s_).max()) - r0)
    if a < 0.2 * r0 or r0 < 0.4:
        return None

    def dist(c, ang, a):
        u = np.array([math.cos(ang), math.sin(ang)])
        s_ = (xy - c) @ u
        t_ = (xy - c) @ np.array([-u[1], u[0]])
        return np.hypot(np.maximum(np.abs(s_) - a, 0.0), t_)

    def cost(v):
        d = dist(v[:2], v[2], v[3])
        r = float((d * w).sum() / w.sum())
        return float(np.sqrt((((d - r) ** 2) * w).sum() / w.sum())), r, float(np.abs(d - r).max())
    v = np.array([c[0], c[1], ang, a])
    step = np.array([0.3, 0.3, math.radians(3), 0.3])
    best = cost(v)
    for _ in range(40):
        moved = False
        for k in range(4):
            for sg in (1.0, -1.0):
                t = v.copy()
                t[k] += sg * step[k]
                if t[3] <= 0:
                    continue
                ct = cost(t)
                if ct[0] < best[0] - 1e-9:
                    v, best, moved = t, ct, True
        if not moved:
            step *= 0.5
            if step[0] < 1e-4:
                break
    rms, r, mx = best
    a = float(v[3])
    if dbg:
        print(f'slot? n {len(xy)} rms {rms:.3f} max {mx:.3f} r {r:.2f} a {a:.2f} tol {tol:.3f}', file=__import__('sys').stderr)
    if not (rms < 1.3 * tol and mx < 3 * tol + 0.02 * r and a >= 0.25 * r and 2 * a >= 0.8):   # (the cells trace half circles this small a little flat)
        return None
    c, u = v[:2], np.array([math.cos(v[2]), math.sin(v[2])])
    n = np.array([-u[1], u[0]])
    area = 0.5 * float(np.sum(xy[:, 0] * np.roll(xy[:, 1], -1) - np.roll(xy[:, 0], -1) * xy[:, 1]))
    sg = 1.0 if area > 0 else -1.0                           # the outline's own way round
    P = lambda s, t: c + u * s + n * t * sg
    arc = lambda s0: np.array([c + u * s0 + r * (u * math.sin(th) * (1 if s0 > 0 else -1) + n * sg * math.cos(th) * (-1 if s0 > 0 else 1)) for th in np.linspace(0, math.pi, 13)])
    line = lambda p0, p1: {'kind': 'line', 'p': (p0 + p1) / 2, 'd': (p1 - p0) / max(1e-9, float(np.hypot(*(p1 - p0)))), 'len': float(np.hypot(*(p1 - p0))), 'v0': p0, 'v1': p1, 'slot': True}
    a0, a1 = arc(a), arc(-a)
    return [line(P(-a, -r), P(a, -r)), {'kind': 'arc', 'c': c + u * a, 'r': float(r), 'pts': a0, 'v0': a0[0], 'v1': a0[-1], 'slot': True},
            line(P(a, r), P(-a, r)), {'kind': 'arc', 'c': c - u * a, 'r': float(r), 'pts': a1, 'v0': a1[0], 'v1': a1[-1], 'slot': True}]


def fit_chain(xy, closed, res, tol=None):
    return straighten(_fit_chain0(xy, closed, res, tol))


def _fit_chain0(xy, closed, res, tol=None):
    """_fit_chain, and a closed outline that is one arc for four fifths of the way round is a round hole or boss with a
    flat spot (a seam, a blob of the print): the circle."""
    pr = _fit_chain(xy, closed, res, tol)
    if closed and pr and len(pr) > 1 and ROUND:
        arcs = [q for q in pr if q['kind'] == 'arc']
        for q in sorted(arcs, key=lambda q: -q['r'])[:3]:
            e = np.abs(np.hypot(*(xy - q['c']).T) - q['r'])
            on = e < 0.3
            if on.mean() >= 0.8 and e.max() < 0.25 * q['r'] + 0.5:
                c, r, rms, mx = _S().fit_circle(xy[on])
                if rms < 0.2 and abs(r - q['r']) < 0.15 * q['r']:
                    return [{'kind': 'circle', 'c': c, 'r': r}]
    return pr


def _fit_chain(xy, closed, res, tol=None):
    """One chain as pieces in order: {'kind': 'circle', c, r} | {'kind': 'line', p, d, len} | {'kind': 'arc', c, r, pts},
    each with its raw ends v0 / v1. None when nothing fits (the chain is then drawn as the cells have it)."""
    S = _S()
    tol = LOOSE if tol is None else tol                    # mm the lines and arcs may leave the cells' border
    if closed:
        tolc = max(0.12, 0.45 * res)
        c, r, rms, mx = S.fit_circle(xy)
        if rms < tolc and mx < 3 * tolc + 0.02 * r and r < 400:
            return [{'kind': 'circle', 'c': c, 'r': r}]
        sl = _fit_slot(xy, tolc, os.environ.get("OAK_DBGSLOT")) if SLOTS else None
        if sl:
            return sl
        s = S.smooth_closed(xy, 2)
        ki = S.simplify_closed(s, max(tol, 0.6 * res))
        n = nseg = len(ki)
        if n < 3:
            return None

        def span(i, j):
            a, b = ki[i % n], ki[j % n]
            return s[a:b + 1] if b > a else np.vstack([s[a:], s[:b + 1]])
        V = lambda i: s[ki[i % n]]
    else:
        if len(xy) < 2:
            return None
        s = smooth_open(xy)
        d = xy[-1] - xy[0]
        L = math.hypot(*d)
        if L > 1e-6:                                         # one straight wall from end to end?
            t = (s - xy[0]) @ (d / L)
            off = np.abs((s - xy[0]) @ np.array([-d[1], d[0]]) / L)
            mid = s[(t > min(1.0, L / 4)) & (t < L - min(1.0, L / 4))]
            if off.max() < 0.6 and len(mid) >= 3:
                c0, d0, dev = line_fit(mid)
                if dev < 0.4:
                    return [{'kind': 'line', 'p': c0, 'd': d0 if d0 @ d > 0 else -d0, 'len': L, 'v0': xy[0], 'v1': xy[-1]}]
            elif off.max() < 0.6 and L < 2.5:
                return [{'kind': 'line', 'p': (xy[0] + xy[-1]) / 2, 'd': d / L, 'len': L, 'v0': xy[0], 'v1': xy[-1]}]
        ki = dp_open(s, max(tol, 0.6 * res))
        n = len(ki)
        nseg = n - 1
        span = lambda i, j: s[ki[i]:ki[j] + 1]
        V = lambda i: s[ki[i]]
    # arcs: the longest runs of two or more segments that one circle fits, really curved and longer than a corner's rounding
    cand = []
    for i in range(nseg):
        best = None
        for mlen in range(2, nseg + 1):
            if not closed and i + mlen > nseg:
                break
            pts = span(i, i + mlen)
            if len(pts) < 5:
                continue
            c, r, rms, mx = S.fit_circle(pts)
            if not (rms < 0.5 * tol and mx < 1.4 * tol and r < 300):
                break
            L = float(np.hypot(*np.diff(pts, axis=0).T).sum())
            if math.radians(20) < L / r < 2 * math.pi * 0.97 and L >= 2.5 and r * (1 - math.cos(min(L / r, math.pi) / 2)) >= 0.4:
                best = (mlen, c, r, L)
        if best:
            cand.append((best[3], i, best))
    used, at = np.zeros(nseg, bool), {}
    for L, i, (mlen, c, r, _) in sorted(cand, key=lambda q: -q[0]):
        idx = [(i + k) % nseg for k in range(mlen)]
        if not used[idx].any():
            used[idx] = True
            at[i] = (mlen, c, r)
    prims, i, done = [], (min(at) if (closed and at) else 0), 0
    while done < nseg:
        ii = i % nseg if closed else i
        if ii in at:
            mlen, c, r = at[ii]
            prims.append({'kind': 'arc', 'c': np.asarray(c, float), 'r': float(r), 'pts': span(i, i + mlen), 'v0': V(i), 'v1': V(i + mlen)})
            i += mlen
            done += mlen
        else:
            pts = span(i, i + 1)
            trim = pts[2:-2] if len(pts) > 8 else pts
            ch = pts[-1] - pts[0]
            if len(trim) >= 3:
                c, d, _ = line_fit(trim)
            else:
                c, d = (pts[0] + pts[-1]) / 2, ch / max(1e-9, math.hypot(*ch))
            prims.append({'kind': 'line', 'p': c, 'd': d if ch @ d > 0 else -d, 'len': float(math.hypot(*ch)), 'v0': V(i), 'v1': V(i + 1)})
            i += 1
            done += 1
    along = lambda q, p: q['kind'] == 'line' and p['kind'] == 'line' and abs(_cross(q['d'], p['d'])) < math.sin(math.radians(5)) and q['d'] @ p['d'] > 0
    out = []
    for p in prims:                                          # consecutive lines along one direction are one line
        if out and along(out[-1], p):
            _join(out[-1], p)
            out[-1]['v1'] = p['v1']
        else:
            out.append(p)
    if closed and len(out) > 2 and along(out[-1], out[0]):
        q = out.pop()
        v0 = q['v0']
        _join(q, out[0])
        out[0].update(p=q['p'], d=q['d'], len=q['len'], v0=v0)
    if len(out) > 2:                                         # pieces shorter than 1.2 mm are what is left of a corner the cells rounded
        keep = [p for p in out if not (p['kind'] == 'line' and p['len'] < 1.2)]
        if len(keep) >= (2 if closed else 1):
            out = keep
    return None if (closed and len(out) < 2) else out


def on_circle(chains, log=lambda s: None, tol=0.5):
    """2.169: a round seat or boss whose outline borders two regions (a bolt head's seat that breaks through the edge
    of a dome: most of its wall stands in the dome, the rest in the step beside it) is still one circle. The piece of
    its outline that is an arc of more than half a turn gives the circle; the other pieces of the same region's
    outline that lie on it within tol are arcs of that circle, not chords (a chord there made the level's face
    not valid, and the whole seat was then drawn along the cells: eight straight sides)."""
    for c in chains:
        pr = c.get('prims') or []
        if c['closed'] or len(pr) != 1 or pr[0]['kind'] != 'arc' or len(c['xy']) < 8:
            continue
        cc_, rr_ = pr[0]['c'], pr[0]['r']
        an_ = np.unwrap(np.arctan2(c['xy'][:, 1] - cc_[1], c['xy'][:, 0] - cc_[0]))
        if abs(an_[-1] - an_[0]) < math.radians(190.0):
            continue
        for d_ in chains:
            if d_ is c or d_['closed'] or not d_.get('prims') or not (set(d_['pair']) & set(c['pair']) - {-1}) or len(d_['xy']) < 4:
                continue
            if {d_['pts'][0], d_['pts'][-1]} != {c['pts'][0], c['pts'][-1]}:   # (the piece that closes the round, end to end)
                continue
            dv_ = np.abs(np.hypot(d_['xy'][:, 0] - cc_[0], d_['xy'][:, 1] - cc_[1]) - rr_)
            if float(dv_.max()) < tol:
                d_['prims'] = [{'kind': 'arc', 'c': np.array(cc_, float), 'r': float(rr_), 'pts': d_['xy'], 'v0': d_['xy'][0], 'v1': d_['xy'][-1], 'one': True}]
                d_['oncircle'] = pr[0]['one'] = True
                log(f"outline piece between regions {d_['pair'][0]} and {d_['pair'][1]} closes the round of r {rr_:.2f} beside it: drawn on its circle")


def unkink(chains, log=lambda s: None):
    """Two long straight pieces in a row that meet in a bend of a few degrees, the bend less than 0.35 mm off the
    straight line between their far ends: one wall, a hair bowed in the print, drawn as one line."""
    n = 0
    for c in chains:
        pr = c.get('prims') or []
        i = 0
        while i < len(pr) - 1:
            q, p = pr[i], pr[i + 1]
            if not (q['kind'] == 'line' and p['kind'] == 'line' and q['len'] >= 3.0 and p['len'] >= 3.0 and q.get('v0') is not None and p.get('v1') is not None
                    and q['d'] @ p['d'] > 0 and abs(_cross(q['d'], p['d'])) < math.sin(math.radians(9))):
                i += 1
                continue
            v0, v1 = np.asarray(q['v0'], float), np.asarray(p['v1'], float)
            L = float(np.hypot(*(v1 - v0)))
            d = (v1 - v0) / max(L, 1e-9)
            vm = np.asarray(q.get('v1', p.get('v0')), float)
            if L < 6.0 or abs(float(_cross(d, vm - v0))) >= 0.35:
                i += 1
                continue
            new = {'kind': 'line', 'p': (v0 + v1) / 2, 'd': d, 'len': L, 'v0': v0, 'v1': v1}
            if q.get('pts') is not None and p.get('pts') is not None and len(q['pts']) and len(p['pts']):
                new['pts'] = np.vstack([np.asarray(q['pts'], float), np.asarray(p['pts'], float)])
            pr[i:i + 2] = [new]
            n += 1
    if n:
        log(f'{n} walls drawn in two pieces with a hair of a bend between them drawn as one line')
    return n


def flatten(chains, join=False):
    """An arc that hardly bends (under 0.6 mm and under 8 % of its length) is noise on a straight wall: a line.
    join: such a line and the line before or after it along the same wall are one line."""
    n = 0
    for c in chains:
        pr = c.get('prims') or []
        n0 = n
        for i, p in enumerate(pr):
            if p['kind'] != 'arc' or p.get('round') or p.get('fixed'):   # (a short piece of a whole round stays on its circle)
                continue
            v0, v1 = np.asarray(p['v0'], float), np.asarray(p['v1'], float)
            L = float(np.hypot(*(v1 - v0)))
            if L < 1e-6 or L >= 2 * p['r']:
                continue
            sag = p['r'] - math.sqrt(max(p['r'] ** 2 - (L / 2) ** 2, 0.0))
            pts = np.asarray(p['pts'], float)
            if len(pts) >= 3:                                # (an arc of more than half a turn has a short chord)
                d_ = (v1 - v0) / L
                sag = max(sag, float(np.abs((pts[:, 0] - v0[0]) * d_[1] - (pts[:, 1] - v0[1]) * d_[0]).max()) if abs(sag) < 1e9 else sag)
            if sag < 0.6 and sag < 0.08 * L:
                d = (v1 - v0) / L
                mid = (v0 + v1) / 2
                off = float(np.median((pts - mid) @ np.array([-d[1], d[0]]))) if len(pts) else 0.0
                pr[i] = {'kind': 'line', 'p': mid + off * np.array([-d[1], d[0]]), 'd': d, 'len': L, 'v0': v0, 'v1': v1, 'was_arc': True}
                n += 1
        if join and n > n0:
            i = 0
            while i < len(pr) - 1 and len(pr) > 2:
                q, p = pr[i], pr[i + 1]
                if (q['kind'] == 'line' and p['kind'] == 'line' and (q.get('was_arc') or p.get('was_arc')) and q['d'] @ p['d'] > 0
                        and abs(_cross(q['d'], p['d'])) < math.sin(math.radians(3))
                        and abs(float((np.asarray(p['p'], float) - np.asarray(q['p'], float)) @ np.array([-q['d'][1], q['d'][0]]))) < 0.4):
                    v1 = p['v1']
                    _join(q, p)
                    q['v1'] = v1
                    q['was_arc'] = True
                    del pr[i + 1]
                else:
                    i += 1
    return n


def mirror_prims(chains, log=lambda s: None, tol=0.76):
    """Design intent before the outlines are squared: where the part is (in places) its own mirror image along one of
    its two directions, two outlines that mirror each other are drawn the same way, the simpler drawing of the two.
    Only pairs that really mirror take part; the rest of the part stays as it is. Returns [direction, where] or None."""
    use = [i for i, c in enumerate(chains) if c.get('prims') and len(c['xy']) >= 2 and not (c.get('foot') or c.get('joint') or c.get('onround'))]
    if len(use) < 4:
        return None
    wk = {i: (tuple(round(float(z), 2) for iv in chains[i]['walls'] for z in iv), bool(chains[i]['closed'])) for i in use}
    step = lambda xy: np.vstack([xy[:-1] + (xy[1:] - xy[:-1]) * t for t in (0.0, 0.5)] + [xy[-1:]])
    S_ = {i: step(np.asarray(chains[i]['xy'], float)) for i in use}
    Ln = {i: float(np.hypot(*np.diff(np.asarray(chains[i]['xy'], float), axis=0).T).sum()) for i in use}
    cen = {i: S_[i].mean(0) for i in use}
    tot = sum(Ln.values())
    best = None
    for ax in (0, 1):
        cand = []
        for a_, i in enumerate(use):
            for j in use[a_ + 1:]:
                if wk[i] != wk[j] or abs(Ln[i] - Ln[j]) > 0.15 * max(Ln[i], Ln[j]) + 1.5 or abs(cen[i][1 - ax] - cen[j][1 - ax]) > 1.0:
                    continue
                if abs(cen[i][ax] - cen[j][ax]) < 2.0:
                    continue
                cand.append(((cen[i][ax] + cen[j][ax]) / 2, min(Ln[i], Ln[j])))
        if not cand:
            continue
        cv, cw = np.array([q[0] for q in cand]), np.array([q[1] for q in cand])
        k0 = int(np.argmax([cw[np.abs(cv - v) < 0.4].sum() for v in cv]))
        near = np.abs(cv - cv[k0]) < 0.4
        o = np.argsort(cv[near])
        cs = np.cumsum(cw[near][o])
        c = float(cv[near][o][np.searchsorted(cs, cs[-1] / 2)])

        def mir(P):
            Q = np.array(P, float, copy=True)
            Q[..., ax] = 2 * c - Q[..., ax]
            return Q

        def far(A, B):
            d = np.sqrt(((A[:, None, :] - B[None, :, :]) ** 2).sum(2).min(1))
            return max(float(np.percentile(d, 90)), float(d.max()) / 3)
        m = {}
        for i in use:
            if i in m:
                continue
            Mi = mir(S_[i])
            bj = None
            for j in use:
                if j == i or j in m or wk[j] != wk[i] or np.abs(mir(cen[i]) - cen[j]).max() > 2.5:
                    continue
                d = max(far(Mi, S_[j]), far(S_[j], Mi))
                if d < tol and (bj is None or d < bj[0]):
                    bj = (d, j)
            if bj:
                m[i], m[bj[1]] = bj[1], i
        got = sum(Ln[i] for i in m)
        if best is None or got > best[0]:
            best = (got, ax, c, m, mir)
    if best is None or best[0] < 0.15 * tot:
        return None
    got, ax, c, m, mir = best

    def over(p, rev):                                        # a piece mirrored (and turned round)
        q = dict(p)
        for k in ('p', 'c', 'v0', 'v1', 'pts'):
            if k in q:
                q[k] = mir(np.asarray(q[k], float))
        if 'd' in q:
            d = np.array(q['d'], float)
            d[ax] = -d[ax]
            q['d'] = -d if rev else d
        if rev:
            if 'v0' in q:
                q['v0'], q['v1'] = q['v1'], q['v0']
            if 'pts' in q:
                q['pts'] = q['pts'][::-1]
        return q
    simple = lambda i: (len(chains[i]['prims']), sum(1 for p in chains[i]['prims'] if p['kind'] != 'line'), i)
    n = 0
    for i, j in m.items():
        if i > j:
            continue
        a, b = (i, j) if simple(i) <= simple(j) else (j, i)
        A, B = np.asarray(chains[a]['xy'], float), np.asarray(chains[b]['xy'], float)
        rev = (not chains[a]['closed']) and np.hypot(*(mir(A[0]) - B[-1])) < np.hypot(*(mir(A[0]) - B[0]))
        pr = [over(p, rev) for p in chains[a]['prims']]
        chains[b]['prims'] = pr[::-1] if rev else pr
        chains[b]['mirrored'] = True
        n += 1
    log(f"outlines that mirror each other across {'xy'[ax]} = {c:.2f}: {len(m) // 2} pairs ({100 * got / tot:.0f} % of the outline length), {n} drawn like their partner")
    return [ax, c]


def mirror_cells(lab, PB, log=lambda s: None, top=None, bot=None, fin=None):
    """Design intent in the cells: where the part is its own mirror image along one of its two directions, what the
    two halves' cells say differs only by the scan's noise: a border cell here and there, or a joint without a
    measured edge that fell differently. Where the scan's own heights mirror (within 0.4 mm), and along borders (two
    cells), one half's cells follow the other, so both halves are traced and drawn alike. Places where the scan
    itself differs stay as they are. fin(i) = the cells where surface body i's surfaces are known."""
    S = _S()
    la = np.where(lab < 0, -1, lab)
    mat = la >= 0
    best = None
    for ax in (0, 1):
        n = lab.shape[ax]
        idx = np.nonzero(mat.any(axis=1 - ax))[0]
        if len(idx) < 20:
            continue
        for s2 in range(int(idx[0] + idx[-1]) - 12, int(idx[0] + idx[-1]) + 13):
            j = s2 - np.arange(n)
            ok = (j >= 0) & (j < n)
            fl = np.take(mat, np.clip(j, 0, n - 1), axis=ax) & (ok[:, None] if ax == 0 else ok[None, :])
            iou = float((mat & fl).sum()) / max(float((mat | fl).sum()), 1.0)
            if best is None or iou > best[0]:
                best = (iou, ax, s2)
    if best is None or best[0] < 0.8:
        return lab
    iou, ax, s2 = best
    n = lab.shape[ax]
    j = np.clip(s2 - np.arange(n), 0, n - 1)
    okl = (s2 - np.arange(n) >= 0) & (s2 - np.arange(n) < n)
    okm = np.broadcast_to(okl[:, None] if ax == 0 else okl[None, :], lab.shape)
    flip = lambda A, fill: np.where(okm, np.take(A, j, axis=ax), fill)
    lm = flip(la, -1)
    if float((mat & ((la == lm) | ((la >= PB) & (lm >= PB)))).sum()) < 0.6 * float(mat.sum()):
        return lab
    # surface bodies have their own numbers in each half: which is whose mirror image
    both = (la >= PB) & (lm >= PB)
    part = {}
    if both.any():
        pr, cnt = np.unique(np.stack([la[both], lm[both]]), axis=1, return_counts=True)
        for a_ in np.unique(pr[0]):
            k = pr[0] == a_
            b_ = int(pr[1][k][np.argmax(cnt[k])])
            k2 = pr[1] == b_
            if int(pr[0][k2][np.argmax(cnt[k2])]) == int(a_):
                part[b_] = int(a_)                           # mirrored b_ reads a_ here
    lm2 = lm.copy()
    for v in np.unique(lm[lm >= PB]):
        cells = lm == v
        if int(v) in part and fin is not None:
            w = part[int(v)]
            lm2[cells] = np.where(fin(w - PB)[cells], w, -3)
        else:
            lm2[cells] = -3
    D = (la != lm2) & (lm2 != -3)
    if top is not None:
        same = lambda A: (np.abs(A - flip(A, np.nan)) < 0.4) | (~np.isfinite(A) & ~np.isfinite(flip(A, np.nan)))
        alike = same(np.asarray(top, float)) & same(np.asarray(bot, float))
    else:
        alike = np.zeros(lab.shape, bool)
    take = D & (alike | ~S.dilate(S.erode(D, 1, S.RING), 1, S.RING))
    half = (np.arange(n) * 2 > s2)
    take &= half[:, None] if ax == 0 else half[None, :]
    if not take.any():
        return lab
    out = lab.copy()
    out[take] = lm2[take]
    log(f"the part mirrors itself along {'yx'[ax]} ({100 * iou:.0f} % of its plan): {int(take.sum())} cells follow the other half")
    return out


def round_studs(reg, regs, tz, bz, m, P, Np, log=lambda s: None):
    """A round level standing on ONE other level, or sunk into one (a brick's stud, a round boss), that walls or ribs
    on the part's other side cut into several regions, or whose edge lost a few cells to a wall beside it: as regions
    its outline came out in pieces, and drawing it whole took the wall under it away (2.116). It is a feature of its
    own, as a designer makes it: its cells go back to the level it stands on, and it is added as one cylinder.
    Returns (reg, regs, [{'c', 'r', 'side', 'lo', 'hi'}])."""
    S = _S()
    if 'roundstuds' in os.environ.get('OAK_OFF', ''):
        return reg, regs, []
    res, lo = m['res'], m['lo']
    reg, regs, out = reg.copy(), [tuple(q) for q in regs], []
    ii, jj = np.indices(reg.shape)
    X, Y = lo[0] + (jj - 0.5) * res, lo[1] + (ii - 0.5) * res
    side_ok = np.abs(Np[:, 2]) < 0.35
    Q, Nq, Qz = P[side_ok, :2], Np[side_ok, :2], P[side_ok, 2]
    tol = max(res, 0.15)
    for sd, zs in ((0, tz), (1, bz)):
        lv = np.array([q[sd] for q in regs] + [-1])[reg]
        comp, n = components(lv)
        if n > 400:
            continue
        for ci in range(n):
            mk = comp == ci
            if mk.sum() * res * res < 3.0:
                continue
            k = int(lv[mk][0])
            ps = S.polys_of(mk, lo, res, 1.0) if k >= 0 else []
            if len(ps) != 1 or len(ps[0][1]) or len(ps[0][0]) < 12:
                continue
            lp = np.asarray(ps[0][0], float)
            cc, r, _, _ = S.fit_circle(lp)
            for _ in range(8):                               # the circle of the outline points that lie on one
                on = np.abs(np.hypot(*(lp - cc).T) - r) < tol
                if on.sum() < 12:
                    break
                cc, r, _, _ = S.fit_circle(lp[on])
            if on.sum() < 0.6 * len(lp) or r < 1.0:
                continue
            if on.mean() > 0.97 and len(np.unique(reg[mk])) == 1:   # one whole circle in one region: drawn as a circle already
                continue
            ang = np.sort(np.arctan2(*(lp[on] - cc).T[::-1]))
            if np.diff(np.r_[ang, ang[0] + 2 * math.pi]).max() > math.radians(150):
                continue
            d_ = np.hypot(X - cc[0], Y - cc[1])
            if (mk & (d_ > r + res)).sum() > 0.02 * mk.sum() or mk.sum() < 0.8 * (d_ < r).sum():
                continue
            ring = S.dilate(mk | (d_ < r), 2) & ~(mk | (d_ < r)) & (reg >= 0)
            if ring.sum() < 8:
                continue
            ks, cn = np.unique(lv[ring], return_counts=True)
            k0 = int(ks[np.argmax(cn)])
            if k0 < 0 or k0 == k or cn.max() < 0.95 * ring.sum() or abs(float(zs[k]) - float(zs[k0])) < 0.3:
                continue
            z0, z1 = sorted((float(zs[k]), float(zs[k0])))
            w = Q - cc                                       # the circle where the scan's own wall points are
            rr = np.hypot(*w.T)
            kq = (Qz > z0) & (Qz < z1) & (np.abs(rr - r) < 0.8) & (np.abs((Nq * w).sum(1)) / np.maximum(rr, 1e-9) > 0.85)
            if kq.sum() >= 60:
                c2, r2, rms2, _ = S.fit_circle(Q[kq])
                if math.hypot(*(c2 - cc)) < 0.6 and abs(r2 - r) < 0.6 and rms2 <= 0.1:
                    cc, r = c2, r2
            for r0 in np.unique(reg[mk]):
                new = list(regs[r0])
                new[sd] = k0
                new = tuple(new)
                if new not in regs:
                    regs.append(new)
                reg[mk & (reg == r0)] = regs.index(new)
            # scraps between the round thing and a wall beside it (a corner it nearly fills) were too small to be
            # regions and went to whatever lay beside them: with the round thing gone they are what the maps say
            near = S.dilate(mk, int(math.ceil(1.0 / res))) & ~mk & (reg >= 0) & np.isfinite(m['top']) & np.isfinite(m['bot'])
            if near.any():
                kt = np.abs(m['top'][near][:, None] - np.asarray(tz, float)[None]).argmin(1)
                kb = np.abs(m['bot'][near][:, None] - np.asarray(bz, float)[None]).argmin(1)
                okc = (np.abs(m['top'][near] - np.asarray(tz, float)[kt]) < 0.3) & (np.abs(m['bot'][near] - np.asarray(bz, float)[kb]) < 0.3)
                have = {regs[q] for q in np.unique(reg[S.dilate(mk, int(math.ceil(1.0 / res))) & (reg >= 0)])}
                idx = np.argwhere(near)
                for (i_, j_), a_, b_, o_ in zip(idx, kt, kb, okc):
                    if o_ and (int(a_), int(b_)) in have and regs[reg[i_, j_]] != (int(a_), int(b_)):
                        reg[i_, j_] = regs.index((int(a_), int(b_)))
            out.append({'c': [float(cc[0]), float(cc[1])], 'r': float(r), 'side': sd, 'lo': k0, 'hi': k})
            log(f"a round {'stud' if (zs[k] > zs[k0]) != bool(sd) else 'pocket'} of d {2 * r:.2f}, {z1 - z0:.2f} high, on the {'bottom' if sd else 'top'}: a feature of its own")
    while out:                                               # regions of the same two levels that now touch are one region
        pairs = set()
        for a_, b_ in ((reg[:, 1:], reg[:, :-1]), (reg[1:], reg[:-1])):
            df = (a_ != b_) & (a_ >= 0) & (b_ >= 0)
            pairs |= {(int(min(x, y)), int(max(x, y))) for x, y in zip(a_[df], b_[df]) if regs[x] == regs[y]}
        if not pairs:
            break
        x, y = min(pairs)
        reg[reg == y] = x
    for g in out:                                            # studs of one size are one size (a designer draws them equal)
        if 'size' in g:
            continue
        same = [h for h in out if 'size' not in h and (h['side'], h['lo'], h['hi']) == (g['side'], g['lo'], g['hi']) and abs(h['r'] - g['r']) < 0.06]
        rm = float(np.mean([h['r'] for h in same]))
        for h in same:
            h['r'], h['size'] = rm, out.index(g) + 1
    return reg, regs, out


def _of_round(reg, regs, r, lo, res):
    """Is thin region r a piece of a round level (the edge of a stud standing over a wall)? Then both its borders are
    real outlines, the circle and the wall, and it is no scrap to be joined to a neighbour."""
    S = _S()
    mk = reg == r
    for sd in (0, 1):
        lv = np.array([q[sd] for q in regs] + [-1])[reg]
        comp, n = components(lv)
        for ci in np.unique(comp[mk]):
            whole = comp == ci
            a_r, a_w = int((mk & whole).sum()), int(whole.sum())
            if a_w < 4 * a_r or a_w * res * res < 3.0:
                continue
            for outer, _ in S.polys_of(whole, lo, res, 1.0):
                lp = np.asarray(outer, float)
                if len(lp) < 12:
                    continue
                cc, rad, rms, mx = S.fit_circle(lp)
                if rad >= 1.0 and rms <= min(0.5 * res + 0.06, 0.12 * rad) and mx <= min(1.5 * res + 0.2, 0.3 * rad):
                    ij = np.argwhere(mk & whole)
                    xy = np.c_[lo[0] + (ij[:, 1] - 0.5) * res, lo[1] + (ij[:, 0] - 0.5) * res]
                    if (np.hypot(*(xy - cc).T) < rad + 2 * res).mean() > 0.9:
                        return True
    return False


def one_circles(chains, reg, regs, lo, res, P, Np, log=lambda s: None):
    """A level whose whole outline is a circle is a round thing (a stud, a boss, a tube) whatever crosses it: where a
    wall of another level runs under it, its outline is cut into short pieces, and each piece alone was drawn as a line
    or an arc of its own (2.116: a brick's studs over its walls came out as polygons). Every piece of such an outline
    becomes an arc of the one circle, moved to the scan's wall points as a whole."""
    S = _S()
    if 'onecircles' in os.environ.get('OAK_OFF', '') or not len(regs):
        return 0
    side_ok = np.abs(Np[:, 2]) < 0.35
    Q, Nq, Qz = P[side_ok, :2], Np[side_ok, :2], P[side_ok, 2]
    tol = 1.5 * res + 0.2                                    # (a rounded rim makes a stud's traced edge a little ragged)
    done = 0
    for sd in (0, 1):
        lv = np.array([r[sd] for r in regs] + [-1])[reg]     # each cell's level on this side (-1 outside)
        comp, n = components(lv)
        if n > 400:
            continue
        for ci in range(n):
            mk = comp == ci
            a_ = float(mk.sum()) * res * res
            if a_ < 3.0:
                continue
            for outer, holes in S.polys_of(mk, lo, res, 1.0):
                for lp in [outer] + list(holes):
                    lp = np.asarray(lp, float)
                    if len(lp) < 12:
                        continue
                    cc, r, rms, mx = S.fit_circle(lp)
                    if r < 1.0 or rms > min(0.5 * res + 0.06, 0.12 * r) or mx > min(tol, 0.3 * r):
                        continue
                    mine = []
                    inreg = set(np.unique(reg[mk]).tolist())
                    for c in chains:
                        a, b = c['pair']
                        la, lb = (regs[a][sd] if a >= 0 else -1), (regs[b][sd] if b >= 0 else -1)
                        if la == lb or not ({a, b} & inreg) or not c.get('prims') or len(c['xy']) < 2:
                            continue
                        on_ = np.abs(np.hypot(c['xy'][:, 0] - cc[0], c['xy'][:, 1] - cc[1]) - r) < min(tol, 0.3 * r) + 1e-6
                        if on_.all():
                            mine.append((c, 0, len(on_) - 1))
                        elif not c['closed'] and on_.any():  # the border leaves the circle part of the way: that part only
                            e_ = np.flatnonzero(np.diff(np.r_[0, on_.astype(int), 0]))
                            j_ = int(np.argmax(e_[1::2] - e_[::2]))
                            i0, i1 = int(e_[2 * j_]), int(e_[2 * j_ + 1]) - 1
                            if i1 - i0 >= 5 and math.hypot(*(c['xy'][i1] - c['xy'][i0])) > 0.25 * r:
                                mine.append((c, i0, i1))
                    if len(mine) < 2 or any(c['closed'] for c, _, _ in mine):   # (one closed chain is a circle already)
                        continue
                    if all(len(c['prims']) == 1 and c['prims'][0]['kind'] == 'arc' and abs(c['prims'][0]['r'] - r) < 0.05
                           and math.hypot(*(c['prims'][0]['c'] - cc)) < 0.05 for c, _, _ in mine):
                        continue
                    mine_, mine = mine, [c for c, _, _ in mine]
                    z0 = min(w[0] for c in mine for w in c['walls']) if all(c['walls'] for c in mine) else None
                    z1 = max(w[1] for c in mine for w in c['walls']) if z0 is not None else None
                    if z0 is not None:                       # the circle where the scan's own wall points are
                        w = Q - cc
                        rr = np.hypot(*w.T)
                        k = (Qz > z0) & (Qz < z1) & (np.abs(rr - r) < 0.8) & (np.abs((Nq * w).sum(1)) / np.maximum(rr, 1e-9) > 0.85)
                        if k.sum() >= 60:
                            c2, r2, rms2, _ = S.fit_circle(Q[k])
                            if math.hypot(*(c2 - cc)) < 0.6 and abs(r2 - r) < 0.6 and rms2 <= 0.1:   # (a straight wall under it among them: no circle)
                                cc, r = c2, r2
                    for c, i0, i1 in mine_:
                        xy_ = c['xy']
                        pr_ = fit_chain(xy_[:i0 + 1], False, res) if i0 > 0 else []
                        pr_.append({'kind': 'arc', 'c': np.array(cc, float), 'r': float(r), 'pts': xy_[i0:i1 + 1], 'v0': xy_[i0], 'v1': xy_[i1], 'one': True, 'fixed': True})
                        c['prims'] = pr_ + (fit_chain(xy_[i1:], False, res) if i1 < len(xy_) - 1 else [])
                    done += 1
                    log(f"a level's round outline in {len(mine)} pieces: all on one circle, d {2 * r:.2f}")
    return done


def arc_bend(chains, P, Np, log=lambda s: None):
    """Add-on 1.1: an arc of the outline whose wall in the scan does not turn is a straight wall. A short end wall on a
    rough scan (4 mm between two long walls, noise 0.15 mm) is traced with its corners worn round, and a circle then
    fits it better than a line: the part's end became a shallow arc, and the wall had no place to name as a size. Told
    by the scan's own wall normals: along a real arc they turn by the arc's own angle, along a flat wall they do not
    (the middle direction of the first third of the wall against that of the last third: under a quarter of what the
    arc would give)."""
    if 'arcbend' in os.environ.get('OAK_OFF', ''):
        return 0
    side = np.abs(Np[:, 2]) < 0.35
    P, Np = P[side], Np[side]
    order = np.argsort(P[:, 2])
    P, Np = P[order], Np[order]
    done = 0
    for c in chains:
        Q = c.get('prims') or []
        if not c.get('walls') or not any(q['kind'] == 'arc' for q in Q):
            continue
        z0, z1 = min(w[0] for w in c['walls']), max(w[1] for w in c['walls'])
        pad = 0.3 if z1 - z0 > 1.2 else 0.0
        i0, i1 = np.searchsorted(P[:, 2], [z0 + pad, z1 - pad])
        W, Wn = P[i0:i1, :2], Np[i0:i1, :2]
        if len(W) < 30:
            continue
        for qi, q in enumerate(Q):
            if q['kind'] != 'arc' or q.get('round') or q.get('fixed') or q.get('pts') is None or len(q['pts']) < 3:
                continue
            cen, r = np.asarray(q['c'], float), float(q['r'])
            v0, v1 = np.asarray(q['v0'], float), np.asarray(q['v1'], float)
            L = float(np.hypot(*(v1 - v0)))
            ang = np.unwrap(np.arctan2(*(np.asarray(q['pts']) - cen).T[::-1]))
            a0, a1 = float(ang.min()), float(ang.max())
            if not (math.radians(20) < a1 - a0 < math.radians(120)) or L < 1.5 or L > 12.0:
                continue
            d = (v1 - v0) / L
            # (only the end of an arm: between two straight walls that run back the way the other came, square to it.
            # Wider, the rule also took slanted flats of clean files, and a clip came out 7 points further off at 0.1 mm)
            qa, qb = Q[qi - 1] if (qi > 0 or c.get('closed')) else None, Q[(qi + 1) % len(Q)] if (qi + 1 < len(Q) or c.get('closed')) else None
            if qa is None or qb is None or qa is q or qb is q or qa['kind'] != 'line' or qb['kind'] != 'line':
                continue
            da, db = np.asarray(qa['d'], float), np.asarray(qb['d'], float)
            if float(da @ db) > -0.998 or abs(float(da @ d)) > 0.17 or min(float(qa.get('len', 0.0)), float(qb.get('len', 0.0))) < 2.0 * L:
                continue
            nrm = np.array([-d[1], d[0]])
            w = W - (v0 + v1) / 2
            t, sd = w @ d, w @ nrm
            sag = r - math.sqrt(max(r * r - (L / 2) ** 2, 0.0))
            near = (np.abs(t) < L / 2 - 0.1 * L) & (np.abs(sd) < sag + 0.6)
            Nn = Wn / np.maximum(np.hypot(*Wn.T), 1e-9)[:, None]
            near &= np.abs(Nn @ nrm) > 0.7
            if near.sum() < 45:
                continue
            sgn = 1.0 if float(np.median(Nn[near] @ nrm)) > 0 else -1.0
            th = np.degrees(np.arctan2((Nn[near] @ d) * sgn, (Nn[near] @ nrm) * sgn))   # each normal's turn from square to the chord
            tt = t[near]
            lo_, hi_ = tt < -0.8 * L / 6, tt > 0.8 * L / 6
            if lo_.sum() < 12 or hi_.sum() < 12:
                continue
            turn = abs(float(np.median(th[hi_]) - np.median(th[lo_])))
            want = math.degrees(a1 - a0) * 0.6               # (what the two outer thirds of a real arc differ by)
            if turn < 0.25 * want and abs(float(np.median(th))) < 15.0:
                # (the traced ends are the worn corners: the line's direction is the wall's own, square to its normals)
                m_ = math.radians(float(np.median(th)))
                n2 = (math.cos(m_) * nrm + math.sin(m_) * d) * sgn
                d2 = np.array([n2[1], -n2[0]])
                d2 = d2 * (1.0 if float(d2 @ d) > 0 else -1.0)
                X = W[near]
                p2 = X.mean(0) + float(np.median((X - X.mean(0)) @ n2)) * n2
                Q[qi] = {'kind': 'line', 'p': p2, 'd': d2, 'len': L, 'v0': p2 + float((v0 - p2) @ d2) * d2, 'v1': p2 + float((v1 - p2) @ d2) * d2, 'was_arc': True}
                done += 1
                log('   an arc %.1f mm long (r %.1f) whose wall in the scan does not turn (%.0f of %.0f degrees): a straight wall' % (L, r, turn, want))
    return done


def arc_flats(chains, P, Np, log=lambda s: None):
    """2.193: an arc of the outline whose wall in the scan is a few flat walls (a corner cut off in two or three
    straight steps of unequal length, or one square corner) is those straight lines: the cells' border rounds such a
    path, and one circle then fits it. Told by the scan's own wall normals: nearly all of them look in two to four
    directions, 25 degrees or more apart. A round the file itself holds in equal short facets stays a round, and so
    does a scan whose normals scatter."""
    if 'polyarc' in os.environ.get('OAK_OFF', ''):
        return 0
    side = np.abs(Np[:, 2]) < 0.35
    P, Np = P[side], Np[side]
    order = np.argsort(P[:, 2])
    P, Np = P[order], Np[order]
    done = 0
    for c in chains:
        Q = c.get('prims') or []
        if not c.get('walls') or not any(q['kind'] == 'arc' for q in Q):
            continue
        z0, z1 = min(w[0] for w in c['walls']), max(w[1] for w in c['walls'])
        pad = 0.3 if z1 - z0 > 1.2 else 0.0
        i0, i1 = np.searchsorted(P[:, 2], [z0 + pad, z1 - pad])
        W, Wn = P[i0:i1, :2], Np[i0:i1, :2]
        if len(W) < 30:
            continue
        new = []
        for qi, q in enumerate(Q):
            new.append(q)
            if q['kind'] != 'arc' or q.get('pts') is None or len(q['pts']) < 3:
                continue
            cen, r = np.asarray(q['c'], float), float(q['r'])
            ang = np.unwrap(np.arctan2(*(np.asarray(q['pts']) - cen).T[::-1]))
            a0, a1 = float(ang.min()), float(ang.max())
            if a1 - a0 > 1.9 * math.pi or a1 - a0 < math.radians(30):
                continue
            sw = 1.0 if ang[-1] > ang[0] else -1.0
            dv = W - cen
            near = np.abs(np.hypot(*dv.T) - r) < 0.6
            pa = np.arctan2(dv[:, 1], dv[:, 0])
            pa = a0 + (pa - a0) % (2 * math.pi)
            near &= pa <= a1
            if near.sum() < 30:
                continue
            X, Nn, pa = W[near], Wn[near], pa[near]
            Nn = Nn / np.maximum(np.hypot(*Nn.T), 1e-9)[:, None]
            th = np.degrees(np.arctan2(Nn[:, 1], Nn[:, 0])) % 360.0
            hb = np.bincount(np.floor(th / 2.0).astype(int) % 180, minlength=180).astype(float)
            cl, left = [], hb.copy()
            for _ in range(4):
                b = int(left.argmax())
                idx = [(b + k) % 180 for k in (-1, 0, 1)]
                if left[idx].sum() < 0.08 * len(th):
                    break
                t0 = math.degrees(math.atan2(sum(left[i] * math.sin(math.radians(2 * i + 1)) for i in idx), sum(left[i] * math.cos(math.radians(2 * i + 1)) for i in idx))) % 360.0
                cl.append(t0)
                left[idx] = 0.0
            if len(cl) < 2:
                continue
            dd = np.abs((th[:, None] - np.array(cl)[None, :] + 180.0) % 360.0 - 180.0)
            lab = dd.argmin(1)
            if (dd.min(1) < 3.5).mean() < 0.9:
                continue
            segs = []
            for k, t0 in enumerate(cl):
                kk = (lab == k) & (dd[:, k] < 3.5)
                n = Nn[kk].mean(0); n /= np.linalg.norm(n)
                d = np.array([-n[1], n[0]])
                am = float(np.median(pa[kk]))
                tg = sw * np.array([-math.sin(am), math.cos(am)])
                d = d if d @ tg > 0 else -d
                t = X[kk] @ d
                segs.append((am if sw > 0 else -am, X[kk].mean(0), d, float(np.percentile(t, 98) - np.percentile(t, 2)), t0))
            segs.sort(key=lambda g: g[0])
            steps = [abs((b[4] - a[4] + 180.0) % 360.0 - 180.0) for a, b in zip(segs, segs[1:])]
            lens = [g[3] for g in segs]
            if min(steps) < 25.0 or min(lens) < 1.2:               # (a shorter step is what is left of a corner's small round)
                continue
            if max(steps) < 50.0 and max(lens) < 1.5 * min(lens) and max(steps) - min(steps) < 5.0:
                continue                                     # (equal facets: a round the file holds coarsely)
            lines = [{'kind': 'line', 'p': g[1], 'd': g[2], 'len': g[3]} for g in segs]
            # a wall that the piece before or after the arc already is (the arc was the cells' blur of their corner)
            nb = [Q[qi - 1] if (qi > 0 or c.get('closed')) and len(Q) > 1 else None, Q[(qi + 1) % len(Q)] if (qi + 1 < len(Q) or c.get('closed')) and len(Q) > 1 else None]
            same = lambda a, b: b is not None and b['kind'] == 'line' and abs(_cross(a['d'], b['d'])) < math.sin(math.radians(10.0)) and abs(_cross(a['p'] - b['p'], b['d'])) < 0.5
            if lines and same(lines[0], nb[0]):
                lines = lines[1:]
            if lines and same(lines[-1], nb[1]):
                lines = lines[:-1]
            if not lines:
                continue
            ok = True
            for a, b in zip(lines, lines[1:]):               # where two of them meet
                den = _cross(a['d'], b['d'])
                if abs(den) < 1e-6:
                    ok = False
                    break
                u = _cross(b['p'] - a['p'], b['d']) / den
                a['v1'] = b['v0'] = a['p'] + u * a['d']
                if math.hypot(*(a['v1'] - cen)) > r + 1.5 * (r * (1 / max(math.cos(math.radians(max(steps)) / 2), 0.3) - 1) + 0.6):
                    ok = False
            # it must stand between two straight pieces of its own outline, and meet them close to where the arc ended
            # (else a wall of the path is missing, or the arc ends at a corner shared with other outlines)
            v0, v1 = np.asarray(q['v0'], float), np.asarray(q['v1'], float)
            if not ok or nb[0] is None or nb[1] is None or nb[0]['kind'] != 'line' or nb[1]['kind'] != 'line' or nb[0] is nb[1]:
                continue
            ends = []
            for a, b, v in ((nb[0], lines[0], v0), (lines[-1], nb[1], v1)):
                den = _cross(a['d'], b['d'])
                u = _cross(b['p'] - a['p'], b['d']) / den if abs(den) > math.sin(math.radians(10.0)) else None
                ends.append(None if u is None else a['p'] + u * a['d'])
                if ends[-1] is None or math.hypot(*(ends[-1] - v)) > 1.0:
                    ok = False
            if not ok:
                continue
            lines[0]['v0'], lines[-1]['v1'] = ends
            nb[0]['v1'], nb[1]['v0'] = ends
            new.pop()
            new.extend(lines)
            done += 1
        c['prims'] = new
    if done:
        log(f"{done} arc{'s' if done > 1 else ''} of the outline {'are' if done > 1 else 'is'} a few flat walls in the scan: drawn as straight lines")
    return done


def _one_face(k, facing, off):
    """2.202: of the wall points picked for one outline piece, those of ONE face: a slit or a thin wall has two faces
    within the 0.8 mm that look opposite ways, and the median of both moved a slit's wall onto the other one (a rod
    holder's 0.8 mm clamping slit closed to nothing; its outline then crossed itself and the whole level, round hole
    and all, was drawn along the cells). The face whose points lie on the piece as traced (within 0.2 mm) is its own."""
    if 'nearface' in os.environ.get('OAK_OFF', '') or not k.any():
        return k
    pos, neg = k & (facing > 0), k & (facing < 0)
    if pos.sum() < 12 or neg.sum() < 12:
        return k
    mp, mn = float(np.median(np.abs(off[pos]))), float(np.median(np.abs(off[neg])))
    if min(mp, mn) >= 0.2:
        # (the piece was traced between the two faces, on neither: a thin fin or a slit the cells did not show. Nothing
        #  says which face is its own, so it is left as it was: a cable clip's round seat came out as a polygon when
        #  such a line was moved onto one of them)
        return k
    return pos if mp <= mn else neg


def _wall_pts(p, Q, Nq):
    """2.206: the scan's wall points on a line and up to 3.5 mm past its ends (at most 400, in plan), for solve_nodes."""
    nrm = np.array([-p['d'][1], p['d'][0]])
    w = Q - p['p']
    t, sd = w @ p['d'], w @ nrm
    ta, tb = sorted(((p['v0'] - p['p']) @ p['d'], (p['v1'] - p['p']) @ p['d']))
    kk = np.flatnonzero((np.abs(sd) < 0.15) & (np.abs(Nq @ nrm) > 0.85) & (t > ta - 3.5) & (t < tb + 3.5))
    p['wq'] = Q[kk[::max(1, len(kk) // 400)]].copy()


def refine(chains, P, Np, short=False):
    """Every line, arc and circle moved to where the scan's own wall points are. Returns the shifts made."""
    S = _S()
    if 'refine' in os.environ.get('OAK_OFF', ''):
        return []
    side = np.abs(Np[:, 2]) < 0.35
    P, Np = P[side], Np[side]
    order = np.argsort(P[:, 2])
    P, Np = P[order], Np[order]
    moved = []
    for c in chains:
        if not c.get('prims') or not c['walls']:
            continue
        z0, z1 = min(w[0] for w in c['walls']), max(w[1] for w in c['walls'])
        pad = 0.3 if z1 - z0 > 1.2 else 0.0
        i0, i1 = np.searchsorted(P[:, 2], [z0 + pad, z1 - pad])
        Q, Nq = P[i0:i1, :2], Np[i0:i1, :2]
        if len(Q) < 20:
            continue
        for p in c['prims']:
            if p.get('fixed'):                               # (a piece of a whole round: moved to the scan as one, in one_circles)
                continue
            if p['kind'] == 'line':
                nrm = np.array([-p['d'][1], p['d'][0]])
                t0, t1 = sorted(((p['v0'] - p['p']) @ p['d'], (p['v1'] - p['p']) @ p['d']))
                w = Q - p['p']
                t, sd = w @ p['d'], w @ nrm
                mg = 0.4 if t1 - t0 > 2 else 0.0
                k = (t > t0 + mg) & (t < t1 - mg) & (np.abs(sd) < 0.8) & (np.abs(Nq @ nrm) > 0.85)
                k = _one_face(k, Nq @ nrm, sd)
                p['wall'] = bool(k.sum() >= 12)              # (2.206: the scan has a wall along this line; for solve_nodes)
                if k.sum() >= 12:
                    # 2.206: a wall drawn slanted (1 to 12 degrees) whose scan points all look square along one of the part's
                    # axes (its end was traced onto a piece too short to see, a 0.5 mm step beside a rounding) is laid
                    # through the middle of its points: snap() then turns it about that point, not about a traced end
                    # (0.1 mm off on a 5 mm wall). Its direction is set here only when snap() would leave it slanted: the
                    # other lines keep their traced direction until then (the part's main direction is found from those;
                    # a clip's whole build turned 0.2 degrees when they were set here).
                    sl_ = min(abs(p['d'][0]), abs(p['d'][1]))
                    if short and p['len'] <= 3.0 and 0.21 <= sl_ < 0.35 and 'shortdir' not in os.environ.get('OAK_OFF', ''):
                        # (1.7, 'shortdir': a wall up to 3 mm long drawn 12 to 20 degrees slanted whose scan points all look
                        # along one of the part's axes was traced across a corner. It is left as drawn here, arc_stub
                        # sets it; but it is told, so that the part's main direction is not found from it: four such
                        # pieces of 2 mm turned a square part by 0.04 degrees)
                        nn = Nq[k] / np.maximum(np.hypot(*Nq[k].T), 1e-9)[:, None]
                        nn = nn * np.sign(nn @ nrm)[:, None]
                        m_ = nn.mean(0)
                        m_ = m_ / max(float(np.hypot(*m_)), 1e-9)
                        if min(abs(m_[0]), abs(m_[1])) < 0.005 and math.degrees(float(np.sqrt(np.mean(np.minimum((nn @ np.array([-m_[1], m_[0]])) ** 2, 0.01))))) < 0.5:
                            p['across'] = True
                    if 'walldir' not in os.environ.get('OAK_OFF', '') and t1 - t0 > 0.8 and 0.0175 < sl_ < 0.21:
                        nn = Nq[k] / np.maximum(np.hypot(*Nq[k].T), 1e-9)[:, None]
                        nn = nn * np.sign(nn @ nrm)[:, None]
                        m_ = nn.mean(0)
                        m_ = m_ / max(float(np.hypot(*m_)), 1e-9)
                        spread = math.degrees(float(np.sqrt(np.mean(np.minimum((nn @ np.array([-m_[1], m_[0]])) ** 2, 0.01)))))
                        if min(abs(m_[0]), abs(m_[1])) < 0.005 and spread < 0.5:
                            turn_ = math.asin(sl_) > max(math.radians(2.0), min(math.radians(8.0), math.atan(0.35 / max(p['len'], 1e-6))))
                            new_ = Q[k].mean(0) + (float(np.median((Q[k] - Q[k].mean(0)) @ m_))) * m_
                            was_ = p['p'] + float(np.median(sd[k])) * nrm
                            # (where the old way lands within 0.005 mm of this it stays: a hair's difference only reshuffles what is built)
                            # (and only a wall up to 6 mm long: a long one that the points leave by more is a wall with a step in it)
                            if turn_ or (p['len'] <= 6.0 and abs(float((new_ - was_) @ nrm)) + abs(float((new_ - was_) @ p['d'])) * sl_ > 0.005):
                                if turn_:
                                    d_ = np.array([m_[1], -m_[0]])
                                    p['d'] = d_ * (1.0 if float(d_ @ p['d']) > 0 else -1.0)
                                p['p'] = new_
                                moved.append(float(np.median(sd[k])))
                                _wall_pts(p, Q, Nq)
                                continue
                    sh = float(np.median(sd[k]))
                    p['p'] = p['p'] + sh * nrm
                    moved.append(sh)
                    _wall_pts(p, Q, Nq)
                continue
            w = Q - p['c']
            rr = np.hypot(*w.T)
            k = (np.abs(rr - p['r']) < 0.8) & (np.abs((Nq * w).sum(1)) / np.maximum(rr, 1e-9) > 0.85)
            if p['kind'] == 'arc':                           # only its own sweep
                a0 = np.arctan2(*(p['pts'] - p['c']).T[::-1])
                mid = np.angle(np.exp(1j * a0).mean())
                half = np.abs(np.angle(np.exp(1j * (a0 - mid)))).max()
                k &= np.abs(np.angle(np.exp(1j * (np.arctan2(w[:, 1], w[:, 0]) - mid)))) < half
            k = _one_face(k, (Nq * w).sum(1), rr - p['r'])
            if k.sum() < 12:
                continue
            if p['kind'] == 'circle':                        # 2.109.1: how much of the wall's height the scan shows (a deep narrow hole: its mouth only)
                zs_ = P[i0:i1, 2][k]
                p['seen'] = [float(np.percentile(zs_, 90) - np.percentile(zs_, 10)), float(z1 - z0)]
            if p['kind'] == 'circle' and k.sum() >= 40:
                cc, r, _, _ = S.fit_circle(Q[k])
                if math.hypot(*(cc - p['c'])) < 0.6 and abs(r - p['r']) < 0.6:
                    moved.append(r - p['r'])
                    p['c'], p['r'] = cc, r
                    continue
            r = float(np.median(rr[k]))
            moved.append(r - p['r'])
            p['r'] = r
    return moved


def short_lines(chains, log=lambda s: None):
    """A straight piece under 2.5 mm between two long straight walls that meet at a real angle right there is a nick in
    the traced corner (or a chamfer too small to matter: added last, like a round): the two walls run on to their corner."""
    n = 0
    for c in chains:
        pr = c.get('prims') or []
        i = 0
        while len(pr) >= 3 and i < len(pr):
            if not c.get('closed') and (i == 0 or i == len(pr) - 1):
                i += 1
                continue
            q, p, r = pr[i - 1], pr[i], pr[(i + 1) % len(pr)]
            if p['kind'] == 'line' and q['kind'] == 'line' and r['kind'] == 'line' and q is not r:
                ln = lambda t: float(np.hypot(*(np.asarray(t['v1'], float) - np.asarray(t['v0'], float)))) if t.get('v0') is not None and t.get('v1') is not None else float(t.get('len') or 0)
                L = ln(p)
                x = _cross(q['d'], r['d'])
                if L < 2.5 and min(ln(q), ln(r)) >= max(8.0, 10.0 * L) and abs(x) > math.sin(math.radians(5)):
                    t = _cross(np.asarray(r['p'], float) - np.asarray(q['p'], float), r['d']) / x
                    X = np.asarray(q['p'], float) + t * np.asarray(q['d'], float)
                    mid = (np.asarray(p['v0'], float) + np.asarray(p['v1'], float)) / 2 if p.get('v0') is not None and p.get('v1') is not None else np.asarray(p['p'], float)
                    if float(np.hypot(*(X - mid))) < 3.0:
                        del pr[i]
                        n += 1
                        continue
            i += 1
    if n:
        log(f'{n} short straight pieces between two long walls left out (the walls meet at their corner)')
    return n


def snap(chains, log, axes=False, sides=False, true_=False):
    """What is meant to be the same is made the same: lines along the part's main directions (every 45 degrees), lines on
    one straight wall, circles and arcs about one centre, radii of one size, and bumps under 0.45 mm on a straight wall."""
    prims = [p for c in chains for p in c.get('prims') or []]
    lines = [p for p in prims if p['kind'] == 'line']
    fam = 0
    if lines:
        ang = np.array([math.atan2(p['d'][1], p['d'][0]) for p in lines])
        own_ = np.array([0.0 if p.get('across') else p['len'] for p in lines])   # (1.7: not from a short wall traced across a corner, see refine)
        t0 = np.angle(np.sum((own_ if own_.sum() > 0 else np.array([p['len'] for p in lines])) * np.exp(4j * ang))) / 4
        if 'dirtrue' not in os.environ.get('OAK_OFF', ''):  # 2.173: one wall drawn a few degrees off no longer turns all the others with it
            wl_ = np.array([p['len'] for p in lines])
            dv_ = np.abs(np.angle(np.exp(4j * (ang - t0))) / 4)
            in_ = dv_ < math.radians(2.0)
            # (add-on 1.5: this limit at 0.34 was tried for a plate with two slanted sides, 55 % of its outline along its axes.
            # It made a bed mount's sides build 8 points less close; the walls' own way ('wallpeak', below) does it instead.)
            if in_.sum() >= 2 and wl_[in_].sum() >= 0.6 * wl_.sum() and not in_.all():
                t1_ = np.angle(np.sum(wl_[in_] * np.exp(4j * ang[in_]))) / 4
                if os.environ.get('OAK_SDBG'):
                    print('SDBG main direction %.3f -> %.3f degrees' % (math.degrees(t0), math.degrees(t1_)))
                if abs(t1_ - t0) > math.radians(0.3):   # less than that is no wall drawn off: the walls' own scatter
                    # 2.183: one side of a part built from its sides: what is then within 0.3 degrees of the maps' own axes
                    # lies on them (0.02 degrees left hair-thin steps where this side's walls meet another side's: the
                    # race bracket, 155 -> 185 faces)
                    t0 = 0.0 if sides and SQUARE and abs(t1_) < math.radians(0.3) and 'dironaxis' not in os.environ.get('OAK_OFF', '') else t1_
        # Add-on 1.5 ('wallpeak'): the maps stand the way a quarter or more of the part's upright surface stands to a tenth
        # of a degree: the outlines' lines, traced to a few tenths, are squared to that and not to their own mean.
        # (add-on 1.6: from 0.06 degrees on, was 0.15: a house-shaped plate, square in its scan, was drawn 0.11 degrees turned
        # by its two roof lines, its floor's corners 0.06 off. Not nearer: the axes are known to be the walls' way to 0.03
        # degrees only, and from 0.02 on a joint drawn 0.037 degrees off lost its good build, 154 -> 172 faces.)
        if true_ and SQUARE and math.radians(0.06) <= abs(t0) < math.radians(2.0) and 'wallpeak' not in os.environ.get('OAK_OFF', ''):
            t0 = 0.0
        snap.t0 = float(t0)
        if axes and SQUARE and abs(t0) < math.radians(1.0):   # the maps are already turned to the part's walls: its axes are the main directions
            t0 = 0.0
        for p, a in zip(lines, ang):
            k = round((a - t0) / (math.pi / 4))
            # (a short line's direction is the least certain thing about it: one that leaves the main direction by
            # under a third of a mm over its length is along it)
            lim = max(math.radians(2.0), min(math.radians(8.0), math.atan(0.35 / max(p['len'], 1e-6)))) if SQUARE else math.radians(2.0)
            if abs(a - t0 - k * math.pi / 4) < lim and p['len'] > 1.0:
                p['d'] = np.array([math.cos(t0 + k * math.pi / 4), math.sin(t0 + k * math.pi / 4)])
        groups = []
        for p in sorted(lines, key=lambda p: -p['len']):
            a = math.atan2(p['d'][1], p['d'][0]) % math.pi
            rho = float(np.array([-math.sin(a), math.cos(a)]) @ p['p'])
            for g in groups:
                da = abs(a - g['a'])
                rho2 = rho
                if da > math.pi / 2:                         # the same direction across the 0 / 180 wrap: the normal flips
                    da, rho2 = math.pi - da, -rho
                if da < math.radians(0.6) and abs(rho2 - g['rho']) < 0.25:
                    g['m'].append(p)
                    break
            else:
                groups.append({'a': a, 'rho': rho, 'm': [p]})
        for g in groups:
            dirv = np.array([math.cos(g['a']), math.sin(g['a'])])
            nrm = np.array([-dirv[1], dirv[0]])
            ws = np.array([q['len'] for q in g['m']])
            rho = float((ws * np.array([float(nrm @ q['p']) for q in g['m']])).sum() / ws.sum())
            for q in g['m']:
                q['d'] = dirv if q['d'] @ dirv > 0 else -dirv
                q['p'] = q['p'] + (rho - float(nrm @ q['p'])) * nrm
        fam = len(groups)
    circ = [p for p in prims if p['kind'] in ('circle', 'arc')]
    if 'oneround' not in os.environ.get('OAK_OFF', ''):
        # 2.109.2: a round boss or recess that other faces cut into pieces is traced as two or three arcs, each with its
        # own centre and radius a millimetre apart (a short arc fixes neither well). Arcs whose centres and radii nearly
        # agree and whose points all lie on one circle are that circle; about a hole in its middle when there is one.
        on_own = lambda q: q['c'] + q['r'] * (np.asarray(q['pts'], float) - q['c']) / np.maximum(np.hypot(*(np.asarray(q['pts'], float) - q['c']).T), 1e-9)[:, None]
        arcs_ = [q for q in circ if q['kind'] == 'arc' and 5.0 <= q['r'] <= 30.0 and len(q.get('pts', [])) >= 3 and not q.get('round')]
        holes_ = [q for q in circ if q['kind'] == 'circle']
        used_ = set()
        for q in sorted(arcs_, key=lambda q: -len(q['pts'])):
            if id(q) in used_:
                continue
            fam_ = [x for x in arcs_ if id(x) not in used_ and math.hypot(*(x['c'] - q['c'])) < 1.8 and abs(x['r'] - q['r']) < 1.3]
            if len(fam_) < 2:
                continue
            pts_ = np.vstack([on_own(x) for x in fam_])
            c_, r_, rms_, mx_ = _S().fit_circle(pts_)
            if not (mx_ < 0.45 and abs(r_ - q['r']) < 1.3):
                continue
            ang_ = np.unique(np.floor((np.arctan2(*(pts_ - c_).T[::-1]) + math.pi) / (2 * math.pi) * 36).astype(int))
            if len(ang_) < 15:                               # together at least 150 degrees of the circle
                continue
            for h_ in holes_:                                # about the hole in its middle
                if math.hypot(*(h_['c'] - c_)) < 0.6 and h_['r'] < r_ - 1.0:
                    d_ = np.hypot(*(pts_ - h_['c']).T)
                    if np.abs(d_ - d_.mean()).max() < 0.5:
                        c_, r_ = np.asarray(h_['c'], float), float(d_.mean())
                    break
            for x in fam_:
                x['c'], x['r'], x['one'] = np.asarray(c_, float), float(r_), True
                used_.add(id(x))
    groups = []
    for p in sorted(circ, key=lambda p: (p['kind'] != 'circle', -p['r'])):
        for g in groups:
            if math.hypot(*(p['c'] - g['c'])) < 0.35 and abs(p['r'] - g['r']) < 0.25:
                g['m'].append(p)
                break
        else:
            groups.append({'c': p['c'], 'r': p['r'], 'm': [p]})
    for g in groups:
        full = [q for q in g['m'] if q['kind'] == 'circle'] or g['m']
        c, r = np.mean([q['c'] for q in full], 0), float(np.mean([q['r'] for q in full]))
        for q in g['m']:
            q['c'], q['r'] = c, r
    for kind in ('arc', 'circle'):                           # equal sizes: radii that agree within 0.3 mm
        run = []
        # (2.210: whole round holes within 0.1 mm: holes of d 2.2 and d 2.6 on one part were drawn as five of d 2.52)
        same_ = 0.1 if kind == 'circle' and 'holefam' not in os.environ.get('OAK_OFF', '') else 0.3
        for g in sorted((g for g in groups if all(q['kind'] == kind for q in g['m'])), key=lambda g: g['m'][0]['r']) + [None]:
            if g is not None and (not run or g['m'][0]['r'] - run[0]['m'][0]['r'] < same_):
                run.append(g)
                continue
            if len(run) > 1:
                r = float(np.mean([q['m'][0]['r'] for q in run]))
                for q in run:
                    for x in q['m']:
                        x['r'] = r
            run = [g] if g is not None else []
    bumps = 0
    for c in chains:
        P = c.get('prims') or []
        i = 0
        while i < len(P) - 2:
            a, merged = P[i], False
            if a['kind'] == 'line':
                nrm = np.array([-a['d'][1], a['d'][0]])
                for j in range(min(len(P) - 1, i + 5), i + 1, -1):
                    b = P[j]
                    if b['kind'] != 'line' or abs(_cross(a['d'], b['d'])) > math.sin(math.radians(2)) or a['d'] @ b['d'] < 0 or abs((b['p'] - a['p']) @ nrm) > 0.3:
                        continue
                    mid = P[i + 1:j]
                    pts = np.vstack([np.vstack([q['v0'], q['v1']] + ([q['pts']] if q['kind'] == 'arc' else [])) for q in mid])
                    run_len = sum(q['len'] if q['kind'] == 'line' else float(np.hypot(*np.diff(q['pts'], axis=0).T).sum()) for q in mid)
                    if np.abs((pts - a['p']) @ nrm).max() < 0.45 and run_len < 8.0:
                        w0, w1 = a['len'], b['len']
                        a.update(p=(a['p'] * w0 + b['p'] * w1) / (w0 + w1), len=w0 + w1 + math.hypot(*(b['v0'] - a['v1'])), v1=b['v1'])
                        del P[i + 1:j + 1]
                        bumps += 1
                        merged = True
                        break
            if not merged:
                i += 1
    nfam = radius_families(chains) if FAMILIES else 0
    log(f'{len(lines)} lines on {fam} walls, {len(circ)} circles and arcs about {len(groups)} centres, {bumps} bumps flattened' + (f', arcs share {nfam} radii' if nfam else ''))


FAMILIES = 'families' in os.environ.get('OAK_ON', '')             # (trial: arcs share a few radii; radii hold, but more faces so far)
STRIPS = 'strips' not in os.environ.get('OAK_OFF', '')
WALLS = 'walls' not in os.environ.get('OAK_OFF', '')              # a thin wall that stands out over both its sides is kept
ONEFACE = 'oneface' not in os.environ.get('OAK_OFF', '')          # level faces that fail are mended one at a time
NODEBACK = 'nodeback' not in os.environ.get('OAK_OFF', '')        # a corner solved far off goes back to the cells' corner before lines are given up
ROUNDANY = 'roundany' not in os.environ.get('OAK_OFF', '')        # a round body lying in any direction is added whole
RIBS = 'ribs' not in os.environ.get('OAK_OFF', '')                # a thin straight rib is a centre line, one width and a side profile
EDGES = 'edges' not in os.environ.get('OAK_OFF', '')              # a narrow rounded band along an edge is an edge treatment, drawn sharp
SHOULDER = 'shoulder' not in os.environ.get('OAK_OFF', '')        # a narrow sloping band around a small flat face is a boss's edge
ROUND = 'round' not in os.environ.get('OAK_OFF', '')
BENDS = 'bends' not in os.environ.get('OAK_OFF', '')              # a free-form body leaves a level along one straight line
MATES = 'mates' not in os.environ.get('OAK_OFF', '')              # a rough steep face along a steep plane of the other side is its mate
FAMILY_TOL = float(os.environ.get('OAK_FAMTOL', '0.4'))


def radius_families(chains, tol=None):
    """A designed part has a few radii, used again and again; a scan gives every arc its own. The radius that the most
    arc length can take (each arc drawn again with it, its points within `tol`) becomes one size for all of those arcs,
    then the next for the arcs left. Returns the number of shared radii."""
    tol = FAMILY_TOL if tol is None else tol
    arcs = [p for c in chains for p in (c.get('prims') or []) if p['kind'] == 'arc' and len(p.get('pts', [])) >= 5]

    def again(p, r):
        pts, c = np.asarray(p['pts'], float), np.asarray(p['c'], float).copy()
        for _ in range(25):
            d = pts - c
            dist = np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)
            step = np.linalg.lstsq(-d / dist[:, None], r - dist, rcond=None)[0]
            c = c + step
            if math.hypot(*step) < 1e-7:
                break
        return c, float(np.abs(np.hypot(*(pts - c).T) - r).max())
    length = lambda p: float(np.hypot(*np.diff(np.asarray(p['pts'], float), axis=0).T).sum())
    todo, fams = list(arcs), 0
    while len(todo) > 1:
        best = None
        for r in sorted({round(p['r'], 1) for p in todo}):
            ok = [p for p in todo if abs(p['r'] - r) < 0.25 * r and again(p, r)[1] <= tol]
            score = sum(length(p) for p in ok)
            if len(ok) > 1 and (best is None or score > best[0]):
                best = (score, r, ok)
        if best is None:
            break
        w = np.array([length(p) for p in best[2]])
        rs = np.array([p['r'] for p in best[2]])
        r = round(float(rs[np.argsort(rs)][np.searchsorted(np.cumsum(w[np.argsort(rs)]), w.sum() / 2)]) * 20) / 20
        took = []
        for p in best[2]:
            c, err = again(p, r)
            if err <= tol:
                p['c'], p['r'] = c, float(r)
                took.append(p)
        if len(took) < 2:
            todo = [p for p in todo if not any(p is q for q in best[2])]
            continue
        fams += 1
        todo = [p for p in todo if not any(p is q for q in took)]
    if os.environ.get('OAK_DBGF'):
        open(os.environ['OAK_DBGF'], 'a').write(f"{fams} families, {len(arcs) - len(todo)} of {len(arcs)} arcs: " + ' '.join(f"{p['r']:.2f}" for p in sorted(arcs, key=lambda p: p['r'])) + '\n')
    return fams


SQ_ONLY = 'anycorner' in os.environ.get('OAK_OFF', '')         # (off: a chord is made round between square walls only, r up to 6)


def sharpen(chains, P, log, Np=None):
    """A short piece across the corner of two straight walls is the height map's blur of a sharp corner when the scan
    itself has points at the corner (a round of 1 mm keeps the scan 0.4 mm away from it): the piece is taken out and the
    walls meet."""
    order = np.argsort(P[:, 2])
    P = P[order]
    up = None if Np is None else np.abs(np.asarray(Np)[order][:, 2]) < 0.3   # 2.109.1: points of upright walls (not of a rounded top edge)
    cuts = rounds = 0
    for c in chains:
        Q = c.get('prims') or []
        if not c.get('walls'):
            continue
        z0, z1 = min(w[0] for w in c['walls']), max(w[1] for w in c['walls'])
        i0, i1 = np.searchsorted(P[:, 2], [z0, z1])
        W = P[i0:i1, :2]
        if 'chords' not in os.environ.get('OAK_OFF', ''):
            # 2.109.1: a round drawn as two or three short chords between two long square walls (a horn where two rounds
            # run out on one edge) is tried as one chord; it stays so only when the scan says round (or sharp) below.
            plen = lambda p_: p_['len'] if p_['kind'] == 'line' else float(np.hypot(*np.diff(p_['pts'], axis=0).T).sum())
            long_ = lambda p_: p_['kind'] == 'line' and p_['len'] >= 4.0
            j = 0
            while j < len(Q) - 1:
                n_ = 0
                while j + n_ < len(Q) and n_ < 4 and not long_(Q[j + n_]) and not Q[j + n_].get('hull') and plen(Q[j + n_]) < (14.0 if Q[j + n_]['kind'] == 'arc' else 4.0):
                    n_ += 1
                ok = 2 <= n_ <= 3 and sum(plen(p_) for p_ in Q[j:j + n_]) < (20.0 if any(p_['kind'] == 'arc' for p_ in Q[j:j + n_]) else 8.0)
                if ok:
                    lo_, hi_ = (Q[j - 1] if j > 0 else None), (Q[j + n_] if j + n_ < len(Q) else None)
                    if c['closed'] and (lo_ is None or hi_ is None):
                        ok = False
                    ends_ = [p_ for p_ in (lo_, hi_) if p_ is not None]
                    ok = ok and bool(ends_) and all(long_(p_) for p_ in ends_) and (len(ends_) < 2 or abs(_cross(lo_['d'], hi_['d'])) > 0.97)
                if ok:
                    v0_, v1_ = np.asarray(Q[j]['v0'], float), np.asarray(Q[j + n_ - 1]['v1'], float)
                    ln_ = float(np.hypot(*(v1_ - v0_)))
                    if ln_ > 1.0:
                        Q[j:j + n_] = [{'kind': 'line', 'p': v0_, 'd': (v1_ - v0_) / ln_, 'len': ln_, 'v0': v0_, 'v1': v1_, 'chords': Q[j:j + n_]}]
                    j += 1
                else:
                    j += max(1, n_)
        i = 0
        while len(Q) >= 2 and i < len(Q):
            a, q, b = Q[i - 1], Q[i], Q[(i + 1) % len(Q)]
            if q.get('hull'):                                # (2.137: a sloping face of the whole part seen edge-on, known as a plane)
                i += 1
                continue
            edge = not c['closed'] and (i == 0 or i == len(Q) - 1)
            lone = False
            if edge and q['kind'] in ('line', 'arc') and (q['len'] if q['kind'] == 'line' else float(np.hypot(*np.diff(q['pts'], axis=0).T).sum())) < 8.0 and len(Q) >= 2:
                # 2.99.1: the piece ends its chain at a junction; the wall it runs into there belongs to another chain
                end = q['v0'] if i == 0 else q['v1']
                far = [p_ for c2 in chains if c2 is not c for p_ in (c2.get('prims') or []) if p_['kind'] == 'line' and p_['len'] > 2.0
                       and min(math.hypot(*(p_['v0'] - end)), math.hypot(*(p_['v1'] - end))) < 0.6]
                near = Q[1] if i == 0 else Q[i - 1]
                far = [p_ for p_ in far if near['kind'] == 'line' and near['len'] > 2.0 and abs(_cross(near['d'], p_['d'])) > 0.97]
                if far:
                    a, b, edge = (far[0], near, False) if i == 0 else (near, far[0], False)
                    lone = True
            if (not edge and q['kind'] in ('line', 'arc') and a['kind'] == 'line' and b['kind'] == 'line' and a['len'] > 2.0 and b['len'] > 2.0
                    and abs(_cross(a['d'], b['d'])) > 0.5):
                pts = np.vstack([q['v0'], q['v1']] + ([q['pts']] if q['kind'] == 'arc' else [(q['v0'] + q['v1']) / 2]))
                qlen = q['len'] if q['kind'] == 'line' else float(np.hypot(*np.diff(q['pts'], axis=0).T).sum())
                off = np.minimum(np.abs((pts - a['p']) @ np.array([-a['d'][1], a['d'][0]])), np.abs((pts - b['p']) @ np.array([-b['d'][1], b['d'][0]])))
                x = a['p'] + (_cross(b['p'] - a['p'], b['d']) / _cross(a['d'], b['d'])) * a['d']
                if not lone and len(Q) > 3 and qlen < 3.5 and off.max() < 0.6 and len(W) and (np.hypot(*(W - x).T) < 0.3).sum() >= max(4, 2e-4 * len(W)):
                    del Q[i]
                    cuts += 1
                    continue
                # 2.99.1: or the corner is rounded and the round was drawn as a chord (a round of about 2 mm at 0.3 mm
                # cells). The scan's points in the corner say so: at distances u and v from the two walls a point
                # of a round of radius r has r = u + v + sqrt(2 u v).
                wide = bool(q.get('chords')) and any(p_['kind'] == 'arc' for p_ in q['chords'])   # a round drawn as an arc and its chords
                if qlen < (17.0 if wide else 8.0 if SQ_ONLY else 11.0) and abs(_cross(a['d'], b['d'])) > (0.97 if SQ_ONLY else 0.5) and len(W):
                    na, nb = np.array([-a['d'][1], a['d'][0]]), np.array([-b['d'][1], b['d'][0]])
                    mid = (q['v0'] + q['v1']) / 2 if q['kind'] == 'line' else q['pts'][len(q['pts']) // 2]
                    sa, sb = math.copysign(1.0, (mid - a['p']) @ na), math.copysign(1.0, (mid - b['p']) @ nb)
                    Wz = P[i0:i1][(P[i0:i1, 2] > z0 + 0.3) & (P[i0:i1, 2] < z1 - 0.3)][:, :2] if z1 - z0 > 1.2 else W
                    if up is not None and z1 - z0 > 1.2:
                        Wu = P[i0:i1][(P[i0:i1, 2] > z0 + 0.3) & (P[i0:i1, 2] < z1 - 0.3) & up[i0:i1]][:, :2]
                        if len(Wu) >= 0.3 * len(Wz):
                            Wz = Wu
                    u, v = sa * ((Wz - a['p']) @ na), sb * ((Wz - b['p']) @ nb)
                    lim_ = 0.3 if wide else 0.08             # (a wall line a tenth off puts the whole wall in the corner)
                    k = (u > lim_) & (v > lim_) & (u < 1.2 * qlen) & (v < 1.2 * qlen)
                    if k.sum() >= 12:
                        # 2.109.1: walls at any angle from 30 to 150 degrees (a window with slanted sides). The round's
                        # centre lies on the corner's middle line, r / cos(half the angle between the walls' inward
                        # directions) from the corner; for square walls this is r = u + v + sqrt(2 u v).
                        ia_, ib_ = sa * na, sb * nb
                        cf_ = float(np.clip(ia_ @ ib_, -1, 1))
                        kk_ = 1.0 / math.sqrt((1 + cf_) / 2)
                        bis_ = (ia_ + ib_) / np.linalg.norm(ia_ + ib_)
                        w_ = Wz[k] - x
                        wb_ = w_ @ bis_
                        rr = (kk_ * wb_ + np.sqrt(np.maximum(kk_ ** 2 * wb_ ** 2 - (kk_ ** 2 - 1) * (w_ ** 2).sum(1), 0.0))) / (kk_ ** 2 - 1)
                        r = float(np.median(rr))
                        # (add-on 1.6, 'cornermax': up to 8.25, was 8.0: a corner of exactly r 8 measured 7.996 or 8.001 by the
                        # hair its walls were drawn at, and was made round or left as traced, r 8.12, by that hair)
                        if 1.2 <= r <= (12.0 if wide else 6.0 if SQ_ONLY else 8.0 if 'cornermax' in os.environ.get('OAK_OFF', '') else 8.25) and 0.5 * r * (1 if SQ_ONLY else math.sqrt(1 - cf_)) < qlen < 2.2 * r and (np.abs(rr - r) < (0.2 if SQ_ONLY else max(0.2, 0.06 * r))).mean() > (0.6 if wide else 0.75):
                            cen = x + r * kk_ * bis_
                            # 2.138.2: or it is what it was drawn as, a straight face across the corner (a chamfer between
                            # walls at a wide angle lies within 0.2 of such a round almost everywhere: a clip's nose,
                            # chamfered from both sides, came out as a half round). The scan's points say which.
                            flat_ = False
                            if q['kind'] == 'line' and 'straightcut' not in os.environ.get('OAK_OFF', ''):
                                dq_ = (q['v1'] - q['v0']) / max(float(np.hypot(*(q['v1'] - q['v0']))), 1e-9)
                                e_l = float(np.sqrt(np.mean(((Wz[k] - q['v0']) @ np.array([-dq_[1], dq_[0]])) ** 2)))
                                e_a = float(np.sqrt(np.mean((np.hypot(*(Wz[k] - cen).T) - r) ** 2)))
                                flat_ = e_l < 0.1 and e_l < 0.5 * e_a
                            if not flat_:
                                t0, t1 = cen - r * sa * na, cen - r * sb * nb
                                a0, a1 = math.atan2(*(t0 - cen)[::-1]), math.atan2(*(t1 - cen)[::-1])
                                da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
                                arc = np.array([cen + r * np.array([math.cos(a0 + f * da), math.sin(a0 + f * da)]) for f in (0, 0.25, 0.5, 0.75, 1)])
                                Q[i] = {'kind': 'arc', 'c': cen, 'r': r, 'pts': arc, 'v0': t0, 'v1': t1, 'round': True}
                                rounds += 1
            if i < len(Q) and Q[i] is q and q.get('chords'):   # neither sharp nor round: as it was drawn
                Q[i:i + 1] = q['chords']
                i += len(q['chords']) - 1
            i += 1
    if cuts:
        log(f'{cuts} corners made sharp (the scan has points at the corner)')
    if rounds:
        log(f'{rounds} corners drawn as a chord made round (the scan is round there)')


def arc_stub(chains, P, Np, log=lambda s: None):
    """Add-on 1.7: a quarter round of the outline between two walls that run side by side is the rounded corner of the
    far wall and a short wall square to both, which the height map was too coarse to show (half a millimetre of wall
    between a gap and an opening's rounded corner): the round was drawn with a guessed size from the near wall's end,
    and the near wall slanted towards it. Where the scan has that short wall (points on one line whose normals look
    along the two walls), it is drawn, and the round is the corner's own, its size from the scan's points in it."""
    if 'arcstub' in os.environ.get('OAK_OFF', ''):
        return 0
    side = np.abs(Np[:, 2]) < 0.3
    P, Np = P[side], Np[side]
    order = np.argsort(P[:, 2])
    P, Np = P[order], Np[order]
    done = 0
    for c in chains:
        Q = c.get('prims') or []
        if not c.get('walls') or len(Q) < 3:
            continue
        z0, z1 = min(w[0] for w in c['walls']), max(w[1] for w in c['walls'])
        pad = 0.3 if z1 - z0 > 1.2 else 0.0
        i0, i1 = np.searchsorted(P[:, 2], [z0 + pad, z1 - pad])
        W, Wn = P[i0:i1, :2], Np[i0:i1, :2]
        if len(W) < 30:
            continue
        Wn = Wn / np.maximum(np.hypot(*Wn.T), 1e-9)[:, None]
        # ('shortdir': a wall up to 3 mm long that was traced across a corner stands 12 to 20 degrees slanted, which the
        # squaring of the outlines leaves alone. It is set along the longest wall of its outline, or square to it, when
        # its own scan points look that way and lie on one line there within 0.03)
        lines_ = [q_ for q_ in Q if q_['kind'] == 'line' and not q_.get('hull')]
        ref = max(lines_, key=lambda q_: float(q_.get('len', 0.0)))['d'] if lines_ else None
        for near in (lines_ if ref is not None and 'shortdir' not in os.environ.get('OAK_OFF', '') else []):
            if float(near.get('len', 9.0)) > 3.0 or near.get('v0') is None or near.get('v1') is None:
                continue
            da = np.asarray(near['d'], float)
            for ax in (np.asarray(ref, float), np.array([-ref[1], ref[0]], float)):
                if not (0.2 < abs(_cross(da, ax)) < 0.35):
                    continue
                d2 = ax * math.copysign(1.0, float(da @ ax))
                n2 = np.array([-d2[1], d2[0]])
                np_ = np.asarray(near['p'], float)
                ta_, tb_ = sorted((float((np.asarray(near['v0'], float) - np_) @ d2), float((np.asarray(near['v1'], float) - np_) @ d2)))
                w2 = W - np_
                kn = (np.abs(Wn @ n2) > 0.95) & (w2 @ d2 > ta_) & (w2 @ d2 < tb_) & (np.abs(w2 @ n2) < 0.8)
                if kn.sum() < 12:
                    continue
                off_ = float(np.median((w2 @ n2)[kn]))
                if float(np.median(np.abs((w2 @ n2)[kn] - off_))) > 0.03:
                    continue
                # (its own wall: between the line's two traced ends, not a wall that stands beside them)
                oa_, ob_ = sorted((float((np.asarray(near['v0'], float) - np_) @ n2), float((np.asarray(near['v1'], float) - np_) @ n2)))
                if not (oa_ - 0.05 <= off_ <= ob_ + 0.05):
                    continue
                np_ = np_ + off_ * n2
                # (one wall is one place: another line of the outlines running the same way within 0.05 gives its own)
                for ch2 in chains:
                    o2 = [float((np.asarray(q2['p'], float) - np_) @ n2) for q2 in (ch2.get('prims') or []) if q2 is not near
                          and q2['kind'] == 'line' and abs(_cross(q2['d'], d2)) < 1e-3 and abs(float((np.asarray(q2['p'], float) - np_) @ n2)) < 0.05]
                    if o2:
                        np_ = np_ + min(o2, key=abs) * n2
                        break
                near['d'], near['p'] = d2, np_
                break
        i = 0
        while i < len(Q):
            q = Q[i]
            i += 1
            if q['kind'] != 'arc' or q.get('round') or q.get('fixed') or q.get('hull') or q.get('pts') is None or len(q['pts']) < 3:
                continue
            k_ = i - 1
            if not c.get('closed') and (k_ == 0 or k_ == len(Q) - 1):
                continue
            qa, qb = Q[k_ - 1], Q[(k_ + 1) % len(Q)]
            if qa is q or qb is q or qa is qb or qa['kind'] != 'line' or qb['kind'] != 'line' or abs(_cross(qa['d'], qb['d'])) > 0.05:
                continue
            ang = np.unwrap(np.arctan2(*(np.asarray(q['pts']) - q['c']).T[::-1]))
            if not (math.radians(50) < float(ang.max() - ang.min()) < math.radians(130)) or not (1.2 <= float(q['r']) <= 12.0):
                continue
            qlen = float(np.hypot(*np.diff(q['pts'], axis=0).T).sum())
            for near, far, first in ((qa, qb, True), (qb, qa, False)):
                if far['len'] < 2.0 or near.get('hull') or far.get('hull'):
                    continue
                da = np.asarray(near['d'], float)
                np_ = np.asarray(near['p'], float)
                if abs(_cross(da, far['d'])) > 0.05:
                    continue
                na = np.array([-da[1], da[0]])
                D = float((far['p'] - np_) @ na)
                u = na * math.copysign(1.0, D)               # from the near wall towards the far one
                D = abs(D)
                e = np.asarray(q['v0'] if first else q['v1'], float)
                w_ = W - np_
                tu, ts = w_ @ u, w_ @ da
                k = (np.abs(Wn @ da) > 0.95) & (tu > 0.05) & (tu < min(D, 3.0)) & (np.abs((W - e) @ da) < 1.0)
                k0 = k & (tu < 0.5)                          # (the first half millimetre off the near wall: the short wall alone, before the round's own points, which look the same way where it begins)
                if k0.sum() < 8:
                    continue
                s0 = float(np.median(ts[k0]))
                if float(np.median(np.abs(ts[k0] - s0))) > 0.03:
                    continue
                k2 = k & (np.abs(ts - s0) < 0.05)
                if k2.sum() < 12 or float(np.percentile(tu[k2], 95) - np.percentile(tu[k2], 5)) < 0.2:
                    continue
                x = np_ + s0 * da + D * u                # where the short wall's line meets the far wall's
                fe = np.asarray(q['v1'] if first else q['v0'], float)
                db = np.asarray(far['d'], float)
                wd = db * math.copysign(1.0, float((fe - x) @ db))   # along the far wall, away from that corner
                uu, vv = (W - x) @ wd, (W - x) @ (-u)
                kc = (uu > 0.08) & (vv > 0.08) & (uu < 1.2 * qlen) & (vv < 1.2 * qlen)
                if kc.sum() < 12:
                    continue
                rr = uu[kc] + vv[kc] + np.sqrt(2.0 * uu[kc] * vv[kc])
                r = float(np.median(rr))
                if not (1.2 <= r <= 12.0) or abs(r - float(q['r'])) > 0.3 * r or (np.abs(rr - r) < max(0.2, 0.05 * r)).mean() < 0.7 or D - r < 0.15 or D - r > 3.0:
                    continue
                cen = x - r * u + r * wd
                ta, tb = x - r * u, x + r * wd               # the round's ends on the short wall and on the far wall
                a0, a1 = math.atan2(*(ta - cen)[::-1]), math.atan2(*(tb - cen)[::-1])
                da_ = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
                pts = np.array([cen + r * np.array([math.cos(a0 + f * da_), math.sin(a0 + f * da_)]) for f in (0, 0.25, 0.5, 0.75, 1)])
                ps = np_ + s0 * da
                stub = {'kind': 'line', 'p': (ps + ta) / 2, 'd': u.copy(), 'len': D - r, 'v0': ps, 'v1': ta, 'wall': True, 'stub': True}
                arc = {'kind': 'arc', 'c': cen, 'r': r, 'pts': pts, 'v0': ta, 'v1': tb, 'round': True}
                if first:
                    near['v1'] = ps
                    Q[k_:k_ + 1] = [stub, arc]
                else:
                    near['v0'] = ps
                    stub['d'], stub['v0'], stub['v1'] = -u, ta, ps
                    arc['pts'], arc['v0'], arc['v1'] = pts[::-1].copy(), tb, ta
                    Q[k_:k_ + 1] = [arc, stub]
                try:
                    _wall_pts(stub, W, Wn)
                except Exception:
                    pass
                i += 1
                done += 1
                log('   a short wall of %.2f mm between a wall and the rounded corner beside it (r %.2f): drawn, and the corner with its own size' % (D - r, r))
                break
    return done


def tangent(chains):
    """An arc that runs into a straight wall smoothly (within 0.3 mm) is made to do so exactly: between two such walls
    it is the round of its radius in their corner, next to one its centre moves square to that wall."""
    for c in chains:
        Q = c.get('prims') or []
        n = len(Q)
        for i, q in enumerate(Q):
            if q['kind'] != 'arc':
                continue
            nb = []
            for j in ((i - 1, i + 1) if c['closed'] else [k for k in (i - 1, i + 1) if 0 <= k < n]):
                a = Q[j % n]
                if a is q or a['kind'] != 'line':
                    continue
                nrm = np.array([-a['d'][1], a['d'][0]])
                dist = float((q['c'] - a['p']) @ nrm)
                if abs(abs(dist) - q['r']) < 0.3:
                    nb.append((a, nrm, math.copysign(1.0, dist), dist))
            if len(nb) == 2 and abs(_cross(nb[0][0]['d'], nb[1][0]['d'])) > 0.2:
                M = np.array([nb[0][1], nb[1][1]])
                v = np.array([nb[0][1] @ nb[0][0]['p'] + nb[0][2] * q['r'], nb[1][1] @ nb[1][0]['p'] + nb[1][2] * q['r']])
                x = np.linalg.solve(M, v)
                if math.hypot(*(x - q['c'])) < 0.6:
                    q['c'] = x
                    continue
            if nb:
                a, nrm, sg, dist = nb[0]
                q['c'] = q['c'] + (sg * q['r'] - dist) * nrm


def _along(arc, d, at):
    """Does the arc leave the point `at` nearly along the direction d (a wall that runs on into a round one)?"""
    rad = np.asarray(at, float) - arc['c']
    n = math.hypot(*rad)
    return n > 1e-9 and abs(float(rad @ d)) / n < math.sin(math.radians(25.0))


ONE_NODES = 'onenodes' not in os.environ.get('OAK_OFF', '')
_ONE_N = [0]
_ONE_SKIP = [False]


def edge_on_lines(chains, m, log=lambda s: None):
    """2.137: a wall that is a sloping face of the whole part seen edge-on (m['edge_on']: [(normal, offset)]) was fitted
    a hair off the face's own plane. It is laid half a millimetre out past the plane, along it, before the corners are
    solved: the plane's cut then makes the face, and the walls beside it stay on their own lines."""
    k = 0
    for n2, dd in m.get('edge_on') or []:
        for c in chains:
            for p in c.get('prims') or []:
                if p['kind'] != 'line' or p['len'] < 1.0 or abs(float(p['d'] @ n2)) > 0.07 or abs(float(p['p'] @ n2) - dd) > (0.75 if p.get('hull') else 0.5):
                    continue                                 # (within 4 degrees and half a millimetre: the same face)
                t = np.array([-n2[1], n2[0]])
                p['d'] = t if float(t @ p['d']) > 0 else -t
                p['p'] = p['p'] + n2 * (dd + 0.5 - float(p['p'] @ n2))
                k += 0 if p.get('hull') else 1
                p['hull'] = True                             # (sharpen leaves it: no blur of a corner and no round)
    if k:
        log(f'{k} walls that are a sloping face of the whole part seen edge-on laid out past its plane')


def solve_nodes(chains, corner_xy, onto_round=False, steps=False):
    """Where the chains that meet at a junction end: on the lines that arrive there."""
    inc = {}
    for c in chains:
        if not c['closed']:
            inc.setdefault(c['pts'][0], []).append((c, 0))
            inc.setdefault(c['pts'][-1], []).append((c, -1))
    pos = {}
    for node, lst in inc.items():
        raw = corner_xy(node)
        x = raw
        Ls = [(p['p'], p['d'], p['len']) for p in (c['prims'][s] for c, s in lst if c.get('prims')) if p['kind'] == 'line' and p['len'] > 0.8]
        dirs = []
        for p, d, L in sorted(Ls, key=lambda q: -q[2]):       # one of each line that arrives
            if all(abs(_cross(d, e[1])) > math.sin(math.radians(10)) or abs((p - e[0]) @ np.array([-e[1][1], e[1][0]])) > 0.3 for e in dirs):
                dirs.append((p, d))
        if dirs:
            M, v = np.zeros((2, 2)), np.zeros(2)
            for p, d in dirs:
                nrm = np.array([-d[1], d[0]])
                M += np.outer(nrm, nrm)
                v += nrm * (nrm @ p)
            if np.linalg.eigvalsh(M)[0] > 0.03:
                x = np.linalg.solve(M, v)
            else:                                            # all along one direction: onto that line
                x = dirs[0][0] + ((raw - dirs[0][0]) @ dirs[0][1]) * dirs[0][1]
                for q in (c['prims'][s] for c, s in lst if c.get('prims')) if onto_round else []:   # a wall that runs into a round one ends on its circle
                    al_ = q['kind'] == 'arc' and _along(q, dirs[0][1], raw)
                    one_ = bool(q.get('one')) and ONE_NODES and not _ONE_SKIP[0] and not al_ and max(L_ for _, _, L_ in Ls) >= 3.0     # (a wall that cuts a cut-up round ends on its circle too)
                    if q['kind'] != 'arc' or q['r'] < (1.0 if q.get('fixed') and one_ else 3.0) or not (one_ or al_):   # (2.116: a small whole round too)
                        continue
                    foot = dirs[0][0] + ((q['c'] - dirs[0][0]) @ dirs[0][1]) * dirs[0][1]
                    dist = math.hypot(*(q['c'] - foot))
                    if dist < q['r'] + (0.0 if one_ else 0.3):
                        h = math.sqrt(max(q['r'] ** 2 - dist ** 2, 0.0))
                        x1, x2 = foot + h * dirs[0][1], foot - h * dirs[0][1]
                        xn = x1 if math.hypot(*(x1 - raw)) < math.hypot(*(x2 - raw)) else x2
                        if math.hypot(*(xn - raw)) < 1.5:
                            if one_:
                                _ONE_N[0] += 1
                            x = xn
                            break
            if math.hypot(*(x - raw)) > 1.5:
                x = raw
                for q in (c['prims'][s] for c, s in lst if c.get('prims')) if onto_round else []:   # the longest wall and a round one that
                    if q['kind'] != 'arc' or q['r'] < 3.0 or not _along(q, dirs[0][1], raw):       # arrive: where they cross
                        continue
                    foot = dirs[0][0] + ((q['c'] - dirs[0][0]) @ dirs[0][1]) * dirs[0][1]
                    dist = math.hypot(*(q['c'] - foot))
                    if abs(dist - q['r']) < 0.3 and math.hypot(*(foot - raw)) < 0.5 * q['r']:
                        x = foot                             # the wall touches the round one: it ends where it touches
                        break
                    if dist < q['r']:
                        h = math.sqrt(q['r'] ** 2 - dist ** 2)
                        x1, x2 = foot + h * dirs[0][1], foot - h * dirs[0][1]
                        xn = x1 if math.hypot(*(x1 - raw)) < math.hypot(*(x2 - raw)) else x2
                        if math.hypot(*(xn - raw)) < 1.5:
                            x = xn
                            break
            # 2.99.1: a round that ends its chain here and runs smoothly into an arriving wall ends where it touches it
            for q in (c['prims'][s] for c, s in lst if c.get('prims')):
                if q['kind'] != 'arc' or not q.get('round'):
                    continue
                for p, d in dirs:
                    foot = p + ((q['c'] - p) @ d) * d
                    if abs(math.hypot(*(q['c'] - foot)) - q['r']) < 0.3 and math.hypot(*(foot - raw)) < 1.5 + q['r']:
                        # 2.206: at a real corner of two arriving walls the wall runs on past where the round touches
                        # it (a step too short to trace): the corner stays, and the round gets that short piece of wall
                        if len(dirs) >= 2 and 0.05 < math.hypot(*(foot - x)) < 1.5 and abs((x - p) @ np.array([-d[1], d[0]])) < 0.02 and np.linalg.eigvalsh(M)[0] > 0.03 \
                                and 'cornerstub' not in os.environ.get('OAK_OFF', ''):
                            for c_, s_ in lst:
                                if c_.get('prims') and c_['prims'][s_] is q:
                                    e_ = (x - foot) / math.hypot(*(x - foot))
                                    st_ = {'kind': 'line', 'p': foot.copy(), 'd': e_ if s_ == -1 else -e_, 'len': float(math.hypot(*(x - foot))), 'stub': True,
                                           'v0': foot.copy() if s_ == -1 else x.copy(), 'v1': x.copy() if s_ == -1 else foot.copy()}
                                    c_['prims'] = c_['prims'] + [st_] if s_ == -1 else [st_] + c_['prims']
                            continue
                        x = foot
            # 2.206: three walls meet, two of them side by side 0.3 to 3 mm apart and the third square to them: the
            # step between the two is too short to trace (the end of a lip beside a gap), and one corner for all three
            # drew a wall slanted. The corner is where the third wall meets the nearer one; the further one gets the
            # step, along the third wall's line. Only when the scan shows a wall along both and the step itself (wall points of
            # the third wall along 70 % of it): the edge of a rounded face seen from above is no wall (a hinge's knuckle
            # went from 17 to 21 faces). Not in a build from three sides (steps): a frame's lost four points there.
            E3 = [(c_, s_, c_['prims'][s_]) for c_, s_ in lst if c_.get('prims')]
            if steps and len(lst) == 3 and len(E3) == 3 and all(q['kind'] == 'line' and q['len'] > 0.8 and not q.get('stub') for _, _, q in E3) \
                    and 'stepstub' not in os.environ.get('OAK_OFF', ''):
                for i3 in range(3):
                    (cl, sl, ql), (c1, s1, q1), (c2, s2, q2) = E3[i3], E3[(i3 + 1) % 3], E3[(i3 + 2) % 3]
                    if abs(_cross(q1['d'], q2['d'])) > 0.05 or abs(float(ql['d'] @ q1['d'])) > 0.05 or abs(float(ql['d'] @ q2['d'])) > 0.05:
                        continue
                    u = ql['d'] if float((raw - 0.5 * (ql['v0'] + ql['v1'])) @ ql['d']) > 0 else -ql['d']     # (along the third wall, towards the corner)
                    def meet(q):
                        nq = np.array([-q['d'][1], q['d'][0]])
                        den = float(nq @ u)
                        return ql['p'] + ((ql['p'] * 0 + q['p'] - ql['p']) @ nq / den) * u if abs(den) > 0.5 else None
                    m1, m2 = meet(q1), meet(q2)
                    if m1 is None or m2 is None:
                        continue
                    off = float((m1 - m2) @ u)
                    if not 0.3 < abs(off) <= 3.0 or min(math.hypot(*(m1 - raw)), math.hypot(*(m2 - raw))) > 1.5 or min(q1['len'], q2['len']) < 2.0 * abs(off):
                        continue                             # (both walls at least twice as long as the step: a short line's place is the least certain thing about it)
                    (cf, sf, qf, far), near_ = ((c1, s1, q1, m1), m2) if off > 0 else ((c2, s2, q2, m2), m1)
                    wq_ = ql.get('wq')                       # (the scan must show the step itself: the third wall's own points run on along it)
                    if wq_ is None or not len(wq_) or not (q1.get('wall') and q2.get('wall')):
                        continue                             # (and a wall along both: the edge of a rounded face seen from above is no wall)
                    e0_ = (far - near_) / math.hypot(*(far - near_))
                    on_ = wq_[np.abs((wq_ - near_) @ np.array([-e0_[1], e0_[0]])) < 0.2]
                    tt_ = (on_ - near_) @ e0_
                    nb_ = max(1, int(round(abs(off) / 0.25)))
                    bins_ = set(int(v) for v in (tt_[(tt_ > 0) & (tt_ < abs(off))] / abs(off) * nb_))
                    # 2.212: or along half of it, with both its ends shown: a step whose corner is rounded (a wall's end
                    # at a gap) shows its wall only beside the rounding, and with scan noise one such corner of two
                    # was passed over and its long wall drawn 2.6 degrees slanted
                    if len(bins_) < 0.7 * nb_ and not (len(bins_) >= 0.5 * nb_ and nb_ >= 6 and 0 in bins_ and nb_ - 1 in bins_ and 'halfstep' not in os.environ.get('OAK_OFF', '')):
                        continue
                    e_ = (near_ - far) / math.hypot(*(near_ - far))
                    st_ = {'kind': 'line', 'p': far.copy(), 'd': e_ if sf == -1 else -e_, 'len': float(math.hypot(*(near_ - far))), 'stub': True,
                           'v0': far.copy() if sf == -1 else near_.copy(), 'v1': near_.copy() if sf == -1 else far.copy()}
                    cf['prims'] = cf['prims'] + [st_] if sf == -1 else [st_] + cf['prims']
                    x = near_
                    break
        pos[node] = x
    return pos


def _nodes_on_rounds(chains, pos):
    """A corner where two pieces of one cut-up round (snap's 'one') meet lies on that round's circle: three points
    through a corner beside it would give each piece a circle of its own again."""
    at, others = {}, {}
    if 'roundnodes' in os.environ.get('OAK_OFF', ''):
        return pos
    for c in chains:
        pr = c.get('prims') or []
        if c['closed'] or not pr:
            continue
        for q_, p_ in ((c['pts'][0], pr[0]), (c['pts'][-1], pr[-1])):
            if p_.get('kind') == 'arc' and p_.get('one'):
                at.setdefault(q_, []).append(p_)
            else:
                others.setdefault(q_, []).append(p_)
    for q_, ps_ in at.items():
        if q_ not in pos:
            continue
        a_ = ps_[0]
        if not all(math.hypot(*(x['c'] - a_['c'])) < 1e-6 and abs(x['r'] - a_['r']) < 1e-6 for x in ps_[1:]):
            # pieces of two rounds meet here (an arm's outer arc running into a boss): where the two circles cross
            b_ = next((x for x in ps_[1:] if math.hypot(*(x['c'] - a_['c'])) >= 1e-6 or abs(x['r'] - a_['r']) >= 1e-6), None)
            same_ = lambda x, y: math.hypot(*(x['c'] - y['c'])) < 1e-6 and abs(x['r'] - y['r']) < 1e-6
            if b_ is not None and all(same_(x, a_) or same_(x, b_) for x in ps_) and all(o.get('kind') == 'line' and o.get('len', 9) < 3.0 for o in others.get(q_) or []):
                dc_ = b_['c'] - a_['c']
                D_ = float(np.hypot(*dc_))
                if 1e-6 < D_ < a_['r'] + b_['r'] and D_ > abs(a_['r'] - b_['r']):
                    t_ = (a_['r'] ** 2 - b_['r'] ** 2 + D_ ** 2) / (2 * D_)
                    h_ = math.sqrt(max(a_['r'] ** 2 - t_ ** 2, 0.0))
                    m_ = a_['c'] + t_ * dc_ / D_
                    n2_ = np.array([-dc_[1], dc_[0]]) / D_
                    x1, x2 = m_ + h_ * n2_, m_ - h_ * n2_
                    old_ = np.asarray(pos[q_], float)
                    new = x1 if math.hypot(*(x1 - old_)) < math.hypot(*(x2 - old_)) else x2
                    if math.hypot(*(new - old_)) < 1.5:
                        pos[q_] = new
            continue
        d_ = np.asarray(pos[q_], float) - a_['c']
        n_ = float(np.linalg.norm(d_))
        if not (n_ > 1e-9 and abs(n_ - a_['r']) < 0.8):
            continue
        new = a_['c'] + d_ / n_ * a_['r']
        ot_ = others.get(q_) or []
        if len(ps_) < 2:                                     # (a corner with one such piece and a straight edge: moving it
            continue                                         # onto the circle broke the race bracket's faces; left alone)
        if len(ot_) == 1 and ot_[0].get('kind') == 'line':   # the wall that arrives there stays on its own line
            l_ = ot_[0]
            foot = l_['p'] + ((a_['c'] - l_['p']) @ l_['d']) * l_['d']
            dist = math.hypot(*(a_['c'] - foot))
            if dist < a_['r']:
                h_ = math.sqrt(a_['r'] ** 2 - dist ** 2)
                x1, x2 = foot + h_ * l_['d'], foot - h_ * l_['d']
                new = x1 if math.hypot(*(x1 - pos[q_])) < math.hypot(*(x2 - pos[q_])) else x2
            if math.hypot(*(new - np.asarray(pos[q_], float))) > 1.0:
                continue
        elif ot_:
            continue
        pos[q_] = new
    return pos


def resolve(c, pos):
    """The chain's pieces with their end points, as the recipe holds them: ('line', p0, p1) | ('arc', p0, pm, p1) | ('circle', c, r)."""
    prims = c['prims']
    if prims[0]['kind'] == 'circle':
        return [('circle', prims[0]['c'], float(prims[0]['r']))]
    for _ in range(4):                                       # a short line that ends up running backwards between its
        out, back = _resolve(prims, c, pos)                  # neighbours is left out: they meet without it
        if back is None or len(prims) <= 2:
            break
        prims = prims[:back] + prims[back + 1:]
    c['prims'] = prims
    return out


def _resolve(prims, c, pos):
    n, closed = len(prims), c['closed']
    V = [None] * (n + 1)
    for i in range(n if closed else n - 1):
        a, b = prims[i], prims[(i + 1) % n]
        v = (a['v1'] + b['v0']) / 2
        if a['kind'] == 'line' and b['kind'] == 'line':
            cr = _cross(a['d'], b['d'])
            if abs(cr) > math.sin(math.radians(3)):
                x = a['p'] + (_cross(b['p'] - a['p'], b['d']) / cr) * a['d']
                v = x if math.hypot(*(x - v)) < 3.0 else v
            elif abs(cr) < 1e-3 and abs(_cross(b['p'] - a['p'], a['d'])) < 0.02:
                v = a['p'] + ((v - a['p']) @ a['d']) * a['d']   # two pieces of one straight wall: they meet on it
        elif a['kind'] != b['kind']:
            ln, ar = (a, b) if a['kind'] == 'line' else (b, a)
            foot = ln['p'] + ((ar['c'] - ln['p']) @ ln['d']) * ln['d']
            dist = math.hypot(*(ar['c'] - foot))
            if abs(dist - ar['r']) < 0.3:
                v = foot                                     # the line runs into the arc smoothly
            elif dist < ar['r']:
                h = math.sqrt(ar['r'] ** 2 - dist ** 2)
                x1, x2 = foot + h * ln['d'], foot - h * ln['d']
                v = x1 if math.hypot(*(x1 - v)) < math.hypot(*(x2 - v)) else x2
        else:
            d = v - a['c']
            v0_ = v
            v = a['c'] + d / max(np.linalg.norm(d), 1e-9) * a['r']
            if bool(a.get('ranon')) != bool(b.get('ranon')):  # an outer arc run on into a round: it ends on the round's circle
                o_ = b if a.get('ranon') else a
                d = v0_ - o_['c']
                v = o_['c'] + d / max(np.linalg.norm(d), 1e-9) * o_['r']
        V[i + 1] = v
    if closed:
        V[0] = V[n]
    else:
        V[0], V[n] = pos[c['pts'][0]], pos[c['pts'][-1]]
    out, back = [], None
    for i, p in enumerate(prims):
        p0, p1 = V[i], V[i + 1]
        if math.hypot(*(p1 - p0)) <= 1e-4:
            continue                                         # a piece of no length: its neighbours already meet
        if p['kind'] == 'arc':
            d = p['pts'][len(p['pts']) // 2] - p['c']
            pm = p['c'] + d / max(np.linalg.norm(d), 1e-9) * p['r']
            # the ends are where the neighbours meet the arc, a hair off its circle: three points would give the arc a
            # radius of its own. It keeps its radius, and passes through its two ends.
            ch = p1 - p0
            h = math.hypot(*ch) / 2
            if (FAMILIES or p.get('one')) and 1e-4 < h < p['r'] - 1e-6:
                nrm = np.array([-ch[1], ch[0]]) / (2 * h)
                side = math.copysign(1.0, float((pm - p0) @ nrm) or 1.0)
                far_ = abs(float((pm - (p0 + p1) / 2) @ nrm)) > p['r']
                sag = p['r'] + math.sqrt(p['r'] ** 2 - h ** 2) if far_ else p['r'] - math.sqrt(p['r'] ** 2 - h ** 2)
                pm2 = (p0 + p1) / 2 + side * sag * nrm
                if math.hypot(*(pm2 - pm)) < (1.5 if p.get('one') else 0.6):
                    pm = pm2
            t_ = float((pm - p0) @ ch) / max(4 * h * h, 1e-12)
            if 1e-4 < h and not 0.02 < t_ < 0.98:
                # the ends have moved past the arc's own middle (a short arc between solved corners): three points
                # would send it the long way round its circle. The short way, on the side it bulged to.
                e0, e1 = p['pts'][0], p['pts'][-1]
                bul = float(_cross(e1 - e0, p['pts'][len(p['pts']) // 2] - e0))
                nrm = np.array([-ch[1], ch[0]]) / (2 * h)
                if h < p['r'] - 1e-6 and abs(bul) > 1e-9:
                    pm = (p0 + p1) / 2 + math.copysign(1.0, bul) * (p['r'] - math.sqrt(p['r'] ** 2 - h ** 2)) * nrm
                else:
                    out.append(('line', p0, p1))
                    continue
            if abs(_cross(p1 - p0, pm - p0)) > 1e-3 * max(1.0, math.hypot(*(p1 - p0))):
                out.append(('arc', p0, pm, p1))
                continue
        elif back is None and (p1 - p0) @ (p['v1'] - p['v0']) < 0 and math.hypot(*(p1 - p0)) < 1.5:
            back = i
        out.append(('line', p0, p1))
    return out, back


def raw_pieces(c, pos, tol=0.2):
    """The chain as the cells drew it: straight pieces through its simplified points. Cannot cross itself."""
    S = _S()
    if c['closed']:
        sm = S.smooth_closed(c['xy'], 2)
        v = sm[S.simplify_closed(sm, tol)]
        pts = list(v) + [v[0]]
    else:
        sm = smooth_open(c['xy'])
        pts = [pos[c['pts'][0]]] + list(sm[dp_open(sm, tol)][1:-1]) + [pos[c['pts'][-1]]]
    return [('line', p0, p1) for p0, p1 in zip(pts[:-1], pts[1:]) if math.hypot(*(p1 - p0)) > 1e-4]


def exact_pieces(c, corner_xy, tol=0.0):
    """The chain exactly along the cells' edges (straight runs as one line). Chains drawn this way cannot cross
    each other either: the last resort for a region whose simplified outlines do. tol: an open chain's corners
    thinned to that distance (a stair along a slanted wall becomes one line), ends kept on the grid."""
    pts = [corner_xy(q) for q in c['pts']]
    if tol > 1e-6 and not c['closed'] and len(pts) > 2:
        arr = np.array(pts)
        pts = list(arr[dp_open(arr, tol)])
    if c['closed']:
        pts.append(pts[0])
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        if abs(_cross(pts[i] - out[-1], pts[i + 1] - pts[i])) > 1e-9:
            out.append(pts[i])
    out.append(pts[-1])
    return [('line', p0, p1) for p0, p1 in zip(out[:-1], out[1:])]


def crossing(chains):
    """Which of these chains have a piece that crosses a piece of another one (or of their own)."""
    seg, own = [], []
    for i, c in enumerate(chains):
        for p in c['pieces']:
            if p[0] == 'circle':
                continue
            q = [np.asarray(v, float) for v in p[1:]]
            for a_, b_ in zip(q[:-1], q[1:]):
                seg.append((a_, b_))
                own.append(i)
    if len(seg) < 2:
        return set()
    A, B = np.array([s_[0] for s_ in seg]), np.array([s_[1] for s_ in seg])
    own = np.array(own)
    side = lambda P_, Q_, X: (Q_[:, None, 0] - P_[:, None, 0]) * (X[None, :, 1] - P_[:, None, 1]) - (Q_[:, None, 1] - P_[:, None, 1]) * (X[None, :, 0] - P_[:, None, 0])
    d1, d2 = side(A, B, A), side(A, B, B)                    # [i, j]: where j's ends lie about segment i
    eps = 1e-7
    hit = (d1 * d2 < -eps) & ((d1 * d2).T < -eps)
    i, j = np.nonzero(hit)
    return set(own[i].tolist()) | set(own[j].tolist())


def lean_walls(rec, body, reg, P, Np, corner_xy, pos, log):
    """Walls that lean in the scan (a casting's draft) drawn leaning: for every chain and each of its walls, the scan's
    points on the wall are followed up its height; where their distance from the drawn wall changes evenly, the wall
    gets that lean, turning about the height at which the scan meets it. Like angles become one named size. The part
    is sewn again from the leaning walls; if that does not close, only the closed outlines lean, else none."""
    chains = rec['chains']
    nodes = {}
    for ci, c in enumerate(chains):
        c.pop('draft', None)
        if c['closed']:
            xy = c['xy']
            c['ccw'] = bool(np.sum(xy[:-1, 0] * xy[1:, 1] - xy[1:, 0] * xy[:-1, 1]) + xy[-1, 0] * xy[0, 1] - xy[0, 0] * xy[-1, 1] > 0)
            continue
        keys = []
        for end, q in ((0, c['pts'][0]), (-1, c['pts'][-1])):
            k = f'{q[0]}_{q[1]}'
            nodes.setdefault(k, {'pos': [float(v) for v in pos[q]], 'ends': []})['ends'].append([ci, end])
            keys.append(k)
        c['ends'] = keys
    rec['nodes'] = nodes
    side = np.abs(Np[:, 2]) < 0.5
    Q, Nq = P[side], Np[side]
    order = np.argsort(Q[:, 2])
    Q, Nq = Q[order], Nq[order]
    found = []
    for ci, c in enumerate(chains):
        if c.get('raw') or not c['pieces']:
            continue
        for k, (z0, z1) in enumerate(_walls_of(rec, c)):
            h = z1 - z0
            if h < 2.0:
                continue
            i0, i1 = np.searchsorted(Q[:, 2], [z0 + 0.15 * h, z1 - 0.15 * h])
            W, Nw = Q[i0:i1], Nq[i0:i1]
            zs, ls, nzs, length = [], [], [], 0.0
            for p in c['pieces']:
                if p[0] == 'line':
                    a, b = np.asarray(p[1], float), np.asarray(p[2], float)
                    L = float(np.linalg.norm(b - a))
                    if L < 1.0:
                        continue
                    d = (b - a) / L
                    n = np.array([-d[1], d[0]])
                    w = W[:, :2] - a
                    t, sd = w @ d, w @ n
                    ok = (t > 0.3) & (t < L - 0.3) & (np.abs(sd) < 1.5) & (np.abs(Nw[:, :2] @ n) > 0.8)
                    lam = sd
                    length += L
                else:
                    if p[0] == 'circle':
                        cen, r, turn = np.asarray(p[1], float), float(p[2]), (1.0 if c.get('ccw', True) else -1.0)
                    else:
                        cr = _circle3(p[1], p[2], p[3])
                        if cr is None:
                            continue
                        cen, r, turn = cr
                    w = W[:, :2] - cen
                    rr = np.maximum(np.hypot(*w.T), 1e-9)
                    ok = (np.abs(rr - r) < 1.5) & (np.abs((Nw[:, :2] * w).sum(1)) / rr > 0.8)
                    if p[0] == 'arc':
                        a0 = math.atan2(p[1][1] - cen[1], p[1][0] - cen[0])
                        sweep = (turn * (math.atan2(p[3][1] - cen[1], p[3][0] - cen[0]) - a0)) % (2 * math.pi)
                        ok &= (turn * (np.arctan2(w[:, 1], w[:, 0]) - a0)) % (2 * math.pi) < sweep
                        length += r * sweep
                    else:
                        length += 2 * math.pi * r
                    lam = -turn * (rr - r)
                zs.append(W[ok, 2])
                ls.append(lam[ok])
                nzs.append(Nw[ok, 2])
            if not zs:
                continue
            z, lam = np.concatenate(zs), np.concatenate(ls)
            if len(z) < 60:
                continue
            edges = np.linspace(z.min(), z.max() + 1e-9, 7)
            zm, dm, nm = [], [], []
            nz_ = np.concatenate(nzs)
            for a_, b_ in zip(edges[:-1], edges[1:]):
                kk = (z >= a_) & (z < b_)
                if kk.sum() >= 8:
                    zm.append(float(np.median(z[kk])))
                    dm.append(float(np.median(lam[kk])))
                    nm.append(float(np.median(nz_[kk])))
            if len(zm) < 4 or zm[-1] - zm[0] < 1.2:
                continue
            t, a0 = np.polyfit(zm, dm, 1)
            if np.abs(np.polyval([t, a0], zm) - dm).max() > 0.12:   # not an even lean: a round, a step or free form
                continue
            deg = math.degrees(math.atan(t))
            if abs(deg) < 1.5 or abs(deg) > 25:
                continue
            # 1.7: along a wall that leans evenly the scan's normals all tilt alike. Where they turn from bin to bin (by
            # more than 7 degrees between the least and the most tilted) it is a rounding at the wall's foot seen over
            # a short height: the floor rounding of a pocket, seen through a gap, was drawn as a wall leaning 8 degrees.
            if os.environ.get('OAK_LDBG'):
                log('   lean %.1f degrees over %.1f mm: the normals tilt %s' % (deg, zm[-1] - zm[0], [round(v, 2) for v in nm]))
            # (only a rounding at the wall's FOOT: tilted most at the lowest bin, upright at the highest. A wall with a rounded
            # top edge read as leaning 3 degrees is left as it was: a real part's build came out 6 points further off without it)
            if 'evenlean' not in os.environ.get('OAK_OFF', '') and len(nm) >= 4 and max(nm) - min(nm) > 0.12 and abs(nm[0]) > 0.3 and abs(nm[-1]) < 0.1 and abs(nm[0]) >= max(abs(v) for v in nm) - 1e-9:
                continue
            found.append({'ci': ci, 'k': k, 'deg': deg, 'zn': float(min(max(-a0 / t, z0), z1)), 'w': length * h})
    if not found:
        return body
    found.sort(key=lambda q: abs(q['deg']))
    groups = []
    for q in found:                                          # one size per group of like angles (a gap of a degree parts them)
        if groups and abs(q['deg']) - abs(groups[-1][-1]['deg']) < 1.0:
            groups[-1].append(q)
        else:
            groups.append([q])
    sizes = []
    for gi, g in enumerate(groups):
        d, w = np.array([abs(q['deg']) for q in g]), np.array([q['w'] for q in g])
        o = np.argsort(d)
        deg = round(2 * float(d[o][min(len(d) - 1, np.searchsorted(np.cumsum(w[o]), w.sum() / 2))])) / 2
        sizes.append(deg)
        for q in g:
            q['g'], q['sign'] = gi, (1 if q['deg'] > 0 else -1)

    def put(keep):
        for c in chains:
            c.pop('draft', None)
            c.pop('draft_of', None)
        for q in found:
            c = chains[q['ci']]
            if not keep(c):
                continue
            n = len(_walls_of(rec, c))
            c.setdefault('draft', [None] * n)[q['k']] = [q['sign'] * math.tan(math.radians(sizes[q['g']])), round(q['zn'], 4)]
            c.setdefault('draft_of', [None] * n)[q['k']] = [q['sign'], q['g']]
    for what, keep in (('all walls', lambda c: True), ('closed outlines only', lambda c: c['closed'])):
        put(keep)
        want = sum(1 for c in chains for d in c.get('draft') or [] if d)
        if not want:
            continue
        try:
            nb = sew_leaning(rec, log)[0]
        except Exception:
            nb = None
        for c in chains:                                     # what was left upright
            if c.get('draft_of'):
                c['draft_of'] = [q if d else None for q, d in zip(c['draft_of'], c['draft'])]
        used = sorted({d[1] for c in chains for d in c.get('draft_of') or [] if d})
        if nb is not None and used and nb.isValid() and 0.85 * body.Volume() < nb.Volume() < 1.15 * body.Volume():
            rec['draft_sizes'] = sizes
            got = sum(1 for c in chains for d in c.get('draft') or [] if d)
            log('walls with a draft: ' + ', '.join(f"{sizes[g]} degrees on {sum(1 for c in chains for d in c.get('draft_of') or [] if d and d[1] == g)}" for g in used)
                + f' ({what}' + (f', {want - got} left upright' if got < want else '') + ')')
            return nb
    put(lambda c: False)
    return body


def find_rounds(body, P, log):
    """Rounds the scan has where the body has a sharp edge between a level face and a wall: [{'r', 'at': [edge middles], 'inside'}].
    Off both faces by a and b, a point of a round of radius r lies at r = a + b + sqrt(2 a b)."""
    owner, wires, ring = {}, {}, {}
    for f in body.Faces():
        for e in f.Edges():
            owner.setdefault(e.hashCode(), []).append((e, f))
    found = []
    for lst in owner.values():
        if len(lst) != 2 or lst[0][0].Length() < 0.3:
            continue
        e, f1, f2 = lst[0][0], lst[0][1], lst[1][1]
        mid = e.positionAt(0.5)
        flat = lambda f: f.geomType() == 'PLANE' and abs(f.normalAt(mid).z) > 0.999
        wall = lambda f: f.geomType() in ('PLANE', 'CYLINDER', 'CONE') and abs(f.normalAt(mid).z) < 0.4   # upright or with a draft
        if flat(f1) and wall(f2):
            fh, fw = f1, f2
        elif flat(f2) and wall(f1):
            fh, fw = f2, f1
        else:
            continue
        fk = fh.hashCode()
        if fk not in wires:                                  # which outline of the level face the edge belongs to
            wires[fk] = {e2.hashCode(): wi for wi, w in enumerate(fh.Wires()) for e2 in w.Edges()}
        loop = (fk, wires[fk].get(e.hashCode()))
        ring.setdefault(loop, []).append({'len': e.Length(), 'at': [mid.x, mid.y, mid.z], 'c': None})
        bb = e.BoundingBox()
        box = (P[:, 0] > bb.xmin - 9) & (P[:, 0] < bb.xmax + 9) & (P[:, 1] > bb.ymin - 9) & (P[:, 1] < bb.ymax + 9) & (P[:, 2] > bb.zmin - 9) & (P[:, 2] < bb.zmax + 9)
        Q0 = P[box]
        if len(Q0) < 20 or e.Length() < 1.5:
            continue
        A, B, stations, inside = [], [], 0, None
        for u in np.linspace(0.08, 0.92, max(3, min(40, int(e.Length() / 1.5)))):
            E = e.positionAt(u)
            nh, nw, t = fh.normalAt(E), fw.normalAt(E), e.tangentAt(u)
            if inside is None:                               # above the level and behind the wall: material -> an inside corner
                inside = body.isInside(E + nh * 0.15 - nw * 0.15, 1e-4)
            Q = Q0 - np.array([E.x, E.y, E.z])
            Q = Q[np.abs(Q @ np.array([t.x, t.y, t.z])) < 0.5]
            sg = 1.0 if inside else -1.0
            a, b = sg * (Q @ np.array([nw.x, nw.y, nw.z])), sg * (Q @ np.array([nh.x, nh.y, nh.z]))
            k = (a > 0.1) & (b > 0.1) & (a < 8) & (b < 8)
            A.append(a[k])
            B.append(b[k])
            stations += 1
        a, b = np.concatenate(A), np.concatenate(B)
        if len(a) < 6 * stations:
            continue
        ch = _chamfer_of(a, b, stations) if CHAMFERS else None
        if ch:                                               # a flat cut across the corner, not a round
            ring[loop][-1].update(c=ch, inside=bool(inside))
            continue
        ri = (a + b) + np.sqrt(2 * a * b)
        if (ri < 9).sum() < 5 * stations:
            continue
        r = float(np.median(ri[ri < 9]))
        for _ in range(3):
            inl = (a < r * 1.15) & (b < r * 1.15) & (np.abs(np.hypot(a - r, b - r) - r) < 0.2)
            if inl.sum() < 20:
                break
            r = float(np.median(ri[inl]))
        near = (a < r * 1.1) & (b < r * 1.1)
        inl = near & (np.abs(np.hypot(a - r, b - r) - r) < 0.2)
        if r >= 0.4 and inl.sum() >= 4 * stations and inl.sum() > 0.6 * max(1, near.sum()):
            ang = np.degrees(np.arctan2(r - b[inl], r - a[inl]))
            if np.percentile(ang, 95) - np.percentile(ang, 5) > 40:
                found.append({'r': r, 'inside': bool(inside), 'len': e.Length(), 'at': [mid.x, mid.y, mid.z]})
    # a chamfer runs all the way round an outline: where the scan shows it along half of one, the whole outline has it
    # (an edge too short to measure, or one whose corner another face crowds, is not left sharp between chamfered ones)
    for lst_ in ring.values():
        got = [q for q in lst_ if q['c']]
        if not got:
            continue
        c = float(np.median([q['c'] for q in got]))
        got = [q for q in got if abs(q['c'] - c) < 0.15 * c + 0.05]
        whole = sum(q['len'] for q in got) >= 0.5 * sum(q['len'] for q in lst_)
        log(f"chamfer {c:.2f} seen along {sum(q['len'] for q in got):.0f} of {sum(q['len'] for q in lst_):.0f} mm of an outline ({len(got)} of {len(lst_)} edges)" + (': the whole outline has it' if whole and len(got) < len(lst_) else ''))
        if whole and 'oneedge' not in os.environ.get('OAK_OFF', ''):   # 2.173: an edge of that outline is not rounded as well
            ats_ = [np.asarray(q['at'], float) for q in lst_]
            found = [f_ for f_ in found if f_.get('chamfer') or not any(np.linalg.norm(np.asarray(f_['at'], float) - a_) < 1e-4 for a_ in ats_)]
        for q in (lst_ if whole else got):
            found.append({'r': c if whole else q['c'], 'chamfer': True, 'inside': got[0]['inside'], 'len': q['len'], 'at': q['at']})
    found.sort(key=lambda q: -q['r'])
    groups = []
    for q in found:                                          # one size per group of like radii
        if groups and abs(groups[-1][0]['r'] - q['r']) < 0.12 * groups[-1][0]['r'] + 0.1 and groups[-1][0]['inside'] == q['inside'] and bool(groups[-1][0].get('chamfer')) == bool(q.get('chamfer')):
            groups[-1].append(q)
        else:
            groups.append([q])
    out = []
    for g in groups:
        w = np.array([q['len'] for q in g])
        out.append({'r': round(float((w * np.array([q['r'] for q in g])).sum() / w.sum()) * 20) / 20, 'inside': g[0]['inside'], 'at': [q['at'] for q in g]})
        if g[0].get('chamfer'):
            out[-1]['chamfer'] = True
    return out


CHAMFERS = 'chamfers' not in os.environ.get('OAK_OFF', '')


def _chamfer_of(a, b, stations):
    """The scan's points off both faces of a sharp edge (a off the wall, b off the level face) as a chamfer: a flat cut
    that leaves both faces at the same distance c from the corner, so a + b = c for every point on it. Other faces near
    the edge (the far side of a thin plate, a wall beside it) spread over many sums; a round runs from 0.59 r to r.
    c, or None."""
    sm = a + b
    k = (sm > 0.3) & (sm < 6.0)
    if k.sum() < 6 * stations:
        return None
    h, ed = np.histogram(sm[k], bins=np.arange(0.3, 6.05, 0.05))
    h2 = h[:-1] + h[1:]                                      # (a peak that falls on a bin's edge)
    for j in np.argsort(-h2)[:5]:                            # (the fullest sum may belong to a bigger cut beside this edge)
        if h2[j] < 6 * stations:
            break
        c = float(np.median(sm[k][(sm[k] >= ed[j]) & (sm[k] < ed[j + 2])]))
        box = (a < 1.1 * c) & (b < 1.1 * c)                  # the corner itself
        on = box & (np.abs(sm - c) < min(0.06, max(0.035, 0.07 * c)))   # (as flat as a cut is: a small round that a scan shows spreads over 0.4 r)
        if on.sum() >= 6 * stations and on.sum() >= 0.7 * box.sum() and a[on].max() - a[on].min() >= 0.55 * max(c - 0.2, 0.1):   # the points cover most of the cut (they start 0.1 off each face)
            break
    else:
        return None
    if h2[j] < 6 * stations:
        return None
    return float(np.median(sm[on]))

def _one_bore(holes, log=lambda s: None):
    """Two holes from opposite sides on one axis with one size, meeting or overlapping (a cross hole that another
    opening cuts in two): one hole, as it was drilled."""
    if 'onebore' in os.environ.get('OAK_OFF', ''):
        return holes
    holes = [dict(h) for h in holes]
    again = True
    while again:
        again = False
        for i in range(len(holes)):
            for j in range(i + 1, len(holes)):
                h, g = holes[i], holes[j]
                a, b = np.asarray(h['a'], float), np.asarray(g['a'], float)
                p, q = np.asarray(h['p'], float), np.asarray(g['p'], float)
                if a @ b > -0.9995 or abs(h['r'] - g['r']) > 0.08 or not (h.get('through') and g.get('through')):
                    continue
                off = (q - p) - ((q - p) @ a) * a
                t = float((q - p) @ a)                       # g starts at t along h's axis and runs back towards h's start
                if float(np.linalg.norm(off)) > 0.15 or t < h['len']:   # (both open at both ends: what lies between them is open too)
                    continue
                w = np.array([h['len'], g['len']], float)
                holes[i] = dict(h, r=float((h['r'] * w[0] + g['r'] * w[1]) / w.sum()), len=t, through=True)
                del holes[j]
                log(f"two holes on one axis are one hole: d {2 * holes[i]['r']:.2f}, length {t:.1f}")
                again = True
                break
            if again:
                break
    return holes


CREASE = 'crease' not in os.environ.get('OAK_OFF', '')           # two sloping flat faces meet in their planes' own cut line


def crease_lines(chains, shape, log=lambda s: None):
    """Where two sloping flat faces meet, or one runs out into a level, the border is no wall but the cut line of two
    planes, and that line is known exactly: such a chain is marked c['crease'] = (a point of the line, its direction)."""
    regs, n = shape['regions'], 0
    for c in chains:
        c.pop('crease', None)
        c.pop('both', None)
        a, b = c['pair']
        if a < 0 or c['closed'] or len(c['xy']) < 2:
            continue
        c['both'] = regs[a][0] != regs[b][0] and regs[a][1] != regs[b][1]   # (top and bottom both change across it)
        xy = c['xy']
        ln = float(np.hypot(*(xy[-1] - xy[0])))
        best = None
        for k, zs in ((0, shape['top']), (1, shape['bot'])):
            sf = shape.get('tsurf' if k == 0 else 'bsurf') or []
            ia, ib = regs[a][k], regs[b][k]
            if ia == ib:
                continue
            pl = []
            for i in (ia, ib):
                sd = sf[i] if i < len(sf) else None
                if sd is None:
                    pl.append((0.0, 0.0, float(zs[i]), False))
                elif sd.get('kind') == 'plane' and 'c' in sd:
                    pl.append((float(sd['a']), float(sd['b']), float(sd['c']), True))
            if len(pl) < 2 or not (pl[0][3] or pl[1][3]):
                continue
            da, db, dc = pl[0][0] - pl[1][0], pl[0][1] - pl[1][1], pl[0][2] - pl[1][2]
            g = math.hypot(da, db)
            if g < 0.03:
                continue
            d = (da * xy[:, 0] + db * xy[:, 1] + dc) / g      # how far the border lies from the cut line
            md = float(np.median(np.abs(d)))                 # (a rounded crease puts the cells' border a little beside the line)
            if md <= 1.0 and md * g <= 0.8 and float(np.percentile(np.abs(d), 80)) <= 1.6 and (best is None or float(np.abs(d).mean()) < best[0]):
                nrm = np.array([da / g, db / g])
                i0 = int(np.argmin(np.abs(d)))
                best = (float(np.abs(d).mean()), xy[i0] - d[i0] * nrm, np.array([-nrm[1], nrm[0]]))
        if best is not None and ln >= 0.8:
            p0, dr = best[1], best[2]
            if float((xy[-1] - xy[0]) @ dr) < 0:
                dr = -dr
            c['crease'] = (p0, dr)
            n += 1
    if n:
        log(f'{n} borders between flat faces that meet without a wall: drawn as the cut line of the two planes')
    return n


def crease_prims(chains):
    for c in chains:
        if c.get('crease'):
            p0, dr = c['crease']
            xy = c['xy']
            v0, v1 = p0 + ((xy[0] - p0) @ dr) * dr, p0 + ((xy[-1] - p0) @ dr) * dr
            c['prims'] = [{'kind': 'line', 'p': (v0 + v1) / 2, 'd': dr, 'len': float(np.hypot(*(v1 - v0))), 'v0': v0, 'v1': v1, 'fixed': True, 'hull': True}]
            c['foot'] = True


def crease_nodes(chains, pos):
    """The corners at the ends of such lines lie on them: where two or more meet, in their common point. Where a crease
    of the top crosses one of the bottom, four regions meet in that one point (the cells show two corners a little
    apart, with a short border between them)."""
    def norm(cr):
        p0, dr = cr
        n = np.array([-dr[1], dr[0]])
        if n[0] < 0 or (n[0] == 0 and n[1] < 0):
            n = -n
        return n, float(n @ p0)

    def add(ls, cr):
        n, b = norm(cr)
        if not any(abs(float(n @ m)) > 0.99995 and abs(b - c_) < 0.02 for m, c_ in ls):
            ls.append((n, b))

    def meet(ls):                                            # the common point of the lines, when they have one
        if len(ls) < 2:
            return None
        A, bb = np.array([n for n, _ in ls]), np.array([b for _, b in ls])
        if np.linalg.matrix_rank(A, tol=0.05) < 2:
            return None
        y = np.linalg.lstsq(A, bb, rcond=None)[0]
        return y if float(np.abs(A @ y - bb).max()) < 1e-5 else None
    at, par = {}, {}
    for c in chains:
        if c.get('crease'):
            for q in (c['pts'][0], c['pts'][-1]):
                add(at.setdefault(q, []), c['crease'])

    def find(q):
        while par.setdefault(q, q) != q:
            q = par[q]
        return q
    for c in chains:                                         # corners a short border apart
        if c['closed'] or len(c['xy']) < 2:
            continue
        q0, q1 = c['pts'][0], c['pts'][-1]
        if (q0 in at or q1 in at) and q0 in pos and q1 in pos and c.get('both') and float(np.hypot(*(c['xy'][-1] - c['xy'][0]))) < 2.0:
            par[find(q0)] = find(q1)
    groups = {}
    for q in list(par):
        groups.setdefault(find(q), []).append(q)
    done = set()
    for g in groups.values():
        if len(g) < 2:
            continue
        ls = []
        for q in g:
            for n, b in at.get(q, []):
                if not any(abs(float(n @ m)) > 0.99995 and abs(b - c_) < 0.02 for m, c_ in ls):
                    ls.append((n, b))
        y = meet(ls)
        mid = np.mean([np.asarray(pos[q], float) for q in g], axis=0)
        if y is not None and max(float(np.hypot(*(y - np.asarray(pos[q], float)))) for q in g) < 2.0:
            for q in g:
                pos[q] = y.copy()
                done.add(q)
    for q, ls in at.items():
        if q in done:
            continue
        x = np.asarray(pos[q], float)
        y = meet(ls)
        if y is not None and float(np.hypot(*(y - x))) < 2.5:
            pos[q] = y
        else:                                                # one crease: it ends on the wall that passes there, the wall stays
            n, b = ls[0]
            d = np.array([-n[1], n[0]])
            new = x - (float(n @ x) - b) * n
            walls = sorted(((pr['len'], pr) for c in chains if not c.get('crease') and not c['closed'] and c.get('prims') for e, pr in ((c['pts'][0], c['prims'][0]), (c['pts'][-1], c['prims'][-1]))
                            if e == q and pr['kind'] == 'line' and pr['len'] > 0.8), key=lambda t: -t[0])
            for _, pr in walls[:1]:
                cr = float(n @ pr['d'])                      # (the wall's line where it crosses the crease)
                if abs(cr) > math.sin(math.radians(10)):
                    y = pr['p'] + ((b - float(n @ pr['p'])) / cr) * pr['d']
                    if float(np.hypot(*(y - x))) < 2.0:
                        new = y
            pos[q] = new
    return pos


def _no_nil(rec):
    for c in rec['chains']:
        if c.get('nil'):
            c['pieces'] = []
    return rec


def _turn_profile(y, r, ang, tol=0.06, bin_=0.25):
    """Straight pieces r = a + b t of a turned shape's outline, from points on it sorted along its axis: cylinders
    (b = 0) and cones. Grown bin by bin from a bin whose points lie on one line."""
    n = len(y); used = np.zeros(n, bool); segs = []
    edges = np.arange(y[0], y[-1] + bin_, bin_); ib = np.searchsorted(y, edges)
    line = lambda A_: A_ if abs(A_[0]) >= 0.05 else None
    k = 0
    while k < len(edges) - 1:
        a, b = ib[k], ib[k + 1]
        if b - a < 8:
            k += 1; continue
        A = np.polyfit(y[a:b], r[a:b], 1) if b - a >= 20 else np.array([0.0, np.median(r[a:b])])
        if abs(A[0]) < 0.05:
            A = np.array([0.0, np.median(r[a:b])])
        if np.percentile(np.abs(np.polyval(A, y[a:b]) - r[a:b]), 90) > tol or abs(A[0]) > 4:
            k += 1; continue
        fits = lambda lo_, hi_: np.abs(np.polyval(A, y[lo_:hi_]) - r[lo_:hi_]) < tol
        k0, k1 = k, k + 1
        for _ in range(3):
            while k1 < len(edges) - 1 and ib[k1 + 1] > ib[k1] and fits(ib[k1], ib[k1 + 1]).mean() > 0.3:
                k1 += 1
            while k0 > 0 and ib[k0] > ib[k0 - 1] and fits(ib[k0 - 1], ib[k0]).mean() > 0.3:
                k0 -= 1
            w = np.flatnonzero(fits(ib[k0], ib[k1])) + ib[k0]
            if len(w) < 20:
                break
            A2 = np.polyfit(y[w], r[w], 1)
            A = A2 if abs(A2[0]) >= 0.05 else np.array([0.0, np.median(r[w])])
        w = np.flatnonzero(fits(ib[k0], ib[k1]) & ~used[ib[k0]:ib[k1]]) + ib[k0]
        if len(w) >= 20 and y[w[-1]] - y[w[0]] > 0.3:
            used[w] = True
            segs.append({'y0': float(y[w[0]]), 'y1': float(y[w[-1]]), 'a': float(A[1]), 'b': float(A[0]), 'n': int(len(w)), 'ang': [float(v) for v in np.percentile(ang[w], [2, 98])], 'w': w})
        k = max(k1, k + 1)
    return sorted(segs, key=lambda q: q['y0'])


def leaning_rounds(m, P, Np, log=lambda s: None):
    """2.173: round faces cut through the whole part along an axis that leans a few degrees from the direction the
    levels stand along (a cable's groove, the seat of a rod the part leans against). Seen along the levels they are
    steep curved faces on no level, and a part that is one outline pushed through was refused or drawn with folds.
    Each is found by its wall points (their normals are all square to one leaning axis and meet on it), taken out
    of the maps (its notch in the outline closed straight across, its cells on the level beside them) and cut as one
    cylinder (add_leans). Returns (the map, [{'o', 'a', 'r'}])."""
    S = _S()
    if 'leanaxes' in os.environ.get('OAK_OFF', '') or len(P) < 2000:
        return m, []
    res, lo, sil, top, bot = m['res'], m['lo'], m['sil'], m['top'], m['bot']
    wall = np.abs(Np[:, 2]) < 0.35
    Q, N = P[wall], Np[wall]
    lean = np.abs(N[:, 2]) > 0.012
    per = float(np.sum(m['A'])) / max(1, len(P))             # mm2 a point stands for
    if lean.sum() * per < 20.0:
        return m, []
    Nl = N[lean]
    if len(Nl) > 40000:
        Nl = Nl[np.random.default_rng(5).choice(len(Nl), 40000, replace=False)]
    g = np.arange(-0.27, 0.2701, 0.01)                       # the axis as (ax, ay, 1): up to 15 degrees of lean
    sc = np.zeros((len(g), len(g)))
    for i, ax in enumerate(g):
        d = Nl[:, 0] * ax + Nl[:, 2]
        sc[i] = (np.abs(d[:, None] + Nl[:, 1][:, None] * g[None, :]) < 0.012).sum(0)
    zs = np.sort(np.concatenate([top[sil], bot[sil]]))
    z0, z1 = float(zs[0]), float(zs[-1])
    Hh, Ww = sil.shape
    X, Y = np.meshgrid(lo[0] + (np.arange(Ww) + 0.5) * res, lo[1] + (np.arange(Hh) + 0.5) * res)
    out, tried = [], []
    order = np.dstack(np.unravel_index(np.argsort(-sc, axis=None), sc.shape))[0]
    for i, j in order[:400]:
        if sc[i, j] * per * (len(N[lean]) / len(Nl)) < 15.0 or len(tried) >= 4:
            break
        a2 = np.array([g[i], g[j]])
        if np.hypot(*a2) < 0.02 or any(np.hypot(*(a2 - t)) < 0.035 for t in tried):
            continue
        k = np.abs(N[:, 0] * a2[0] + N[:, 1] * a2[1] + N[:, 2]) < 0.015
        kl = k & lean
        ang = np.floor((np.degrees(np.arctan2(N[kl, 1], N[kl, 0])) % 360.0) / 10.0).astype(int)
        hb = np.bincount(ang, minlength=36) * per > 0.3
        run = max((sum(1 for _ in grp) for key, grp in __import__('itertools').groupby(list(hb) * 2) if key), default=0)
        if run < 5:                                          # (a flat leaning wall: its normals look one way)
            continue
        tried.append(a2)
        M = np.c_[N[kl, 0], N[kl, 1]]                        # the axis that all these normals are square to, exactly
        a2 = np.linalg.lstsq(M, -N[kl, 2], rcond=None)[0]
        a = np.array([a2[0], a2[1], 1.0]); a /= np.linalg.norm(a)
        k = np.abs(N @ a) < 0.02
        e1 = np.cross(a, [0.0, 1.0, 0.0]); e1 /= np.linalg.norm(e1); e2 = np.cross(a, e1)
        U = np.c_[Q[k] @ e1, Q[k] @ e2]
        N2 = np.c_[N[k] @ e1, N[k] @ e2]; N2 /= np.maximum(np.linalg.norm(N2, axis=1), 1e-9)[:, None]
        T_ = Q[k] @ a
        lk = lean[k]
        ulo = U.min(0) - 32.0
        w = int(math.ceil((U[:, 0].max() + 32.0 - ulo[0]) / 0.2)) + 1
        h = int(math.ceil((U[:, 1].max() + 32.0 - ulo[1]) / 0.2)) + 1
        if w * h > 4000000:
            continue
        best = {}
        for r in list(np.arange(0.8, 4.01, 0.1)) + list(np.arange(4.25, 30.01, 0.25)):
            C = U + r * N2                                   # (a wall that looks at its axis: a groove, not a round body)
            ij = np.floor((C - ulo) / 0.2).astype(int)
            cnt = np.bincount(ij[:, 1] * w + ij[:, 0], weights=lk.astype(float), minlength=w * h).reshape(h, w)
            sm = cnt.copy()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy or dx:
                        sm += S._shift(cnt, dy, dx, 0.0)
            need = (60.0 / 360.0) * 2 * math.pi * r * 0.5 * (z1 - z0) / per * 0.5
            for ii, jj in zip(*np.nonzero(sm >= max(need, 20))):
                if sm[ii, jj] >= sm[max(ii - 3, 0):ii + 4, max(jj - 3, 0):jj + 4].max():
                    key = (ii // 8, jj // 8)
                    s_ = sm[ii, jj] / r
                    if key not in best or s_ > best[key][0]:
                        best[key] = (s_, ii, jj, float(r))
        for s_, ii, jj, r in sorted(best.values(), reverse=True)[:12]:
            c2 = ulo + (np.array([jj, ii]) + 0.5) * 0.2
            o, ac, on = c2[0] * e1 + c2[1] * e2, a.copy(), None
            for _ in range(4):                               # its own axis from its own wall (two rounds in one part need not lean alike)
                f1 = np.cross(ac, [0.0, 1.0, 0.0]); f1 /= np.linalg.norm(f1); f2 = np.cross(ac, f1)
                kc = np.abs(N @ ac) < 0.03
                Uc = np.c_[Q[kc] @ f1, Q[kc] @ f2]
                Nc = np.c_[N[kc] @ f1, N[kc] @ f2]; Nc /= np.maximum(np.linalg.norm(Nc, axis=1), 1e-9)[:, None]
                c2 = np.array([o @ f1, o @ f2])
                dn = np.linalg.norm(Uc - c2, axis=1)
                on = (np.abs(dn - r) < 0.2) & (np.einsum('ij,ij->i', (c2 - Uc), Nc) > 0.9 * dn)
                if on.sum() < 30:
                    break
                A_ = np.c_[2 * Uc[on], np.ones(on.sum())]
                s3 = np.linalg.lstsq(A_, (Uc[on] ** 2).sum(1), rcond=None)[0]
                c2, r = s3[:2], float(np.sqrt(max(s3[2] + s3[0] ** 2 + s3[1] ** 2, 1e-9)))
                o = c2[0] * f1 + c2[1] * f2
                n_on = N[kc][on]
                a2c = np.linalg.lstsq(n_on[:, :2], -n_on[:, 2], rcond=None)[0]
                ac = np.array([a2c[0], a2c[1], 1.0]); ac /= np.linalg.norm(ac)
            if on is None or on.sum() < 30 or not (0.8 <= r <= 30.0):
                continue
            rms = float(np.sqrt(np.mean((np.linalg.norm(Uc[on] - c2, axis=1) - r) ** 2)))
            arc = np.bincount(np.floor((np.degrees(np.arctan2(*(Uc[on] - c2).T[::-1])) % 360.0) / 10.0).astype(int), minlength=36) * per > 0.2 * (z1 - z0) * 0.3
            Tc = Q[kc] @ ac
            span = float(np.percentile(Tc[on], 99) - np.percentile(Tc[on], 1)) * ac[2]
            o = o + ac * ((z0 + z1) / 2 - o[2]) / ac[2]       # (the axis' point at the part's mid height)
            lk_on = int((lean[kc] & on).sum())
            if os.environ.get('OAK_LDBG'): log(f'LDBG r {r:.2f} rms {rms:.3f} arc {arc.sum()} span {span:.1f} area {on.sum() * per:.0f} lean {lk_on / on.sum():.2f} a {np.round(ac, 4)}')
            if rms > 0.08 or arc.sum() < 6 or span < 0.6 * (z1 - z0) or on.sum() * per < 20.0 or lk_on < 0.3 * on.sum() or abs(ac[2]) > math.cos(math.radians(1.0)):
                continue
            # a wall with draft (a cone) leans the same way all round; a leaning cylinder's wall leans with its direction
            nn_ = N[kc][on]
            fit_ = float(np.sqrt(np.mean((nn_[:, 2] + (nn_[:, 0] * ac[0] + nn_[:, 1] * ac[1]) / ac[2]) ** 2)))
            if os.environ.get('OAK_LDBG'): log(f'LDBG lean fit {fit_:.4f} against spread {float(np.std(nn_[:, 2])):.4f}')
            if fit_ > 0.5 * float(np.std(nn_[:, 2])):
                continue
            if any(abs(r - q['r']) < 0.3 and np.linalg.norm(o - np.array(q['o'])) < 0.3 for q in out):
                continue
            out.append({'o': [round(float(v), 4) for v in o], 'a': [round(float(v), 6) for v in ac], 'r': round(r, 3), '_arc': int(arc.sum()), '_area': float(on.sum() * per)})
    axes = []
    for q in out:
        if not any(abs(np.dot(q['a'], t)) > math.cos(math.radians(0.3)) for t in axes):
            axes.append(np.array(q['a']))
    planes = []                                              # flat walls that lean along the same axis: cut with the same tool

    def flat_walls(kp):
        if kp.sum() * per < 15.0:
            return
        Qp, Npl = Q[kp], N[kp]
        ab = np.floor((np.degrees(np.arctan2(Npl[:, 1], Npl[:, 0])) % 360.0) / 2.0).astype(int)
        for b in np.argsort(-np.bincount(ab, minlength=180))[:6]:
            kb = ab == b
            if kb.sum() * per < 15.0:
                break
            n0 = Npl[kb].mean(0); n0 /= np.linalg.norm(n0)
            kk = Npl @ n0 > 0.9995
            if kk.sum() < 10:                                # (walls that lean both ways in one direction of plan)
                continue
            dd = Qp[kk] @ n0
            hb_, ed_ = np.histogram(dd, bins=np.arange(dd.min() - 0.1, dd.max() + 0.2, 0.1))
            for pk in np.argsort(-hb_)[:3]:
                on = np.abs(dd - (ed_[pk] + 0.05)) < 0.15
                if on.sum() * per < 15.0:
                    continue
                pts = Qp[kk][on]
                cen = pts.mean(0)
                w_, v_ = np.linalg.eigh(np.cov((pts - cen).T))
                n = v_[:, 0] * (1.0 if v_[:, 0] @ n0 > 0 else -1.0)
                if n @ n0 < 0.9995 or abs(n[2]) < 0.01:
                    n = n0
                d = float(cen @ n)
                rms = float(np.sqrt(np.mean((pts @ n - d) ** 2)))
                h = math.hypot(n[0], n[1])
                tt = (-n[1] * pts[:, 0] + n[0] * pts[:, 1]) / h
                t0_, t1_ = float(np.percentile(tt, 0.5)), float(np.percentile(tt, 99.5))
                span = float(np.percentile(pts[:, 2], 99) - np.percentile(pts[:, 2], 1))
                if rms > 0.06 or span < 0.6 * (z1 - z0) or t1_ - t0_ < 2.0:
                    continue
                if any(n @ np.array(g_['n']) > 0.9995 and abs(d - g_['d']) < 0.2 for g_ in planes):
                    continue
                planes.append({'n': [round(float(v), 6) for v in n], 'd': round(d, 4), 't': [round(t0_, 3), round(t1_, 3)], '_area': float(on.sum() * per)})
    for a in axes:
        kp = lean & (np.abs(N @ a) < 0.012)
        for q in out:
            o_, a_ = np.array(q['o']), np.array(q['a'])
            d_ = Q - o_
            kp &= np.abs(np.linalg.norm(d_ - (d_ @ a_)[:, None] * a_, axis=1) - q['r']) > 0.25
        flat_walls(kp)
    scoops = []
    if 'scoopedwall' not in os.environ.get('OAK_OFF', ''):
        # 2.193: a wall hollowed to a round over the part's whole height (a big round cut in from the side along a
        # level axis: the Prusa motor plate's corner). Its normals all look one way in plan and meet on that axis.
        hn = np.maximum(np.hypot(N[:, 0], N[:, 1]), 1e-9)
        H2 = np.c_[N[:, 0] / hn, N[:, 1] / hn]
        kl = np.abs(N[:, 2]) > 0.03
        ab = np.floor((np.degrees(np.arctan2(N[kl, 1], N[kl, 0])) % 360.0) / 2.0).astype(int)
        cnt_ = np.bincount(ab, minlength=180)
        for b in np.argsort(-cnt_)[:6]:
            if cnt_[b] * per < 15.0:
                break
            u = H2[kl][ab == b].mean(0); u /= np.linalg.norm(u)
            kb = H2 @ u > math.cos(math.radians(1.5))
            if kb.sum() < 50:
                continue
            ut = np.array([-u[1], u[0]])
            sz = np.c_[Q[kb, :2] @ u, Q[kb, 2]]
            tb = Q[kb, :2] @ ut
            n2 = np.c_[hn[kb], N[kb, 2]]
            best = None
            for r in np.arange(4.0, 80.01, 0.5):
                C = sz + r * n2                              # (a hollow face's normals look at its axis)
                slo = C.min(0) - 1.0
                ij = np.floor((C - slo) / 0.3).astype(int)
                w = int(ij[:, 0].max()) + 2; h = int(ij[:, 1].max()) + 2
                if w * h > 4000000:
                    continue
                c2 = np.bincount(ij[:, 1] * w + ij[:, 0], minlength=w * h).reshape(h, w).astype(float)
                sm = c2.copy()
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dy or dx:
                            sm += S._shift(c2, dy, dx, 0.0)
                ii, jj = np.unravel_index(int(sm.argmax()), sm.shape)
                if best is None or sm[ii, jj] > best[0]:
                    best = (float(sm[ii, jj]), slo + (np.array([jj, ii]) + 0.5) * 0.3, float(r))
            if best is None or best[0] * per < 15.0:
                continue
            c, r = best[1], best[2]
            on = None
            for _ in range(3):
                dv = c - sz
                dn = np.linalg.norm(dv, axis=1)
                on = (np.abs(dn - r) < 0.2) & (np.einsum('ij,ij->i', dv, n2) > 0.995 * dn)
                if on.sum() < 30:
                    break
                A_ = np.c_[2 * sz[on], np.ones(on.sum())]
                s3 = np.linalg.lstsq(A_, (sz[on] ** 2).sum(1), rcond=None)[0]
                c, r = s3[:2], float(np.sqrt(max(s3[2] + s3[0] ** 2 + s3[1] ** 2, 1e-9)))
            if on is None or on.sum() < 30 or not 3.0 <= r <= 120.0:
                continue
            hb_ = np.bincount(np.floor((tb[on] - tb[on].min()) / 0.5).astype(int)) * per > 0.15 * (z1 - z0)
            runs, st = [], None
            for i_, f_ in enumerate(list(hb_) + [False]):
                if f_ and st is None:
                    st = i_
                elif not f_ and st is not None:
                    runs.append((i_ - st, st, i_)); st = None
            if not runs:
                continue
            _, ra, rb = max(runs)
            t0_, t1_ = float(tb[on].min()) + 0.5 * ra, float(tb[on].min()) + 0.5 * rb
            on &= (tb >= t0_) & (tb <= t1_)
            if on.sum() < 30:
                continue
            t0_, t1_ = float(np.percentile(tb[on], 0.5)), float(np.percentile(tb[on], 99.5))
            rms = float(np.sqrt(np.mean((np.linalg.norm(sz[on] - c, axis=1) - r) ** 2)))
            span = float(np.percentile(sz[on, 1], 99) - np.percentile(sz[on, 1], 1))
            bend = float(np.percentile(n2[on, 1], 97) - np.percentile(n2[on, 1], 3))
            if os.environ.get('OAK_LDBG'): log(f'LDBG scoop r {r:.2f} c {np.round(c, 2)} rms {rms:.3f} span {span:.1f} bend {bend:.2f} t {t0_:.1f}..{t1_:.1f} area {on.sum() * per:.0f}')
            if rms > 0.12 or span < 0.4 * (z1 - z0) or bend < 0.15 or t1_ - t0_ < 2.0 or on.sum() * per < 15.0:
                continue
            # its own axis, which need not lie level: the direction all its normals are square to, from every point on it
            ta = P[:, :2] @ ut
            dva = np.c_[c[0] - P[:, :2] @ u, c[1] - P[:, 2]]
            dna = np.maximum(np.linalg.norm(dva, axis=1), 1e-9)
            ona = (np.abs(dna - r) < 0.3) & ((Np[:, :2] @ u) * dva[:, 0] + Np[:, 2] * dva[:, 1] > 0.98 * dna) & (ta >= t0_) & (ta <= t1_)
            ax, cc, rr = np.array([ut[0], ut[1], 0.0]), None, r
            for _ in range(3):
                if ona.sum() < 50:
                    break
                w_, v_ = np.linalg.eigh(Np[ona].T @ Np[ona])
                ax = v_[:, 0] * (1.0 if v_[:2, 0] @ ut > 0 else -1.0)
                e1 = np.cross(ax, [0.0, 0.0, 1.0]); e1 /= np.linalg.norm(e1); e2 = np.cross(ax, e1)
                U = np.c_[P @ e1, P @ e2]
                A_ = np.c_[2 * U[ona], np.ones(ona.sum())]
                s3 = np.linalg.lstsq(A_, (U[ona] ** 2).sum(1), rcond=None)[0]
                cc, rr = s3[:2], float(np.sqrt(max(s3[2] + s3[0] ** 2 + s3[1] ** 2, 1e-9)))
                dU = cc - U
                dnu = np.maximum(np.linalg.norm(dU, axis=1), 1e-9)
                rad = (dU[:, 0, None] * e1 + dU[:, 1, None] * e2) / dnu[:, None]
                ona = (np.abs(dnu - rr) < 0.15) & (np.einsum('ij,ij->i', rad, Np) > 0.98) & (ta >= t0_) & (ta <= t1_)
            if cc is None or ona.sum() < 50 or abs(ax[2]) > math.sin(math.radians(25.0)) or not 3.0 <= rr <= 150.0:
                continue
            rms = float(np.sqrt(np.mean((np.linalg.norm(U[ona] - cc, axis=1) - rr) ** 2)))
            if os.environ.get('OAK_LDBG'): log(f'LDBG scoop axis {np.round(ax, 4)} r {rr:.2f} rms {rms:.3f} area {ona.sum() * per:.0f}')
            span = float(np.percentile(P[ona, 2], 99) - np.percentile(P[ona, 2], 1))
            if rms > 0.06 or ona.sum() * per < 15.0 or span < 0.6 * (z1 - z0):
                continue
            if any(abs(rr - g_['r']) < 0.5 and abs(float(ax @ g_['a'])) > math.cos(math.radians(2.0)) and min(t1_, g_['t'][1]) > max(t0_, g_['t'][0]) for g_ in scoops):
                continue
            o3 = cc[0] * e1 + cc[1] * e2
            hp = math.hypot(ax[0], ax[1])
            up = np.array([ax[1], -ax[0]]) / hp
            up *= 1.0 if up @ u > 0 else -1.0
            sp = P[ona, :2] @ up
            scoops.append({'u': up, 'ut': ax[:2] / hp, 'o': o3, 'a': ax, 'r': rr, 't': [t0_, t1_], 's': [float(sp.min()), float(sp.max())], '_area': float(ona.sum() * per)})
    if not out and not planes and not scoops:
        return m, []
    top, bot, sil = top.copy(), bot.copy(), sil.copy()
    sil0 = sil.copy()
    gone = np.zeros(sil.shape, bool)
    kept = []
    flat = np.ones(sil.shape, bool)                          # cells that lie on a level (a neighbour's height is only taken from these)
    for Z in (top, bot):
        gy_, gx_ = np.gradient(np.where(sil, Z, np.nan), res)
        flat &= np.nan_to_num(np.hypot(gx_, gy_), nan=9.0) < 0.3
    grow_ = max(3, int(round(0.3 / res)))
    jobs, shs = [], []
    for q in out:
        o, a, r = np.array(q['o']), np.array(q['a']), q['r']
        sh = np.zeros(sil.shape, bool)                       # the cells the round face passes over, at any height of the part
        for z in np.linspace(z0, z1, max(8, int((z1 - z0) / 0.5))):
            d = np.stack([X - o[0], Y - o[1], np.full(X.shape, z - o[2])], -1)
            sh |= np.linalg.norm(d - (d @ a)[..., None] * a, axis=-1) < r + 0.5 * res
        shs.append(sh)
    allsh = np.zeros(sil.shape, bool)
    for sh in shs:
        allsh |= S.dilate(sh, grow_)
    cl_, ncl_ = components(np.where(allsh, 0, -1))           # (grooves side by side are one notch: closed straight across together)
    insof = {}
    for q, sh in zip(out, shs):
        a, r = np.array(q['a']), q['r']
        sh2 = S.dilate(sh, grow_)
        c_ = int(np.bincount(cl_[sh2 & (cl_ >= 0)]).argmax())
        if c_ not in insof:
            grp = cl_ == c_
            ring = S.dilate(grp, max(2, int(round(1.0 / res)))) & sil0   # (with the part's own cells under the round: an ear it runs out through)
            hull = _hull(np.c_[X[ring], Y[ring]]) if ring.sum() >= 8 else []   # the notch closed straight across, from the outline on both sides of it
            ins = np.ones(sil.shape, bool) if len(hull) >= 3 else np.zeros(sil.shape, bool)
            for (xa, ya), (xb, yb) in zip(hull, hull[1:] + hull[:1]):
                ln_ = math.hypot(xb - xa, yb - ya)
                nx_, ny_ = (yb - ya) / ln_, -(xb - xa) / ln_     # outwards
                if max(abs(nx_), abs(ny_)) > math.cos(math.radians(3.0)):   # (cells give a chord a degree off: square to the maps, as the walls are)
                    nx_, ny_ = (float(np.sign(nx_)), 0.0) if abs(nx_) > abs(ny_) else (0.0, float(np.sign(ny_)))
                ins &= nx_ * X + ny_ * Y <= max(nx_ * xa + ny_ * ya, nx_ * xb + ny_ * yb) + 0.5 * res + 1e-9
            insof[c_] = ins
        if not insof[c_].any():
            continue
        jobs.append((q, (sh2 & sil0) | (S.dilate(sh, 2) & insof[c_]),   # (a hair beyond the round too: the corner of the wall it runs out through)
                     f"a round face of r {r:.2f} cut through the part along an axis that leans {math.degrees(math.acos(min(1.0, abs(a[2])))):.1f} degrees ({q['_area']:.0f} mm2, {10 * q['_arc']} degrees round)"))
    for q in planes:
        n, d = np.array(q['n']), q['d']
        h = math.hypot(n[0], n[1])
        sc_ = (n[0] * X + n[1] * Y) / h                       # across the wall, outwards
        tc_ = (-n[1] * X + n[0] * Y) / h
        sa, sb = sorted(((d - n[2] * z0) / h, (d - n[2] * z1) / h))
        along = (tc_ > q['t'][0] - 0.5 * res) & (tc_ < q['t'][1] + 0.5 * res)
        band = along & (sc_ > sa - (grow_ + 0.5) * res) & (sc_ < sb + 1.0)
        ends = []
        for te, sg in ((q['t'][0], -1.0), (q['t'][1], 1.0)):  # past an end that stands free the cut runs on; at one that meets more of the part it stops
            past = (sc_ > sa) & (sc_ < sb) & (sg * (tc_ - te) > 0.2) & (sg * (tc_ - te) < 0.8)
            ends.append(te + sg * (1.0 if past.sum() and (past & sil0).sum() < 0.3 * past.sum() else 0.0))
        q['t'] = [round(ends[0], 3), round(ends[1], 3)]
        q['s1'] = round(float(sb) + 1.0, 3)
        jobs.append((q, band & sil0, f"a flat wall leaning along that axis ({q['_area']:.0f} mm2)"))
    for g_ in scoops:
        u, ut, o, a, r = g_['u'], g_['ut'], g_['o'], g_['a'], g_['r']
        sc_ = u[0] * X + u[1] * Y
        tc_ = ut[0] * X + ut[1] * Y
        sa, sb = g_['s']

        def cyl(Xs, Ys):                                     # where the line straight up through a cell meets the round: from, to
            d0 = np.stack([Xs - o[0], Ys - o[1], np.full(Xs.shape, -o[2])], -1)
            d0p = d0 - (d0 @ a)[..., None] * a
            ezp = np.array([0.0, 0.0, 1.0]) - a[2] * a
            qa, qb, qc = float(ezp @ ezp), d0p @ ezp, (d0p * d0p).sum(-1) - r * r
            disc = qb * qb - qa * qc
            rt = np.sqrt(np.maximum(disc, 0.0))
            return (-qb - rt) / qa, (-qb + rt) / qa, disc > 0
        zlo, zhi, hit = cyl(X, Y)
        zli, zhj, hiti = cyl(X - res * u[0], Y - res * u[1])   # (a cell holds the round's height at its inner edge)
        ends = []
        for te, sg in ((g_['t'][0], -1.0), (g_['t'][1], 1.0)):
            past = (sc_ > sa) & (sc_ < sb) & (sg * (tc_ - te) > 0.2) & (sg * (tc_ - te) < 0.8)
            ends.append(te + sg * (1.0 if past.sum() and (past & sil0).sum() < 0.3 * past.sum() else 0.0))
        # an end where more of the part stands in front of the round: it stops before that
        mine = sil0 & hiti & (sc_ < sb)
        front = mine & (top - zli > 0.3) & (top < zhj - 0.3)   # (over the round's upper half the part hangs over it)
        for e_, sg in ((0, 1.0), (1, -1.0)):
            for _ in range(int((ends[1] - ends[0]) / 0.5)):
                sl = mine & (sg * (tc_ - ends[e_]) >= 0) & (sg * (tc_ - ends[e_]) < 0.5)
                if not sl.sum() or (sl & front).sum() < 0.3 * sl.sum():
                    break
                ends[e_] += sg * 0.25
        if ends[1] - ends[0] < 2.0:
            continue
        along = (tc_ > ends[0] - 0.5 * res) & (tc_ < ends[1] + 0.5 * res)
        band = along & (sc_ > sa - (grow_ + 0.5) * res) & (sc_ < sb + 1.0)
        # past an end where the scan has nothing inside the round (it runs down behind a sloping foot and out of the
        # part) the cut runs on; the maps keep what stands there
        for e_, sg in ((0, -1.0), (1, 1.0)):
            for _ in range(int(400.0 / 0.25)):
                sl = mine & (sg * (tc_ - ends[e_]) > 0) & (sg * (tc_ - ends[e_]) <= 0.5)
                if not sl.sum():
                    ends[e_] += sg * 1.0
                    break
                if (sl & front).sum() > 0.1 * sl.sum():
                    break
                ends[e_] += sg * 0.25
        main_ = along
        along = (tc_ > ends[0] - 0.5 * res) & (tc_ < ends[1] + 0.5 * res)
        zlp, _, hitp = cyl(X + res * u[0], Y + res * u[1])   # (there, the cells whose own surface is the round: where it runs out through a wall)
        onc = mine & (top <= zli + 0.3) & (top >= np.where(hitp, zlp, -np.inf) - 0.3) & (top < zhj - 0.3)
        band = band | (along & ~main_ & S.dilate(onc, 1) & (sc_ < sb + 1.0))
        # the round must take nothing else of the part along its length
        other = along & sil0 & (sc_ < sa - 1.5 * res) & hit & (np.minimum(top, zhi) - np.maximum(bot, zlo) > 0.1)
        if other.sum() * res * res > 1.0:
            log(f"a wall hollowed to a round of r {r:.1f} not taken: the round would cut {other.sum() * res * res:.0f} mm2 more of the part")
            continue
        hp = math.hypot(a[0], a[1])
        o1 = o + a * ((ends[0] - o[:2] @ ut) / hp)
        q = {'o': [round(float(v), 4) for v in o1], 'a': [round(float(v), 6) for v in a], 'r': round(float(r), 3), 'len': round(float((ends[1] - ends[0]) / hp), 3)}
        lie = math.degrees(math.asin(min(1.0, abs(a[2]))))
        jobs.append((q, band & sil0, f"a wall hollowed to a round of r {r:.2f} along an axis {'that lies level' if lie < 0.5 else f'{lie:.1f} degrees from level'}, {q['len']:.1f} long ({g_['_area']:.0f} mm2)"))
    shadow = np.zeros(sil.shape, bool)
    for _, F, _ in jobs:
        shadow |= F
    known = sil0 & ~shadow & flat
    for name, Z in (('top', top), ('bot', bot)):
        new, todo, kn = Z.copy(), shadow.copy(), known.copy()
        for _ in range(int(80.0 / res)):
            if not todo.any():
                break
            acc = np.full(Z.shape, -np.inf if name == 'top' else np.inf)
            hit = np.zeros(Z.shape, bool)
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                kk = np.roll(kn, (da, db), (0, 1)); vv = np.roll(new, (da, db), (0, 1))
                acc = np.where(kk, (np.maximum if name == 'top' else np.minimum)(acc, vv), acc); hit |= kk
            take = todo & hit
            if not take.any():
                break
            new[take] = acc[take]; todo &= ~take; kn = kn | take
        if todo.sum() > 0.05 * shadow.sum():
            return m, []
        if name == 'top':
            top = np.where(shadow, new, top)
        else:
            bot = np.where(shadow, new, bot)
    sil = sil | (shadow & np.isfinite(top) & np.isfinite(bot))
    gone = shadow
    for q, F, told in jobs:
        kept.append({k_: v_ for k_, v_ in q.items() if not k_.startswith('_')})
        log(told + ': read without it, then cut')
    if not kept:
        return m, []
    m = dict(m, top=top, bot=bot, sil=sil)
    if m.get('patch'):
        pt = m['patch']
        m['patch'] = dict(pt, top=np.where(gone, -1, pt['top']), bot=np.where(gone, -1, pt['bot']))
    return m, kept


def lying_seats(m, P, Np, log=lambda s: None):
    """Turned seats lying in the part (2.167): a seat for a motor, a bearing or a shaft whose axis runs along the face
    it is sunk in, half of it or less in the part, in steps and cones (the Prusa extruder's motor plate). Seen from
    above it is a stair of curved faces, and as levels it came out as that stair. Read from the scan's own points as
    seat_holes reads upright holes: the normals of a turned shape's points all cross its axis, so the axes along the
    map's x and y are where those lines pile up, seen along that direction; about an axis the points' radius against
    their place along it is the outline, in straight pieces. A seat of two radii or more, cylinders along half its length or more, seen over 100 to
    200 degrees on one side of its axis, is a feature of its own: in the map its cells get the height of the face it is sunk in, so
    that the levels are read without it, and it is cut as one turned shape (add_turns). Returns (the map,
    [{'ax', 'c', 'pts', 'open'}])."""
    if 'lyingseats' in os.environ.get('OAK_OFF', ''):
        return m, []
    res, lo, out = m['res'], m['lo'], []
    top, bot, sil = m['top'].copy(), m['bot'].copy(), m['sil']
    Z = top
    gone = [np.zeros(Z.shape, bool), np.zeros(Z.shape, bool)]
    per = float(m['A'].sum()) / len(P)
    dirs = [0.0, 90.0]
    if 'seatsaslant' not in os.environ.get('OAK_OFF', ''):
        # 2.168: an axis at any angle in plan (a cable groove running across a clip at a slant). The normals of a shape
        # turned about a level axis all lean square to that axis in plan: such directions stand out among the leaning normals
        lean = (np.abs(Np[:, 2]) > 0.15) & (np.abs(Np[:, 2]) < 0.98)
        a_ = np.degrees(np.arctan2(Np[lean, 1], Np[lean, 0])) % 180.0
        hh = np.histogram(a_, bins=np.arange(0.0, 181.0, 2.0))[0].astype(float)
        for _ in range(3):
            j = int(np.argmax(hh))
            if hh[j] * per < 40.0:
                break
            mid = 2.0 * j + 1.0
            hh[[(j - 1) % 90, j, (j + 1) % 90]] = 0
            if min(abs(mid - q_) for q_ in (0.0, 90.0, 180.0)) < 5.0:
                continue
            hh[[(j - 2) % 90, (j + 2) % 90]] = 0
            ad = None
            for wd in (4.0, 2.5, 1.5):                       # the direction all of them are square to, read ever closer
                w_ = np.flatnonzero(lean)[np.abs((a_ - mid + 90.0) % 180.0 - 90.0) < wd]
                if len(w_) < 50:
                    break
                ad = np.linalg.eigh(Np[w_].T @ Np[w_])[1][:, 0]
                mid = (float(np.degrees(np.arctan2(ad[1], ad[0]))) + 90.0) % 180.0
            if ad is None or abs(ad[2]) > 0.02:
                continue
            th_ = round(float(np.degrees(np.arctan2(ad[1], ad[0])) % 180.0), 2)
            if all(abs((th_ - q_ + 90.0) % 180.0 - 90.0) > 5.0 for q_ in dirs):
                dirs.append(th_)
    for th in dirs:
        ax, o = 0, [1, 2]                                    # the build turned in plan so that this direction is x
        ca, sa = math.cos(math.radians(th)), math.sin(math.radians(th))
        P0, Pr = P, np.stack([P[:, 0] * ca + P[:, 1] * sa, -P[:, 0] * sa + P[:, 1] * ca, P[:, 2]], 1)
        Nr = np.stack([Np[:, 0] * ca + Np[:, 1] * sa, -Np[:, 0] * sa + Np[:, 1] * ca, Np[:, 2]], 1)
        name = {0.0: 'along x', 90.0: 'along y'}.get(th, f'at {th:.1f} degrees in plan')
        n2 = Nr[:, o]; ln = np.hypot(n2[:, 0], n2[:, 1])
        k = (ln > 0.15) & (np.abs(n2 / np.maximum(ln, 1e-9)[:, None]).max(1) < 0.995)   # (not a face square to an axis)
        if k.sum() * per < 40.0:
            continue
        Q, Q0, p2, d = Pr[k], P0[k], Pr[k][:, o], n2[k] / ln[k][:, None]
        g = 0.2
        l0 = p2.min(0) - 26.0; shp = np.ceil((p2.max(0) + 26.0 - l0) / g).astype(int) + 1
        H = np.zeros(int(shp[0]) * int(shp[1]))
        for r_ in np.arange(1.0, 25.01, g):                  # (the axis lies on the side the normal points to: a hollow)
            q = np.floor((p2 + r_ * d - l0) / g).astype(int)
            H += np.bincount(q[:, 0] * int(shp[1]) + q[:, 1], minlength=len(H))
        H = H.reshape(int(shp[0]), int(shp[1]))
        for _ in range(3):
            i = np.unravel_index(int(H.argmax()), H.shape)
            if H[i] * per < 15.0:
                break
            c = l0 + (np.array(i) + 0.5) * g
            H[max(i[0] - 15, 0):i[0] + 16, max(i[1] - 15, 0):i[1] + 16] = 0
            chain = None
            for it in range(3):                              # the outline, then the axis set on the outline's cylinders, twice
                v = c - p2; t = (v * d).sum(1); off = np.abs(v[:, 0] * d[:, 1] - v[:, 1] * d[:, 0])
                s = np.flatnonzero((off < (0.3 if it == 0 else 0.15)) & (t > 0.8))
                if len(s) * per < 30.0:
                    chain = None
                    break
                s = s[np.argsort(Q[s, ax])]
                y = Q[s, ax]; u = p2[s] - c; r = np.hypot(u[:, 0], u[:, 1]); ang = np.arctan2(u[:, 1], u[:, 0])
                S_ = [q for q in _turn_profile(y, r, ang, 0.15 if it == 0 else 0.06) if 1.75 < q['ang'][1] - q['ang'][0] < 3.5 and (q['ang'][0] > 0) == (q['ang'][1] > 0)]
                chains, cur = [], []
                for q in S_:                                 # pieces that follow each other (a gap in one line is an opening it runs through)
                    if cur and q['y0'] - cur[-1]['y1'] > 1.0 and (abs(q['b'] - cur[-1]['b']) > 1e-3 or abs(q['a'] - cur[-1]['a']) > 0.05):
                        chains.append(cur); cur = []
                    cur.append(q)
                if cur:
                    chains.append(cur)
                chains = [ch for ch in chains if len({q['ang'][0] > 0 for q in ch}) == 1]
                chain = max(chains, key=lambda ch: sum(q['n'] for q in ch)) if chains else None
                if chain is None or it == 2:
                    break
                cy = [q for q in chain if q['b'] == 0.0]
                if not cy:
                    break
                A_, b_ = [], []
                for q in cy:
                    un = u[q['w']] / r[q['w']][:, None]
                    A_.append(un - un.mean(0)); b_.append((r[q['w']] - r[q['w']].mean()))
                dc = np.linalg.lstsq(np.vstack(A_), np.concatenate(b_), rcond=None)[0]
                if np.hypot(*dc) > 0.4:
                    break
                c = c + dc
            if chain is None:
                continue
            R_ = lambda q, t_: q['a'] + q['b'] * t_
            mids = sorted(R_(q, 0.5 * (q['y0'] + q['y1'])) for q in chain if q['b'] == 0.0)
            length = sum(q['y1'] - q['y0'] for q in chain)
            if sum(q['n'] for q in chain) * per < 40.0 or length < 4.0 or len(mids) < 2 or mids[-1] - mids[0] < 0.3:
                continue
            if sum(q['y1'] - q['y0'] for q in chain if q['b'] == 0.0) < 0.5 * length:   # (mostly cones: a curved face read in bits, no seat of steps)
                continue
            opens = 1 if chain[0]['ang'][0] < 0 else -1      # points under the axis: the seat opens upward
            pts = [(chain[0]['y0'], R_(chain[0], chain[0]['y0']))]
            for q, q2 in zip(chain[:-1], chain[1:]):
                if abs(q['b'] - q2['b']) > 1e-3:
                    yi = (q2['a'] - q['a']) / (q['b'] - q2['b'])
                    if q['y1'] - 0.4 <= yi <= q2['y0'] + 0.4:
                        pts.append((yi, R_(q, yi))); continue
                ym = 0.5 * (q['y1'] + q2['y0'])
                if abs(R_(q, ym) - R_(q2, ym)) < 0.03:
                    continue
                pts += [(ym, R_(q, ym)), (ym, R_(q2, ym))]
            pts.append((chain[-1]['y1'], R_(chain[-1], chain[-1]['y1'])))
            if any(r_ <= 0.05 for _, r_ in pts) or any(b[0] < a[0] - 1e-9 for a, b in zip(pts[:-1], pts[1:])):
                continue
            w = np.concatenate([q['w'] for q in chain])
            Zs = top if opens == 1 else bot
            zrim = float(np.max(Q[s[w], 2])) if opens == 1 else float(np.min(Q[s[w], 2]))
            gi, gj = np.indices(Z.shape)
            gx_, gy_ = lo[0] + (gj + 0.5) * res, lo[1] + (gi + 0.5) * res
            ct, ch = gx_ * ca + gy_ * sa, -gx_ * sa + gy_ * ca - c[0]
            if 'seatsaslant' not in os.environ.get('OAK_OFF', ''):
                for e_, sg in ((0, -1.0), (-1, 1.0)):        # 2.168: an end with no face of the part beyond it runs out of the part
                    t0, r0 = pts[e_]                         # (a groove that leaves through a wall or a corner cut)
                    strip = (sg * (ct - t0) > 0.5) & (sg * (ct - t0) < 2.5) & (np.abs(ch) < 0.7 * r0)
                    if (strip & sil & np.isfinite(Zs) & (np.abs(Zs - zrim) < 0.5)).sum() < 0.3 * max(strip.sum(), 1):
                        pts.insert(0 if e_ == 0 else len(pts), (t0 + sg * (2.0 * r0 + 1.0), r0))
            # the seat leaves the map: its cells get the height of the face it is sunk in
            F = np.zeros(Z.shape, bool)
            jj = np.clip(np.floor((Q0[s[w], 0] - lo[0]) / res).astype(int), 0, Z.shape[1] - 1)
            ii = np.clip(np.floor((Q0[s[w], 1] - lo[1]) / res).astype(int), 0, Z.shape[0] - 1)
            F[ii, jj] = True
            grow = lambda M: M | np.roll(M, 1, 0) | np.roll(M, -1, 0) | np.roll(M, 1, 1) | np.roll(M, -1, 1)
            rt = np.interp(ct, [a_ for a_, _ in pts], [b_ for _, b_ in pts], left=-1.0, right=-1.0)
            with np.errstate(invalid='ignore'):
                F |= (np.abs(ch) < rt) & (np.abs(Zs - (c[1] - opens * np.sqrt(np.clip(rt ** 2 - ch ** 2, 0.0, None)))) < 0.4)
            F = grow(grow(F)); F = ~grow(~F)
            F &= sil & np.isfinite(Zs)
            known = sil & ~F & np.isfinite(Zs) & ((Zs >= zrim - 0.5) if opens == 1 else (Zs <= zrim + 0.5))
            known &= grow(grow(F))                           # (the face around the seat only)
            if not known.any():
                log(f"a turned seat {name} is not sunk in a face of the part: left as levels")
                continue
            zface = float(np.median(Zs[known]))
            known &= np.abs(Zs - zface) < 0.3
            new, todo = Zs.copy(), F.copy()
            for _ in range(int(60.0 / res)):
                if not todo.any():
                    break
                moved = False
                for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    take = todo & np.roll(known, (da, db), (0, 1))
                    if take.any():
                        new[take] = np.roll(new, (da, db), (0, 1))[take]; todo &= ~take; moved = True
                known = known | (F & ~todo)
                if not moved:
                    break
            if todo.sum() > 0.2 * F.sum():
                log(f"a turned seat {name} is not sunk in a face of the part: left as levels")
                continue
            if opens == 1:
                top = np.where(F & ~todo, new, top); gone[0] |= F
            else:
                bot = np.where(F & ~todo, new, bot); gone[1] |= F
            cz = zface if abs(zface - c[1]) < 0.12 else float(c[1])
            g_ = {'dir': th, 'c': [round(float(c[0]), 3), round(cz, 4)], 'pts': [[round(float(a), 2), round(float(b), 3)] for a, b in pts], 'open': opens}
            out.append(g_)
            log(f"a turned seat lying {name}, {pts[-1][0] - pts[0][0]:.1f} long, radii " + ', '.join(f'{v:.2f}' for v in sorted({round(v, 2) for v in mids})) + f" in {len(pts) - 1} pieces, sunk in from {'the top' if opens == 1 else 'underneath'}: a feature of its own")
    if not out:
        return m, out
    m = dict(m, top=top, bot=bot)
    if m.get('patch'):                                       # (curved faces read there before are the seat's)
        pt = m['patch']
        lab = []
        for L_, G_ in ((pt['top'], gone[0]), (pt['bot'], gone[1])):
            G2 = G_.copy()
            for q in np.unique(L_[G_ & (L_ >= 0)]):          # a curved face that is half the seat's is the seat's
                if (G_ & (L_ == q)).sum() >= 0.5 * (L_ == q).sum():
                    G2 |= L_ == q
            lab.append(np.where(G2, -1, L_))
        m['patch'] = dict(pt, top=lab[0], bot=lab[1])
    return m, out


def seat_clear(m, turn):
    """A side's map without a turned seat that was read from another side (2.168): the cells whose surface lies on the
    seat (its outline 'pts' turned about the axis through 'o' along 'a', in the part's own frame) get the height of the
    face next to them, so that this side is drawn without the seat's stair."""
    res, lo, sil, R = m['res'], m['lo'], m['sil'], np.asarray(m['R'], float)
    o, a = np.asarray(turn['o'], float), np.asarray(turn['a'], float)
    tt, rr = [float(q[0]) for q in turn['pts']], [float(q[1]) for q in turn['pts']]
    gi, gj = np.indices(sil.shape)
    X, Y = lo[0] + (gj + 0.5) * res, lo[1] + (gi + 0.5) * res
    grow = lambda M: M | np.roll(M, 1, 0) | np.roll(M, -1, 0) | np.roll(M, 1, 1) | np.roll(M, -1, 1)
    out = dict(m)
    for name in ('top', 'bot'):
        Zs = m[name]
        ok = sil & np.isfinite(Zs)
        v = np.stack([X, Y, np.where(ok, Zs, 0.0)], -1) @ R - o
        t = v @ a
        rad = np.linalg.norm(v - t[..., None] * a, axis=-1)
        rt = np.interp(t, tt, rr, left=-1.0, right=-1.0)
        F = ok & (rt > 0) & (rad < rt + 0.4)                 # (what this side sees on the seat or inside it: air, once it is cut)
        if F.sum() * res * res < 2.0:
            continue
        F = grow(grow(F)); F = ~grow(~F)
        F &= ok
        known = ok & ~F & grow(grow(F))
        if not known.any():
            continue
        # (the face it runs out through: the outermost beside it, as a slope beside a face is drawn out to that face)
        known &= np.abs(Zs - float(np.percentile(Zs[known], 90.0 if name == 'top' else 10.0))) < 0.3
        new, todo = Zs.copy(), F.copy()
        for _ in range(int(60.0 / res)):
            if not todo.any():
                break
            moved = False
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                take = todo & np.roll(known, (da, db), (0, 1))
                if take.any():
                    new[take] = np.roll(new, (da, db), (0, 1))[take]; todo &= ~take; moved = True
            known = known | (F & ~todo)
            if not moved:
                break
        out[name] = np.where(F & ~todo, new, Zs)
    return out


def recipe(m, log=lambda s: None, plain=False):
    """The scan's maps as a recipe that sews into a solid, or {'err': why}. Regions whose outline cannot be drawn join
    their neighbours and the borders are traced again. plain: levels and upright walls only, whatever share of the maps
    lies on a level (one side of a part seen from several sides)."""
    S = _S()
    res, lo = m['res'], m['lo']
    turns, leans = [], []
    if not plain:
        P_, Np_ = S.sample(m['T'], m['N'], m['A'], 400000, seed=3)
        try:
            m, leans = leaning_rounds(m, P_, Np_, log)
        except Exception as e:
            log(f'leaning round faces not looked for ({str(e)[:80]})')
        m, turns = lying_seats(m, P_, Np_, log)
    holes = [] if plain else _one_bore(S.side_holes(m, log), log)
    rg = regions(m, holes, log, free=plain)
    if rg is None:
        return {'err': 'no flat levels in the scan'}
    if rg['reg'] is None:
        return {'err': 'not a part of flat levels', 'on_level': round(rg['fit'], 3), 'levels': [len(rg['top']), len(rg['bot'])]}
    if rg.get('rimmed'):                                    # (the rounded rim is drawn sharp: no curved faces)
        m = dict(m, patch=None)
    reg, regs, tz, bz = rg['reg'].copy(), rg['regions'], rg['top'], rg['bot']
    if any(sd and sd.get('facet') is not None for sd in (rg.get('tsurf') or []) + (rg.get('bsurf') or [])):
        b0_ = float(np.min(bz))                              # facets meet levels in cut lines: the heights as the design script will write them
        tz = np.round(float(round(b0_, 4)) + np.round(np.asarray(tz, float) - b0_, 3), 7)
        bz = np.round(float(round(b0_, 4)) + np.round(np.asarray(bz, float) - b0_, 3), 7)
        rg['top'], rg['bot'] = tz, bz
    shape = {'top': tz, 'bot': bz, 'regions': regs, 'tsurf': rg.get('tsurf'), 'bsurf': rg.get('bsurf')}
    P, Np = S.sample(m['T'], m['N'], m['A'], 400000, seed=3)
    if leans:                                                # (the leaning faces are cut later: no wall of the outline is moved onto their points)
        on_ = np.zeros(len(P), bool)
        for g_ in leans:
            if 'n' in g_:
                n_ = np.array(g_['n']); h_ = math.hypot(n_[0], n_[1])
                t_ = (-n_[1] * P[:, 0] + n_[0] * P[:, 1]) / h_
                on_ |= (np.abs(P @ n_ - g_['d']) < 0.3) & (t_ > g_['t'][0] - 0.3) & (t_ < g_['t'][1] + 0.3)
            else:
                d_ = P - np.array(g_['o']); a_ = np.array(g_['a'])
                on_ |= np.abs(np.linalg.norm(d_ - (d_ @ a_)[:, None] * a_, axis=1) - g_['r']) < 0.3
        P, Np = P[~on_], Np[~on_]
    studs, bores = [], []
    if not plain:
        reg, bores = seat_holes(reg, regs, tz, bz, m, P, Np, log)
        holes = [h for h in holes if not any(abs(float(h['a'][2])) > 0.999 and math.hypot(h['p'][0] - g['c'][0], h['p'][1] - g['c'][1]) < 0.5 for g in bores)]
        reg, regs, studs = round_studs(reg, regs, tz, bz, m, P, Np, log)
        shape['regions'] = regs
    corner_xy = lambda c: np.array([lo[0] + (c[1] - 1) * res, lo[1] + (c[0] - 1) * res])
    zt, zb = np.array([tz[t] for t, _ in regs]), np.array([bz[b] for _, b in regs])
    merged = raw = 0
    k_thin = int(math.ceil(0.3 / res)) - 1                   # (2.116) with cells finer than 0.3 mm (a small part): a region under
    if k_thin > 0 and not plain and 'thinregions' not in os.environ.get('OAK_OFF', ''):   # about 0.5 mm wide is no face of its own
        thin_ = [r for r in range(len(regs)) if (reg == r).any() and not S.erode(reg == r, k_thin).any()]
        thin_ = [r for r in thin_ if not _of_round(reg, regs, r, lo, res)]
        if thin_:
            log(f'regions {thin_} are under {round((2 * k_thin + 1) * res, 2)} mm wide: they join their neighbours')
            reg = _fill(np.where(np.isin(reg, thin_), -2, reg), lambda nb: np.abs(zt[nb] - m['top']) + np.abs(m['bot'] - zb[nb]))
    for attempt in range(5):
        reg = unpinch(reg)
        chains = trace(reg)
        for c in chains:
            a, b = c['pair']
            c['walls'] = _walls_of(shape, c)
            c['xy'] = np.array([corner_xy(q) for q in c['pts']])
            c['prims'] = fit_chain(c['xy'], c['closed'], res)
        if plain and 'sidecircle' not in os.environ.get('OAK_OFF', ''):
            on_circle(chains, log if attempt == 0 else (lambda s_: None))
        if CREASE and not plain:
            if crease_lines(chains, shape, log if attempt == 0 else (lambda s_: None)):
                crease_prims(chains)
        if not plain:
            one_circles(chains, reg, regs, lo, res, P, Np, log)
        if FLAT and not plain and 'flat1' not in os.environ.get('OAK_OFF', ''):   # 2.109.1: also in the one-direction build, before the
            flatten(chains, join=True)                       # walls move to the scan: the new line moves with them
        if not plain:
            arc_flats(chains, P, Np, log if attempt == 0 else (lambda s_: None))
            arc_bend(chains, P, Np, log if attempt == 0 else (lambda s_: None))
        moved = refine(chains, P, Np, short=not plain)   # (1.7: short walls traced across a corner are told only in levels builds)
        snap(chains, log, sides=plain, true_=bool((m.get('info') or {}).get('walls_true')) and not plain)
        main_dir = float(getattr(snap, 't0', 0.0))            # 2.124: the direction the walls were squared to (a hair off the grid's)
        edge_on_lines(chains, m, log)
        sharpen(chains, P, log, Np)
        if not plain and 'shortlines' not in os.environ.get('OAK_OFF', ''):   # 2.119
            short_lines(chains, log)
        if not plain:
            arc_stub(chains, P, Np, log if attempt == 0 else (lambda s_: None))
        tangent(chains)
        edge_on_lines(chains, m, log)
        crease_prims(chains)
        pos = crease_nodes(chains, _nodes_on_rounds(chains, solve_nodes(chains, corner_xy, steps=not plain)))
        raw = 0
        for c in chains:
            c['pieces'] = resolve(c, pos) if c['prims'] else []
            c['nil'] = bool(not c['closed'] and c.get('both') and float(np.hypot(*(np.asarray(pos[c['pts'][0]], float) - np.asarray(pos[c['pts'][-1]], float)))) < 1e-7)
            if c['nil']:                                     # (both its corners are the one point where four regions meet)
                c['pieces'] = []
            c['fitted'] = c['pieces'] or None
            if not c['pieces']:                              # no lines and arcs fit: as the cells have it
                c['pieces'], c['raw'] = raw_pieces(c, pos), True
                raw += 1
        rec = {'main_dir': main_dir, 'top': tz.tolist(), 'bot': bz.tolist(), 'regions': [list(r) for r in regs], 'chains': chains,
               'areas': [float((reg == r).sum() * res * res) for r in range(len(regs))], 'tsurf': rg.get('tsurf'), 'bsurf': rg.get('bsurf'), 'hosted': rg.get('hosted') or []}
        try:                                                 # a region under a surface that cannot be built is drawn flat, at its middle heights
            rec['zmed'] = [[float(np.nanmedian(m['bot'][reg == r])), float(np.nanmedian(m['top'][reg == r]))] if (reg == r).any() else None for r in range(len(regs))]
        except Exception:
            pass
        if plain:
            rec['whole'] = True
        if studs:
            rec['studs'] = [dict(g) for g in studs]
        if bores:
            rec['bores'] = [dict(g, seats=[dict(q) for q in g['seats']]) for g in bores]
        if turns:
            rec['turns'] = [dict(g) for g in turns]
        if leans:
            rec['leans'] = [dict(g) for g in leans]
        if rg.get('roofs'):
            rec['roofs'] = [dict(g) for g in rg['roofs']]
        body, why, bad = None, '', []
        for _ in range(6):                                   # a region whose fitted outline crosses itself: its chains as the cells have them
            body, why, bad = sew(_no_nil(rec), log)
            todo = [c for c in chains if not c.get('raw') and any(r in c['pair'] for r in bad)]
            if body is not None or not todo:
                break
            if len(todo) <= 12:                              # often one chain's fit is at fault: find it, keep the others' lines and arcs
                for c in todo:
                    keep = c['pieces']
                    c['pieces'] = raw_pieces(c, pos)
                    b2, why2, bad2 = sew(_no_nil(rec), lambda s: None)
                    if b2 is not None or not (set(bad2) & set(bad)):
                        c['raw'] = True
                        raw += 1
                        todo = None
                        break
                    c['pieces'] = keep
                if todo is None:
                    continue
            for c in todo:
                c['pieces'], c['raw'] = raw_pieces(c, pos), True
                raw += 1
        if body is None and bad:                             # simplified outlines of two chains can cross where regions are
            ex = [c for c in chains if any(r in c['pair'] for r in bad) and not c.get('exact')]   # a cell or two wide:
            for c in ex:                                     # back to their lines and arcs first: most of them are fine
                if c.get('raw') and c.get('fitted'):
                    c['pieces'], c['raw'] = c['fitted'], False
                    raw -= 1
            hit = crossing(ex)
            if not hit:                                      # (an arc is tested as its chord: a crossing can hide) as
                for c in ex:                                 # simplified cell lines, then
                    if not c.get('raw'):
                        c['pieces'], c['raw'] = raw_pieces(c, pos), True
                        raw += 1
                hit = crossing(ex)
            if hit:                                          # only the ones that do cross, when they can be told
                ex = [c for i, c in enumerate(ex) if i in hit]
            if ex:                                           # those chains exactly along the cells, their ends on the grid
                reset = set()
                for c in ex:
                    c['raw'], c['exact'] = True, 0.25        # thinned so that a stair is one line, if nothing crosses then
                    if not c['closed']:
                        reset |= {c['pts'][0], c['pts'][-1]}
                    c['pieces'] = exact_pieces(c, corner_xy, 0.25)
                if crossing([c for c in chains if any(r in c['pair'] for r in bad)]):
                    for c in ex:
                        c['exact'] = 1e-9
                for q in reset:
                    pos[q] = corner_xy(q)
                for c in chains:
                    if c.get('exact'):
                        c['pieces'] = exact_pieces(c, corner_xy, c['exact'])
                    elif not c['closed'] and (c['pts'][0] in reset or c['pts'][-1] in reset):
                        c['pieces'] = raw_pieces(c, pos) if c.get('raw') else (resolve(c, pos) or raw_pieces(c, pos))
                raw += len(ex)
                log(f'{len(ex)} chains around regions {bad} drawn exactly along the cells')
                body, why, bad = sew(_no_nil(rec), log)
                for _ in range(4):                           # what still fails: all of its chains
                    more = [c for c in chains if any(r in c['pair'] for r in bad) and not c.get('exact')]
                    if body is not None or not more:
                        break
                    for c in more:
                        c['raw'], c['exact'] = True, 0.25
                        if not c['closed']:
                            for q in (c['pts'][0], c['pts'][-1]):
                                pos[q] = corner_xy(q)
                                reset.add(q)
                        c['pieces'] = exact_pieces(c, corner_xy, 0.25)
                    if crossing([c for c in chains if any(r in c['pair'] for r in bad)]):
                        for c in more:
                            c['exact'] = 1e-9
                    for c in chains:
                        if c.get('exact'):
                            c['pieces'] = exact_pieces(c, corner_xy, c['exact'])
                        elif not c['closed'] and (c['pts'][0] in reset or c['pts'][-1] in reset):
                            c['pieces'] = raw_pieces(c, pos) if c.get('raw') else (resolve(c, pos) or raw_pieces(c, pos))
                    raw += len(more)
                    log(f'{len(more)} more chains around regions {bad} drawn exactly along the cells')
                    body, why, bad = sew(_no_nil(rec), log)
        if body is not None:
            break
        if not bad or attempt == 4:
            return {'err': 'the levels could not be sewn into a solid: ' + why, 'on_level': round(rg['fit'], 3)}
        merged += len(bad)                                   # still not: the region pinches or is a sliver; its cells join their neighbours
        log(f'regions {bad} join their neighbours')
        out = (lambda d: np.where(d > -2 * TOL, np.abs(d), 1e3 + np.abs(d))) if plain else np.abs
        reg = _fill(np.where(np.isin(reg, bad), -2, reg), lambda nb: out(zt[nb] - m['top']) + out(m['bot'] - zb[nb]))
    if moved:
        log(f'walls moved to the scan: {len(moved)} pieces, median {np.median(moved):+.3f} mm')
    old = None
    try:                                                     # outlines that are their own mirror image: drawn exactly so,
        open0 = _patch_open(rec)
        old = symmetry(rec, log)                             # when the solid still closes and is as close to the scan
        if rec['mirror']:
            b2 = sew(rec, lambda s_: None)[0]
            if b2 is None or not b2.isValid() or abs(b2.Volume() - body.Volume()) > 0.005 * body.Volume():
                raise ValueError('the solid changed')
            if _patch_open(rec) > open0:                     # 2.156: nor may it open the outline of a region under a sloping or curved face
                raise ValueError('the outline of a region under a sloping or curved face no longer closes')
            if not plain:
                for tl in (0.3, 0.1):                        # (at 0.1 mm too: a mirror line a hair off moves every wall)
                    n1, n2 = closeness(body, m, tol=tl), closeness(b2, m, tol=tl)
                    if n2 < n1 - (0.004 if tl > 0.2 else 0.03):
                        raise ValueError(f'{round(100 * n2, 1)} % against {round(100 * n1, 1)} % of the scan within {tl} mm')
            body = b2
            for c in chains:
                if not c['closed'] and c['pieces']:
                    pos[c['pts'][0]], pos[c['pts'][-1]] = np.asarray(c['pieces'][0][1], float), np.asarray(c['pieces'][-1][-1], float)
    except Exception as e:
        log(f'mirror not kept ({str(e)[:80]})')
        if old is not None:
            unsymmetry(rec, old)
        rec['mirror'] = []
    if plain:
        rec['rounds'], rec['holes'] = [], []
    else:
        body = lean_walls(rec, body, reg, P, Np, corner_xy, pos, log)
        rec['rounds'] = find_rounds(body, P, log)
        rec['holes'] = [dict(h) for h in holes]
    if FSTRIPS and not plain:
        try:
            rec['fstrips'] = facet_strips(rec, m, log)
        except Exception:
            rec['fstrips'] = []
    try:                                                     # (2.172) the heights the scan itself reaches: no face of the part lies beyond
        rec['zlim'] = [round(float(np.nanmin(m['bot'][m['sil']])), 4), round(float(np.nanmax(m['top'][m['sil']])), 4)]
        tz_ = np.asarray(m['T'])[:, :, 2]                     # (a pointed top's tip lies between the cells: the triangles' own corners know it)
        if 'ziptip' not in os.environ.get('OAK_OFF', '') and tz_.size and float(tz_.min()) > rec['zlim'][0] - 5.0 and float(tz_.max()) < rec['zlim'][1] + 5.0:
            rec['zlim'] = [round(min(rec['zlim'][0], float(tz_.min())), 4), round(max(rec['zlim'][1], float(tz_.max())), 4)]
    except Exception:
        pass
    rec.update(on_level=round(rg['fit'], 3), warp=rg['warp'], raw_chains=raw, regions_merged=merged, marks=list(rg.get('marks') or []))
    return rec


def _turned(m):
    """The maps of a part turned over (half a turn about x): its top is its bottom."""
    F = np.diag([1.0, -1.0, -1.0])
    o = dict(m)
    o['T'], o['N'], o['R'] = m['T'] @ F, m['N'] @ F, F @ np.asarray(m['R'], float)
    o['top'], o['bot'], o['sil'] = -m['bot'][::-1].copy(), -m['top'][::-1].copy(), m['sil'][::-1].copy()
    o['lo'] = np.array([float(m['lo'][0]), -(float(m['lo'][1]) + m['sil'].shape[0] * m['res'])])
    o['info'] = dict(m['info'])
    if o['info'].get('flat_side'):
        o['info']['flat_side'] = 'bottom' if o['info']['flat_side'] == 'top' else 'top'
    return o


def build_levels(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """The scan as a solid of flat levels, upright walls, round holes and rounds. Returns what was built, or {'err': why}
    when the part is not of that kind (nothing is written then)."""
    t0 = time.time()
    S = _S()
    if os.environ.get('OAK_LOGF'):                           # (debug: the build's notes and its frame, on disk)
        import json
        log0, lf_ = log, os.environ['OAK_LOGF'] + '.levels'
        json.dump(frame, open(lf_ + '.frame', 'w'), default=lambda o: o.tolist() if hasattr(o, 'tolist') else str(o))

        def log(s_):
            open(lf_, 'a').write(str(s_) + '\n')
            log0(s_)
    if frame is None and os.environ.get('OAK_FRAME'):
        import json
        frame = json.load(open(os.environ['OAK_FRAME']))
    m0 = S.maps(scan, frame)
    # The direction of the levels: the axis along which most of the surface is level or upright comes first (the skin's
    # own choice, what a top and a bottom view see most of, can be another). A build that leaves more than 3 % of the
    # scan further than 0.3 mm away is tried along the other axes as well, and the closest one stays.
    pr = m0['prism']
    order = sorted(range(3), key=lambda k: -(pr[k] + (0.02 if k == m0['axis'] else 0.0)))
    # Add-on 1.1 ('plateway'): on a rough scan that count is weak: a noisy triangle of a flat face passes for upright more
    # easily than for level, so a plain plate scored best lying on its side (its rounded corners lost, its holes "from
    # the side"). When the skin's own direction scores nearly as well (the less of the surface counts at all, the wider
    # "nearly" is), it is built too, and it is the part when it comes closer to the scan.
    lead = 0.02 + 0.15 * (1.0 - max(pr))
    second = m0['axis'] if ('plateway' not in os.environ.get('OAK_OFF', '') and order[0] != m0['axis']
                            and pr[m0['axis']] >= pr[order[0]] - lead) else None
    best, err, cands, rough, only = None, None, [], False, None
    for k in order:
        if only is not None and k != only:
            continue
        _ALONG[0] = 0
        extra = False
        if (best or err) and pr[k] < pr[order[0]] - 0.15:
            if best is None and FACETS and k == m0['axis']:      # (a part of sloping flat faces is level or upright nowhere: along the
                extra = True                                 # direction its two big views look, its facets are plain faces)
            elif best is None and FACETS and m0['axis'] in order[order.index(k):]:
                continue
            else:
                break
        def one(sq, facets=False):
            _FACETS_NOW[0] = bool(facets)
            try:
                return one_(sq)
            finally:
                _FACETS_NOW[0] = False

        def one_(sq):
            mk = S.maps(scan, frame, axis=k, square=sq)
            if PATCHES and mk['info'].get('flat_side') == 'top' and 'upright' not in os.environ.get('OAK_OFF', ''):
                mk = _turned(mk)                                 # the flat back down: what stands on it is added as whole shapes
            if PATCHES:                                          # sloping and curved faces: found first, built as surfaces
                mk = dict(mk)
                try:
                    mk['patch'] = patches(mk, log)
                except Exception as e:
                    log(f'surface patches not looked for ({str(e)[:80]})')
            # 2.202: the try with sloping flat faces as planes found no such face: recipe and body would be the ones
            # already made and are not looked at, so they are not made again (half of the step's time on a bracket)
            if _FACETS_NOW[0] and 'nofacetbuild' not in os.environ.get('OAK_OFF', '') and isinstance(mk.get('patch'), dict) \
                    and not any(isinstance(sd, dict) and sd.get('facet') is not None for sd in (mk['patch'].get('surf') or [])):
                return mk, {'err': 'no sloping flat faces'}, None, 0.0
            r = recipe(mk, log)
            body = None
            # (nor the body, when the recipe kept none of them)
            same = _FACETS_NOW[0] and 'nofacetbuild' not in os.environ.get('OAK_OFF', '') and not any(
                sd and sd.get('facet') is not None for sd in (r.get('tsurf') or []) + (r.get('bsurf') or []))
            if not r.get('err') and not same:
                try:
                    body = solid_from(r, log)
                except Exception as e:
                    r = {'err': str(e)[:160]}
            near = closeness(body, mk) if body is not None else 0.0
            if body is not None and near < 0.5 and any(sd and sd.get('facet') is not None for sd in (r.get('tsurf') or []) + (r.get('bsurf') or [])):
                r, body, near = {'err': f'faces of sloping flat faces that do not give the part ({round(100 * near)} % of the scan within 0.3 mm)'}, None, 0.0
            if body is not None:
                body, near = _as_sheet(r, mk, body, near, log)
            return mk, r, body, near
        mk, r, body, near = one(True)
        if near < 0.97 and mk['info'].get('alt_turn'):       # squared to its flat walls instead of to the mean of all
            alt = one('walls')
            log(f"levels along {'xyz'[k]}, square to its flat walls ({mk['info']['alt_turn']} degrees turned): {alt[1].get('err') or ('not built' if alt[2] is None else f'{round(100 * alt[3], 1)} % of the scan within 0.3 mm, {len(alt[2].Faces())} faces')} (else {'not built' if body is None else f'{round(100 * near, 1)} %, {len(body.Faces())} faces'})")
            if alt[2] is not None and (body is None or alt[3] > near + 0.01):
                log(f"levels along {'xyz'[k]}: turned {mk['info']['alt_turn']} degrees to stand square to its flat walls ({round(100 * alt[3])} % against {round(100 * near)} %)")
                mk, r, body, near = alt
            elif alt[2] is not None:                         # (still the truer base for what the other sides cut into it)
                cands.append((alt[3], alt[1], alt[0], alt[2], k))
        elif body is not None and mk['info'].get('alt_turn') and 'altplain' not in os.environ.get('OAK_OFF', ''):
            # Add-on 1.5 ('altplain'): the mean's way gave the part, but most of its flat walls stand another way (a
            # plate with two slanted sides stood 4 degrees turned: every wall leaned in the drawing, 16 faces for 12 and
            # no size with a name). Built square to those walls too: taken when it is the plainer part (fewer faces)
            # and as close to the scan.
            try:
                alt = one('walls')
            except Exception as e:
                alt = (None, {'err': str(e)[:80]}, None, 0.0)
            if alt[2] is not None:
                fa_, fb_ = len(alt[2].Faces()), len(body.Faces())
                took = fa_ < fb_ and alt[3] >= near - 0.002
                log(f"levels along {'xyz'[k]}, square to its flat walls ({mk['info']['alt_turn']} degrees turned): {round(100 * alt[3], 1)} % of the scan within 0.3 mm, {fa_} faces (else {round(100 * near, 1)} %, {fb_} faces): {'the plainer part, taken' if took else 'not taken'}")
                if took:
                    mk, r, body, near = alt
        if FACETS and (body is None or near < 0.9):          # 2.141: its sloping flat faces as planes that meet in straight creases
            has = lambda r_: any(sd and sd.get('facet') is not None for sd in (r_.get('tsurf') or []) + (r_.get('bsurf') or []))
            for sq_ in [True] + (['walls'] if mk['info'].get('alt_turn') else []):
                try:
                    fc = one(sq_, True)
                except Exception as e:
                    log(f'sloping flat faces not tried ({str(e)[:80]})')
                    continue
                if fc[2] is None or not has(fc[1]):
                    continue
                # (2.172: or a little closer with no more faces: planes in place of a free-form face are the plainer design)
                plainer = body is not None and 'facetsplainer' not in os.environ.get('OAK_OFF', '') and fc[3] > near + 0.005 and len(fc[2].Faces()) <= len(body.Faces())
                if body is None or plainer or (fc[3] > near + 0.02 and len(fc[2].Faces()) <= 1.15 * len(body.Faces()) + 8):
                    log(f"levels along {'xyz'[k]} with its sloping flat faces as planes: {round(100 * fc[3], 1)} % of the scan within 0.3 mm, {len(fc[2].Faces())} faces"
                        + ('' if body is None else f' (without: {round(100 * near, 1)} %, {len(body.Faces())} faces)'))
                    mk, r, body, near = fc
                else:
                    log(f"sloping flat faces as planes not kept ({round(100 * fc[3], 1)} % and {len(fc[2].Faces())} faces against {round(100 * near, 1)} % and {len(body.Faces())})")
        if extra and body is not None and not (any(sd and sd.get('facet') is not None for sd in (r.get('tsurf') or []) + (r.get('bsurf') or [])) and near >= 0.7):
            r, body, near = {'err': 'not a part of flat levels'}, None, 0.0   # (this direction is only for a part of facets)
        log(f"levels along {'xyz'[k]} ({round(100 * pr[k])} % of the surface level or upright): {r.get('err') or f'{round(100 * near)} % of the scan within 0.3 mm'}")
        if body is None:
            err = err or r
            if only is not None:
                break
            continue
        cands.append((near, r, mk, body, k))
        if only is not None:                                 # (it is the part when clearly closer: half a point)
            if near > best[0] + 0.005 and _ALONG[0] == 0:
                log(f"levels along {'xyz'[k]} taken: closer to the scan ({round(100 * near, 1)} % against {round(100 * best[0], 1)} % within 0.3 mm)")
                best, rough = (near, r, mk, body), False
            break
        # 2.172: a build with an outline drawn along the scan's cells (its own outline was not valid) is a rough
        # one: the other directions are still tried, and one as close without such an outline is the part
        rough_k = _ALONG[0] > 0 and 'roughnext' not in os.environ.get('OAK_OFF', '')
        if best is None or near > best[0] + 0.01 or (rough and not rough_k and near >= best[0] - 0.01):
            if best is not None and rough and not rough_k and near <= best[0] + 0.01:
                log(f"levels along {'xyz'[k]} taken: as close, and none of its outlines follows the scan's cells")
            best, rough = (near, r, mk, body), rough_k
        if near >= 0.97 and not rough:
            if second is not None and k != second and second in order[order.index(k) + 1:]:
                only, second = second, None                  # (one more build: the skin's own direction)
                log(f"   the skin's own direction, {'xyz'[only]}, scores nearly as well: built too")
                continue
            break
    if best is None:
        return dict(err or {'err': 'not a part of flat levels'}, seconds=round(time.time() - t0, 1))
    if best[0] < 0.97:
        # 2.131: no direction alone gives the part. What the other two directions cut into each one's body: a side
        # profile pushed through, with holes and pockets from above, is one direction's body with those cut out
        # (looked for last: a part of plain levels along another direction is the simpler answer)
        for near, r, mk, body, k in cands:
            if near < 0.5 or len(body.Faces()) > 150:        # (a plain body with a few things cut out of it, or nothing)
                continue
            try:
                b2, hs_, bx_ = cross_cuts(body, mk, log)
                n2 = closeness(b2, mk) if hs_ or bx_ else 0.0
                # (2.173: many faces from few cuts is no reason to lose them all: each is then tried alone, below)
                many_ = len(b2.Faces()) > 2 * len(body.Faces()) + 24
                if len(hs_) + len(bx_) > 16 or (many_ and 'cutsmany' in os.environ.get('OAK_OFF', '')):
                    log(f'cuts from the other sides not kept: {len(hs_) + len(bx_)} of them, {len(body.Faces())} -> {len(b2.Faces())} faces (no few clean cuts)')
                elif n2 > near + 0.01 and n2 > best[0] + 0.01 and not many_:
                    r = dict(r, holes=list(r.get('holes') or []) + hs_, cuts=bx_)
                    best = (n2, r, mk, b2)
                    log(f"levels along {'xyz'[k]} with what the other sides cut into it: {round(100 * n2)} % of the scan within 0.3 mm (was {round(100 * near)} %)")
                elif hs_ or bx_:
                    # 2.151: one wrong cut among them (a hole read too deep) no longer loses the right ones: each alone,
                    # kept when the part comes closer to the scan by it
                    b3, n3, hk, bk = body, near, [], []
                    if 'cutsalone' not in os.environ.get('OAK_OFF', '') and len(hs_) + len(bx_) > 1:
                        for kind_, g_ in [('h', h_) for h_ in hs_] + [('b', g_) for g_ in bx_]:
                            g2 = {q_: v_ for q_, v_ in g_.items() if q_ != 'cut'}
                            try:
                                b4 = cut_side_holes(b3, [g2], lambda s_: None) if kind_ == 'h' else cut_boxes(b3, [g2], lambda s_: None)
                                if not g2.get('cut') or not b4.isValid() or len(b4.Solids()) != 1:
                                    continue
                                n4 = closeness(b4, mk)
                                if n4 > n3 + 0.002:
                                    b3, n3 = b4, n4
                                    (hk if kind_ == 'h' else bk).append(g2)
                            except Exception:
                                pass
                    if (hk or bk) and n3 > near + 0.01 and n3 > best[0] + 0.01:
                        r = dict(r, holes=list(r.get('holes') or []) + hk, cuts=bk)
                        best = (n3, r, mk, b3)
                        log(f"levels along {'xyz'[k]} with {len(hk) + len(bk)} of the {len(hs_) + len(bx_)} cuts from the other sides, each of which brings it closer: {round(100 * n3)} % of the scan within 0.3 mm (was {round(100 * near)} %)")
                    else:
                        log(f'cuts from the other sides not kept ({round(100 * n2, 1)} % against {round(100 * near, 1)} % within 0.3 mm)')
            except Exception as e:
                log(f'cuts from the other sides: {str(e)[:100]}')
    elif best[0] < 0.995 and 'crossrounds' not in os.environ.get('OAK_OFF', ''):
        # 2.136: a close part can still have a body drawn square that the scan shows rounded about an axis along another
        # side (a hinge's knuckle: its corners are a few percent of the surface). Only that is looked for here.
        near, r, mk, body = best
        if len(body.Faces()) <= 150:
            try:
                b2, hs_, bx_ = cross_cuts(body, mk, log, only='round')
                n2 = closeness(b2, mk) if bx_ else 0.0
                if bx_ and len(bx_) <= 4 and n2 > near + 0.003 and len(b2.Faces()) <= len(body.Faces()) + 4 * len(bx_):
                    best = (n2, dict(r, cuts=bx_), mk, b2)
                    log(f"with its rounded bod{'y' if len(bx_) == 1 else 'ies'}: {round(100 * n2, 1)} % of the scan within 0.3 mm (was {round(100 * near, 1)} %)")
                elif bx_:
                    log(f'rounded bodies not kept ({round(100 * n2, 1)} % against {round(100 * near, 1)} % within 0.3 mm, {len(body.Faces())} -> {len(b2.Faces())} faces)')
            except Exception as e:
                log(f'rounded bodies: {str(e)[:100]}')
    if best[0] < (0.97 if 'tinyramps' in os.environ.get('OAK_OFF', '') else 0.995) and len(best[3].Faces()) <= SLOPE_FACES:
        # 2.145: a sloping flat face that this direction drew as a square block: cut to its plane
        near, r, mk, body = best
        try:
            Ps, Ns = _S().sample(mk['T'], mk['N'], mk['A'], 24000, seed=11)[:2]
            b2, sc_ = slope_cuts(body, Ps, Ns, float(mk['A'].sum()) / len(Ps), lambda b_: near_share(b_, Ps, 4000), log)
            if sc_:
                best = (max(near, closeness(b2, mk)), dict(r, cuts=list(r.get('cuts') or []) + sc_), mk, b2)
        except Exception as e:
            log(f'sloping faces inside the part: {str(e)[:100]}')
    try:                                                     # 2.154: nut seats drawn round
        near, r, mk, body = best
        Pf, Nf = _S().sample(mk['T'], mk['N'], mk['A'], 300000, seed=13)[:2]
        if not r.get('gaps'):                                # 2.155: a gap hidden from this side (two ears on one axis)
            try:
                b2, gp_ = gap_cuts(body, r, Pf, Nf, float(mk['A'].sum()) / len(Pf), lambda b_: near_share(b_, Pf, 4000), log)
                if gp_:
                    bx_ = [dict(g_['box'], cut=True) for g_ in gp_ if g_.get('box')]   # (a channel is a box like the other sides' pockets)
                    gp_ = [g_ for g_ in gp_ if not g_.get('box')]
                    near, r, body = max(near, closeness(b2, mk)), dict(r, **({'gaps': gp_} if gp_ else {}), **({'cuts': list(r.get('cuts') or []) + bx_} if bx_ else {})), b2
                    best = (near, r, mk, body)
            except Exception as e:
                log(f"hidden gaps: {str(e)[:100]}")
        b2, fs_ = flat_seats(body, Pf, Nf, log)
        if fs_:
            n2 = closeness(b2, mk)
            if n2 > near - 0.005:
                best = (max(near, n2), dict(r, cuts=list(r.get('cuts') or []) + fs_), mk, b2)
                near, r, body = best[0], best[1], b2
        b2, we_ = wide_ends(body, Pf, Nf, log)               # 2.204: round holes that are wider at an end
        if we_:
            n2 = closeness(b2, mk)
            if n2 > near - 0.005:
                best = (max(near, n2), dict(r, cuts=list(r.get('cuts') or []) + we_), mk, b2)
                near, r, body = best[0], best[1], b2
        b2, sh_ = small_holes(body, Pf, Nf, log)             # 2.210: small blind holes that the levels lost
        if sh_:
            n2 = closeness(b2, mk)
            if n2 > near - 0.005:
                best = (max(near, n2), dict(r, cuts=list(r.get('cuts') or []) + sh_), mk, b2)
                near, r, body = best[0], best[1], b2
        b2, lr_ = lip_room(body, Pf, Nf, float(mk['A'].sum()) / len(Pf), log)    # 2.204: a pocket that is wider below its rim
        if lr_:
            n2 = closeness(b2, mk)
            if n2 > near + 0.002:
                best = (n2, dict(r, cuts=list(r.get('cuts') or []) + lr_), mk, b2)
            else:
                log(f'room under a lip not kept ({round(100 * n2, 1)} % against {round(100 * near, 1)} % within 0.3 mm)')
        near, r, mk, body = best
        b2, bb_ = ball_boss(body, Pf, Nf, float(mk['A'].sum()) / len(Pf), log)   # 2.204: a round boss whose flank is part of a ball
        if bb_:
            r2 = dict(r, cuts=list(r.get('cuts') or []) + bb_)
            def off_(at):                                    # an edge cut that was drawn where the ball is now
                for g_ in bb_:
                    d_ = np.asarray(at, float) - np.asarray(g_['dome']['c'], float)
                    t_ = float(d_ @ np.asarray(g_['dome']['a'], float))
                    if g_['dome']['t1'] - 0.1 < t_ < g_['dome']['t0'] + 0.1 and float(d_ @ d_) - t_ * t_ < (g_['dome']['r'] + 1.0) ** 2:
                        return False
                return True
            rd_ = []
            for q in r.get('rounds') or []:
                at_ = [p_ for p_ in np.atleast_2d(np.asarray(q['at'], float)).tolist() if off_(p_)]
                if at_:
                    rd_.append(dict(q, at=at_ if np.ndim(q['at']) == 2 else at_[0]))
            if len(rd_) < len(r.get('rounds') or []) or any(np.ndim(q['at']) == 2 and len(q2['at']) < len(q['at']) for q, q2 in zip(r.get('rounds') or [], rd_)):
                try:
                    r3 = dict(r2, rounds=rd_, cuts=[dict(g_) for g_ in r2['cuts']])
                    b3 = solid_from(r3, lambda s_: None)
                    if b3.isValid() and len(b3.Solids()) == 1 and len(b3.Faces()) <= len(b2.Faces()):
                        r2, b2 = r3, b3
                        log('the chamfer drawn round that boss is gone with it')
                except Exception as e_:
                    log(f'the chamfer round that boss stays ({str(e_)[:60]})')
            n2 = closeness(b2, mk)
            if n2 > near - 0.002:
                best = (max(near, n2), r2, mk, b2)
        near, r, mk, body = best
        b2, fr_ = foot_round(body, Pf, Nf, float(mk['A'].sum()) / len(Pf), log)   # 2.204: a round boss with a rounded foot
        if fr_:
            n2 = closeness(b2, mk)
            if n2 > near - 0.002:
                best = (max(near, n2), dict(r, cuts=list(r.get('cuts') or []) + fr_), mk, b2)
    except Exception as e:
        log(f"nut seats: {str(e)[:100]}")
    near, rec, m, body = best
    # design intent, kept when the part is still as close to the scan: round outlines that form a pattern onto their
    # ideal places (outlines that are their own mirror image were drawn exactly so in recipe(), before rounds and leans)
    for what, do, undo, got in (('pattern', patterns, unpattern, lambda: rec.get('patterns')),):
        old = None
        try:
            was = (sum(g.get('built') or 0 for g in rec['rounds']), sum(1 for h in rec['holes'] if h.get('cut')))
            old = do(rec, log)
            if got():
                b2 = solid_from(rec, log)
                n2 = closeness(b2, m) if b2 is not None and b2.isValid() else 0.0
                now = (sum(g.get('built') or 0 for g in rec['rounds']), sum(1 for h in rec['holes'] if h.get('cut')))
                if n2 >= near - 0.004 and abs(b2.Volume() - body.Volume()) < 0.005 * body.Volume() and now == was:
                    body, near = b2, max(near, n2)
                else:
                    log(f'{what} not kept ({round(100 * n2, 1)} % against {round(100 * near, 1)} % within 0.3 mm)')
                    undo(rec, old)
                    body = solid_from(rec, log)              # the recipe's own flags (rounds built, holes cut) as before
        except Exception as e:
            log(f'{what} not kept ({str(e)[:80]})')
            if old is not None:
                undo(rec, old)
                body = solid_from(rec, log)
            rec['patterns'] = []
    rec['rounds'] = [g for g in rec['rounds'] if g.get('built')]
    left = [{'d': round(2 * h['r'], 2), 'depth': round(h['len'], 1)} for h in rec['holes'] if not h.get('cut')]
    rec['holes'] = [h for h in rec['holes'] if h.get('cut')]
    Rf, Dturn = _file_axes(m['R'], rec.get('main_dir', 0.0))
    world = export(body, Rf, step, stl, Dturn)
    circles = sorted(round(2 * float(p[2]), 2) for c in rec['chains'] for p in c['pieces'] if p[0] == 'circle')   # one entry per hole
    info = {'axis': m['info']['axis'], 'cell': m['info']['cell'], 'on_level': rec['on_level'], 'levels': [len(rec['top']), len(rec['bot'])],
            'regions': len([r for r in range(len(rec['regions'])) if any(r in c['pair'] for c in rec['chains'])]),
            'valid': sound(world, step), 'volume': round(float(world.Volume()), 1), 'round_holes': circles,
            'side_holes': [{'d': round(2 * h['r'], 2), 'depth': round(h['len'], 1), 'through': bool(h['through'])} for h in rec['holes']],
            'rounds': [{'r': g['r'], 'edges': g['built']} for g in rec['rounds'] if not g.get('chamfer')],
            'chamfers': [{'c': g['r'], 'edges': g['built']} for g in rec['rounds'] if g.get('chamfer')],
            'drafts': [{'deg': d, 'walls': sum(1 for c in rec['chains'] for q in c.get('draft_of') or [] if q and q[1] == g)} for g, d in enumerate(rec.get('draft_sizes') or [])
                       if any(q and q[1] == g for c in rec['chains'] for q in c.get('draft_of') or [])], 'warp': rec['warp'],
            'drawn_as_cells': rec['raw_chains'], 'regions_merged': rec['regions_merged'], **structure(world)}
    if not np.allclose(Dturn, np.eye(3), atol=1e-12):
        info['file_turn'] = Dturn.tolist()
        info['file_shift'] = mid_shift(world, Dturn).tolist()
    if left:
        info['side_holes_left_out'] = left
    # what was simplified or left out, in plain words (the honest list that goes with the part)
    out_ = []
    if left:
        out_.append(f"{len(left)} openings from the side not cut")
    if rec.get('flat_instead'):
        out_.append(f"{len(rec['flat_instead'])} sloping or curved faces drawn flat")
    if rec['regions_merged']:
        out_.append(f"{rec['regions_merged']} small steps or patches joined to the face beside them")
    if rec['warp'] >= 0.3:
        out_.append(f"faces that bend by up to {rec['warp']:.1f} mm in the scan drawn flat")
    if rec['raw_chains']:
        out_.append(f"{rec['raw_chains']} outline pieces follow the scan instead of clean lines and arcs")
    if rec.get('marks'):
        out_.append(f"pressed-in lettering or marks ({sum(rec['marks']):.0f} mm2)")
    try:                                                     # 2.109.1: holes the scan could not look into
        mouth = [q for c in rec['chains'] for q in (c.get('prims') or []) if q.get('kind') == 'circle' and q.get('seen')
                 and -1 in tuple(c['pair']) and q['seen'][1] >= 3.0 and q['seen'][0] < min(2.0, 0.35 * q['seen'][1])]
        if mouth:
            ds_ = sorted({round(2 * float(q['r']), 1) for q in mouth})
            out_.append(f"{len(mouth)} round holes (d {', '.join(str(d_) for d_ in ds_[:4])}): the scan shows only the top {max(q['seen'][0] for q in mouth):.1f} mm of their walls, "
                        "so the size is the mouth's and the hole itself may be up to 1 mm narrower")
    except Exception:
        pass
    info['left_out'] = out_
    for k_, n_ in (('wide', 'wide_ends'), ('room', 'lip_rooms'), ('boss', 'ball_bosses'), ('foot', 'round_feet'), ('hole', 'small_holes'), ('depth', 'hole_depths')):   # 2.204: said in the answer
        if any(g_.get('made') == k_ for g_ in rec.get('cuts') or []):
            info[n_] = sum(1 for g_ in rec['cuts'] if g_.get('made') == k_)
    if any(g_.get('slope') for g_ in rec.get('cuts') or []):   # (2.196: this build's sloping faces were cut into its blocks afterwards)
        info['slopes'] = len([g_ for g_ in rec['cuts'] if g_.get('slope')])
    if rec.get('patterns'):
        info['patterns'] = [_pattern_info(rec, q) for q in rec['patterns']]
    if rec.get('mirror'):
        info['mirror'] = len(rec['mirror'])
    if rec.get('sheet'):
        info['sheet'] = rec['sheet']
    if design:
        try:
            info['names'] = write_design(design, rec, Rf, scan)
            info['design'] = design
            _script_turn(design, Dturn)
        except Exception as e:                               # the part is still built
            log(f'design not saved ({e})')
        # 2.202: not for a build of more than 400 faces, as for the build from the sides. Such a levels build is a part
        # that is not made of flat levels (a bracket with free-form arms: 998 faces, 67 % within 0.3 mm); its list took
        # 220 of the step's 650 seconds, was refused, and the build itself lost to the one from the sides.
        if info.get('design') and 'featurelist' not in os.environ.get('OAK_OFF', '') and (int(info.get('faces') or 0) <= 400 or 'listcap' in os.environ.get('OAK_OFF', '')):
            # 2.125: the same part as a CAD program's own features (sketches, extrudes, drafts, fillets, holes), checked
            # against the STEP by building it again from the list
            try:
                import oak_features
                _in_case(step, info)
                ft = oak_features.write(design, design[:-3] + '-features.json', step, log)
                if ft and not (ft.get('check') or {}).get('same'):
                    os.remove(ft['file'])                    # a list that does not make this part is not handed out
                    log(f"feature list not kept ({ft.get('check')})")
                elif ft:
                    info['features'] = ft
            except Exception as e:
                log(f'feature list not written ({e})')
            _in_case(step)
    info['seconds'] = round(time.time() - t0, 1)
    return info


def _in_case(step, info=None):
    """2.212: the part is written, its feature list is not. When the kernel runs out of memory in the list the whole CAD
    program can be ended (oak_watch.py), and a finished part would be lost with it: what is known of the part lies next
    to it meanwhile, as <name>-saved.json, and Oakbloom goes on from there (agent.js). Without info: taken away again."""
    import json
    path = os.path.splitext(step)[0] + '-saved.json'
    try:
        if info is None:
            os.remove(path)
        else:
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(info, f, default=lambda o: o.tolist() if hasattr(o, 'tolist') else str(o))
    except Exception:
        pass


def _as_sheet(rec, m, body, near, log):
    """A bent sheet seen on edge is drawn as its centre line and its thickness (sheet()) when the part is then as close
    to the scan: a thin strip's outline is drawn roughly from the cells, so this can be the far closer part, and it is
    tried along every direction before the best one is chosen. Returns the body and its closeness."""
    old = None
    try:
        was = (sum(g.get('built') or 0 for g in rec['rounds']), sum(1 for h in rec['holes'] if h.get('cut')))
        old = sheet(rec, m, log)
        if not rec.get('sheet'):
            return body, near
        b2 = solid_from(rec, log)
        n2 = closeness(b2, m) if b2 is not None and b2.isValid() else 0.0
        now = (sum(g.get('built') or 0 for g in rec['rounds']), sum(1 for h in rec['holes'] if h.get('cut')))
        if now == was and n2 >= near - 0.004 and (n2 >= near + 0.02 or abs(b2.Volume() - body.Volume()) < 0.02 * body.Volume()):
            return b2, max(near, n2)
        log(f'sheet not kept ({round(100 * n2, 1)} % against {round(100 * near, 1)} % within 0.3 mm)')
    except Exception as e:
        log(f'sheet not kept ({str(e)[:80]})')
    if old is not None:
        unsheet(rec, old)
        body = solid_from(rec, log)                          # the recipe's own flags (rounds built, holes cut) as before
    rec['sheet'] = None
    return body, near


LAYER_AXES = (2, 1, 0)


def patterns(rec, log=lambda s: None):
    """Design intent in the round outlines: three or more circles of one size whose centres stand equally spaced on a
    circle about a common centre (another round outline's centre, or their own middle) are one pattern. Their centres
    are moved onto the ideal places (what all of them agree on; one worn or badly scanned hole does not bend it) and
    rec['patterns'] = [{'c', 'd', 'n', 'a0', 'chains'}] names it. Returns the old pieces, to put back if need be."""
    chains = rec['chains']
    cs = [(ci, np.asarray(c['pieces'][0][1], float), float(c['pieces'][0][2])) for ci, c in enumerate(chains)
          if len(c['pieces']) == 1 and c['pieces'][0][0] == 'circle']
    old = {ci: list(chains[ci]['pieces']) for ci, _, _ in cs}
    out, used = [], set()
    for _, _, r0 in sorted(cs, key=lambda q: q[2]):
        grp = [q for q in cs if abs(q[2] - r0) < 0.005 and q[0] not in used]
        if len(grp) < 3:
            continue
        P = np.array([q[1] for q in grp])
        cands = [q[1] for q in cs if abs(q[2] - r0) >= 0.005] + [P.mean(0)]
        best = None
        for cen in cands:
            d = np.linalg.norm(P - cen, axis=1)
            for R in sorted(set(np.round(d, 1))):
                idx = np.flatnonzero(np.abs(d - R) < 0.2)
                n = len(idx)
                if n < 3 or np.mean(d[idx]) < 1.5 * r0 + 1.0:
                    continue
                R1 = float(np.mean(d[idx]))
                ang = np.arctan2(P[idx, 1] - cen[1], P[idx, 0] - cen[0])
                o = np.argsort(ang)
                idx, ang = idx[o], ang[o]
                step = 2 * math.pi / n
                off = ang - step * np.arange(n)
                a0 = float(np.arctan2(np.sin(off).mean(), np.cos(off).mean()))
                dev = np.abs(np.angle(np.exp(1j * (off - a0)))).max() * R1
                if dev > 0.25 or np.abs(d[idx] - R1).max() > 0.2:
                    continue
                if best is None or n > best[0]:
                    best = (n, np.asarray(cen, float), R1, a0, [grp[i][0] for i in idx])
        if best is None:
            continue
        n, cen, R1, a0, who = best
        for i, ci in enumerate(who):
            a = a0 + 2 * math.pi * i / n
            chains[ci]['pieces'] = [('circle', cen + R1 * np.array([math.cos(a), math.sin(a)]), chains[ci]['pieces'][0][2])]
        used |= set(who)
        out.append({'c': [float(cen[0]), float(cen[1])], 'd': round(2 * R1, 3), 'n': n, 'a0': a0, 'chains': who})
        log(f'{n} round outlines of d {2 * r0:.2f} equally spaced on a circle of d {2 * R1:.2f}: one pattern')
    # rows and rectangles: every place of a grid along the part's two main directions is taken, the pitches are even
    for _, _, r0 in sorted(cs, key=lambda q: q[2]):
        grp = [q for q in cs if abs(q[2] - r0) < 0.005 and q[0] not in used]
        if len(grp) < 2:
            continue
        P = np.array([q[1] for q in grp])

        def lines(v):                                        # the places along one direction, and each circle's place
            o = np.argsort(v)
            at, idx = [[v[o[0]]]], np.zeros(len(v), int)
            for i in o[1:]:
                if v[i] - np.mean(at[-1]) > 0.3:
                    at.append([])
                at[-1].append(v[i])
                idx[i] = len(at) - 1
            return np.array([np.mean(a) for a in at]), idx
        (xs, ix), (ys, iy) = lines(P[:, 0]), lines(P[:, 1])
        nx, ny = len(xs), len(ys)
        if nx * ny != len(grp) or len(set(zip(ix.tolist(), iy.tolist()))) != len(grp):
            continue
        fit = lambda v: (float(np.polyfit(np.arange(len(v)), v, 1)[0]) if len(v) > 1 else 0.0)
        dx, dy = fit(xs), fit(ys)
        cx, cy = float(xs.mean()), float(ys.mean())
        ideal = lambda i, j: np.array([cx + (i - (nx - 1) / 2) * dx, cy + (j - (ny - 1) / 2) * dy])
        if max(float(np.linalg.norm(P[k] - ideal(ix[k], iy[k]))) for k in range(len(grp))) > 0.25:
            continue
        if (nx > 1 and dx < 2 * r0 + 0.5) or (ny > 1 and dy < 2 * r0 + 0.5):
            continue
        who, ij = [], []
        for k in range(len(grp)):
            ci = grp[k][0]
            chains[ci]['pieces'] = [('circle', ideal(ix[k], iy[k]), chains[ci]['pieces'][0][2])]
            who.append(ci)
            ij.append([int(ix[k]), int(iy[k])])
        used |= set(who)
        out.append({'grid': [nx, ny], 'c': [cx, cy], 'dx': round(dx, 3), 'dy': round(dy, 3), 'chains': who, 'ij': ij})
        log(f'{len(grp)} round outlines of d {2 * r0:.2f} in {nx} x {ny}, ' + ', '.join(f'{v:.2f} apart along {a}' for a, v, k_ in (('x', dx, nx), ('y', dy, ny)) if k_ > 1))
    rec['patterns'] = out
    return old


def _pattern_info(rec, q):
    hd = round(2 * float(rec['chains'][q['chains'][0]]['pieces'][0][2]), 2)
    if q.get('grid'):
        return {'grid': q['grid'], 'dx': round(q['dx'], 2), 'dy': round(q['dy'], 2), 'hole_d': hd}
    return {'n': q['n'], 'd': round(q['d'], 2), 'hole_d': hd}


def unpattern(rec, old):
    for ci, ps in old.items():
        rec['chains'][ci]['pieces'] = ps
    rec['patterns'] = []


def _piece_pts(p, step=0.5):
    """Points along a drawn piece, about step apart (its ends included)."""
    if p[0] == 'circle':
        n = max(12, int(2 * math.pi * float(p[2]) / step))
        a = np.linspace(0, 2 * math.pi, n, endpoint=False)
        return np.asarray(p[1], float) + float(p[2]) * np.c_[np.cos(a), np.sin(a)]
    if p[0] == 'arc':
        cr = _circle3(p[1], p[2], p[3])
        if cr is not None:
            cen, r, turn = cr
            a0 = math.atan2(p[1][1] - cen[1], p[1][0] - cen[0])
            a1 = math.atan2(p[3][1] - cen[1], p[3][0] - cen[0])
            sw = (a1 - a0) * turn % (2 * math.pi)
            a = a0 + turn * np.linspace(0, sw, max(3, int(r * sw / step) + 2))
            return cen + r * np.c_[np.cos(a), np.sin(a)]
    a, b = np.asarray(p[1], float), np.asarray(p[-1], float)
    return a + np.linspace(0, 1, max(2, int(np.linalg.norm(b - a) / step) + 2))[:, None] * (b - a)


def _retangent(ps, closed):
    """Pieces whose points were moved a little: an arc that ran smoothly into its straight neighbours does so exactly
    again. Between two of them it is the round of its radius in their corner; next to one it leaves that line's end
    along the line and still ends where it did."""
    n = len(ps)
    ps = [tuple(p) for p in ps]
    for i in range(n):
        if ps[i][0] != 'arc':
            continue
        cr = _circle3(ps[i][1], ps[i][2], ps[i][3])
        if cr is None:
            continue
        cen, r, turn = cr
        nb = []
        for j, end in ((i - 1, 1), (i + 1, 3)):
            if not closed and not 0 <= j < n:
                continue
            q = ps[j % n]
            if q is ps[i] or q[0] != 'line':
                continue
            a, b = np.asarray(q[1], float), np.asarray(q[2], float)
            L = float(np.linalg.norm(b - a))
            if L < 1e-6:
                continue
            d = (b - a) / L
            w = np.asarray(ps[i][end], float) - cen
            if abs(float(w @ d)) < r * math.sin(math.radians(1.5)):   # the line leaves square to the radius: smoothly
                nb.append((j % n, end, a, d, np.array([-d[1], d[0]])))
        if len(nb) == 2 and abs(_cross2(nb[0][3], nb[1][3])) > 0.2:
            sg = [math.copysign(1.0, float((cen - q[2]) @ q[4])) for q in nb]
            x = np.linalg.solve(np.array([nb[0][4], nb[1][4]]), np.array([nb[0][4] @ nb[0][2] + sg[0] * r, nb[1][4] @ nb[1][2] + sg[1] * r]))
            if float(np.linalg.norm(x - cen)) > 0.3:
                continue
            feet = [q[2] + float((x - q[2]) @ q[3]) * q[3] for q in nb]
            mid = (feet[0] + feet[1]) / 2 - x
            pm = x + mid / max(float(np.linalg.norm(mid)), 1e-9) * r
            ps[i] = ('arc', feet[0], pm, feet[1])
            for q, f in zip(nb, feet):
                l = ps[q[0]]
                ps[q[0]] = ('line', l[1], f) if q[1] == 1 else ('line', f, l[2])
        elif len(nb) == 1:
            j, end, a, d, nrm = nb[0]
            F, far_ = np.asarray(ps[i][end], float), np.asarray(ps[i][4 - end], float)
            den = 2 * float((far_ - F) @ nrm)
            if abs(den) < 1e-9:
                continue
            x = F + float((far_ - F) @ (far_ - F)) / den * nrm
            if float(np.linalg.norm(x - cen)) > 0.3:
                continue
            r2 = float(np.linalg.norm(F - x))
            mid = np.asarray(ps[i][2], float) - x
            pm = x + mid / max(float(np.linalg.norm(mid)), 1e-9) * r2
            ps[i] = ('arc', ps[i][1], pm, ps[i][3])
    return ps


def symmetry(rec, log=lambda s: None, tol=0.35):
    """Design intent in the outlines: a recipe whose outlines are, within the scan's accuracy, their own mirror image
    across a line along one of the build's two directions is drawn exactly so. Mirrored points take the middle of what
    both halves say (wear or scan error on one side does not bend the part); of two mirrored outlines of which one had
    to be drawn along the cells, both take the fitted one. rec['mirror'] = [[direction 0/1, where]]. Returns what to
    put back if need be (see unsymmetry)."""
    chains = rec['chains']
    old = {'pieces': [list(c['pieces']) for c in chains], 'raw': [c.get('raw') for c in chains],
           'nodes': {k: list(v['pos']) for k, v in (rec.get('nodes') or {}).items()}}
    rec['mirror'] = []
    if 'layers' in rec:
        zs = [float(z) for z in rec['levels']]
        sp = [_spans(int(v), zs) for v in rec['layers']]
        walls = lambda c: _one_only(sp[c['pair'][1]], [] if c['pair'][0] < 0 else sp[c['pair'][0]])
    else:
        walls = lambda c: _walls_of(rec, c)
    wk = [tuple(round(float(z), 3) for iv in walls(c) for z in iv) for c in chains]
    use = [i for i, c in enumerate(chains) if c['pieces'] and wk[i]]
    if not use:
        return old
    key = lambda q: (round(float(q[0]), 6), round(float(q[1]), 6))
    for ax in (0, 1):
        S = {i: np.vstack([_piece_pts(p) for p in chains[i]['pieces']]) for i in use}
        if any(len(S[i]) < 2 for i in use):
            continue
        L = {i: float(len(S[i])) for i in use}
        allp = np.vstack(list(S.values()))
        c0 = float(allp[:, ax].min() + allp[:, ax].max()) / 2

        def mir(P, c):
            Q = np.array(P, float, copy=True)
            Q[..., ax] = 2 * c - Q[..., ax]
            return Q

        def far(A, B):                                       # how far A's points lie from B's: all but a tenth of them
            d = np.sqrt(((A[:, None, :] - B[None, :, :]) ** 2).sum(2).min(1))   # (a corner drawn sharp on one side and
            return max(float(np.percentile(d, 90)), float(d.max()) / 4)         # cut short on the other still mirrors)

        def match(c, t):
            cen = {i: S[i].mean(0) for i in use}
            m = {}
            for i in use:
                if i in m:
                    continue
                Mi = mir(S[i], c)
                best = None
                for j in use:
                    if j in m and j != i or wk[j] != wk[i] or chains[j]['closed'] != chains[i]['closed']:
                        continue
                    if np.abs(mir(cen[i], c) - cen[j]).max() > 2.0 + t or abs(L[i] - L[j]) > 0.2 * max(L[i], L[j]) + 4:
                        continue
                    d = max(far(Mi, S[j]), far(S[j], Mi))
                    if d < t and (best is None or d < best[0]):
                        best = (d, j)
                if best:
                    m[i], m[best[1]] = best[1], i
            return m
        m = match(c0, 3 * tol)
        pairs = [(i, j) for i, j in m.items() if i <= j]
        if not pairs:
            continue
        mid = lambda i, j: (min(S[i][:, ax].min(), S[j][:, ax].min()) + max(S[i][:, ax].max(), S[j][:, ax].max())) / 2   # of a pair's
        c1 = float(sum(L[i] * mid(i, j) for i, j in pairs) / sum(L[i] for i, j in pairs))   # outermost points: not bent by how each half is drawn
        m = match(c1, tol)
        opens = [i for i in use if not chains[i]['closed']]
        got = sum(L[i] for i in m)
        if any(i not in m for i in opens) or got < 0.9 * sum(L.values()):
            continue
        c = c1
        # the junctions: each one and its mirror image take the middle
        ends = {}
        for i in opens:
            for q in (chains[i]['pieces'][0][1], chains[i]['pieces'][-1][-1]):
                ends[key(q)] = np.asarray(q, float)
        new, ok = {}, True
        ks = list(ends)
        if ks:
            E = np.array([ends[k] for k in ks])
            D = np.sqrt(((mir(E, c)[:, None, :] - E[None, :, :]) ** 2).sum(2))
            to = D.argmin(1)
            ok = bool((D.min(1) < 2 * tol).all() and (to[to] == np.arange(len(ks))).all())
            if ok:
                for a_, b_ in enumerate(to):
                    new[('e', ks[a_])] = (E[a_] + mir(E[b_], c)) / 2
        if not ok:
            continue

        def points(i):                                       # a chain's defining points with their kind
            out = []
            for p in chains[i]['pieces']:
                if p[0] == 'circle':
                    out.append(('c', key(p[1]), np.asarray(p[1], float)))
                elif p[0] == 'arc':
                    out += [('e', key(p[1]), np.asarray(p[1], float)), ('m', key(p[2]), np.asarray(p[2], float)), ('e', key(p[3]), np.asarray(p[3], float))]
                else:
                    out += [('e', key(p[1]), np.asarray(p[1], float)), ('e', key(p[2]), np.asarray(p[2], float))]
            return out
        exact = copied = 0
        for i, j in pairs:
            A, B = points(i), points(j)
            loc, good = {}, len(chains[i]['pieces']) == len(chains[j]['pieces'])
            if good:
                for X, Y in ((A, B), (B, A)):
                    for kind, k, q in X:
                        if (kind, k) in new or (kind, k) in loc:
                            continue
                        cand = [(float(np.linalg.norm(mir(q, c) - q2)), k2, q2) for kind2, k2, q2 in Y if kind2 == kind]
                        d, k2, q2 = min(cand, key=lambda v: v[0]) if cand else (9.0, None, None)
                        back = min((float(np.linalg.norm(mir(q2, c) - q3)), k3) for kind3, k3, q3 in X if kind3 == kind)[1] if k2 is not None else None
                        if d > 2 * tol or back != k:
                            good = False
                            break
                        loc[(kind, k)] = (q + mir(q2, c)) / 2
                    if not good:
                        break
            if good:
                rs = [float(p[2]) for q in (i, j) for p in chains[q]['pieces'] if p[0] == 'circle']
                for q in {i, j}:
                    ps = []
                    for p in chains[q]['pieces']:
                        g = lambda kind, v: (new.get((kind, key(v))) if kind == 'e' and (kind, key(v)) in new else loc[(kind, key(v))])
                        if p[0] == 'circle':
                            ps.append(('circle', g('c', p[1]), float(np.mean(rs))))
                        elif p[0] == 'arc':
                            ps.append(('arc', g('e', p[1]), g('m', p[2]), g('e', p[3])))
                        else:
                            ps.append(('line', g('e', p[1]), g('e', p[2])))
                    chains[q]['pieces'] = _retangent(ps, chains[q]['closed'])
                exact += 1
                continue
            # not drawn alike: the ends go to their junctions; of two, the simpler drawing is mirrored onto the other
            def with_ends(q):
                ps = list(chains[q]['pieces'])
                if chains[q]['closed']:
                    return ps
                a_, b_ = new[('e', key(ps[0][1]))], new[('e', key(ps[-1][-1]))]
                ps[0] = (ps[0][0], a_) + tuple(ps[0][2:])
                ps[-1] = tuple(ps[-1][:-1]) + (b_,)
                return ps
            if i == j:
                chains[i]['pieces'] = with_ends(i)
                continue
            cost = lambda q: (bool(chains[q].get('raw')), len(chains[q]['pieces']))
            s, t = (i, j) if cost(i) <= cost(j) else (j, i)
            src = with_ends(s)
            flip = [((p[0], mir(p[1], c), p[2]) if p[0] == 'circle' else (p[0],) + tuple(mir(v, c) for v in p[:0:-1])) for p in src[::-1]]
            if not chains[t]['closed']:
                t0 = new[('e', key(chains[t]['pieces'][0][1]))]
                if np.linalg.norm(flip[0][1] - t0) > np.linalg.norm(flip[-1][-1] - t0):
                    flip = [(p[0],) + tuple(p[:0:-1]) for p in flip[::-1]]
                if np.linalg.norm(flip[0][1] - t0) > 1e-6:
                    ok = False
                    break
            chains[s]['pieces'], chains[t]['pieces'] = src, flip
            chains[t]['raw'] = chains[s].get('raw')
            copied += 1
        if not ok:
            unsymmetry(rec, old)
            rec['mirror'] = []
            return old
        for k_, nd in (rec.get('nodes') or {}).items():
            q = ('e', key(nd['pos']))
            if q in new:
                nd['pos'] = [float(v) for v in new[q]]
        rec['mirror'].append([ax, round(c, 4)])
        log(f"the outlines mirror across {'xy'[ax]} = {c:.2f}: {exact} outlines and pairs drawn exactly so" + (f', {copied} taken from their mirror image' if copied else ''))
    return old


def unsymmetry(rec, old):
    for c, ps, rw in zip(rec['chains'], old['pieces'], old['raw']):
        c['pieces'] = ps
        if rw is None:
            c.pop('raw', None)
        else:
            c['raw'] = rw
    for k, v in old['nodes'].items():
        rec['nodes'][k]['pos'] = v
    rec['mirror'] = []


def _dist_path(P, path):
    d = np.full(len(P), 1e9)
    for p in path:
        Q = _piece_pts(p, 0.1)
        d = np.minimum(d, np.sqrt(((P[:, None, :] - Q[None, :, :]) ** 2).sum(2)).min(1))
    return d


def sheet(rec, m, log=lambda s: None):
    """Design intent in a bent sheet seen on edge: a closed outline to the open air whose two long sides run side by
    side at one distance is a sheet of that thickness, drawn as its centre line and the thickness. Measured on the
    scan's own wall points, not on the drawn outline (a 1.5 mm strip is five cells wide: its drawn ends and bends are
    rough): the cells' outline only says which point lies where along the sheet. The centre line is straight runs
    that meet in corners; each corner is a bend whose radius is the one the wall points fit best. rec['sheet'] =
    {'t', 'bends' (inside radii)}; the chain's 'strip' = {'t', 'pts', 'radii', 'inside'}. Returns the old pieces."""
    S = _S()
    old, wall = {}, None
    rec['sheet'] = None
    for ci, c in enumerate(rec['chains']):
        if not c['closed'] or c['pair'][0] >= 0 or any(c.get('draft') or []) or len(c['xy']) < 40 or len(c['xy']) > 6000:
            continue
        X = S.smooth_closed(np.asarray(c['xy'], float), 2)
        seg = np.linalg.norm(np.roll(X, -1, 0) - X, axis=1)
        s_ = np.r_[0, np.cumsum(seg)[:-1]]
        Lt = float(seg.sum())
        D = np.sqrt(((X[:, None, :] - X[None, :, :]) ** 2).sum(2))
        ld = np.abs(s_[:, None] - s_[None, :])
        D[np.minimum(ld, Lt - ld) < 6.0] = 1e9               # the other side: not the outline's own neighbourhood
        j = D.argmin(1)
        d = D[np.arange(len(X)), j]
        t0 = float(np.median(d))
        inl = np.abs(d - t0) < 0.4
        if not (2 * m['res'] <= t0 <= 6.5) or inl.mean() < 0.85 or Lt < 12 * t0:
            continue
        th = 2 * math.pi * ((s_ + s_[j]) % Lt) / Lt          # a point and its opposite lie as far from an end, on either side
        a = math.atan2(np.sin(th[inl]).mean(), np.cos(th[inl]).mean()) % (2 * math.pi)
        s1 = Lt * a / (4 * math.pi)
        idx = np.flatnonzero(inl & (s_ > s1) & (s_ < s1 + Lt / 2))
        if len(idx) < 20:
            continue
        G = (X[idx] + X[j[idx]]) / 2                         # the centre line as the cells have it: the guide, in order
        k = max(2, int(round(1.5 * t0 / max(float(np.median(seg)), 1e-6))))
        Gs = np.array([G[max(0, q - k):q + k + 1].mean(0) for q in range(len(G))])
        tg = np.array([Gs[min(len(G) - 1, q + k)] - Gs[max(0, q - k)] for q in range(len(G))])
        tg = tg / np.maximum(np.linalg.norm(tg, axis=1), 1e-9)[:, None]
        try:
            if wall is None:
                P, Np = S.sample(m['T'], m['N'], m['A'], 400000, seed=3)
                wall = P[np.abs(Np[:, 2]) < 0.3][:, :2]
            lo, hi = G.min(0) - 2 * t0, G.max(0) + 2 * t0
            W = wall[((wall > lo) & (wall < hi)).all(1)]
            W = W[::max(1, len(W) // 20000)]
            near = np.empty(len(W), int)
            dist = np.empty(len(W))
            for b0 in range(0, len(W), 2000):                # each wall point's place along the guide
                dd = ((W[b0:b0 + 2000, None, :] - G[None, :, :]) ** 2).sum(2)
                near[b0:b0 + 2000] = dd.argmin(1)
                dist[b0:b0 + 2000] = np.sqrt(dd.min(1))
            off = np.einsum('ij,ij->i', W - G[near], np.c_[-tg[near, 1], tg[near, 0]])   # to the guide's left (+) or right
            # the guide stops short of the sheet's two ends (there the nearest "other side" is the end face itself):
            # points straight ahead of its first and last point belong to the sheet as well
            ahead = ((near <= k) | (near >= len(G) - 1 - k)) & (np.abs(off) < 1.5 * t0) & (dist < 1.2 * t0 + 6.0)
            keep = (dist < 1.2 * t0) | ahead
            W, near, off = W[keep], near[keep], off[keep]
            # straight runs: stretches of the guide whose direction stays within 4 degrees, longer than 3 thicknesses
            ang = np.unwrap(np.arctan2(tg[:, 1], tg[:, 0]))
            runs, q0 = [], 0
            for q in range(1, len(G) + 1):
                if q == len(G) or abs(ang[q] - np.median(ang[q0:q])) > math.radians(4):
                    if float(np.linalg.norm(G[q - 1] - G[q0])) > 3 * t0:
                        runs.append((q0, q - 1))
                    q0 = q
            if len(runs) < 2 or runs[0][0] > 4 * k or runs[-1][1] < len(G) - 1 - 4 * k:
                continue                                     # no bend (a plate on edge), or does not begin and end in a straight run
            lines, ts = [], []
            for q0, q1 in runs:
                sel = (near >= q0 + k // 2) & (near <= q1 - k // 2)
                A, B = W[sel & (off > 0)], W[sel & (off < 0)]
                if len(A) < 15 or len(B) < 15:
                    lines = None
                    break
                both = np.vstack([A - A.mean(0), B - B.mean(0)])
                dvec = np.linalg.svd(both, full_matrices=False)[2][0]
                if dvec @ (G[q1] - G[q0]) < 0:
                    dvec = -dvec
                nrm = np.array([-dvec[1], dvec[0]])
                ra, rb = float(np.median(A @ nrm)), float(np.median(B @ nrm))
                ts.append((abs(ra - rb), len(A) + len(B)))
                lines.append({'d': dvec, 'rho': (ra + rb) / 2, 'len': float(np.linalg.norm(G[q1] - G[q0])), 'W': np.vstack([A, B])})
            if not lines:
                continue
            t = float(np.average([v for v, _ in ts], weights=[w for _, w in ts]))
            if max(abs(v - t) for v, _ in ts) > 0.15 or abs(t - t0) > 0.8:
                continue                                     # not one thickness
            ref = max(lines, key=lambda q: q['len'])         # runs along the main directions (every 45 degrees from the longest)
            a0 = math.atan2(ref['d'][1], ref['d'][0])
            for q in lines:
                a_ = math.atan2(q['d'][1], q['d'][0])
                n_ = round((a_ - a0) / (math.pi / 4))
                if abs(a_ - a0 - n_ * math.pi / 4) < math.radians(2.0):
                    a_ = a0 + n_ * math.pi / 4
                    q['d'] = np.array([math.cos(a_), math.sin(a_)])
                    nrm = np.array([-q['d'][1], q['d'][0]])
                    side = q['W'] @ nrm
                    md = float(np.median(side))
                    q['rho'] = (float(np.median(side[side > md])) + float(np.median(side[side <= md]))) / 2
            point = lambda q, u: q['rho'] * np.array([-q['d'][1], q['d'][0]]) + u * q['d']
            # the two ends: as far as the wall points at the first and the last run reach (their end faces included)
            pts = [point(lines[0], float(np.percentile(W[near <= runs[0][1]] @ lines[0]['d'], 0.5)))]
            for p_, q_ in zip(lines[:-1], lines[1:]):
                cr = _cross2(p_['d'], q_['d'])
                if abs(cr) < 0.2:
                    pts = None                               # runs side by side (a hem): not this simple
                    break
                a_, b_ = point(p_, 0.0), point(q_, 0.0)
                pts.append(a_ + _cross2(b_ - a_, q_['d']) / cr * p_['d'])
            if pts is None:
                continue
            pts.append(point(lines[-1], float(np.percentile(W[near >= runs[-1][0]] @ lines[-1]['d'], 99.5))))
            radii = []
            for q in range(1, len(pts) - 1):
                reach = 0.45 * min(float(np.linalg.norm(pts[q] - pts[q - 1])), float(np.linalg.norm(pts[q + 1] - pts[q])))
                Wq = W[np.linalg.norm(W - pts[q], axis=1) < min(reach, 12.0)]
                Wq = Wq[::max(1, len(Wq) // 400)]
                best = None
                for r in np.arange(t / 2 + 0.1, max(t / 2 + 0.2, min(reach * 0.9, 25.0)), 0.05):
                    try:
                        c3 = _bent(pts[q - 1:q + 2], [r])
                        e = float(np.sqrt((np.minimum(_dist_path(Wq, _offset(c3, t / 2)), _dist_path(Wq, _offset(c3, -t / 2))) ** 2).mean())) if len(Wq) >= 40 else None
                    except Exception:
                        continue
                    if e is not None and (best is None or e < best[0]):
                        best = (e, float(r))
                if best is None or best[0] > 0.25:
                    radii = None
                    break
                radii.append(best[1])
            if radii is None:
                continue
            strip = {'t': t, 'pts': pts, 'radii': radii}
            new = _sheet(_bent(pts, radii), t)
        except Exception:
            continue
        old[ci] = list(c['pieces'])
        c['pieces'], c['strip'] = new, strip
    if not old:
        return old
    strips = [rec['chains'][ci]['strip'] for ci in old]
    t = round(float(np.mean([q['t'] for q in strips])), 3)
    ins = sorted(r - q['t'] / 2 for q in strips for r in q['radii'])
    groups = []                                              # like inside radii are one size
    for r in ins:
        if groups and r - groups[-1][0] < 0.2:
            groups[-1].append(r)
        else:
            groups.append([r])
    size = {round(r, 6): round(float(np.mean(g)), 2) for g in groups for r in g}
    for ci in old:
        q = rec['chains'][ci]['strip']
        q['inside'] = [size[round(r - q['t'] / 2, 6)] for r in q['radii']]
        q['t'] = t
        q['radii'] = [v + t / 2 for v in q['inside']]
        try:
            rec['chains'][ci]['pieces'] = _sheet(_bent(q['pts'], q['radii']), t)
        except Exception:
            unsheet(rec, old)
            return {}
    rec['sheet'] = {'t': t, 'bends': [v for ci in old for v in rec['chains'][ci]['strip']['inside']]}
    log(f"a sheet of {t} mm seen on edge" + (f", bent with inside radius {', '.join(str(v) for v in rec['sheet']['bends'])} mm" if rec['sheet']['bends'] else '') + ': drawn as its centre line and the thickness')
    return old


def unsheet(rec, old):
    for ci, ps in old.items():
        rec['chains'][ci]['pieces'] = ps
        rec['chains'][ci].pop('strip', None)
    rec['sheet'] = None


def _wall_sizes(rec, f):
    """2.204: the straight walls along the outlines' axes as sizes with names (the outlines stood in the design
    script as plain coordinates: nothing to change a wall thickness or a length by). Every such wall has a place
    along x or along y; the outermost two give the part's size that way, the others are measured in from the nearer
    of the two, and equal distances share one name. Rounds, slanted lines and other pieces between two walls move
    with the walls they join; where they cannot (a round between two walls facing each other, a piece that ends
    where outlines meet) those walls keep their distance or their place. Returns None when there is nothing to
    name, else (size lines, names, lines that define the places, point(ci, pi, k), node(id), near(x, y))."""
    TOL = 2e-4
    chains = rec['chains']
    if any(c.get('strip') for c in chains):
        return None
    def axis(p):
        if p[0] != 'line':
            return None
        dx, dy = abs(p[1][0] - p[2][0]), abs(p[1][1] - p[2][1])
        return 0 if dx < max(TOL, 0.02 * dy) and dy > 0.01 else 1 if dy < max(TOL, 0.02 * dx) and dx > 0.01 else None   # (a wall up to a degree off its axis keeps that lean)
    vals = [[], []]
    for c in chains:
        for p in c['pieces']:
            a = axis(p)
            if a is not None:
                vals[a].append(0.5 * (p[1][a] + p[2][a]))
    place = [[], []]
    for a in (0, 1):
        for v in sorted(vals[a]):
            if not place[a] or v - place[a][-1] > 0.1:    # (walls a hair apart share a place and keep that hair)
                place[a].append(v)
    if len(place[0]) + len(place[1]) < 2:
        return None
    idx = lambda a, v: int(np.argmin(np.abs(np.asarray(place[a]) - v)))
    FIX = -1
    par = [{FIX: FIX, **{i: i for i in range(len(place[a]))}} for a in (0, 1)]
    def root(a, i):
        while par[a][i] != i:
            i = par[a][i]
        return i
    def tie(a, i, j):
        i, j = root(a, i), root(a, j)
        if i != j:
            par[a][max(i, j)] = min(i, j)                     # (the fixed one, else the lower number, leads)
    K = [[(axis(p), None) for p in c['pieces']] for c in chains]
    K = [[(a, idx(a, 0.5 * (p[1][a] + p[2][a]))) if a is not None else None for (a, _), p in zip(k, c['pieces'])] for k, c in zip(K, chains)]
    nodes = rec.get('nodes') or {}
    def node(nid):
        """The places of the walls that end where outlines meet: [along x, along y], None for none."""
        out = [None, None]
        for ci, e in (nodes.get(nid) or {}).get('ends') or []:
            q = K[ci][e] if K[ci] else None
            if q is not None and out[q[0]] is None:
                out[q[0]] = q[1]
        return out
    anchor = {}                                              # (chain, piece) -> [x place or None, y place or None]
    corner = {}                                              # (chain, piece) -> the radius of a rounded corner of the outline
    for ci, c in enumerate(chains):
        n, k = len(c['pieces']), K[ci]
        closed = bool(c.get('closed')) or not c.get('ends')
        if closed and all(q is None for q in k):
            for pi in range(n):
                anchor[(ci, pi)] = [None, None]
            continue
        start = next(i for i in range(n) if k[i] is not None) if closed else 0
        order = [(start + i) % n for i in range(n)] if closed else list(range(n))
        i = 0
        while i < n:
            if k[order[i]] is not None:
                i += 1
                continue
            j = i
            while j < n and k[order[j]] is None:
                j += 1
            # what the run joins at each end: a wall of its own outline (one place), or the point where outlines
            # meet (the places of the walls that end there; an axis with no wall there stays where it is)
            ends = []
            for at_start in (True, False):
                if at_start and (i > 0 or closed):
                    q = k[order[i - 1]]
                    ends.append({q[0]: q[1]})
                elif not at_start and (j < n or closed):
                    q = k[order[j % n]]
                    ends.append({q[0]: q[1]})
                else:
                    nd = node(c['ends'][0 if at_start else 1]) if c.get('ends') else [None, None]
                    ends.append({a: FIX if nd[a] is None else nd[a] for a in (0, 1)})
            an = [None, None]
            for a in (0, 1):
                on = [e[a] for e in ends if a in e]
                # Add-on 1.6 ('runstretch'): a run of straight lines only that joins the part's two outermost walls along
                # an axis (a roof over two side walls) tied them: the part's size that way had no name. Its points
                # keep their share of the way from one wall to the other instead, and the walls stay free.
                if (len(on) == 2 and on[0] != on[1] and FIX not in on and {on[0], on[1]} == {0, len(place[a]) - 1}
                        and place[a][-1] - place[a][0] > 1.0 and all(c['pieces'][order[q]][0] == 'line' for q in range(i, j))
                        and 'runstretch' not in os.environ.get('OAK_OFF', '')):
                    an[a] = ('st', on[0], on[1])
                    continue
                if len(on) == 2 and on[0] != on[1]:
                    tie(a, on[0], on[1])
                if on and on[0] != FIX:
                    an[a] = on[0]
                elif len(on) == 2 and on[1] != FIX:
                    an[a] = on[1]
            for q in range(i, j):
                anchor[(ci, order[q])] = an
            # Add-on 1.2 ('cornersize'): one arc between two walls square to each other, touching both (a rounded corner
            # of the outline) has its radius as a size: its points and the two walls' ends are said from the corner and
            # that radius. As fixed pieces the corners moved with their walls but "make the corners 6 mm" had nothing
            # to change.
            if (j - i == 1 and c['pieces'][order[i]][0] == 'arc' and len(ends) == 2 and all(len(e) == 1 for e in ends)
                    and an[0] not in (None, FIX) and an[1] not in (None, FIX) and 'cornersize' not in os.environ.get('OAK_OFF', '')):
                pc = c['pieces'][order[i]]
                C = np.array([place[0][an[0]], place[1][an[1]]])
                o1, o2, om = (np.asarray(pc[q_], float)[:2] - C for q_ in (1, 3, 2))
                r1, r2 = float(np.abs(o1).max()), float(np.abs(o2).max())
                r_ = 0.5 * (r1 + r2)
                cen_ = np.array([o1[0] if abs(o1[0]) > abs(o1[1]) else o2[0], o1[1] if abs(o1[1]) > abs(o1[0]) else o2[1]])
                # (the build's walls stand up to a few hundredths off their places, and so do the arc's ends: each keeps that hair)
                ok_ = (r_ >= 0.5 and abs(r1 - r2) < 0.08 and max(float(np.abs(o1).min()), float(np.abs(o2).min())) < 0.05
                       and abs(float(np.hypot(*(om - cen_))) - r_) < 0.06 and abs(float(np.hypot(*om)) - r_ * (math.sqrt(2.0) - 1.0)) < 0.06)
                # Add-on 1.5 ('cornerown'): an outline that stands a fraction of a degree turned in its drawing has its
                # walls' ends some hundredths off their places, and its true corners failed the check above: measure the
                # corner against its own two walls (where their lines cross) instead.
                if not ok_ and r_ >= 0.5 and 'cornerown' not in os.environ.get('OAK_OFF', ''):
                    w1, w2 = c['pieces'][order[(i - 1) % n]], c['pieces'][order[j % n]]
                    if w1[0] == 'line' and w2[0] == 'line':
                        a1, b1, a2, b2 = (np.asarray(q_, float)[:2] for q_ in (w1[1], w1[2], w2[1], w2[2]))
                        d1, d2 = b1 - a1, b2 - a2
                        l1, l2 = float(np.hypot(*d1)), float(np.hypot(*d2))
                        den = float(d1[0] * d2[1] - d1[1] * d2[0])
                        if min(l1, l2) > 1e-6 and abs(float(d1 @ d2)) < 0.004 * l1 * l2 and abs(den) > 1e-9 and max(abs(float(d1[1])) / l1, abs(float(d1[0])) / l1) > 0.9999:
                            X = a1 + d1 * float((a2 - a1)[0] * d2[1] - (a2 - a1)[1] * d2[0]) / den   # where the two walls' lines cross
                            p1, p2, pm = (np.asarray(pc[q_], float)[:2] for q_ in (1, 3, 2))
                            s1, s2 = float(np.hypot(*(p1 - X))), float(np.hypot(*(p2 - X)))
                            rr = 0.5 * (s1 + s2)
                            cc = X + (p1 - X) + (p2 - X)                 # the corner's centre
                            if (abs(s1 - s2) < 0.08 and float(np.hypot(*(p1 - b1))) < 0.02 and float(np.hypot(*(p2 - a2))) < 0.02
                                    and abs(float(np.hypot(*(pm - cc))) - rr) < 0.06 and abs(float(np.hypot(*(pm - X))) - rr * (math.sqrt(2.0) - 1.0)) < 0.06
                                    and abs(r_ - rr) < 0.25 * rr and min(r1, r2) > 0.5 * rr):
                                ok_ = True
                if ok_:
                    corner[(ci, order[i])] = r_
            i = j
    free = [sorted({root(a, i) for i in range(len(place[a]))} - {FIX}, key=lambda i: place[a][i]) for a in (0, 1)]
    sizes, names, defs, var = [], [], [], [{}, {}]
    exact_ = 'scriptnums' not in os.environ.get('OAK_OFF', '')   # (2.210: all decimals, see _write_design)
    num = lambda v: repr(float(v) if exact_ else round(float(v), 7))
    plus = lambda base, d: base if abs(d) < (0.0 if exact_ else 5e-8) or d == 0 else f'{base} {"+" if d > 0 else "-"} {num(abs(d))}'
    shared = {}
    # Add-on 1.2 ('pocketsize'): a closed outline inside the part (a pocket, an opening) whose two walls across an axis
    # are its own, both well inside the part (each at least a quarter of the pocket's size from the part's side), has
    # its size that way as a name and keeps its place between the part's sides. Named as a distance in from the side,
    # "make the pocket 4 mm longer" was answered by adding 4 to that distance: a pocket 8 mm shorter. Thin walls (a
    # tray) keep their thickness as the size.
    pocket = [{}, {}]
    _wall_sizes.pockets = {}
    if 'pocketsize' not in os.environ.get('OAK_OFF', ''):
        use = [{}, {}]                                       # place root -> the chains with a wall there
        for ci, c in enumerate(chains):
            for q in K[ci]:
                if q is not None:
                    use[q[0]].setdefault(root(q[0], q[1]), set()).add(ci)
        n_p = {}
        for ci, c in enumerate(chains):
            if not (bool(c.get('closed')) or not c.get('ends')) or any(p[0] == 'circle' for p in c['pieces']):
                continue
            for a in (0, 1):
                g = free[a]
                if len(g) < 4:
                    continue
                rs = sorted({root(a, q[1]) for q in K[ci] if q is not None and q[0] == a}, key=lambda i: place[a][i])
                if len(rs) != 2 or any(r_ not in g[1:-1] or use[a][r_] != {ci} for r_ in rs):
                    continue
                lo, hi = place[a][g[0]], place[a][g[-1]]
                w_ = place[a][rs[1]] - place[a][rs[0]]
                if w_ < 1.0 or min(place[a][rs[0]] - lo, hi - place[a][rs[1]]) < 0.25 * w_:
                    continue
                kind_ = 'opening' if min(c['pair']) < 0 else 'pocket'
                if kind_ == 'pocket' and rec.get('regions') and rec.get('top'):
                    in_ = [r_ for r_ in c['pair'] if all(cj == ci or r_ not in o['pair'] for cj, o in enumerate(chains))]
                    out_ = [r_ for r_ in c['pair'] if r_ not in in_]
                    if len(in_) == 1 and len(out_) == 1 and rec['top'][rec['regions'][in_[0]][0]] > rec['top'][rec['regions'][out_[0]][0]]:
                        kind_ = 'boss'                       # (it stands higher than what is round it)
                    elif (len(in_) == 1 and len(out_) == 1 and rec.get('bot') and 'underside' not in os.environ.get('OAK_OFF', '')
                          and rec['regions'][in_[0]][0] == rec['regions'][out_[0]][0] and rec['bot'][rec['regions'][in_[0]][1]] < rec['bot'][rec['regions'][out_[0]][1]]):
                        kind_ = 'boss'                       # (add-on 1.4: it stands out of the underside)
                if ci not in n_p:
                    n_p[ci] = f"{kind_}_{sum(1 for v_ in n_p.values() if v_.startswith(kind_)) + 1}"
                t_ = (0.5 * (place[a][rs[0]] + place[a][rs[1]]) - lo) / (hi - lo)
                pocket[a][rs[0]] = (n_p[ci], -1, t_, w_)
                pocket[a][rs[1]] = (n_p[ci], 1, t_, w_)
        _wall_sizes.pockets = dict(n_p)                      # (for the levels: a pocket's depth, 'depthsize')
    for a in (0, 1):
        g, ax = free[a], 'xy'[a]
        if len(g) < 2:
            continue
        lo, hi = place[a][g[0]], place[a][g[-1]]
        every = [q[a] for c in chains for p in c['pieces'] for q in (p[1:] if p[0] != 'circle' else [])]
        whole = every and min(every) > lo - 0.05 and max(every) < hi + 0.05
        V = lambda i: f'{"XY"[a]}{i}'
        var[a][g[0]] = V(0)
        defs.append(f'{V(0)} = {num(lo)}')
        sz = float(f(hi - lo))
        sizes.append(f'size_{ax} = {f(hi - lo)}   # ' + (f"the part's size along {ax}" if whole else f'between the two outermost straight walls across {ax}'))
        names.append(f'size_{ax}')
        var[a][g[-1]] = V(1)
        defs.append(f'{V(1)} = ' + plus(f'{V(0)} + size_{ax}', hi - lo - sz))
        count = {}
        for i in g[1:-1]:
            if i in pocket[a]:                               # a pocket's wall: from the pocket's middle and its own size
                nm_, sg_, t_, w_ = pocket[a][i]
                wn_ = f'{nm_}_{ax}'
                if wn_ not in names:
                    sizes.append(f"{wn_} = {f(w_)}   # {'a pocket' if nm_.startswith('pocket') else 'a raised block' if nm_.startswith('boss') else 'an opening'}, its size along {ax} (it keeps its place between the part's sides)")
                    names.append(wn_)
                var[a][i] = V(len(var[a]))
                # (what the place has beyond the sizes' three decimals stays, as for the other walls)
                defs.append(f'{var[a][i]} = ' + plus(f'{V(0)} + size_{ax} * {num(t_)} {"-" if sg_ < 0 else "+"} {wn_} / 2',
                                                     place[a][i] - (lo + sz * t_ + sg_ * float(f(w_)) / 2)))
                continue
            v = place[a][i]
            low = v - lo <= hi - v
            d = v - lo if low else hi - v
            key = next((q for q in shared if q[0] == a and abs(float(q[1]) - d) < 0.02), (a, f(d)))   # (walls that far in within 0.02 share the size; each keeps its hair)
            if key not in shared:
                shared[key] = f'{ax}_in_{len([1 for q in shared if q[0] == a]) + 1}'
                names.append(shared[key])
            count.setdefault(key, []).append('low' if low else 'high')
            var[a][i] = V(len(var[a]))
            defs.append(f'{var[a][i]} = ' + plus(f'{V(0)} + {shared[key]}' if low else f'{V(1)} - {shared[key]}', (d - float(key[1])) * (1 if low else -1)))
        for key, ends in count.items():
            where = f'the low {ax} side' if set(ends) == {'low'} else f'the high {ax} side' if set(ends) == {'high'} else 'both sides'
            sizes.append(f'{shared[key]} = {key[1]}   # ' + (f'a straight wall this far in from {where}' if len(ends) == 1 else f'{len(ends)} straight walls this far in from {where}'))
    if not names:
        return None
    cname, cval = {}, {}                                     # rounded corners: one size per radius, each keeps what it differs by
    groups_ = []                                             # (equal within 0.15 of the group's first: the build draws equal corners up to a tenth apart)
    for key_ in sorted(corner, key=lambda q: corner[q]):
        an_ = anchor[key_]
        if (root(0, an_[0]) not in var[0] or root(1, an_[1]) not in var[1]) and ('cornerown' in os.environ.get('OAK_OFF', '')
                                                                                or (root(0, an_[0]) not in var[0] and root(1, an_[1]) not in var[1])):
            continue                                         # (add-on 1.5: one of the two walls may be one that has no name: the corner is said from its number)
        if groups_ and corner[key_] - corner[groups_[-1][0]] < 0.15:
            groups_[-1].append(key_)
        else:
            groups_.append([key_])
    for k_, grp_ in enumerate(groups_, 1):
        v_ = f'corner_{k_}_r'
        cval[v_] = float(f(float(np.median([corner[q] for q in grp_]))))
        for q in grp_:
            cname[q] = v_
    for v_ in cval:
        n_ = sum(1 for q in cname.values() if q == v_)
        sizes.append(f'{v_} = {f(cval[v_])}   # ' + ('a rounded corner of an outline, its radius' if n_ == 1 else f'{n_} rounded corners of the outlines, their radius'))
        names.append(v_)
    def expr(a, i, v, cn=None):
        """The coordinate v, said from the place i along a (a number when that place is fixed). cn: the name of the
        rounded corner the point belongs to: what it stands off its wall is then a share of that radius."""
        if i is None:
            return num(v)
        if isinstance(i, tuple):                             # (add-on 1.6: a share of the way between two walls)
            for i_ in i[1:]:                                 # (a point at one of the two walls is said from that wall, as the wall's own end is)
                if abs(v - place[a][i_]) < 0.1:
                    return expr(a, i_, v)
            e0, e1 = expr(a, i[1], place[a][i[1]]), expr(a, i[2], place[a][i[2]])
            if e0 == num(place[a][i[1]]) and e1 == num(place[a][i[2]]):
                return num(v)
            sh = (v - place[a][i[1]]) / (place[a][i[2]] - place[a][i[1]])
            return f'({e0}) + (({e1}) - ({e0})) * {num(sh)}'
        r = root(a, i)
        if r not in var[a]:
            if cn is not None and r != FIX and abs(v - place[a][i]) > 0.25 * cval[cn]:   # (add-on 1.5: a corner on a wall without a name)
                return f'{num(place[a][i])} {"+" if v > place[a][i] else "-"} {cn} * {num(abs(v - place[a][i]) / cval[cn])}'
            return num(v)
        d = v - place[a][r]
        di = v - place[a][i]                                 # (from the corner's own wall: tied to another, that one leads)
        if cn is not None and abs(di) > 0.25 * cval[cn]:
            return f'{plus(var[a][r], place[a][i] - place[a][r])} {"+" if di > 0 else "-"} {cn} * {num(abs(di) / cval[cn])}'
        return plus(var[a][r], d)
    def point2(ci, pi, k):
        """The k-th point of a piece: its two coordinates as text."""
        c, p = chains[ci], chains[ci]['pieces'][pi]
        v, q = p[k], K[ci][pi]
        if q is None:
            an = anchor.get((ci, pi)) or [None, None]
            return [expr(a, an[a], v[a], cname.get((ci, pi))) for a in (0, 1)]
        a, n = q[0], len(c['pieces'])
        closed = bool(c.get('closed')) or not c.get('ends')
        first = k == 1
        nb = pi - 1 if first else pi + 1
        along, cn = None, None                               # the place of this end along the wall itself
        if 0 <= nb < n or closed:
            nq = K[ci][nb % n]
            if nq is None:
                along = (anchor.get((ci, nb % n)) or [None, None])[1 - a]
                cn = cname.get((ci, nb % n))                 # (the wall ends where a rounded corner begins)
            elif nq[0] == 1 - a:
                along = nq[1]
        elif c.get('ends'):
            along = node(c['ends'][0 if first else 1])[1 - a]
        e = [None, None]
        e[a] = expr(a, q[1], v[a])
        e[1 - a] = expr(1 - a, along, v[1 - a], cn)
        return e
    point = lambda ci, pi, k: '[' + ', '.join(point2(ci, pi, k)) + ']'
    def node_text(nid):
        nd, on = nodes[nid], node(nid)
        return '[' + ', '.join(expr(a, on[a], nd['pos'][a]) for a in (0, 1)) + ']'
    def near(x, y):
        """The middle of an edge (a rounded edge's place), said from the walls: on a wall it moves with it, between
        two walls it keeps its share of the way from one to the other."""
        for ci, c in enumerate(chains):                      # the middle of a wall of the outlines: from that wall's own ends
            for pi, p in enumerate(c['pieces']):
                m = None if p[0] == 'circle' else p[2] if p[0] == 'arc' else [0.5 * (p[1][0] + p[2][0]), 0.5 * (p[1][1] + p[2][1])]
                if m is not None and abs(m[0] - x) < 0.02 and abs(m[1] - y) < 0.02:
                    if p[0] == 'arc':
                        return point2(ci, pi, 2)
                    e1, e2 = point2(ci, pi, 1), point2(ci, pi, 2)
                    return [u if u == v_ else f'0.5 * ({u} + {v_})' for u, v_ in zip(e1, e2)]
        out = []
        for a, v in ((0, x), (1, y)):
            P = place[a]
            i = idx(a, v) if P else None
            if i is None:
                out.append(f(v))
            elif abs(P[i] - v) < 2e-3 or v < P[0] or v > P[-1]:
                out.append(expr(a, i, v) if root(a, i) in var[a] else f(v))
            else:
                lo = max(k for k in range(len(P)) if P[k] <= v)
                L, H = expr(a, lo, P[lo]), expr(a, lo + 1, P[lo + 1])
                moves = root(a, lo) in var[a] or root(a, lo + 1) in var[a]
                out.append(f'{L} + {repr(round(float((v - P[lo]) / (P[lo + 1] - P[lo])), 6))} * ({H} - ({L}))' if moves else f(v))
        return out
    return sizes, names, defs, point, node_text, near


def _circle_sizes(rec, prefix, f):
    """Names for the round outlines of a recipe: one size per diameter (equal ones share it), one per pattern circle.
    Returns (size lines, names, {chain: diameter name}, {chain: centre as text})."""
    sizes, names, dia, cen, seen = [], [], {}, {}, {}
    cnt = {}
    cs = [(ci, c) for ci, c in enumerate(rec['chains']) if any(p[0] == 'circle' for p in c['pieces'])]

    def kind_of(ci, c):                                      # to the open air: a hole in its region, or the region's own outline
        if c['pair'][0] >= 0:
            return 'circle'
        cen_, r = np.asarray(c['pieces'][0][1], float), float(c['pieces'][0][2])
        rest = [np.asarray(p[1], float) + ([float(p[2]), 0.0] if p[0] == 'circle' else [0.0, 0.0])   # a point ON each other border of the region
                for cj, o in enumerate(rec['chains']) if cj != ci and c['pair'][1] in o['pair'] for p in o['pieces']]
        return 'outline' if not rest or any(np.linalg.norm(q - cen_) < r for q in rest) else 'hole'
    kinds = {ci: kind_of(ci, c) for ci, c in cs}
    for ci, c in cs:
        key = (kinds[ci], round(float(c['pieces'][0][2]), 3))
        cnt[key] = cnt.get(key, 0) + 1
    k = {'hole': 0, 'circle': 0, 'outline': 0}
    for ci, c in cs:
        kind = kinds[ci]
        key = (kind, round(float(c['pieces'][0][2]), 3))
        if key not in seen:
            k[kind] += 1
            seen[key] = f'{prefix}{kind}_{k[kind]}_d'
            sizes.append(f'{seen[key]} = {f(2 * key[1])}' + (f'   # {cnt[key]} of this size' if cnt[key] > 1 else ''))
            names.append(seen[key])
        dia[ci] = seen[key]
    for j, pt in enumerate(rec.get('patterns') or [], 1):
        if pt.get('grid'):
            nx, ny = pt['grid']
            ex = []
            for a, v, k_ in (('x', pt['dx'], nx), ('y', pt['dy'], ny)):
                if k_ > 1:
                    nm = f'{prefix}pattern_{j}_d{a}'
                    sizes.append(f"{nm} = {f(v)}   # {k_} of {dia[pt['chains'][0]]} this far apart, centre to centre")
                    names.append(nm)
                ex.append((nm if k_ > 1 else None, k_))
            for ci, (i, jj) in zip(pt['chains'], pt['ij']):
                tx = f"{pt['c'][0]:.7f}" + (f" + {i - (nx - 1) / 2} * {ex[0][0]}" if ex[0][0] else '')
                ty = f"{pt['c'][1]:.7f}" + (f" + {jj - (ny - 1) / 2} * {ex[1][0]}" if ex[1][0] else '')
                cen[ci] = f'[{tx}, {ty}]'
            continue
        nm = f'{prefix}pattern_{j}_d'
        sizes.append(f"{nm} = {f(pt['d'])}   # {pt['n']} of {dia[pt['chains'][0]]} equally spaced on a circle of this diameter")
        names.append(nm)
        for i, ci in enumerate(pt['chains']):
            a = pt['a0'] + 2 * math.pi * i / pt['n']
            cen[ci] = f"[{pt['c'][0]:.7f} + {nm} / 2 * {math.cos(a):.9f}, {pt['c'][1]:.7f} + {nm} / 2 * {math.sin(a):.9f}]"
    return sizes, names, dia, cen


def outward(m):
    """The maps with every height that is off a level moved to the next level outwards (up on the top map, down on the
    bottom map): the solid drawn from them holds the whole part, and is exact where the part is level or upright."""
    res, sil = m['res'], m['sil']
    min_area = max(4.0, 0.002 * float(sil.sum() * res * res))
    out = dict(m)
    for name, sgn in (('top', 1.0), ('bot', -1.0)):
        f = m[name]
        zs = np.array([z for z, _ in find_levels(f, sil, res, min_area)])
        end = float(f[sil].max() if sgn > 0 else f[sil].min())
        if not len(zs) or sgn * (end - (zs.max() if sgn > 0 else zs.min())) > 2 * TOL:
            zs = np.sort(np.r_[zs, end])
        new = np.full(f.shape, np.inf)
        for z in zs:                                         # the nearest level that is not inside the part's face
            d = sgn * (z - f)
            better = (d > -2 * TOL) & (d < new)
            new = np.where(better, d, new)
        out[name] = np.where(sil & np.isfinite(new), f + sgn * new, f)
    return out


def layer_levels(P, Np, per, min_area):
    """Every flat level plane across the direction, also one that no outside view sees (the underside of an upright's
    foot, the floor of a slot): heights where level-facing scan points gather, plus the part's two ends."""
    z = P[np.abs(Np[:, 2]) > 0.97, 2]
    if not len(z):
        return [float(P[:, 2].min()), float(P[:, 2].max())]
    e = np.arange(z.min() - 0.1, z.max() + 0.15, 0.05)
    out, left = [], np.ones(len(z), bool)
    for _ in range(60):
        h, _e = np.histogram(z[left], bins=e)
        k = int(np.argmax(h + np.r_[h[1:], 0] + np.r_[0, h[:-1]]))
        near = left & (np.abs(z - (e[k] + e[k + 1]) / 2) < 2 * TOL)
        if near.sum() * per < min_area:
            break
        zz = float(np.median(z[near]))
        near = left & (np.abs(z - zz) < 2 * TOL)
        out.append((zz, float(near.sum() * per)))
        left &= ~near
    out.sort()
    if TIDY and out:
        # One face of the part gives one level. A print that sags or lifts by a few tenths, the first layers on the
        # bed and the run-out of a rounded edge all leave small level patches a little above or below the real face:
        # levels within half a millimetre of each other are one (the biggest one's height), and a small one within
        # 2 mm of a big one is not a level of the part.
        groups = [[out[0]]]
        for q in out[1:]:
            if q[0] - groups[-1][-1][0] < 0.5:
                groups[-1].append(q)
            else:
                groups.append([q])
        out = [(max(g, key=lambda q: q[1])[0], sum(q[1] for q in g)) for g in groups]
        total = sum(a_ for _, a_ in out)
        small = max(min_area, 0.006 * total)
        if os.environ.get('OAK_DBGF'):
            open(os.environ['OAK_DBGF'], 'a').write('levels ' + ' '.join(f'{z_:.2f}:{a_:.0f}' for z_, a_ in out) + f' small {small:.0f}\n')
        out = [q for q in out if q[1] >= small or not any(o[1] >= small and abs(o[0] - q[0]) < 2.0 for o in out)]
    out = [q[0] for q in out]
    lo, hi = float(P[:, 2].min()), float(P[:, 2].max())
    if not out or out[0] - lo > 2 * TOL:
        out = [lo] + out
    if hi - out[-1] > 2 * TOL:
        out = out + [hi]
    return out


def layer_cells(m, P, Np, zs, ends=False):
    """Per cell, bit k = material between zs[k] and zs[k + 1]: the nearest scan face above looks up and the nearest
    below looks down. A cell with no face on one side (a gap in the scan, a wall's cell) asks its eight neighbours."""
    S = _S()
    res, lo, sil = m['res'], m['lo'], m['sil']
    H, W = sil.shape
    keep = np.abs(Np[:, 2]) > 0.35
    Q, sg = P[keep], np.sign(Np[keep, 2])
    cx = np.clip(((Q[:, 0] - lo[0]) / res).astype(np.int64), 0, W - 1)
    cy = np.clip(((Q[:, 1] - lo[1]) / res).astype(np.int64), 0, H - 1)
    z0 = float(Q[:, 2].min()) - 1.0
    span = float(Q[:, 2].max()) - z0 + 2.0
    zf = (Q[:, 2] - z0) / span

    def table(cell, zf_, sg_):
        key = cell + zf_
        o = np.argsort(key)
        return key[o], sg_[o], cell[o]
    own = table(cy * W + cx, zf, sg)
    cs, zz, ss = [], [], []
    for dy in (-1, 0, 1):                                    # the neighbourhood's faces: every third point, in all 9 cells
        for dx in (-1, 0, 1):
            yy, xx = cy[::3] + dy, cx[::3] + dx
            ok = (yy >= 0) & (yy < H) & (xx >= 0) & (xx < W)
            cs.append((yy * W + xx)[ok])
            zz.append(zf[::3][ok])
            ss.append(sg[::3][ok])
    around = table(np.concatenate(cs), np.concatenate(zz), np.concatenate(ss))
    cells = np.arange(H * W)

    def look(tb, q):
        key, sgn, cell = tb
        i = np.searchsorted(key, q)
        ia, ib = np.minimum(i, len(key) - 1), np.maximum(i - 1, 0)
        return (i < len(key)) & (cell[ia] == cells), sgn[ia] > 0, (i >= 1) & (cell[ib] == cells), sgn[ib] < 0
    bits = np.zeros((H, W), np.int64)
    low, high = bits.copy(), bits.copy()                     # the same, asked only in the layer's lower / upper half

    def calm(occ):                                           # a lone cell follows its neighbours
        occ = occ.reshape(H, W) & sil
        n9 = occ.astype(np.int8)
        for dy, dx in S.RING:
            n9 = n9 + S._shift(occ, dy, dx, False)
        return ((n9 >= 5) & sil).astype(np.int64)
    for k in range(len(zs) - 1):
        a, b = zs[k], zs[k + 1]
        occ, part = np.zeros(H * W, bool), []
        for zc in ([(a + b) / 2] if b - a < 0.9 else [a + 0.3, (a + b) / 2, b - 0.3]):
            q = cells + (zc - z0) / span
            ha, ua, hb, db = look(own, q)
            na, nua, nb, ndb = look(around, q)
            part.append(np.where(ha, ua, na & nua) & np.where(hb, db, nb & ndb))
            occ |= part[-1]
        bits |= calm(occ) << k
        if ends:
            low |= calm(part[0] | part[len(part) // 2]) << k
            high |= calm(part[-1] | part[len(part) // 2]) << k
    return (bits, low, high) if ends else bits


def _round_any(Q, M, own):
    """A round body lying in any direction (a spout, a pipe stub), from scan points Q with normals M; own marks the
    points of the surface it was seen on. Returns {'p', 'a', 'r', 't0', 't1', 'end', 'collars', 'bore'} or None."""
    if own.sum() < 200:
        return None
    w = own & (np.abs(M[:, 2]) < 0.97)
    a = c = u = v = None
    r = 0.0
    for _ in range(8):
        if w.sum() < 100:
            return None
        ev, V = np.linalg.eigh(M[w].T @ M[w])
        a = V[:, 0]
        if abs(a[2]) > 0.6:                                  # (an upright one is an outline, not this)
            return None
        u = np.cross(a, [0.0, 0.0, 1.0])
        u /= np.linalg.norm(u)
        v = np.cross(a, u)
        X = np.c_[Q @ u, Q @ v]
        s_ = np.linalg.lstsq(np.c_[2 * X[w], np.ones(int(w.sum()))], (X[w] ** 2).sum(1), rcond=None)[0]
        c = s_[:2]
        r = float(np.sqrt(max(s_[2] + c @ c, 1e-9)))
        rr = np.hypot(*(X - c).T)
        out = (((X - c) / np.maximum(rr, 1e-9)[:, None]) * np.c_[M @ u, M @ v]).sum(1)
        w = (np.abs(rr - r) < 0.5) & (out > 0.8)
    if not 2.0 <= r <= 100.0 or (w & own).sum() < 0.6 * own.sum() or float(np.sqrt(((rr[w] - r) ** 2).mean())) > 0.25:
        return None
    ang = np.arctan2(*(X[w] - c).T[::-1])
    if len(np.unique(np.round(ang / math.radians(10.0)))) < 10:       # (seen over 100 degrees at least)
        return None
    t = Q @ a
    hb_, eb_ = np.histogram(t[w], bins=np.arange(t[w].min() - 1.0, t[w].max() + 2.0, 1.0))   # one run along the axis: another
    i0_ = i1_ = int(np.argmax(hb_))                          # round thing further along the same line is not this body
    ok_ = hb_ >= 0.5 * hb_.max()
    while i0_ > 0 and (ok_[i0_ - 1] or (i0_ > 1 and ok_[i0_ - 2])):
        i0_ -= 1
    while i1_ < len(hb_) - 1 and (ok_[i1_ + 1] or (i1_ < len(hb_) - 2 and ok_[i1_ + 2])):
        i1_ += 1
    w = w & (t >= eb_[i0_]) & (t <= eb_[i1_ + 1])
    t0, t1 = (float(x_) for x_ in np.percentile(t[w], [1, 99]))
    g = {'a': [float(x_) for x_ in a], 'p': [float(x_) for x_ in c[0] * u + c[1] * v], 'r': round(r, 3), 'collars': [], 'bore': None, 'end': []}
    near = (t > t0 - 8.0) & (t < t1 + 8.0)
    h, e = np.histogram(rr[near & (out > 0.9) & ~w], bins=np.arange(r + 0.5, r + 6.0, 0.25))   # a collar on it
    if len(h) and h.max() > 0.1 * w.sum():
        i_ = int(np.argmax(h))
        cw = near & (out > 0.9) & (np.abs(rr - e[i_] - 0.125) < 0.4)
        # (points at that radius in two places, a lip at the free end and the round the body runs into the part with,
        # are no collar from end to end: the collar is the stretch where they lie thickest)
        hc_, ec_ = np.histogram(t[cw], bins=np.arange(t[cw].min() - 0.5, t[cw].max() + 1.5, 1.0))
        k0_ = k1_ = int(np.argmax(hc_))
        while k0_ > 0 and hc_[k0_ - 1] >= 0.3 * hc_.max():
            k0_ -= 1
        while k1_ < len(hc_) - 1 and hc_[k1_ + 1] >= 0.3 * hc_.max():
            k1_ += 1
        cw = cw & (t >= ec_[k0_]) & (t <= ec_[k1_ + 1])
        g['collars'].append({'r': round(float(np.median(rr[cw])), 3), 't0': float(np.percentile(t[cw], 8)), 't1': float(np.percentile(t[cw], 92))})
    h, e = np.histogram(rr[near & (out < -0.9)], bins=np.arange(1.0, max(1.5, r - 0.75), 0.25))   # its bore
    if len(h) and h.max() > 0.05 * w.sum():
        i_ = int(np.argmax(h))
        bw = near & (out < -0.9) & (np.abs(rr - e[i_] - 0.125) < 0.5)
        g['bore'] = {'r': round(float(np.median(rr[bw])), 3), 't0': float(np.percentile(t[bw], 1)), 't1': float(np.percentile(t[bw], 99))}
    for cl in g['collars']:                                  # the body runs as far as its collar does
        t0, t1 = min(t0, cl['t0']), max(t1, cl['t1'])
    rr_end = r + 1.0 + (g['collars'][0]['r'] - r if g['collars'] else 0.0)
    for k_, te in ((0, t0), (1, t1)):                        # a flat end: scan faces looking along the axis there
        fl = (np.abs(M @ a) > 0.95) & (rr < rr_end) & (np.abs(t - te) < 2.5)
        if fl.sum() > 0.02 * w.sum():
            te = float(np.median(t[fl]))
            g['end'].append(k_)
        if k_ == 0:
            t0 = te
        else:
            t1 = te
    g['t0'], g['t1'] = t0, t1
    return g


def _minf(a, w, fill):
    """The smallest value in the w x w cells around each cell (w odd; beyond the map counts as fill)."""
    h, out = w // 2, a
    for ax in (0, 1):
        pad = [(0, 0), (0, 0)]
        pad[ax] = (h, h)
        b = np.pad(out, pad, constant_values=fill)
        n, acc = out.shape[ax], None
        for k in range(w):
            sl = [slice(None), slice(None)]
            sl[ax] = slice(k, k + n)
            acc = b[tuple(sl)] if acc is None else np.minimum(acc, b[tuple(sl)])
        out = acc
    return out


def _boxsum(a, h):
    """The sum over the (2h + 1) x (2h + 1) cells around each cell."""
    c = np.cumsum(np.cumsum(np.pad(a, ((h + 1, h), (h + 1, h))), 0), 1)
    n0, n1 = a.shape
    return c[2 * h + 1:2 * h + 1 + n0, 2 * h + 1:2 * h + 1 + n1] - c[:n0, 2 * h + 1:2 * h + 1 + n1] - c[2 * h + 1:2 * h + 1 + n0, :n1] + c[:n0, :n1]


def _polyline(sv, zv, kmax=3, tol=0.35):
    """Heights zv along sv (sorted) as at most kmax straight pieces that meet: ([[s, z] corners], share within tol)."""
    n = len(sv)

    def fit(a, b):
        if b - a < 2:
            return np.array([float(np.mean(zv[a:b])), 0.0]), 0.0
        A = np.c_[np.ones(b - a), sv[a:b]]
        co = np.linalg.lstsq(A, zv[a:b], rcond=None)[0]
        r = np.abs(zv[a:b] - A @ co)
        keep = r < max(tol, 2.0 * float(np.median(r)))
        if keep.sum() >= 2 and not keep.all():
            co = np.linalg.lstsq(A[keep], zv[a:b][keep], rcond=None)[0]
            r = np.abs(zv[a:b] - A @ co)
        return co, float(np.minimum(r, 2.0).sum())

    def corners(cuts):
        cos = [fit(a, b)[0] for a, b in zip(cuts[:-1], cuts[1:])]
        pts = [[float(sv[0]), float(cos[0][0] + cos[0][1] * sv[0])]]
        for i in range(len(cos) - 1):
            (a0, b0), (a1, b1) = cos[i], cos[i + 1]
            sm = float((sv[cuts[i + 1] - 1] + sv[min(cuts[i + 1], n - 1)]) / 2)
            sx = (a1 - a0) / (b0 - b1) if abs(b0 - b1) > 1e-6 else sm
            if abs(sx - sm) > 1.5:
                sx = sm
            pts.append([float(sx), float((a0 + b0 * sx + a1 + b1 * sx) / 2)])
        pts.append([float(sv[-1]), float(cos[-1][0] + cos[-1][1] * sv[-1])])
        zz = np.interp(sv, [q[0] for q in pts], [q[1] for q in pts])
        return pts, float(np.mean(np.abs(zz - zv) < tol))
    best = corners([0, n])
    mn = 4
    if best[1] < 0.9 and kmax >= 2 and n >= 2 * mn:
        c2 = min(range(mn, n - mn + 1), key=lambda i: fit(0, i)[1] + fit(i, n)[1])
        t = corners([0, c2, n])
        if t[1] > best[1] + 0.05:
            best = t
        if best[1] < 0.9 and kmax >= 3 and n >= 3 * mn:
            e = {}
            f = lambda a, b: e[(a, b)] if (a, b) in e else e.setdefault((a, b), fit(a, b)[1])
            step = max(1, n // 40)
            c3 = min(((i, j) for i in range(mn, n - 2 * mn + 1, step) for j in range(i + mn, n - mn + 1, step)), key=lambda ij: f(0, ij[0]) + f(ij[0], ij[1]) + f(ij[1], n))
            t = corners([0, c3[0], c3[1], n])
            if t[1] > best[1] + 0.05:
                best = t
    return best


def find_ribs(H, sil, res, log=lambda s: None, WMAX=4.5, HMIN=1.0, LMIN=8.0):
    """Thin straight ribs standing on the surface H (up = larger) inside sil, as a designer draws them: a centre
    line, one width, and a side profile of a few straight lines over the floor's own line. Returns (ribs, floor):
    ribs in cell coordinates times res ({'c', 'd', 's0', 's1', 'w', 'top': [[s, z]..], 'floor': [[s, z]..], 'ext'}),
    floor = H with everything narrower than WMAX taken away."""
    big = 1e9
    w = int(round(WMAX / res)) | 1
    er = _minf(np.where(sil, H, big), w, big)
    op = -_minf(np.where(sil, -er, big), w, big)
    op = np.where(sil, np.minimum(op, H), H)
    thin = sil & (H - op > HMIN)
    ys, xs = np.nonzero(thin)
    if len(ys) < 50:
        return [], op
    X = np.c_[(xs + 0.5) * res, (ys + 0.5) * res]
    # which way the thin stuff runs around each cell, and how much like a line it is there
    hb, t = int(round(4.5 / res)), thin.astype(float)
    gy, gx = np.mgrid[0:H.shape[0], 0:H.shape[1]].astype(float)
    n_ = np.maximum(_boxsum(t, hb), 1.0)
    mx, my = _boxsum(t * gx, hb) / n_, _boxsum(t * gy, hb) / n_
    cxx, cyy, cxy = _boxsum(t * gx * gx, hb) / n_ - mx * mx, _boxsum(t * gy * gy, hb) / n_ - my * my, _boxsum(t * gx * gy, hb) / n_ - mx * my
    ang = (0.5 * np.arctan2(2 * cxy, cxx - cyy))[ys, xs] % np.pi
    lin = (np.sqrt(np.maximum((cxx - cyy) ** 2 + 4 * cxy ** 2, 0)) / np.maximum(cxx + cyy, 1e-9))[ys, xs]
    Hc, Oc = H[ys, xs], op[ys, xs]
    free, tried = np.ones(len(X), bool), np.zeros(len(X), bool)
    adiff = lambda th: np.minimum(np.abs(ang - th % np.pi), np.pi - np.abs(ang - th % np.pi))
    ribs = []
    ths = np.radians(np.arange(0, 180, 2.0))
    for it in range(400):
        act = free & ~tried & (lin > 0.5)
        if act.sum() * res * res < LMIN:
            break
        best = None
        for th in ths:
            sel = act & (adiff(th) < np.radians(7))
            if sel.sum() < 30:
                continue
            o = X[sel] @ np.array([-np.sin(th), np.cos(th)])
            c4 = np.convolve(np.bincount(np.floor((o - o.min()) / 0.3).astype(np.int64)), np.ones(4), 'full')
            k = int(np.argmax(c4))
            if best is None or c4[k] > best[0]:
                best = (c4[k], th, o.min() + (k - 1.0) * 0.3)
        if best is None:
            break
        th, o0 = best[1], best[2]
        d = np.array([np.cos(th), np.sin(th)])
        nrm = np.array([-d[1], d[0]])
        c0 = o0 * nrm
        seed = act & (adiff(th) < np.radians(7)) & (np.abs((X - c0) @ nrm) < 0.75)
        tried |= seed
        sm = float(np.median((X[seed] - c0) @ d))
        # the band of thin cells along that line, as far as its top runs on without a step
        ok = False
        for rnd in range(3):
            o = (X - c0) @ nrm
            s = (X - c0) @ d
            near = free & (np.abs(o) < 1.0)
            if near.sum() < 20:
                ok = False
                break
            sb = np.floor(s[near] / 0.6).astype(np.int64)
            ub = np.unique(sb)
            zb = np.array([np.median(Hc[near][sb == u]) for u in ub])
            cut = np.nonzero((np.diff(ub) > 2) | (np.abs(np.diff(zb)) > 1.0))[0] + 1
            pieces = [(ub[a], ub[b - 1]) for a, b in zip(np.r_[0, cut], np.r_[cut, len(ub)])]
            a, b = min(pieces, key=lambda q: max(q[0] * 0.6 - sm, sm - (q[1] + 1) * 0.6, 0.0))
            s0, s1 = a * 0.6, (b + 1) * 0.6
            if s1 - s0 < LMIN:
                ok = False
                break
            inr = near & (s >= s0) & (s < s1)
            Q = X[inr]
            cm = Q.mean(0)
            d2 = np.linalg.eigh(np.cov((Q - cm).T))[1][:, 1]
            d0_ = d
            d = d2 if d2 @ d > 0 else -d2
            nrm = np.array([-d[1], d[0]])
            sm = float((c0 + (s0 + s1) / 2 * d0_ - cm) @ d)
            c0, ok = cm, True
        if not ok:
            continue
        o = (X - c0) @ nrm
        s = (X - c0) @ d
        s0, s1 = float(s[inr].min()), float(s[inr].max() + res)
        L_ = s1 - s0
        tried |= free & (s >= s0) & (s <= s1) & (np.abs(o) < 0.75)
        if L_ < LMIN:
            continue
        where = f'thin band at {np.degrees(np.arctan2(d[1], d[0])):.0f} deg, {L_:.1f} long'
        # across the band: how much of its length is thin at each distance from the line
        inl = free & (s >= s0 + 0.1 * L_) & (s <= s1 - 0.1 * L_) & (np.abs(o) < 4.5)
        prof = np.bincount(np.floor((o[inl] + 4.5) / res).astype(np.int64), minlength=int(9.0 / res) + 2) / (0.8 * L_ / res)
        k0 = int(4.5 / res)
        if prof[k0] < 0.6:
            continue
        lo_k = hi_k = k0
        while lo_k > 0 and prof[lo_k - 1] >= 0.5:
            lo_k -= 1
        while hi_k < len(prof) - 1 and prof[hi_k + 1] >= 0.5:
            hi_k += 1
        wd = (hi_k - lo_k + 1) * res
        oc = ((lo_k + hi_k + 1) / 2) * res - 4.5
        c0 = c0 + oc * nrm
        o = o - oc
        g0, g1 = int(round(0.6 / res)), int(round(1.5 / res))
        sL, sR = prof[max(lo_k - g1, 0):max(lo_k - g0, 0)], prof[hi_k + 1 + g0:hi_k + 1 + g1]
        beside = max(float(sL.mean()) if len(sL) else 0.0, float(sR.mean()) if len(sR) else 0.0)
        inr = free & (s >= s0) & (s <= s1) & (np.abs(o) <= wd / 2 + 0.01)
        if wd < 1.0 or wd > WMAX or beside > 0.3:
            log(f'{where}, {wd:.2f} wide: not one clean band (beside it {beside:.2f})')
            continue
        wide = free & (s >= s0) & (s <= s1) & (np.abs(o) < wd / 2 + 1.5)
        sbw = np.floor((s[wide] - s0) / 0.6).astype(np.int64)
        uw = np.unique(sbw)
        ow = np.array([np.mean(o[wide][sbw == u]) for u in uw])
        sag = abs(float(np.polyfit(uw * 0.6, ow, 2)[0])) * L_ ** 2 / 4 if len(uw) >= 6 else 0.0
        if sag > 0.4:
            log(f'{where}: bent ({sag:.2f} off a straight line)')
            continue
        if float(np.mean(adiff(np.arctan2(d[1], d[0]))[inr] < np.radians(15))) < 0.7:
            log(f'{where}: bent (a ring cut along a chord)')
            continue
        # open ground on both sides (a wall along the part's edge is no rib)
        sv = np.arange(s0 + 0.5, s1 - 0.4, 0.5)
        edge = False
        for sg in (1.0, -1.0):
            q = c0 + np.outer(sv, d) + sg * (wd / 2 + 1.2) * nrm
            qx, qy = np.floor(q[:, 0] / res).astype(np.int64), np.floor(q[:, 1] / res).astype(np.int64)
            inside = (qx >= 0) & (qy >= 0) & (qx < sil.shape[1]) & (qy < sil.shape[0])
            inside[inside] = sil[qy[inside], qx[inside]]
            edge |= inside.mean() < 0.85
        if edge:
            log(f'{where}: along the edge of the part, no rib')
            continue
        # its side profile: the top along the centre line, the floor beside it
        mid_ = inr & (np.abs(o) < max(wd / 4, res))
        sb = np.floor((s[mid_] - s0) / 0.6).astype(np.int64)
        ub = np.unique(sb)
        if len(ub) < 8:
            continue
        st_ = s0 + (ub + 0.5) * 0.6
        zt_ = np.array([np.median(Hc[mid_][sb == u]) for u in ub])
        sbf = np.floor((s[inr] - s0) / 0.6).astype(np.int64)
        zf_ = np.array([np.median(Oc[inr][sbf == u]) if (sbf == u).any() else np.nan for u in ub])
        zf_ = np.where(np.isfinite(zf_), zf_, np.nanmedian(zf_))
        top, in_t = _polyline(st_, zt_)
        flo, in_f = _polyline(st_, zf_, 3, 0.5)
        hgt = float(np.median(zt_ - zf_))
        if in_t < 0.85 or hgt < HMIN:
            log(f'{where}, {wd:.2f} wide: top no few straight lines ({in_t:.2f} of it on them) or low ({hgt:.2f})')
            continue
        top[0][0], top[-1][0], flo[0][0], flo[-1][0] = s0, s1, s0, s1
        for q_ in flo:                                       # (the floor's line stays under the top's: an end against a boss)
            q_[1] = min(q_[1], float(np.interp(q_[0], [v[0] for v in top], [v[1] for v in top])) - HMIN)
        # the width half way up (the foot is wider by its rounds)
        zt_c, zf_c = np.interp(s, [q[0] for q in top], [q[1] for q in top]), np.interp(s, [q[0] for q in flo], [q[1] for q in flo])
        halfway = (s >= s0) & (s <= s1) & (np.abs(o) < wd / 2 + 0.6) & (Hc > (zt_c + zf_c) / 2)
        w2 = float(halfway.sum() * res * res / L_)
        if 1.0 <= w2 < wd:
            oc2 = float(np.median(o[halfway]))
            c0, o, wd = c0 + oc2 * nrm, o - oc2, w2
        # an end that runs against something higher goes on into it
        ext = []
        for e_, sg in ((s0, -1.0), (s1, 1.0)):
            q = c0 + (e_ + sg * 1.2) * d
            qx, qy = int(q[0] / res), int(q[1] / res)
            z_end = top[0][1] if sg < 0 else top[-1][1]
            ext.append(bool(0 <= qx < sil.shape[1] and 0 <= qy < sil.shape[0] and sil[qy, qx] and H[qy, qx] > z_end + 0.5))
        free &= ~((s >= s0 - 0.3) & (s <= s1 + 0.3) & (np.abs(o) < wd / 2 + 0.9))
        ribs.append({'c': [float(v) for v in c0], 'd': [float(v) for v in d], 's0': s0, 's1': s1, 'w': float(wd), 'top': top, 'floor': flo, 'ext': ext, 'h': hgt})
        log(f"rib: {L_:.1f} long, {wd:.2f} wide, {hgt:.2f} high, top of {len(top) - 1} line(s) ({in_t:.2f} of it on them), ends run on {ext}")
    return ribs, op


def layer_recipe(m, log=lambda s: None):
    """One side of the part as layers between all of its level planes: regions of cells with material in the same
    layers, their borders fitted once as lines and arcs. Returns a recipe for sew_layers, or {'err': why}."""
    S = _S()
    res, lo, sil = m['res'], m['lo'], m['sil']
    n = int(min(4e6, max(6e5, 5 * m['A'].sum() / res ** 2)))
    P, Np = S.sample(m['T'], m['N'], m['A'], n, seed=3)
    min_area = max(4.0, 0.002 * float(sil.sum() * res * res))
    zs = layer_levels(P, Np, m['A'].sum() / n, min_area)
    if len(zs) < 2 or len(zs) > 61:
        return {'err': 'no layers'}
    bits, bits_lo, bits_hi = layer_cells(m, P, Np, zs, True)
    thick = np.diff(zs)

    def far(nb, own):                                        # how unlike two cells' layers are, in mm of height
        x = nb ^ own
        d = np.zeros(x.shape)
        for k in range(len(thick)):
            d += thick[k] * (x >> k & 1)
        return d
    if RIBS or EDGES:                                        # (this side's own copies: both rules below work on them)
        m = dict(m)
        m['top'], m['bot'] = m['top'].copy(), m['bot'].copy()
        if m.get('patch') and m['patch']['surf']:
            m['patch'] = dict(m['patch'], top=m['patch']['top'].copy(), bot=m['patch']['bot'].copy())
    ribs, sharp_mm2 = [], 0.0
    if RIBS:
        # Thin straight ribs are drawn the way a designer draws them (centre line, width, side profile) and added
        # as bodies of their own; the maps and layers go on as if they were not there.
        pt0_ = m.get('patch')
        yy_, xx_ = np.mgrid[0:sil.shape[0], 0:sil.shape[1]]
        for side_, sg_ in (('top', 1.0), ('bot', -1.0)):
            found_, floor_ = find_ribs(sg_ * m[side_], sil, res, lambda t_: log(f'{side_}: {t_}'))
            zf_ = sg_ * floor_
            for g_ in found_:
                c_, d_ = np.asarray(g_['c']), np.asarray(g_['d'])
                px_, py_ = (xx_ + 0.5) * res - c_[0], (yy_ + 0.5) * res - c_[1]
                s_, o_ = px_ * d_[0] + py_ * d_[1], -px_ * d_[1] + py_ * d_[0]
                F_ = sil & (s_ >= g_['s0'] - 0.3) & (s_ <= g_['s1'] + 0.3) & (np.abs(o_) < g_['w'] / 2 + 0.9)
                for kz_ in range(len(zs) - 1):
                    mid_ = (zs[kz_] + zs[kz_ + 1]) / 2
                    clr_ = F_ & ((mid_ > zf_ + 0.3) if sg_ > 0 else (mid_ < zf_ - 0.3))
                    for b_ in (bits, bits_lo, bits_hi):
                        b_[clr_] &= ~(1 << kz_)
                m[side_][F_] = zf_[F_]
                if pt0_ and pt0_['surf']:                    # the floor's own sloping face runs on under the rib
                    pid_ = pt0_[side_]
                    todo_ = F_.copy()
                    pid_[todo_] = -9
                    for _ in range(80):
                        if not todo_.any():
                            break
                        for dy_, dx_ in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                            nb_ = np.roll(pid_, (dy_, dx_), (0, 1))
                            t2_ = todo_ & (nb_ != -9)
                            pid_[t2_] = nb_[t2_]
                            todo_ &= ~t2_
                    pid_[pid_ == -9] = -1
                    for j_ in np.unique(pid_[F_ & (pid_ >= 0)]):
                        if pt0_['surf'][int(j_)]['kind'] != 'plane':
                            pid_[F_ & (pid_ == j_)] = -1
                ribs.append(dict(g_, c=[float(lo[0] + c_[0]), float(lo[1] + c_[1])], up=sg_, top=[[q_[0], sg_ * q_[1]] for q_ in g_['top']], floor=[[q_[0], sg_ * q_[1]] for q_ in g_['floor']]))
    if EDGES:
        # A narrow curved band along an edge (the round where a floor turns up into a wall, a fillet at a wall's foot)
        # is an edge treatment, not a face: the flat face beside it runs on to the corner, sharp. Such a band is no
        # surface patch (a long strip of a round passes for a sloping flat face), its cells take the height of the
        # flat face they grow out of, never across a step, and the layers between are filled or emptied.
        pt0_ = m.get('patch') if m.get('patch') and m['patch']['surf'] else None
        mids_ = (np.asarray(zs[:-1]) + np.asarray(zs[1:])) / 2
        nb_ = max(2, int(round(2.4 / res)))
        for side_ in ('top', 'bot'):
            if pt0_:
                for i_ in np.unique(pt0_[side_][pt0_[side_] >= 0]):
                    k_ = pt0_[side_] == i_
                    wide_ = S.dilate(S.erode(k_, nb_, S.RING), nb_, S.RING) & k_
                    if wide_.sum() < 0.15 * k_.sum():
                        pt0_[side_][k_] = -1
                        log(f"{side_} patch {int(i_)} ({pt0_['surf'][int(i_)]['kind']}, {k_.sum() * res * res:.0f} mm2): a narrow band along an edge, drawn sharp")
            Hs_ = np.where(sil, m[side_], 0.0)
            gy_, gx_ = np.gradient(Hs_, res)
            g_ = np.hypot(gx_, gy_)
            in_ = S.erode(sil, 1)
            curved_ = in_ & (g_ >= 0.12) & (g_ < 1.5)            # (the round itself; steeper cells are the wall)
            if pt0_:
                curved_ &= pt0_[side_] < 0
            band_ = curved_ & ~S.dilate(S.erode(curved_, nb_, S.RING), nb_ + 1, S.RING)
            flat_ = in_ & (g_ < 0.12)
            flat_ = S.dilate(S.erode(flat_, 3), 3) & flat_   # (a real face, not a crest)
            if not band_.any() or not flat_.any():
                continue
            sy_, sx_ = np.mgrid[0:sil.shape[0], 0:sil.shape[1]]
            sy_, sx_ = sy_.copy(), sx_.copy()
            have_ = flat_.copy()
            todo_ = band_ & ~flat_
            for _ in range(int(round(5.4 / res))):
                new_ = np.zeros_like(todo_)
                for dy_, dx_ in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                    ok_ = todo_ & ~new_ & np.roll(have_, (dy_, dx_), (0, 1)) & (np.abs(Hs_ - np.roll(Hs_, (dy_, dx_), (0, 1))) < 1.0)
                    sy_[ok_], sx_[ok_] = np.roll(sy_, (dy_, dx_), (0, 1))[ok_], np.roll(sx_, (dy_, dx_), (0, 1))[ok_]
                    new_ |= ok_
                if not new_.any():
                    break
                have_ |= new_
                todo_ &= ~new_
            got_ = band_ & ~flat_ & have_
            if not got_.any():
                continue
            ey_, ex_ = np.nonzero(got_)
            hn_ = m[side_][sy_[ey_, ex_], sx_[ey_, ex_]].astype(float)
            ho_ = m[side_][ey_, ex_].astype(float)
            for kz_ in range(len(zs) - 1):
                if side_ == 'top':
                    fill_, empty_ = (mids_[kz_] > ho_ - 1.0) & (mids_[kz_] < hn_) & (hn_ > ho_), (mids_[kz_] > hn_ + 0.2) & (hn_ < ho_)
                else:
                    fill_, empty_ = (mids_[kz_] < ho_ + 1.0) & (mids_[kz_] > hn_) & (hn_ < ho_), (mids_[kz_] < hn_ - 0.2) & (hn_ > ho_)
                for b_ in (bits, bits_lo, bits_hi):
                    b_[ey_[fill_], ex_[fill_]] |= (1 << kz_)
                    b_[ey_[empty_], ex_[empty_]] &= ~(1 << kz_)
            m[side_][ey_, ex_] = hn_
            log(f"{side_}: {got_.sum() * res * res:.0f} mm2 of narrow rounded bands beside flat faces drawn as sharp edges")
            sharp_mm2 += float(got_.sum() * res * res)
    lab = np.where(sil & (bits > 0), bits, -1)
    # cells under a sloping or curved surface (oak_levels.patches): their own regions, built as outline + surface
    pt, PB, plist, pkey, bits0 = m.get('patch'), 1 << 61, [], {}, bits.copy()
    if pt and pt['surf']:                                    # (this side's own copy: the surfaces are worked on below)
        surf_ = [dict(sd_, F=sd_['F'].copy()) if 'F' in sd_ else dict(sd_) for sd_ in pt['surf']]
        pt = {'top': pt['top'].copy(), 'bot': pt['bot'].copy(), 'surf': surf_, 'Z': [sd_['F'] if 'F' in sd_ else z_ for sd_, z_ in zip(surf_, pt['Z'])]}
        if SHOULDER:
            # A small sloping band all around a hole's mouth or a small flat face (the rounded or chamfered top edge of a
            # boss) is an edge treatment, not a surface of its own: the boss is drawn with a sharp edge.
            for side_ in ('top', 'bot'):
                for i_ in np.unique(pt[side_][pt[side_] >= 0]):
                    k_ = pt[side_] == i_
                    if surf_[int(i_)]['kind'] == 'plane':
                        continue
                    full_ = S.fill_holes(k_)
                    if full_.sum() * res * res >= 150.0 or (full_ & ~k_).sum() < 0.12 * full_.sum():
                        continue
                    hz_ = float(np.median(m[side_][k_]))
                    pt[side_][k_] = -1
                    log(f"{side_} patch {int(i_)}: a small band all around a hole or a flat face, near {hz_:.2f} ({k_.sum() * res * res:.0f} mm2): a boss's top edge, drawn sharp")
    round_any = []
    if pt and pt['surf'] and ROUNDANY:
        # A free-form surface that is the crest of a round body lying in some direction (a spout): the body is added
        # whole, as a cylinder with its collar and its bore; its cells keep only what else stands in them.
        H_, W_ = sil.shape
        pcx = np.clip(((P[:, 0] - lo[0]) / res).astype(np.int64), 0, W_ - 1)
        pcy = np.clip(((P[:, 1] - lo[1]) / res).astype(np.int64), 0, H_ - 1)
        yy_, xx_ = np.mgrid[0:H_, 0:W_]
        cxy = np.stack([lo[0] + (xx_ + 0.5) * res, lo[1] + (yy_ + 0.5) * res], -1)
        cands_ = []
        try:                                                 # a hole seen from the side is the bore of such a body, or just a hole
            holes_ = S.side_holes(m, lambda s_: None)
        except Exception:
            holes_ = []
        for h_ in holes_:
            ha_, hp_ = np.asarray(h_['a'], float), np.asarray(h_['p'], float)
            if abs(ha_[2]) > 0.6:
                continue
            d_ = P - hp_
            t_ = d_ @ ha_
            rv_ = d_ - t_[:, None] * ha_
            rd_ = np.linalg.norm(rv_, axis=1)
            sel_ = (rd_ < min(3.2 * h_['r'], h_['r'] + 10.0)) & (np.abs(t_) < h_['len'] + 5.0)
            if sel_.sum() < 400:
                continue
            Q_, M_ = P[sel_], Np[sel_]
            out_ = ((rv_[sel_] / np.maximum(rd_[sel_], 1e-9)[:, None]) * M_).sum(1)
            w_ = (out_ > 0.8) & (rd_[sel_] > h_['r'] + 1.0)
            if w_.sum() < 200:
                continue
            hh_, he_ = np.histogram(rd_[sel_][w_], bins=np.arange(h_['r'] + 1.0, rd_[sel_].max() + 0.25, 0.25))
            if not len(hh_):
                continue
            pk_ = he_[int(np.argmax(hh_))] + 0.125
            cands_.append((f"around the side hole of d {2 * h_['r']:.2f}", Q_, M_, w_ & (np.abs(rd_[sel_] - pk_) < 0.6), None))
        for side_ in ('top', 'bot'):
            for i_ in np.unique(pt[side_][pt[side_] >= 0]):
                k_ = pt[side_] == i_
                if surf_[int(i_)]['kind'] not in ('free', 'cyl') or k_.sum() * res * res < 100.0:
                    continue
                near_ = S.dilate(k_, 3, S.RING)
                sel_ = near_[pcy, pcx]
                Q_, M_ = P[sel_], Np[sel_]
                zf_ = pt['Z'][int(i_)][pcy[sel_], pcx[sel_]]
                own_ = k_[pcy[sel_], pcx[sel_]] & np.isfinite(zf_) & (np.abs(Q_[:, 2] - np.where(np.isfinite(zf_), zf_, 0)) < 0.6)
                cands_.append((f'{side_} patch {int(i_)}', Q_, M_, own_, (side_, int(i_))))
        for what, Q_, M_, own_, own_patch in cands_:
            if own_patch is not None and not (pt[own_patch[0]] == own_patch[1]).any():
                continue                                     # (its cells went to a body found before)
            g_ = _round_any(Q_, M_, own_)
            if os.environ.get('OAK_DBG'):
                log(f"round body? {what} ({int(own_.sum())} own points of {len(Q_)}): {'yes' if g_ else 'no'}")
            if g_ is None:
                continue
            if any(abs(float(np.dot(g_['a'], q_['a']))) > 0.97 and np.linalg.norm(np.cross(np.asarray(g_['p']) - np.asarray(q_['p']), q_['a'])) < 3.0 for q_ in round_any):
                continue                                     # (found already)
            a_, p_ = np.asarray(g_['a']), np.asarray(g_['p'])
            rmax_ = max([g_['r']] + [c_['r'] for c_ in g_['collars']])
            ah_ = a_[:2] / np.linalg.norm(a_[:2])        # the body's footprint in the plan
            # per cell: where the axis passes (its height there) and how far across the cell lies
            tt_ = ((cxy - p_[:2]) @ ah_) / np.linalg.norm(a_[:2])
            zc_ = p_[2] + tt_ * a_[2]
            ac_ = (cxy - p_[:2]) @ np.array([-ah_[1], ah_[0]])
            F_ = sil & (np.abs(ac_) < rmax_) & (tt_ > g_['t0']) & (tt_ < g_['t1'])
            hh_ = np.sqrt(np.maximum(rmax_ ** 2 - ac_ ** 2, 0.0))
            for sd2_ in ('top', 'bot'):                  # its own surfaces are no patches any more
                for j_ in np.unique(pt[sd2_][F_ & (pt[sd2_] >= 0)]):
                    zj_ = pt['Z'][int(j_)]
                    on_ = F_ & (pt[sd2_] == j_) & np.isfinite(zj_) & (np.abs(np.where(np.isfinite(zj_), zj_, 0) - (zc_ + (hh_ if sd2_ == 'top' else -hh_))) < 1.2)
                    if own_patch is not None and sd2_ == own_patch[0] and int(j_) == own_patch[1]:
                        on_ = pt[sd2_] == j_
                    pt[sd2_][on_] = -1
            for kz_ in range(len(zs) - 1):               # layers the body fills are its own; what reaches beyond it stays
                lo_z, hi_z = zs[kz_], zs[kz_ + 1]
                inside_ = F_ & (hi_z > zc_ - hh_) & (lo_z < zc_ + hh_)
                other_ = ((hi_z > zc_ + hh_ + 0.3) & (m['top'] > zc_ + hh_ + 0.8)) | ((lo_z < zc_ - hh_ - 0.3) & (m['bot'] < zc_ - hh_ - 0.8))
                clr_ = inside_ & ~other_ & (lab >= 0)
                lab[clr_] &= ~(1 << kz_)
            lab[(lab == 0)] = -1
            round_any.append(g_)
            log(f"{what}: a round body lying along ({a_[0]:.2f}, {a_[1]:.2f}, {a_[2]:.2f}), r {g_['r']:.2f}, {g_['t1'] - g_['t0']:.1f} mm long"
                + (f", collar r {g_['collars'][0]['r']:.2f}" if g_['collars'] else '') + (f", bore r {g_['bore']['r']:.2f}" if g_['bore'] else '') + f": added whole ({F_.sum() * res * res:.0f} mm2 of plan)")
    if pt and pt['surf']:
        nz = len(zs) - 1
        zs_a = np.asarray(zs, float)
        mid = (np.asarray(zs[:-1]) + np.asarray(zs[1:])) / 2
        # a sloping top and the sloping underside below it are one body (an arm, a rib): wherever one of the two is
        # seen, the other one's surface runs on, also where another part of the scan hides it
        mate = {}
        for tp in np.unique(pt['top'][pt['top'] >= 0]):
            under = pt['bot'][(pt['top'] == tp) & (pt['bot'] >= 0)]
            if len(under):
                ids_, cnt_ = np.unique(under, return_counts=True)
                bp = int(ids_[np.argmax(cnt_)])
                if cnt_.max() >= 0.3 * min((pt['top'] == tp).sum(), (pt['bot'] == bp).sum()) and bp not in mate.values():
                    mate[int(tp)] = bp
        # The underside of such a body where the view from below cannot see it (another part of the scan lies under
        # it, with air between): the highest scan face looking down under the sloping top, at the body's own thickness.
        hidden = np.full(sil.shape, -1)
        dn_ = Np[:, 2] < -0.35
        Qd = P[dn_]
        cxd = np.clip(((Qd[:, 0] - lo[0]) / res).astype(np.int64), 0, sil.shape[1] - 1)
        cyd = np.clip(((Qd[:, 1] - lo[1]) / res).astype(np.int64), 0, sil.shape[0] - 1)
        for tp, bp in mate.items():
            sdb = pt['surf'][bp]
            both = (pt['top'] == tp) & (pt['bot'] == bp)
            if sdb['kind'] != 'free' or not both.any():
                continue
            zt_ = pt['Z'][tp]
            thk = float(np.nanmedian((zt_ - pt['Z'][bp])[both]))
            only = sil & (pt['top'] == tp) & (pt['bot'] != bp)
            if thk < 1.0 or not only.any():
                continue
            ztq = zt_[cyd, cxd]
            sel = only[cyd, cxd] & (Qd[:, 2] < ztq - 0.5 * thk) & (Qd[:, 2] > ztq - 1.5 * thk - 0.5)
            u = np.full(sil.shape, -np.inf)
            np.maximum.at(u, (cyd[sel], cxd[sel]), Qd[sel, 2])
            ok = only & np.isfinite(u)
            ok &= np.abs(np.where(ok, zt_ - u, 0) - thk) < 0.25 * thk + 0.5
            ok &= m['bot'] < np.where(ok, u, 0) - 1.0        # (really something else below, with air between)
            ok = S.dilate(S.erode(ok, 1), 1) & ok
            if ok.sum() * res * res < 4.0:
                continue
            F = _spread(np.where(ok, u, m['bot']), S.erode(pt['bot'] == bp, 1) | ok, max(1, int(1.0 / res)))
            sdb['F'] = F
            pt['Z'][bp] = F
            ys_, xs_ = np.nonzero(S.dilate(ok, int(8.0 / res)))
            if sdb.get('box'):
                bx = sdb['box']
                sdb['box'] = [min(bx[0], float(lo[0] + (xs_.min() + 0.5) * res)), min(bx[1], float(lo[1] + (ys_.min() + 0.5) * res)),
                              max(bx[2], float(lo[0] + (xs_.max() + 0.5) * res)), max(bx[3], float(lo[1] + (ys_.max() + 0.5) * res))]
            hidden[ok] = bp
            log(f'underside of patch {tp} hidden from below over {ok.sum() * res * res:.0f} mm2: taken from the scan faces under it (thickness {thk:.2f})')
        # ... and the same the other way up: the top of such a body where something else lies over it
        hidden_t = np.full(sil.shape, -1)
        up_ = Np[:, 2] > 0.35
        Qu = P[up_]
        cxu = np.clip(((Qu[:, 0] - lo[0]) / res).astype(np.int64), 0, sil.shape[1] - 1)
        cyu = np.clip(((Qu[:, 1] - lo[1]) / res).astype(np.int64), 0, sil.shape[0] - 1)
        for tp, bp in mate.items():
            sdt = pt['surf'][tp]
            both = (pt['top'] == tp) & (pt['bot'] == bp)
            if sdt['kind'] != 'free' or not both.any():
                continue
            zb_ = pt['Z'][bp]
            thk = float(np.nanmedian((pt['Z'][tp] - zb_)[both]))
            only = sil & (pt['bot'] == bp) & (pt['top'] != tp)
            if thk < 1.0 or not only.any():
                continue
            zbq = zb_[cyu, cxu]
            sel = only[cyu, cxu] & (Qu[:, 2] > zbq + 0.5 * thk) & (Qu[:, 2] < zbq + 1.5 * thk + 0.5)
            u = np.full(sil.shape, np.inf)
            np.minimum.at(u, (cyu[sel], cxu[sel]), Qu[sel, 2])
            ok = only & np.isfinite(u)
            ok &= np.abs(np.where(ok, u - zb_, 0) - thk) < 0.25 * thk + 0.5
            ok &= m['top'] > np.where(ok, u, 0) + 1.0
            ok = S.dilate(S.erode(ok, 1), 1) & ok
            if ok.sum() * res * res < 4.0:
                continue
            F = _spread(np.where(ok, u, m['top']), S.erode(pt['top'] == tp, 1) | ok, max(1, int(1.0 / res)))
            sdt['F'] = F
            pt['Z'][tp] = F
            ys_, xs_ = np.nonzero(S.dilate(ok, int(8.0 / res)))
            if sdt.get('box'):
                bx = sdt['box']
                sdt['box'] = [min(bx[0], float(lo[0] + (xs_.min() + 0.5) * res)), min(bx[1], float(lo[1] + (ys_.min() + 0.5) * res)),
                              max(bx[2], float(lo[0] + (xs_.max() + 0.5) * res)), max(bx[3], float(lo[1] + (ys_.max() + 0.5) * res))]
            hidden_t[ok] = tp
            log(f'top of patch {bp} hidden from above over {ok.sum() * res * res:.0f} mm2: taken from the scan faces over it (thickness {thk:.2f})')
        for y, x in zip(*np.nonzero(sil & ((pt['top'] >= 0) | (pt['bot'] >= 0)))):
            tp, bp, b_ = int(pt['top'][y, x]), int(pt['bot'][y, x]), int(bits[y, x])
            # What a view sees is the outside of the part. Where the top is seen sloping and the underside too, the
            # cell holds that body alone; where only one of them is seen, the body runs into the part on the other
            # side (an arm's foot on the frame), and the cell is solid to the level seen there.
            rest = 0
            if tp >= 0 and bp != hidden[y, x] and hidden[y, x] >= 0:
                bp = int(hidden[y, x])                       # the body alone; what lies under it stays as it is
                for k_ in range(nz):
                    if mid[k_] < pt['Z'][bp][y, x] - 0.5:      # (what stands in the layer's lower half: its top may be the body's own)
                        rest |= b_ & int(bits_lo[y, x]) & (1 << k_)
            elif bp >= 0 and tp != hidden_t[y, x] and hidden_t[y, x] >= 0:
                tp = int(hidden_t[y, x])                     # the body alone; what lies over it stays as it is
                for k_ in range(nz):
                    if mid[k_] > pt['Z'][tp][y, x] + 0.5:
                        rest |= b_ & int(bits_hi[y, x]) & (1 << k_)
            see_t, see_b = tp >= 0, bp >= 0
            zt = float(pt['Z'][tp][y, x]) if see_t else None
            zb = float(pt['Z'][bp][y, x]) if see_b else None
            if (zt is not None and not np.isfinite(zt)) or (zb is not None and not np.isfinite(zb)):
                lab[y, x] = -2
                continue
            kt = kb = None
            if not see_b:
                kb = int(np.argmin(np.abs(zs_a - m['bot'][y, x])))
                if abs(zs_a[kb] - m['bot'][y, x]) > 0.8 or zs_a[kb] > zt - 0.3:
                    lab[y, x] = -2
                    continue
            if not see_t:
                kt = int(np.argmin(np.abs(zs_a - m['top'][y, x])))
                if abs(zs_a[kt] - m['top'][y, x]) > 0.8 or zs_a[kt] < zb + 0.3:
                    lab[y, x] = -2
                    continue
            key = (tp, bp, kt, kb, rest)
            if key not in pkey:
                pkey[key] = len(plist)
                plist.append({'top': pt['surf'][tp] if kt is None else None, 'bot': pt['surf'][bp] if kb is None else None, 'kt': kt, 'kb': kb, 'rests': {},
                              'tp': tp if kt is None else -1, 'bp': bp if kb is None else -1, 'key': key})
            q = plist[pkey[key]]
            q['rests'][rest] = q['rests'].get(rest, 0) + 1
            lab[y, x] = PB + pkey[key]
        for i, q in enumerate(plist):                        # what else stands in the same cells: as most of them have it
            q['rest'] = max(q['rests'], key=q['rests'].get)
            if sum(q['rests'].values()) < max(12, int(min_area / 2 / res ** 2)):
                lab[lab == PB + i] = -2
        if FOOT and 'footcells' not in os.environ.get('OAK_OFF', ''):
            # A sloping flat face that runs out of a level (a web's face rising from a frame): below the level's own
            # face there is only the level. The cells there (the scan's rounded inside corner) are the level's.
            for i, q in enumerate(plist):
                for side_, A_, kk_, e0_, e1_ in (('top', 'tp', 'kb', 0, 1), ('bot', 'bp', 'kt', 1, 0)):
                    if (q[side_] or {}).get('kind') != 'plane' or q[kk_] is None or q[A_] < 0:
                        continue
                    cells = lab == PB + i
                    all_ = np.isin(lab, [PB + j for j, q2 in enumerate(plist) if q2[A_] == q[A_] and (q2[side_] or {}).get('kind') == 'plane'])
                    thin_ = cells & ~(S.dilate(S.erode(all_, 2, S.RING), 2, S.RING))   # a tongue under 1.2 mm wide is no part of the face
                    tl_, tn_ = components(np.where(thin_, 0, -1))
                    for j_ in range(tn_):                    # (a few cells, not a part of the face that happens to be narrow)
                        tj_ = tl_ == j_
                        if tj_.sum() * res * res < 8.0:
                            log(f'tongue of a sloping flat face left out: {tj_.sum() * res * res:.1f} mm2')
                            lab[tj_] = -2
                            cells &= ~tj_
                    Zp, zo_ = pt['Z'][q[A_]], float(zs[q[kk_]])
                    for v in np.unique(lab[S.dilate(cells, 1, S.RING) & (lab >= 0) & (lab < PB)]):
                        zh = [sp_[e1_] for sp_ in _spans(int(v), zs) if abs(sp_[e0_] - zo_) < 1e-6]
                        if not zh:
                            continue
                        under = cells & np.isfinite(Zp) & (((Zp < zh[0]) & (Zp > zh[0] - 1.5)) if side_ == 'top' else ((Zp > zh[0]) & (Zp < zh[0] + 1.5)))
                        got = (lab == v)
                        for _ in range(int(3.0 / res) + 1):
                            got = got | (S.dilate(got, 1, S.RING) & under)
                        got &= under
                        air_ = S.dilate(lab < 0, 1, S.RING)      # (not a strip along an open edge: there the face ends in air)
                        gl_, gn_ = components(np.where(got, 0, -1))
                        for j_ in range(gn_):
                            cj_ = gl_ == j_
                            if (cj_ & air_).sum() > 0.25 * cj_.sum() or cj_.sum() * res * res < 8.0:   # (nor a few stray cells)
                                got &= ~cj_
                        if got.any():
                            lab[got] = v
                            cells &= ~got
                            log(f"cells of a sloping flat face under the level at {zh[0]:.2f} it runs out of: {got.sum() * res * res:.0f} mm2 to the level")
        rounds_ = []                                         # round pieces of a level that a body ends on: (centre, radius)
        if BENDS:
            # Where a free-form body (an arm) runs out of a level (a plate) the two are one smooth face in the scan, and
            # the cells' border between them is wherever the slope fades: a ragged line that noise decides. A designer
            # ends the plate at one straight line across the arm, where the arm's surface leaves the level. Seen from
            # above for the body's top, from below for its underside (a part may lie either way up).
            Xc, Yc = np.meshgrid(lo[0] + (np.arange(lab.shape[1]) + 0.5) * res, lo[1] + (np.arange(lab.shape[0]) + 0.5) * res)
            for side_, A_, O_ in (('top', 'tp', 'bp'), ('bot', 'bp', 'tp')):
              top_ = side_ == 'top'
              for pa in sorted({q[A_] for q in plist if q[A_] >= 0 and (q[side_] or {}).get('kind') == 'free'}):
                Zs = pt['Z'][pa]
                mp = m[side_]
                gy_, gx_ = np.gradient(np.nan_to_num(Zs, nan=0.0), res)
                G = np.isin(lab, [PB + i for i, q in enumerate(plist) if q[A_] == pa])
                kl_ = np.abs(mp[..., None] - zs_a[None, None, :]).argmin(axis=2)
                onlev = (np.abs(mp - zs_a[kl_]) < 0.3) & ((kl_ > 0) if top_ else (kl_ < nz))
                onlev &= (np.where(lab >= 0, lab, 0) >> (np.maximum(kl_ - 1, 0) if top_ else np.minimum(kl_, nz - 1)) & 1) > 0   # that face is the level's
                host = (lab >= 0) & (lab < PB) & (np.abs(mp - Zs) < 0.8) & onlev
                big_ = np.zeros(lab.shape, bool)             # of a real piece of the level, not a few cells of an edge's rounding
                for kk_ in np.unique(kl_[host]):
                    lv_ = (lab >= 0) & (lab < PB) & onlev & (kl_ == kk_)
                    cl_, n_ = components(np.where(lv_, 0, -1))
                    sz_ = np.bincount(cl_[cl_ >= 0], minlength=n_)
                    big_ |= lv_ & (sz_[np.maximum(cl_, 0)] * res * res >= 30.0)
                host &= big_
                I = G & S.dilate(host, 1, S.RING)
                jl, nj = components(np.where(S.dilate(I, 3, S.RING), 0, -1))
                for j in range(nj):
                    Ij = I & (jl == j)
                    if Ij.sum() * res < 3.0:
                        continue
                    hc = host & S.dilate(Ij, 1, S.RING)
                    zh = float(zs_a[np.argmin(np.abs(zs_a - np.median(mp[hc])))])
                    near = S.dilate(Ij, int(8.0 / res), S.RING)
                    Gn = G & near
                    sgn = 1.0 if float(np.median((Zs - zh)[Gn])) > 0 else -1.0
                    rnd_ = None                                  # a round piece of the level (a boss): the body ends on its circle
                    if ROUNDHOST:
                        kk_ = int(np.argmin(np.abs(zs_a - zh)))
                        hv_ = lab[hc]
                        hl_, _ = components(np.where(lab == np.bincount(hv_).argmax(), 0, -1)) if len(hv_) else (np.full(lab.shape, -1), 0)   # the piece's whole footprint, to its wall
                        ids_ = hl_[hc]
                        ids_ = ids_[ids_ >= 0]
                        if len(ids_):
                            Hc_ = hl_ == np.bincount(ids_).argmax()
                            rim_ = Hc_ & S.dilate(lab < 0, 1, S.RING)    # its edge to the air: the outer one, not a hole's
                            if rim_.any():
                                dr_ = np.hypot(Xc - Xc[Hc_].mean(), Yc - Yc[Hc_].mean())
                                rim_ &= dr_ > 0.75 * float(dr_[rim_].max())
                            if rim_.sum() >= 20:
                                cc_, rc_, rmsc_, _ = S.fit_circle(np.column_stack([Xc[rim_], Yc[rim_]]))
                                if rc_ < 40.0 and rmsc_ < 0.45 and Hc_.sum() * res * res < 1.3 * math.pi * rc_ ** 2:
                                    rnd_ = (cc_, rc_ + 0.5 * res)
                    if rnd_ is not None:
                        rounds_.append(rnd_)
                        d = np.hypot(Xc - rnd_[0][0], Yc - rnd_[0][1]) - rnd_[1]
                        band = near & G & np.isfinite(Zs) & (np.abs(d) < 0.6)
                        to_host = Gn & (d < 0)
                        log(f'body under patch {pa} meets a round piece of the level at {zh:.2f} (r {rnd_[1]:.1f}): it ends on that circle')
                    else:
                        band = near & (G | host) & np.isfinite(Zs) & (np.abs(Zs - zh - 0.2 * sgn) < 0.12)
                        if band.sum() < 6:
                            continue
                        g = np.array([gx_[band].mean(), gy_[band].mean()]) * sgn
                        if np.linalg.norm(g) < 0.02:
                            continue
                        g /= np.linalg.norm(g)                   # across the line, towards the body
                        k_ = int(np.argmax(np.abs(g)))
                        if abs(g[k_]) > math.cos(math.radians(15.0)):    # (a joint is no measured edge: square to the part when near it)
                            sg_ = 1.0 if g[k_] > 0 else -1.0
                            g = np.array([0.0, 0.0])
                            g[k_] = sg_
                        d = (Xc - float(np.median(Xc[band]))) * g[0] + (Yc - float(np.median(Yc[band]))) * g[1]
                        d -= float(np.median(d[band]))
                        to_host = Gn & (d < 0) & (np.abs(Zs - zh) < 0.8)
                    if not to_host.any():
                        continue
                    zoth = []                                    # the body's other face there
                    for i_ in np.unique(lab[Gn]):
                        q = plist[int(i_) - PB]
                        zoth.append(float(np.nanmedian(pt['Z'][q[O_]][Gn & (lab == i_)])) if q[O_] >= 0 else float(zs[q['kb' if top_ else 'kt']]))
                    zoth = float(np.median(zoth))
                    za_, zb2_ = (zoth, zh) if top_ else (zh, zoth)
                    msk = 0
                    for k2 in range(nz):
                        if za_ - 0.5 < mid[k2] < zb2_ + 0.5:
                            msk |= 1 << k2
                    hb = np.where(host, lab, -1)                 # the level's own layers, carried into the cells it gets
                    for _ in range(int(8.0 / res) + 2):
                        for dy, dx in S.RING:
                            sh = S._shift(hb, dy, dx, -1)
                            hb = np.where((hb < 0) & to_host & (sh >= 0), sh, hb)
                    new = lab.copy()
                    for y, x in zip(*np.nonzero(to_host & (hb >= 0))):
                        new[y, x] = (int(hb[y, x]) & msk) | plist[int(lab[y, x]) - PB]['key'][4]
                    if rnd_ is not None and len(hv_):            # the boss is whole inside its circle, whatever the layers under the body say
                        in_ = (new >= 0) & (new < PB) & onlev & (kl_ == kk_) & (d < 0) & near
                        new[in_] = int(np.bincount(hv_).argmax())
                    # what the line leaves of the level on the body's side, when small, is the body's too
                    G2 = G & ~(to_host & (hb >= 0))
                    kinds_ = np.unique(np.concatenate([lab[hc], new[to_host & (hb >= 0)]]))
                    whole = np.isin(new, kinds_[kinds_ < PB]) & (d > 0)
                    if rnd_ is not None:                         # beyond a round boss, what lies on its level is the body's flat end
                        whole |= (new >= 0) & (new < PB) & onlev & (kl_ == kk_) & (d > 0) & near
                    wl_, n_ = components(np.where(whole, 0, -1))
                    to_body = np.zeros(lab.shape, bool)
                    for i_ in np.unique(wl_[whole & S.dilate(G2 & near, 1, S.RING)]):
                        full = wl_ == i_
                        if full.sum() * res * res < 60.0:
                            to_body |= full
                    gl = np.where(G2, lab, -1)
                    for _ in range(int(8.0 / res) + 2):
                        for dy, dx in S.RING:
                            sh = S._shift(gl, dy, dx, -1)
                            gl = np.where((gl < 0) & to_body & (sh >= 0), sh, gl)
                    for y, x in zip(*np.nonzero(to_body & (gl >= 0))):
                        q = plist[int(gl[y, x]) - PB]
                        b_, rest = int(new[y, x]), 0
                        zo_ = float(pt['Z'][q[O_]][y, x]) if q[O_] >= 0 else float(zs[q['kb' if top_ else 'kt']])
                        zs_ = float(Zs[y, x])
                        if not np.isfinite(zs_) or abs(zs_ - zh) > 0.8:      # (the surface carried on from the body's own cells)
                            zs_ = zh
                        if not np.isfinite(zo_):
                            zo_ = zoth
                        zb_, zt_ = (zo_, zs_) if top_ else (zs_, zo_)
                        for k2 in range(nz):
                            if mid[k2] < zb_ - 0.5:
                                rest |= b_ & int(bits_lo[y, x]) & (1 << k2)
                            elif mid[k2] > zt_ + 0.5:
                                rest |= b_ & int(bits_hi[y, x]) & (1 << k2)
                        key = q['key'][:4] + (rest,)
                        if key not in pkey:
                            pkey[key] = len(plist)
                            plist.append(dict(q, rests={}, key=key, rest=rest))
                        plist[pkey[key]]['rests'][rest] = plist[pkey[key]]['rests'].get(rest, 0) + 1
                        new[y, x] = PB + pkey[key]
                    # the body's surfaces start from the level's own faces at that line, and leave them smoothly
                    t_ = np.clip(d / 4.0, 0.0, 1.0)
                    w_ = t_ ** 3 * (10 - 15 * t_ + 6 * t_ ** 2)
                    zone = near & np.isfinite(Zs)
                    Zs[zone] = (zh + w_ * (Zs - zh))[zone]
                    ks_ = [k2 for k2 in range(nz) if msk >> k2 & 1]
                    zoh = (float(zs_a[min(ks_)]) if top_ else float(zs_a[max(ks_) + 1])) if ks_ else None   # the level piece's other face
                    for po in sorted({plist[int(i_) - PB][O_] for i_ in np.unique(lab[Gn])} - {-1}) if zoh is not None else []:
                        Zo = pt['Z'][po]
                        if (pt['surf'][po] or {}).get('kind') == 'free' and band.any() and abs(float(np.nanmedian(Zo[band])) - zoh) < 1.0:
                            zone = near & np.isfinite(Zo)
                            Zo[zone] = (zoh + w_ * (Zo - zoh))[zone]
                    log(f"body under patch {pa} leaves the level at {zh:.2f} ({side_}) along one straight line: {to_host.sum() * res * res:.0f} mm2 to the level, {(to_body & (gl >= 0)).sum() * res * res:.0f} mm2 to the body")
                    lab = new
                    G = np.isin(lab, [PB + i for i, q in enumerate(plist) if q[A_] == pa])
        far_bits = far

        def far(nb, own):
            pn = nb >= PB
            d = far_bits(np.where(pn, 0, nb), bits0)
            for i in np.unique(nb[pn]):
                q = plist[int(i) - PB]
                c = np.zeros(nb.shape)
                if q['tp'] >= 0:
                    c += np.abs(np.nan_to_num(pt['Z'][q['tp']], nan=1e3) - m['top'])
                else:
                    c += np.abs(zs[q['kt']] - m['top'])
                if q['bp'] >= 0:
                    c += np.abs(np.nan_to_num(pt['Z'][q['bp']], nan=1e3) - m['bot'])
                else:
                    c += np.abs(zs[q['kb']] - m['bot'])
                d = np.where(nb == i, c + far_bits(np.full(nb.shape, q['rest']), bits0), d)
            return d
        if (lab == -2).any():
            lab = _fill(lab, lambda nb: far(nb, None))
        log(f'{len(plist)} kinds of cells under a surface, {int((lab >= PB).sum() * res * res)} mm2')
        for i, q in enumerate(plist):
            log(f"   kind {i}: top {q['tp'] if q['tp'] >= 0 else round(zs[q['kt']], 2)}, bottom {q['bp'] if q['bp'] >= 0 else round(zs[q['kb']], 2)}, other material {_spans(q['rest'], zs)}, {int((lab == PB + i).sum() * res * res)} mm2 ({sum(q['rests'].values())} cells first)")
    feet = []
    if plist and FEET:
        # Where a body under a surface runs into other material (an arm's end on the frame), nothing in the scan says
        # where the one stops and the other starts: drawn as a border, it is a ragged line with a small step. As a
        # designer draws it, the two overlap: the other material runs on a little under the body, the body runs on
        # a little into it (its surfaces kept inside), and their surfaces cut each other in one clean edge.
        nz = len(zs) - 1
        zs_a = np.asarray(zs, float)
        wd = max(2, int(round(1.5 / res)))
        bit = lambda v, k_: ((np.where((v >= 0) & (v < PB), v, 0) >> np.clip(k_, 0, nz - 1)) & 1) == 1
        grp = {}
        for i, q in enumerate(plist):
            grp.setdefault((q['tp'], q['bp'], q['kt'], q['kb']), []).append(PB + i)
        for (tp, bp, kt, kb), ids in grp.items():
            A = np.isin(lab, ids)
            if not A.any():
                continue
            Zt = pt['Z'][tp] if tp >= 0 else np.full(lab.shape, float(zs[kt]))
            Zb = pt['Z'][bp] if bp >= 0 else np.full(lab.shape, float(zs[kb]))
            near_ = S.dilate(A, 3 * wd, S.RING) & ~A & (lab >= 0) & (lab < PB)
            kz = np.clip(np.searchsorted(zs_a, np.nan_to_num((Zt + Zb) / 2)) - 1, 0, nz - 1)
            mat = near_ & bit(lab, kz)
            up, dn = kz.copy(), kz.copy()                    # the run of material around the body's middle height
            for _ in range(nz):
                up = np.where(mat & (up + 1 < nz) & bit(lab, up + 1), up + 1, up)
                dn = np.where(mat & (dn - 1 >= 0) & bit(lab, dn - 1), dn - 1, dn)
            ft, fb = zs_a[np.clip(up + 1, 0, nz)], zs_a[dn]
            tfree, bfree = tp >= 0 and pt['surf'][tp]['kind'] == 'free', bp >= 0 and pt['surf'][bp]['kind'] == 'free'
            ok = mat.copy()
            if not tfree:
                ok &= np.nan_to_num(Zt, nan=1e9) <= ft + 0.02
            if not bfree:
                ok &= np.nan_to_num(Zb, nan=-1e9) >= fb - 0.02
            N = S.dilate(A, wd, S.RING) & ok
            if N.sum() < 6:
                continue
            band = A & S.dilate(N, wd, S.RING)
            if band.sum() > 0.5 * A.sum():
                continue
            if tfree:                                        # the surfaces stay inside the material they run into
                F = pt['surf'][tp]['F']
                F[ok] = np.minimum(F[ok], ft[ok] - 0.4)
            if bfree:
                F = pt['surf'][bp]['F']
                F[ok] = np.maximum(F[ok], fb[ok] + 0.4)
            new = np.where(N, lab, -1)
            for _ in range(wd + 2):                          # the band takes the layers of the material beside it
                for dy, dx in S.RING:
                    sh = S._shift(new, dy, dx, -1)
                    new = np.where((new < 0) & band & (sh >= 0), sh, new)
            band &= new >= 0
            lab = np.where(band, new, lab)
            foot = band | N
            foot |= S.dilate(foot, 1, S.RING) & A & ~band
            foot &= S.erode(A | band | mat, 1, S.RING)
            loops = []
            for outer, inner in S.polys_of(foot, lo, res, min_area=2.0):
                simp = lambda l: [[float(a_), float(b_)] for a_, b_ in np.asarray(l)[S.simplify_closed(np.asarray(l), 0.3)]]
                loops.append([simp(outer)] + [simp(h_) for h_ in inner])
            if loops:
                z0 = float(zs[kb]) if bp < 0 else float(np.nanmin(Zb[foot])) - 1.0
                z1 = float(zs[kt]) if tp < 0 else float(np.nanmax(Zt[foot])) + 1.0
                feet.append({'top': pt['surf'][tp] if tp >= 0 else None, 'bot': pt['surf'][bp] if bp >= 0 else None, 'z0': z0, 'z1': z1, 'loops': loops})
                log(f'body under patch {tp if tp >= 0 else bp} runs into the material beside it over {foot.sum() * res * res:.0f} mm2 ({len(loops)} places)')
    rest_of = lambda v: plist[v - PB]['rest'] if v >= PB else v
    min_cells = max(12, int(min_area / 2 / res ** 2))
    if os.environ.get('OAK_DBG'):
        np.save(os.environ['OAK_DBG'] + '.pre.npy', lab)
        np.save(os.environ['OAK_DBG'] + '.bits.npy', bits0)
    if MIRROR and 'mirrorcells' not in os.environ.get('OAK_OFF', ''):
        def fin_(i_):
            q_ = plist[i_]
            ok_ = np.ones(lab.shape, bool)
            for k_ in ('tp', 'bp'):
                if q_[k_] >= 0:
                    ok_ &= np.isfinite(pt['Z'][q_[k_]])
            return ok_
        wide_ = 'mirrorall' in os.environ.get('OAK_ON', '')   # trial, off: also wider places where the scan's heights mirror (race: stray steps)
        lab = mirror_cells(lab, PB, log, m['top'] if wide_ else None, m['bot'] if wide_ else None, fin_ if wide_ else None)
    for _ in range(6):                                       # specks and thin strips take a neighbour's layers
        cc, k = components(lab)
        if k == 0:
            return {'err': 'no layers'}
        sizes = np.bincount(cc[cc >= 0], minlength=k)
        solid = np.zeros(lab.shape, bool)
        for v in np.unique(lab[lab >= 0]):
            solid |= S.erode(lab == v, 1, S.RING)
        core = np.bincount(cc[solid & (cc >= 0)], minlength=k)
        bad = (sizes < min_cells) | (core < 0.15 * sizes)
        if STRIPS:
            # A band under 1.5 mm wide that lies against other material (the run-out of a rounded edge along a wall,
            # a wall that leans a hair) is not a step of the part; a thin rib stands free, with air on both sides.
            deep = np.zeros(lab.shape, bool)
            for v in np.unique(lab[lab >= 0]):
                deep |= S.erode(lab == v, 2, S.RING)
            core2 = np.bincount(cc[deep & (cc >= 0)], minlength=k)
            lab_of = np.zeros(k, np.int64)
            lab_of[cc[cc >= 0]] = lab[cc >= 0]
            relab_ = []
            for j in np.nonzero((core2 == 0) & ~bad)[0]:
                comp = cc == j
                ring = S.dilate(comp, 1, S.RING) & ~comp
                if ring.any() and (lab[ring] < 0).mean() < 0.5:
                    v_ = int(lab[comp][0])
                    if WALLS and v_ < PB:                    # ... and a thin wall stands out over what lies on both its sides (a
                        rj_ = cc[ring]                       # tray's wall between its floor and the rim's lip): no run-out either.
                        rj_ = rj_[rj_ >= 0]                  # A wall that leans is two such bands side by side: one wall.
                        h_ = lambda q_: sum(b_ - a_ for a_, b_ in _spans(int(q_), zs))
                        fv_ = lambda q_: sum(float(thick[k_]) for k_ in range(len(thick)) if (int(q_) ^ v_) >> k_ & 1)
                        ids_, cn_ = np.unique(rj_, return_counts=True)
                        mates_ = [int(i_) for i_ in ids_ if core2[i_] == 0 and lab_of[i_] < PB and fv_(lab_of[i_]) < 3.0]
                        oth_ = [int(i_) for i_, n_ in zip(ids_, cn_) if int(i_) not in mates_ and n_ >= 0.1 * len(rj_)]
                        if oth_ and all(lab_of[i_] < PB for i_ in oth_) and h_(v_) > max(h_(lab_of[i_]) for i_ in oth_) + 3.0 \
                                and (sizes[j] + sum(sizes[i_] for i_ in mates_)) * res > 8.0:
                            m_ = max(mates_, key=lambda i_: (sizes[i_], -i_)) if mates_ else -1
                            if m_ >= 0 and (sizes[m_], -m_) > (sizes[j], -j):
                                relab_.append((comp, int(lab_of[m_])))
                            continue
                    bad[j] = True
        pin = np.zeros(lab.shape, bool)
        if STRIPS:
            # a small piece (under 40 mm2) that a body under a surface all but surrounds is the body's own: cells where
            # its surface was not seen; and a pinhole of a few cells is no opening
            isb = lab >= PB
            for j in np.nonzero((sizes * res * res < 40.0) & ~bad)[0] if isb.any() else []:
                comp = cc == j
                if lab[comp][0] >= PB:
                    continue
                ring = S.dilate(comp, 1, S.RING) & ~comp
                if ring.any() and isb[ring].mean() >= 0.6:
                    bad[j] = True
            ac, na = components(np.where((lab < 0) & S.dilate(lab >= 0, 2, S.RING), 0, -1))
            asz = np.bincount(ac[ac >= 0], minlength=na)
            for j in np.nonzero(asz < min_cells)[0]:
                comp = ac == j
                ring = S.dilate(comp, 1, S.RING) & ~comp
                if (lab[ring] >= 0).all():
                    pin |= comp
        for comp, v_ in (relab_ if STRIPS else []):
            lab[comp] = v_
        if not bad.any() and not pin.any() and not (STRIPS and relab_):
            break
        if bad.all():
            return {'err': 'no layers'}
        own = lab.copy()
        lab = _fill(np.where(((cc >= 0) & bad[np.maximum(cc, 0)]) | pin, -2, lab), lambda nb: far(nb, np.maximum(own, 0)))
    P4, N4 = P[::4], Np[::4]
    corner_xy = lambda c: np.array([lo[0] + (c[1] - 1) * res, lo[1] + (c[0] - 1) * res])
    raw = merged = 0
    for attempt in range(5):
        reg, k = components(lab)
        reg = unpinch(reg)
        vals = [int(lab[reg == r][0]) if (reg == r).any() else 0 for r in range(k)]
        lpatch = {}
        for r, v in enumerate(vals):
            if v >= PB:
                q, cells = plist[v - PB], reg == r
                near_z = lambda v_: min(zs, key=lambda z_: abs(z_ - v_))
                z0 = float(zs[q['kb']]) if not q['bot'] else float(m['bot'][cells].min())
                z1 = float(zs[q['kt']]) if not q['top'] else float(m['top'][cells].max())
                if q['bot']:                                 # the part's own underside and top are the ends: a surface that runs
                    z0 = near_z(z0) if abs(near_z(z0) - z0) < 0.6 else z0 - 1.0   # on past them is cut off there
                if q['top']:
                    z1 = near_z(z1) if abs(near_z(z1) - z1) < 0.6 else z1 + 1.0
                # a sloping flat face runs to the region's edge, a little further than its cells were seen: no flat end
                # may cut it off before that (a strip a hair wide along the edge)
                ey_, ex_ = np.nonzero(S.dilate(cells, 2, S.RING))
                pz_ = lambda sd_: sd_['a'] * (lo[0] + (ex_ + 0.5) * res) + sd_['b'] * (lo[1] + (ey_ + 0.5) * res) + sd_['c']
                if q['bot'] and q['bot'].get('kind') == 'plane':
                    zp_ = float(pz_(q['bot']).min())
                    if zp_ < z0 + 0.3:
                        z0 = near_z(zp_) if abs(near_z(zp_) - zp_) < 0.05 else zp_ - 1.0
                if q['top'] and q['top'].get('kind') == 'plane':
                    zp_ = float(pz_(q['top']).max())
                    if zp_ > z1 - 0.3:
                        z1 = near_z(zp_) if abs(near_z(zp_) - zp_) < 0.05 else zp_ + 1.0
                lpatch[r] = {'top': q['top'], 'bot': q['bot'], 'z0': float(z0), 'z1': float(z1),
                             'zm': [float(np.median(m['bot'][cells])) if q['bot'] else float(z0), float(np.median(m['top'][cells])) if q['top'] else float(z1)]}
                try:                                         # (its cells' own outline: the last resort when its drawn outline will not close)
                    simp_ = lambda l: [[float(a_), float(b_)] for a_, b_ in np.asarray(l)[S.simplify_closed(np.asarray(l), 0.3)]]
                    lpatch[r]['cells'] = [[simp_(o_)] + [simp_(h_) for h_ in hs_] for o_, hs_ in S.polys_of(cells, lo, res, min_area=2.0)]
                except Exception:
                    lpatch[r]['cells'] = []
        vals = [rest_of(v) for v in vals]
        spans = [_spans(v, zs) + ([(lpatch[r]['z0'], lpatch[r]['z1'])] if r in lpatch else []) for r, v in enumerate(vals)]
        chains = trace(reg)
        for c in chains:
            a, b = c['pair']
            c['walls'] = _one_only(spans[b], [] if a < 0 else spans[a])
            c['xy'] = np.array([corner_xy(q) for q in c['pts']])
            # the edge of a free-form body (an arm) has no exact shape to find: few long lines and arcs, close enough
            soft = any(r_ in lpatch and any((lpatch[r_].get(k_) or {}).get('kind') == 'free' for k_ in ('top', 'bot')) for r_ in (a, b))
            c['prims'] = fit_chain(c['xy'], c['closed'], res, SOFT if soft else None)
            if soft and not c['closed'] and a >= 0 and len(c['xy']) >= 4 and float(np.hypot(*(c['xy'][-1] - c['xy'][0]))) > 2.0:
                for cc_, rr_ in rounds_:                     # the body's end on a round boss: an arc of the boss's own circle
                    dr_ = np.abs(np.hypot(c['xy'][:, 0] - cc_[0], c['xy'][:, 1] - cc_[1]) - rr_)
                    if dr_.max() < 0.7:
                        c['prims'] = [{'kind': 'arc', 'c': np.asarray(cc_, float), 'r': float(rr_), 'pts': c['xy'], 'v0': c['xy'][0], 'v1': c['xy'][-1]}]
                        c['onround'] = True
                        break
        refine(chains, P4, N4)
        if FLAT:
            flatten(chains)
            if 'unkink' not in os.environ.get('OAK_OFF', ''):
                unkink(chains, log)
        if MIRROR:
            mirror_prims(chains, log)
        snap(chains, lambda s: None, True)
        sharpen(chains, P4, log)
        if ONCIRCLE:
            # A round boss that a rib or a plate runs into is still one cylinder: the piece of its outline under the
            # rib lies on the same circle as its free side (more than half a turn of it), not on a shape of its own.
            for c in chains:
                pr = c.get('prims') or []
                if c['closed'] or len(pr) != 1 or pr[0]['kind'] != 'arc' or pr[0]['r'] < 3.0 or len(c['xy']) < 8:
                    continue
                cc_, rr_ = pr[0]['c'], pr[0]['r']
                an_ = np.unwrap(np.arctan2(c['xy'][:, 1] - cc_[1], c['xy'][:, 0] - cc_[0]))
                if abs(an_[-1] - an_[0]) < math.radians(190.0):
                    continue
                for d_ in chains:
                    if d_ is c or d_['closed'] or not d_.get('prims') or not (set(d_['pair']) & set(c['pair']) - {-1}) or len(d_['xy']) < 4:
                        continue
                    if len(d_['prims']) == 1 and d_['prims'][0]['kind'] == 'arc' and abs(d_['prims'][0]['r'] - rr_) < 1e-6:
                        continue
                    dv_ = np.abs(np.hypot(d_['xy'][:, 0] - cc_[0], d_['xy'][:, 1] - cc_[1]) - rr_)
                    if float(dv_.max()) < 1.4 or (float(dv_.max()) < 1.9 and len(d_['xy']) >= 16 and (float(np.median(dv_)) < 1.1 or any(
                            p_['kind'] == 'arc' and math.hypot(*(p_['c'] - cc_)) < 0.5 and abs(p_['r'] - rr_) < 0.6 for p_ in d_['prims']))):   # (a rounded edge at the rib's foot widens the trace)
                        d_['prims'] = [{'kind': 'arc', 'c': np.array(cc_, float), 'r': float(rr_), 'pts': d_['xy'], 'v0': d_['xy'][0], 'v1': d_['xy'][-1]}]
                        d_['oncircle'] = True
                        if 'oneround' not in os.environ.get('OAK_OFF', ''):   # (both are pieces of one round: its radius and centre stay theirs)
                            d_['prims'][0]['one'] = pr[0]['one'] = True
                        log(f"outline piece between regions {d_['pair'][0]} and {d_['pair'][1]} lies on the circle of a round piece (r {rr_:.2f}): drawn on it")
        if 'runon' not in os.environ.get('OAK_OFF', ''):
            # An outer wall drawn as a long arc does not stop where another face begins beside it (an arm's edge at the
            # joint with the frame): the next piece of the outer wall, when it lies on the same circle, is that arc run on.
            for c in chains:
                pr = c.get('prims') or []
                if c['closed'] or not pr or -1 not in c['pair']:
                    continue
                for node_, p_ in ((c['pts'][0], pr[0]), (c['pts'][-1], pr[-1])) if len(pr) > 1 else ((None, pr[0]),):
                    if p_['kind'] != 'arc' or p_['r'] < 12.0 or len(p_.get('pts', [])) < 30 or p_.get('round'):
                        continue
                    la_ = float(np.hypot(*np.diff(np.asarray(p_['pts'], float), axis=0).T).sum())
                    cand_ = []                               # the straight pieces of the outer wall that start at the arc's ends
                    for d_ in chains:
                        if d_ is c or d_['closed'] or not d_.get('prims') or -1 not in d_['pair'] or len(d_['xy']) < 4:
                            continue
                        for k_, e_ in ((0, d_['pts'][0]), (-1, d_['pts'][-1])):
                            if e_ == node_ or (node_ is None and e_ in (c['pts'][0], c['pts'][-1])):
                                q_ = d_['prims'][k_]
                                if q_['kind'] == 'line' and 2.0 <= q_['len'] <= 12.0 and q_['len'] <= 0.4 * la_:
                                    cand_.append((d_, k_, q_))
                    for d_, k_, q_ in sorted(cand_, key=lambda t: -t[2]['len']):   # the longest first
                        rr_ = float(p_['r'])
                        v0_, v1_ = np.asarray(q_['v0'], float), np.asarray(q_['v1'], float)
                        t_ = np.linspace(0.0, 1.0, max(3, int(q_['len'] / 0.3)))[:, None]
                        lp_ = v0_ + t_ * (v1_ - v0_)
                        both_ = np.vstack([np.asarray(p_['pts'], float), lp_] + [l_ for _, l_ in p_.get('run_', [])])
                        c2_, r2_, rms2_, mx2_ = _S().fit_circle(both_)
                        log(f"outer wall after an arc (r {rr_:.1f}, {la_:.0f} mm long): a straight piece of {q_['len']:.1f} mm; one arc through both: r {r2_:.1f}, off by {rms2_:.2f} on average, {mx2_:.2f} at most")
                        if rms2_ < 0.6 and mx2_ < 1.5 and abs(r2_ - rr_) < 0.35 * rr_:
                            p_['c'], p_['r'], p_['one'] = np.asarray(c2_, float), float(r2_), True
                            d_['prims'][k_] = {'kind': 'arc', 'c': np.asarray(c2_, float), 'r': float(r2_), 'pts': lp_, 'v0': v0_, 'v1': v1_, 'one': True, 'ranon': True}
                            for o_, _ in p_.get('run_', []):  # (the piece taken in at its other end: the same new circle)
                                o_['c'], o_['r'] = np.asarray(c2_, float), float(r2_)
                            p_.setdefault('run_', []).append((d_['prims'][k_], lp_))
                            log('   drawn as that one arc')
        if JOINTS:
            # Where a body under a surface joins other material (an arm's end on the frame) the scan has no wall: the
            # cells' border there is where the slope fades out, a ragged line. One straight joint, end to end.
            # A sloping flat face meets a level in a straight line, and that line is known exactly: the two planes' cut.
            for c in chains:
                a, b = c['pair']
                if not FOOT or c['closed'] or a < 0 or (a in lpatch) == (b in lpatch) or len(c['xy']) < 3:
                    continue
                pr_, ot_ = (a, b) if a in lpatch else (b, a)
                xy_ = c['xy']
                best_ = None
                for sd_, end_ in ((lpatch[pr_].get('top'), 1), (lpatch[pr_].get('bot'), 0)):
                    if not sd_ or sd_.get('kind') != 'plane' or math.hypot(sd_['a'], sd_['b']) < 0.05:
                        continue
                    g_ = math.hypot(sd_['a'], sd_['b'])
                    for z_ in sorted({sp_[end_] for sp_ in spans[ot_]}):      # the level face the sloping face runs out of
                        d_ = (sd_['a'] * xy_[:, 0] + sd_['b'] * xy_[:, 1] + sd_['c'] - z_) / g_
                        on_ = np.abs(d_) <= 1.0
                        i0 = j0 = -1                         # the longest run of the border along that line
                        i_ = 0
                        while i_ < len(on_):
                            if on_[i_]:
                                j_ = i_
                                while j_ + 1 < len(on_) and on_[j_ + 1]:
                                    j_ += 1
                                if j0 < 0 or j_ - i_ > j0 - i0:
                                    i0, j0 = i_, j_
                                i_ = j_ + 1
                            else:
                                i_ += 1
                        if j0 > i0 and float(np.hypot(*(xy_[j0] - xy_[i0]))) >= 3.0 and (best_ is None or j0 - i0 > best_[1] - best_[0]):
                            best_ = (i0, j0, d_, np.array([sd_['a'] / g_, sd_['b'] / g_]))
                if best_ is not None:
                    i0, j0, d_, n_ = best_
                    mid_ = xy_[[i0, j0]] - d_[[i0, j0], None] * n_[None, :]
                    ln_ = float(np.hypot(*(mid_[1] - mid_[0])))
                    pr = []                                  # what comes before the run, the cut line itself, what comes after
                    if i0 >= 2 and float(np.hypot(*(xy_[0] - mid_[0]))) >= 3.0:
                        pr += fit_chain(np.vstack([xy_[:i0], mid_[:1]]), False, res) or []
                    m0_, m1_ = mid_[0].copy(), mid_[1].copy()
                    pr.append({'kind': 'line', 'p': mid_.mean(axis=0), 'd': (mid_[1] - mid_[0]) / ln_, 'len': ln_, 'v0': m0_, 'v1': m1_})
                    if len(xy_) - 1 - j0 >= 2 and float(np.hypot(*(xy_[-1] - mid_[1]))) >= 3.0:
                        pr += fit_chain(np.vstack([mid_[1:], xy_[j0 + 1:]]), False, res) or []
                    c['prims'] = pr
                    c['foot'] = True
                    c['_foot'] = (mid_[0], n_, pr[0]['kind'] == 'line' and pr[0]['v0'] is m0_, pr[-1]['kind'] == 'line' and pr[-1]['v1'] is m1_)
            free_ = lambda r: any((lpatch[r].get(k_) or {}).get('kind') == 'free' for k_ in ('top', 'bot'))
            cand = []
            for c in chains:
                a, b = c['pair']
                if c.get('joint') or c['closed'] or a < 0 or (a in lpatch) == (b in lpatch) or not vals[b if a in lpatch else a] or len(c['xy']) < 2 or not free_(a if a in lpatch else b):
                    continue
                r_, o_ = (a, b) if a in lpatch else (b, a)
                # a joint only where the other material stands at the body's own height (under or over it is a real wall)
                mx, my = c['xy'][:, 0], c['xy'][:, 1]
                q_ = lpatch[r_]
                zt_ = float(np.nanmedian(_surf_z(q_['top'], mx, my))) if q_.get('top') else q_['z1']
                zb_ = float(np.nanmedian(_surf_z(q_['bot'], mx, my))) if q_.get('bot') else q_['z0']
                if not np.isfinite(zt_ + zb_) or sum(max(0.0, min(z1_, zt_) - max(z0_, zb_)) for z0_, z1_ in _spans(vals[o_], zs)) < 0.5 * (zt_ - zb_):
                    continue
                pa_ = c.get('prims') or []                   # (on a round boss the joint is the boss's own arc)
                if c.get('onround'):
                    continue
                if ROUNDHOST and len(pa_) == 1 and pa_[0]['kind'] == 'arc' and pa_[0]['r'] < 40.0:
                    ch_ = float(np.hypot(*(c['xy'][-1] - c['xy'][0])))
                    if pa_[0]['r'] - math.sqrt(max(0.0, pa_[0]['r'] ** 2 - (ch_ / 2) ** 2)) > 0.5:
                        continue
                c['_k'] = (id(q_.get('top')), id(q_.get('bot')))
                c['_d'] = (c['xy'][-1] - c['xy'][0]) / max(1e-9, float(np.hypot(*(c['xy'][-1] - c['xy'][0]))))
                cand.append(c)
            node = lambda q: (round(float(q[0]), 3), round(float(q[1]), 3))
            used = set()
            log(f'joint candidates {len(cand)}')
            for c in cand:                                   # a joint that passes several regions of the other material is still one joint
                if id(c) in used:
                    continue
                path = [c]
                used.add(id(c))
                grew = True
                while grew:
                    grew = False
                    cnt = {}
                    for d_ in path:
                        for q in (d_['xy'][0], d_['xy'][-1]):
                            cnt[node(q)] = cnt.get(node(q), 0) + 1
                    for n_ in [k_ for k_, v_ in cnt.items() if v_ == 1]:
                        nx = [d_ for d_ in cand if id(d_) not in used and d_['_k'] == c['_k'] and n_ in (node(d_['xy'][0]), node(d_['xy'][-1]))]
                        if len(nx) == 1 and abs(float(nx[0]['_d'] @ c['_d'])) > 0.85:
                            path.append(nx[0])
                            used.add(id(nx[0]))
                            grew = True
                            break
                cnt = {}
                for d_ in path:
                    for q in (d_['xy'][0], d_['xy'][-1]):
                        cnt.setdefault(node(q), []).append(q)
                tips = [v_[0] for v_ in cnt.values() if len(v_) == 1]
                if len(tips) != 2:
                    log(f'joint path of {len(path)} chains has {len(tips)} tips')
                    continue
                p0, p1 = np.asarray(tips[0], float), np.asarray(tips[1], float)
                L = float(np.hypot(*(p1 - p0)))
                allxy = np.vstack([d_['xy'] for d_ in path])
                if L < 1.0 or len(allxy) < 3:
                    continue
                off = np.abs((allxy[:, 0] - p0[0]) * (p1[1] - p0[1]) - (allxy[:, 1] - p0[1]) * (p1[0] - p0[0])) / L
                log(f'joint path of {len(path)} chains, {L:.1f} mm, off {off.max():.2f}')
                if off.max() <= max(2.5, 0.2 * L):
                    t_ = (p1 - p0) / L
                    k_ = int(np.argmax(np.abs(t_)))              # no measured edge: square to the part when it is nearly so
                    if abs(t_[k_]) > math.cos(math.radians(8.0)):
                        sg_ = 1.0 if t_[k_] > 0 else -1.0
                        t_ = np.array([0.0, 0.0])
                        t_[k_] = sg_
                        p0 = p0.copy()
                        p0[1 - k_] = float(np.median(allxy[:, 1 - k_]))
                    for d_ in path:
                        e0 = p0 + t_ * float((d_['xy'][0] - p0) @ t_)
                        e1 = p0 + t_ * float((d_['xy'][-1] - p0) @ t_)
                        if float(np.hypot(*(e1 - e0))) > 0.3:
                            d_['prims'] = fit_chain(np.array([e0, e1]), False, res)
                            d_['joint'] = True
            for c in cand:
                c.pop('_k', None)
                c.pop('_d', None)
        tangent(chains)
        edge_on_lines(chains, m, log)
        pos = _nodes_on_rounds(chains, solve_nodes(chains, corner_xy, True))
        for c in chains:                                     # a corner at the end of such a cut line lies on the line
            if c.get('_foot'):
                p_, n_, at0, at1 = c.pop('_foot')
                for q_, at_ in ((c['pts'][0], at0), (c['pts'][-1], at1)):
                    if at_ and q_ in pos and abs(float((np.asarray(pos[q_], float) - p_) @ n_)) < 1.5:
                        pos[q_] = np.asarray(pos[q_], float) - float((np.asarray(pos[q_], float) - p_) @ n_) * n_
        raw = 0
        for c in chains:
            c['pieces'] = resolve(c, pos) if c['prims'] else []
            if not c['pieces']:
                c['pieces'], c['raw'] = raw_pieces(c, pos), True
                raw += 1
        if JOINTS:
            log(f"{sum(1 for c in chains if c.get('joint'))} joints of a body under a surface drawn straight")
        rec = {'levels': [float(z) for z in zs], 'layers': vals, 'chains': chains,
               'areas': [float((reg == r).sum() * res * res) for r in range(k)]}
        if lpatch:
            rec['lpatch'] = lpatch
            rec['feet'] = feet
        if round_any:
            rec['round_any'] = round_any
        if ribs:
            rec['ribs'] = ribs
        if sharp_mm2:
            rec['sharp_mm2'] = round(sharp_mm2, 1)
        if os.environ.get('OAK_DBG'):
            np.save(os.environ['OAK_DBG'], reg)
        body, why, bad, reset, noded_ = None, '', [], set(), set()
        for _ in range(90 if ONEFACE else 40):               # what does not close is drawn nearer to the cells, step by step
            body, why, bad = sew_layers(rec, log)
            if body is not None:
                break
            if why == 'not closed':                          # open edges: the chains passing there
                at = np.array(bad).reshape(-1, 2)
                bad = []
                ring = [c for c in chains if len(at) and np.min(np.linalg.norm(c['xy'][:, None, :] - at[None], axis=2)) < 1.0]
            else:                                            # a level face that cannot be drawn: the chains around it
                ring = [c for c in chains if any(r in c['pair'] for r in bad)]
                if ONEFACE and len(bad) > 1 and sum(1 for c in ring if not c.get('raw')) > 16:
                    for r1_ in bad:                          # several faces at once: one at a time, so that the one outline at
                        one_ = [c for c in chains if r1_ in c['pair']]   # fault is found and the others keep their lines and arcs
                        if any(not c.get('raw') for c in one_) and sum(1 for c in one_ if not c.get('raw')) <= 16:
                            ring = one_
                            break
            if os.environ.get('OAK_DBG') and not os.path.exists(os.environ['OAK_DBG'] + '.fail.pkl'):
                import pickle
                pickle.dump({'why': why, 'bad': bad, 'chains': [{'pair': c['pair'], 'pieces': c.get('pieces'), 'xy': c['xy'], 'prims': c.get('prims'), 'walls': c.get('walls')} for c in chains]}, open(os.environ['OAK_DBG'] + '.fail.pkl', 'wb'))
            if NODEBACK and why != 'not closed':             # a corner solved far from where the cells have it (lines that meet
                back_ = set()                                # at a flat angle) can turn a small face inside out: back to its place
                for c in ring:
                    if c['closed'] or c.get('raw') or c.get('exact'):
                        continue
                    for q in (c['pts'][0], c['pts'][-1]):
                        if q not in noded_ and np.linalg.norm(np.asarray(pos[q], float) - corner_xy(q)) > 0.3:
                            back_.add(q)
                if back_:
                    noded_ |= back_
                    for q in back_:
                        pos[q] = corner_xy(q)
                    for c in chains:
                        if not c['closed'] and not c.get('exact') and (c['pts'][0] in back_ or c['pts'][-1] in back_):
                            c['pieces'] = raw_pieces(c, pos) if c.get('raw') else (resolve(c, pos) or raw_pieces(c, pos))
                    log(f'{len(back_)} corners around regions {sorted(bad)[:8]} put back where the cells have them')
                    continue
            todo = [c for c in ring if not c.get('raw')]
            if todo and lpatch:                              # the borders of a surface patch have no wall to follow: those first
                sub = [c for c in todo if any(r in lpatch for r in c['pair'])]
                todo = sub or todo
            if todo and len(todo) <= 16 and why != 'not closed':   # often one outline is at fault: find it, keep the others' lines and arcs
                hit = None
                for c in todo:
                    keep_ = c['pieces']
                    for tol_ in (0.8, 0.2):                  # a few long straight lines first, close enough
                        c['pieces'] = raw_pieces(c, pos, tol_)
                        b2, why2, bad2 = sew_layers(rec, lambda s_: None)
                        if b2 is not None or (why2 == 'level faces' and len(set(bad2) & set(bad)) < len(set(bad))) or (why2 == 'not closed' and tol_ < 0.5):
                            c['raw'], hit = True, c
                            raw += 1
                            break
                    if hit is not None:
                        break
                    c['pieces'] = keep_
                if hit is not None:
                    continue
            if todo:                                         # first as simplified cell lines between the solved corners
                for c in todo:
                    c['pieces'], c['raw'] = raw_pieces(c, pos), True
                raw += len(todo)
                continue
            todo = [c for c in ring if not c.get('exact')]   # then along the cells, their ends on the grid (outlines of
            if not todo:                                     # neighbouring chains can cross when simplified)
                break
            for c in todo:
                c['exact'] = 0.25
                if not c['closed']:
                    reset |= {c['pts'][0], c['pts'][-1]}
                c['pieces'] = exact_pieces(c, corner_xy, 0.25)
            for q in reset:
                pos[q] = corner_xy(q)
            if crossing(ring):
                for c in todo:
                    c['exact'] = 1e-9
            for c in chains:
                if c.get('exact'):
                    c['pieces'] = exact_pieces(c, corner_xy, c['exact'])
                elif not c['closed'] and (c['pts'][0] in reset or c['pts'][-1] in reset):
                    c['pieces'] = raw_pieces(c, pos) if c.get('raw') else (resolve(c, pos) or raw_pieces(c, pos))
        if body is not None:
            rec.update(raw_chains=raw, regions_merged=merged, body=body)
            return rec
        if not bad or attempt == 4:
            return {'err': 'the layers could not be closed into a solid: ' + why}
        merged += len(bad)                                   # a region that still has no face joins the neighbour most like it
        own = lab.copy()
        lab = _fill(np.where(np.isin(reg, bad), -2, lab), lambda nb: far(nb, np.maximum(own, 0)))
    return {'err': 'the layers could not be closed into a solid'}


def _tri_dist(p, a, b, c):
    """The distance from the point p to each of the triangles (a, b, c)."""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1)
    bp = p - b
    d3, d4 = (ab * bp).sum(1), (ac * bp).sum(1)
    cp = p - c
    d5, d6 = (ab * cp).sum(1), (ac * cp).sum(1)
    va, vb, vc = d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2
    den = np.maximum(va + vb + vc, 1e-30)
    q = a + ab * (vb / den)[:, None] + ac * (vc / den)[:, None]          # inside the face
    div = lambda x, y: np.clip(x / np.where(np.abs(y) > 1e-30, y, 1e-30), 0.0, 1.0)[:, None]
    e = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    q = np.where(e[:, None], a + ab * div(d1, d1 - d3), q)
    e = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    q = np.where(e[:, None], a + ac * div(d2, d2 - d6), q)
    e = (va <= 0) & (d4 - d3 >= 0) & (d5 - d6 >= 0)
    q = np.where(e[:, None], b + (c - b) * div(d4 - d3, (d4 - d3) + (d5 - d6)), q)
    q = np.where(((d1 <= 0) & (d2 <= 0))[:, None], a, q)
    q = np.where(((d3 >= 0) & (d4 <= d3))[:, None], b, q)
    q = np.where(((d6 >= 0) & (d5 <= d6))[:, None], c, q)
    return np.linalg.norm(p - q, axis=1)


def near_share(body, pts, n=1500, tol=0.3):
    """The share of these scan points (in the body's own frame) within 0.3 mm of the body's faces."""
    v, t = body.tessellate(0.02, 0.2)
    V = np.array([[q.x, q.y, q.z] for q in v])
    A, B, C = (V[np.array(t)[:, k]] for k in range(3))
    lo, hi = np.minimum(np.minimum(A, B), C) - tol, np.maximum(np.maximum(A, B), C) + tol
    pick = pts[np.random.default_rng(7).choice(len(pts), size=min(n, len(pts)), replace=False)]
    hit = 0
    for p in pick:
        k = np.flatnonzero(np.all((lo <= p) & (p <= hi), axis=1))
        hit += bool(len(k)) and float(_tri_dist(p[None], A[k], B[k], C[k]).min()) < tol
    return hit / len(pick)


def agree(sides, log=lambda s: None, tol=0.25, stay=None):
    """One real face is a level on one side and a wall on another: the wall's line is moved onto the level's plane
    (the level is the mean of a whole face, the line a fit to its rim), so the two meet without a step.
    stay: {a side's axis: regions whose corners are not moved} (a small face that no longer closes when they are)."""
    moved = 0
    for B in sides:
        RB = np.asarray(B['R'], float)
        shift = {}
        key = lambda q: (round(float(q[0]), 5), round(float(q[1]), 5))
        for A in sides:
            if A is B:
                continue
            a = np.asarray(A['R'], float)[2] @ RB.T          # A's level direction, in B's axes
            if abs(a[2]) > 0.02:
                continue
            a2 = a[:2] / np.linalg.norm(a[:2])
            zs = np.array(list(A['levels']) if 'layers' in A else list(A['top']) + list(A['bot']))
            for c in B['chains']:
                for pc in c['pieces']:
                    if pc[0] != 'line':
                        continue
                    p1, p2 = np.asarray(pc[1], float), np.asarray(pc[2], float)
                    d = p2 - p1
                    ln = np.linalg.norm(d)
                    if ln < 1.0 or abs(d @ a2) > 0.03 * ln:   # not a wall across A's direction
                        continue
                    v = float((p1 + p2) / 2 @ a2)
                    z = zs[np.argmin(np.abs(zs - v))]
                    if abs(z - v) > tol:
                        continue
                    for q in (p1, p2):                       # a corner is moved once along each direction (2.99: told by the
                        sh, dirs = shift.setdefault(key(q), (np.zeros(2), []))   # directions; a sum with rounding dust in it hid the second)
                        if not any(abs(float(a2 @ d_)) > 0.9 for d_ in dirs):
                            dirs.append(a2)
                            shift[key(q)] = (sh + a2 * (z - float(q @ a2)), dirs)
                    moved += 1
        for c in B['chains'] if (stay or {}).get(B.get('axis')) else []:
            if any(q in c['pair'] for q in stay[B.get('axis')]):
                for pc in c['pieces']:
                    for q in ([] if pc[0] == 'circle' else pc[1:]):
                        shift.pop(key(q), None)
        if not shift:
            continue
        # 2.99.1: an arc moves as a whole with the walls it ends on (a round in the corner of two moved walls is the
        # same round in the new corner); with only its ends moved it changed its radius (r 2.0 became 2.3)
        for c in B['chains']:
            for pc in c['pieces']:
                if pc[0] != 'arc':
                    continue
                tot, dirs = np.zeros(2), []
                for q in (pc[1], pc[3]):
                    sh, ds = shift.get(key(q), (np.zeros(2), []))
                    for d_ in ds:
                        if not any(abs(float(d_ @ e_)) > 0.9 for e_ in dirs):
                            dirs.append(d_)
                            tot = tot + d_ * float(sh @ d_)
                if dirs:
                    for q in pc[1:]:
                        shift[key(q)] = (tot, list(dirs))
        for c in B['chains']:
            new = []
            for pc in c['pieces']:
                if pc[0] == 'circle':
                    new.append(pc)
                    continue
                new.append((pc[0], *[np.asarray(q, float) + shift.get(key(q), (0.0,))[0] for q in pc[1:]]))
            c['pieces'] = new
    if moved:
        log(f'{moved} walls moved onto the level they share with another side')
    return moved


def _agree_one(B, sides, stay):
    """agree() for one side alone (the others' outlines stay as they are), the corners of the regions `stay` unmoved."""
    keep = [(o, [list(c['pieces']) for c in o['chains']]) for o in sides if o is not B]
    try:
        agree(sides, stay={B.get('axis'): set(stay)})
    finally:
        for o, ks in keep:
            for c, k_ in zip(o['chains'], ks):
                c['pieces'] = k_


def _round_levels(rec):
    """A side's level heights as its design script will write them (the lowest with 4 decimals, the others a
    thousandth of a mm above it), so that the build and the script work with the same numbers: a wall that lies on
    another side's level lies on it in both (2.99)."""
    for key in (('levels',) if 'layers' in rec else ('top', 'bot')):
        if key not in rec:
            return
    base = float(min(rec['levels'] if 'layers' in rec else rec['bot']))
    b4 = round(base, 4)
    for key in (('levels',) if 'layers' in rec else ('top', 'bot')):
        rec[key] = [b4 if abs(float(z) - base) < 1e-9 else b4 + round(float(z) - base, 3) for z in rec[key]]


FIXED = 'fixedaxes' not in os.environ.get('OAK_OFF', '')


HOLLOW_AREA = 1000.0                                         # a free-form hollow is at least this wide (mm2)
HOLLOW_DEEP = 3.0                                            # and this deep (mm)
HOLLOW_MESH = 1.5                                            # the mesh of its smooth face (mm)


def _file_axes(R, t0=0.0):
    """The axes the part's file is written in (2.124): the build's own axes, levelled and squared, when they lie within
    2 degrees of the caller's (then the part's flat faces are exactly level and its walls exactly along x and y in the
    file, and not a fraction of a degree off). t0: the direction the outlines' straight walls were squared to, seen
    in the build's axes (a hair off the grid's own); the file is turned by it too. Returns (the matrix for export, the
    small turn D that this leaves out: a point p of the caller's frame lies at D p in the file)."""
    R = np.asarray(R, float)
    if 'fileaxes' in os.environ.get('OAK_OFF', ''):
        return R, np.eye(3)
    t0 = float(t0) if abs(float(t0)) < math.radians(1.0) else 0.0
    Rz = np.array([[math.cos(t0), -math.sin(t0), 0.0], [math.sin(t0), math.cos(t0), 0.0], [0.0, 0.0, 1.0]])
    R2 = Rz.T @ R                                            # (the build's axes turned until the walls run along them)
    P = np.zeros((3, 3))
    for i in range(3):
        j = int(np.argmax(np.abs(R2[i])))
        P[i, j] = 1.0 if R2[i, j] > 0 else -1.0
    if abs(abs(np.linalg.det(P)) - 1.0) > 1e-9 or float(np.min(np.sum(P * R2, axis=1))) < math.cos(math.radians(2.0)):
        return R, np.eye(3)
    return Rz @ P, P.T @ R2


def _file_frame(frame, turn, shift=None):
    """The frame in which the scan lies where the written part does (the caller's frame, the small turn left out, and
    the move that makes it a turn about the part's middle: a point p lies at axes (p - centre))."""
    if turn is None or np.allclose(np.asarray(turn, float), np.eye(3), atol=1e-12):
        return frame
    D = np.asarray(turn, float)
    A = D @ np.asarray(frame['axes'], float) if frame else D
    c = np.asarray(frame['centre'], float) if frame else np.zeros(3)
    if shift is not None:
        c = c - A.T @ np.asarray(shift, float)
    return dict(frame or {}, axes=A.tolist(), centre=c.tolist())


def _capped(scan, path, log=lambda s: None):
    """A scan that is an open skin whose rim lies in one plane (a block scanned as it stood on the table), closed by
    that plane and written to path. None when the scan is closed, or its rim is no flat loop."""
    import cadquery as cq
    S = _S()
    T = S.read_mesh(scan)
    P = T.reshape(-1, 3)
    size = float(np.linalg.norm(P.max(0) - P.min(0)))
    u, inv = np.unique(np.round(P / max(1e-6, 1e-6 * size)).astype(np.int64), axis=0, return_inverse=True)
    F = inv.reshape(-1, 3)
    V = np.zeros((len(u), 3))
    V[inv] = P
    E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    Es = np.sort(E, 1)
    code = Es[:, 0] * len(V) + Es[:, 1]
    _, ci, cc = np.unique(code, return_index=True, return_counts=True)
    bd = E[ci[cc == 1]]
    if len(bd) < 3:
        return None
    nxt = {}
    for a, b in bd:
        nxt.setdefault(int(a), []).append(int(b))
    loops, used = [], set()
    for a0 in list(nxt):
        if a0 in used:
            continue
        lp, a = [a0], a0
        used.add(a0)
        while True:
            bs = [b for b in nxt.get(a, []) if b not in used or b == a0]
            if not bs:
                break
            if bs[0] == a0:
                lp.append(a0)
                break
            lp.append(bs[0])
            used.add(bs[0])
            a = bs[0]
        loops.append(lp)
    lp = max(loops, key=len)
    if lp[0] != lp[-1] or len(lp) < 0.8 * len(bd):           # (small holes in a closed scan are no open side)
        return None
    Q = V[lp[:-1]]
    c = Q.mean(0)
    w, v = np.linalg.eigh(np.cov((Q - c).T))
    per = float(np.linalg.norm(np.diff(V[lp], axis=0), axis=1).sum())
    if math.sqrt(max(w[0], 0.0)) > 0.3 or per < 0.5 * size:
        return None
    e1, e2 = v[:, 2], v[:, 1]
    xy = np.c_[(Q - c) @ e1, (Q - c) @ e2]
    keep = S.simplify_closed(xy, 0.02)
    xy = xy[keep]
    try:
        face = cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(float(x), float(y), 0.0) for x, y in xy] + [cq.Vector(float(xy[0][0]), float(xy[0][1]), 0.0)]))
        vs, ts = face.tessellate(0.05)
    except Exception:
        return None
    W = np.array([[q.x, q.y, q.z] for q in vs])
    cap = (c + np.outer(W[:, 0], e1) + np.outer(W[:, 1], e2))[np.array(ts)]
    # the cap faces away from the scan's own surface
    nc = np.cross(cap[:, 1] - cap[:, 0], cap[:, 2] - cap[:, 0]).sum(0)
    if float(nc @ (c - P.mean(0))) < 0:
        cap = cap[:, ::-1]
    write_stl(path, np.concatenate([T, cap]))
    log(f'the scan is an open skin: its rim ({per:.0f} mm round, flat within {math.sqrt(max(w[0], 0.0)):.2f} mm) is closed by a flat face')
    return path


def _find_hollows(world, scan, frame, log=lambda s: None):
    """Free-form hollows in the part's big flat faces: where the scan lies well under a flat face, over a wide area
    wholly inside the face, and the floor there is no set of flat levels. Each with what cut_hollows needs, and the
    cells and the map it was seen in (to fill it in the scan)."""
    S = _S()
    found = []
    T0 = S.to_frame(S.read_mesh(scan), frame)
    N0, A0 = S.normals_areas(T0)
    C0 = T0.mean(1)
    for F in sorted(world.Faces(), key=lambda f: -f.Area())[:8]:
        if F.geomType() != 'PLANE' or F.Area() < 2.0 * HOLLOW_AREA:
            continue
        nv, c0 = F.normalAt(), F.Center()
        n, p0 = np.array([nv.x, nv.y, nv.z]), np.array([c0.x, c0.y, c0.z])
        u = np.cross(n, [0, 0, 1.0]) if abs(n[2]) < 0.9 else np.cross(n, [1.0, 0, 0])
        u /= np.linalg.norm(u)
        R = np.array([u, np.cross(n, u), n])
        vs, ts = F.tessellate(0.1)
        FV = np.array([[q.x, q.y, q.z] for q in vs]) @ R.T
        Cr = C0 @ R.T                                        # (a quick look first: scan faces that face the same way, well under the flat face)
        k = (N0 @ n > 0.2) & (float(p0 @ n) - Cr[:, 2] > HOLLOW_DEEP) & (Cr[:, 0] > FV[:, 0].min()) & (Cr[:, 0] < FV[:, 0].max()) & (Cr[:, 1] > FV[:, 1].min()) & (Cr[:, 1] < FV[:, 1].max())
        if float(A0[k].sum()) < 0.5 * HOLLOW_AREA:
            continue
        m = S.maps(scan, frame, axis=2, axes=R.tolist(), fixed=True)
        res, lo, top, sil = m['res'], m['lo'], m['top'], m['sil']
        H, W = sil.shape
        GU, GV = np.meshgrid(lo[0] + (np.arange(W) + 0.5) * res, lo[1] + (np.arange(H) + 0.5) * res)
        mask = np.zeros((H, W), bool)
        for t in ts:
            a, b, c = [FV[i, :2] for i in t]
            den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(den) < 1e-12:
                continue
            i0, i1 = max(0, int((min(a[0], b[0], c[0]) - lo[0]) / res) - 1), min(W, int((max(a[0], b[0], c[0]) - lo[0]) / res) + 2)
            j0, j1 = max(0, int((min(a[1], b[1], c[1]) - lo[1]) / res) - 1), min(H, int((max(a[1], b[1], c[1]) - lo[1]) / res) + 2)
            gu, gv = GU[j0:j1, i0:i1], GV[j0:j1, i0:i1]
            l1 = ((b[1] - c[1]) * (gu - c[0]) + (c[0] - b[0]) * (gv - c[1])) / den
            l2 = ((c[1] - a[1]) * (gu - c[0]) + (a[0] - c[0]) * (gv - c[1])) / den
            mask[j0:j1, i0:i1] |= (l1 >= -1e-9) & (l2 >= -1e-9) & (1 - l1 - l2 >= -1e-9)
        zf = float(p0 @ n)
        D = np.where(mask & sil, zf - top, 0.0)
        lab, nc = components(np.where(mask & sil & (D > 0.5), 0, -1))
        edge = max(2, int(round(2.0 / res)))
        for i in range(nc):
            hol = lab == i
            area = float(hol.sum() * res * res)
            if area < HOLLOW_AREA:
                continue
            d = D[hol]
            if float(np.percentile(d, 95)) < HOLLOW_DEEP:
                continue
            ring = S.dilate(hol, edge) & ~hol
            if (ring & ~mask).sum() > 0.1 * ring.sum():      # open to the face's edge: a notch or a step, the builds' own work
                st = _flat_step(hol, D, mask, res, lo, R, zf)
                if st:
                    st['area'] = round(area, 1)
                    found.append(st)
                    log(f"flat face of {F.Area():.0f} mm2: a square step of {area:.0f} mm2, {st['deep']:.2f} mm deep, open at the face's edge and not in the part")
                else:
                    log(f'flat face of {F.Area():.0f} mm2: the scan lies under it over {area:.0f} mm2 at its edge (a notch or a step: not a hollow)')
                continue
            hist = np.bincount(np.round(d / 0.2).astype(int))
            best = np.sort(np.convolve(hist, [1, 1, 1], 'same'))[::-1]
            flat = float(best[:3].sum()) / max(1, len(d))
            if flat > 0.5:                                   # a pocket with flat floors: levels, not a free form
                log(f'flat face of {F.Area():.0f} mm2: a pocket of {area:.0f} mm2 with flat floors under it (not a free form)')
                continue
            Z = np.where(hol, -D, 0.0)
            dist, cur, st = np.zeros((H, W)), hol.copy(), max(1, int(round(1.0 / res)))
            for q in range(1, 9):                            # outside the hollow the surface rises above the flat face
                nx = S.dilate(cur, st)
                dist[nx & ~cur] = q * st * res
                cur = nx
            dist[~cur] = 9 * st * res
            Zs = np.where(hol, Z, np.minimum(3.0, 0.6 * dist))
            for _ in range(max(1, int(round(3.0 * (0.5 * HOLLOW_MESH / res) ** 2)))):   # the map as coarse as the surface's own mesh: no steps along a steep wall
                Zs = S.smooth141(Zs)
            ys, xs = np.nonzero(S.dilate(hol, int(round(6.0 / res))))
            box = [float(lo[0] + xs.min() * res), float(lo[0] + (xs.max() + 1) * res), float(lo[1] + ys.min() * res), float(lo[1] + (ys.max() + 1) * res)]
            got = {}

            def samp(gx, gy):
                X, Y = np.meshgrid(gx, gy)
                fx, fy = np.clip((X - lo[0]) / res - 0.5, 0, W - 1.001), np.clip((Y - lo[1]) / res - 0.5, 0, H - 1.001)
                i0, j0 = fx.astype(int), fy.astype(int)
                a, b = fx - i0, fy - j0
                got['Z'] = zf + Zs[j0, i0] * (1 - a) * (1 - b) + Zs[j0, i0 + 1] * a * (1 - b) + Zs[j0 + 1, i0] * (1 - a) * b + Zs[j0 + 1, i0 + 1] * a * b
                return got['Z']
            S.smooth_surface(box[0], box[1], box[2], box[3], HOLLOW_MESH, samp)
            found.append({'axes': [[float(x) for x in r_] for r_ in R], 'box': box, 'h': HOLLOW_MESH, 'heights': np.round(got['Z'], 3).tolist(),
                          'deep': round(float(d.max()), 2), 'area': round(area, 1), '_cells': hol, '_map': m, '_z': zf})
            log(f'flat face of {F.Area():.0f} mm2: a free-form hollow of {area:.0f} mm2, up to {d.max():.1f} mm deep (only {100 * flat:.0f} % of its floor on flat levels)')
    return found


def _flat_step(hol, D, mask, res, lo, R, zf):
    """A step at a flat face's edge that the build left out: the scan lies under the face at one flat depth, over a
    square area that runs out over the face's edge. As cut_hollows takes it ('rect' in its own turned axes), or None."""
    d = D[hol]
    hist = np.bincount(np.round(d / 0.2).astype(int))
    dm = 0.2 * float(np.argmax(np.convolve(hist, [1, 1, 1], 'same')))
    if dm < HOLLOW_DEEP or float((np.abs(d - dm) < 0.5).mean()) < 0.6:
        return None
    dm = float(np.median(d[np.abs(d - dm) < 0.5]))
    core = hol & (D > 0.5 * dm)
    ys, xs = np.nonzero(core)
    if len(xs) < 50:
        return None
    P = np.c_[lo[0] + (xs + 0.5) * res, lo[1] + (ys + 0.5) * res]
    best = None
    for th in np.radians(np.arange(0.0, 90.0, 0.5)):
        c, s_ = np.cos(th), np.sin(th)
        Q = P @ np.array([[c, -s_], [s_, c]])
        ar = (np.ptp(Q[:, 0]) + res) * (np.ptp(Q[:, 1]) + res)
        if best is None or ar < best[0] - 1e-6:
            best = (ar, th, Q)
    ar, th, Q = best
    if len(xs) * res * res < 0.9 * ar:
        return None
    c, s_ = np.cos(th), np.sin(th)
    rect = [float(Q[:, 0].min() - 0.5 * res), float(Q[:, 0].max() + 0.5 * res), float(Q[:, 1].min() - 0.5 * res), float(Q[:, 1].max() + 0.5 * res)]
    H, W = mask.shape
    inside = lambda q: (lambda ij: (ij[:, 0] >= 0) & (ij[:, 0] < W) & (ij[:, 1] >= 0) & (ij[:, 1] < H) & mask[np.clip(ij[:, 1], 0, H - 1), np.clip(ij[:, 0], 0, W - 1)])(
        np.floor((q @ np.array([[c, s_], [-s_, c]]) - lo[:2]) / res).astype(int))
    opened = 0
    for k, (ax, sg) in enumerate(((0, -1), (0, 1), (1, -1), (1, 1))):   # a side with no flat face beyond it runs on out of the part
        t = np.linspace(rect[2 - 2 * ax] + 1.0, rect[3 - 2 * ax] - 1.0, 40)
        q = np.c_[np.full(40, rect[k] + sg * 2.5), t] if ax == 0 else np.c_[t, np.full(40, rect[k] + sg * 2.5)]
        if inside(q).mean() < 0.3:
            rect[k] += sg * 10.0
            opened += 1
    if not 1 <= opened <= 3:
        return None
    R2 = np.array([c * R[0] + s_ * R[1], -s_ * R[0] + c * R[1], R[2]])
    return {'axes': [[float(x) for x in r_] for r_ in R2], 'rect': [round(x, 3) for x in rect], 'top': round(float(zf), 4), 'deep': round(dm, 2)}


def _filled(scan, frame, hollows, path):
    """The scan with its free-form hollows filled flat (written to path): the plain part that the builds can read."""
    S = _S()
    T = S.read_mesh(scan)
    Tf = S.to_frame(T, frame)
    out, caps = np.zeros(len(T), bool), []
    for h in hollows:
        if 'rect' in h:
            continue
        m, hol, R = h['_map'], h['_cells'], np.asarray(h['axes'], float)
        res, lo = m['res'], m['lo']
        H, W = hol.shape
        hd = S.dilate(hol, 2)
        C = Tf.mean(1) @ R.T
        ci, cj = np.floor((C[:, 0] - lo[0]) / res).astype(int), np.floor((C[:, 1] - lo[1]) / res).astype(int)
        inb = (ci >= 0) & (ci < W) & (cj >= 0) & (cj < H)
        rm = np.zeros(len(T), bool)
        rm[inb] = hd[cj[inb], ci[inb]] & (h['_z'] - C[inb, 2] > -1.0) & (h['_z'] - C[inb, 2] < h['deep'] + 2.0)
        out |= rm
        jj, ii = np.nonzero(hd)
        q = lambda a_, b_: np.c_[lo[0] + a_ * res, lo[1] + b_ * res, np.full(len(a_), h['_z'])] @ R
        A_, B_, C_, D_ = q(ii, jj), q(ii + 1, jj), q(ii + 1, jj + 1), q(ii, jj + 1)
        caps += [np.stack([A_, B_, C_], 1), np.stack([A_, C_, D_], 1)]
    caps = np.concatenate(caps)
    if frame:                                                # (back into the file's own place)
        caps = caps @ np.asarray(frame['axes'], float) + np.asarray(frame['centre'], float)
    write_stl(path, np.concatenate([T[~out], caps]))
    return path


def _with_hollows(fn, scan, step, stl, frame, log, design):
    """A build (fn) of a scan that may be an open skin and may have free-form hollows in its flat faces (2.119): the open
    side is closed first; a hollow found in the built part is filled flat in the scan, the plain part is built from
    that, and the hollow is cut into it as one smooth face."""
    if 'hollows' in os.environ.get('OAK_OFF', ''):
        return fn(scan, step, stl, frame, log, design)
    import shutil
    import tempfile
    import cadquery as cq
    tmp = tempfile.mkdtemp(prefix='oak-hollow-')
    name = os.path.splitext(os.path.basename(scan))[0] + '.stl'

    def own(sub, f):                                         # (a folder each, the files' own names: the design script tells them)
        os.makedirs(os.path.join(tmp, sub), exist_ok=True)
        return os.path.join(tmp, sub, os.path.basename(f))
    if os.environ.get('OAK_LOGF'):                           # (debug: these steps' notes on disk, with the build's own)
        log0 = log

        def log(s_):
            open(os.environ['OAK_LOGF'] + '.levels', 'a').write(str(s_) + '\n')
            log0(s_)
    try:
        src = scan
        try:
            src = _capped(scan, own('closed', name), log) or scan
        except Exception as e:
            log(f'open side not looked for ({str(e)[:80]})')
        r = fn(src, step, stl, frame, log, design)
        if r.get('err') or not r.get('valid') or not step or not os.path.exists(step):
            return r
        try:
            world = cq.importers.importStep(step).val()
            hs = _find_hollows(world, src, _file_frame(frame, r.get('file_turn'), r.get('file_shift')), log)
        except Exception as e:
            log(f'free-form hollows not looked for ({str(e)[:80]})')
            hs = []
        if not hs:
            return r
        alt = lambda f: own('plain', f) if f else f
        free = [h for h in hs if 'rect' not in h]
        r2 = {'err': 'no free form'} if not free else fn(_filled(src, _file_frame(frame, r.get('file_turn'), r.get('file_shift')), hs, own('filled', name)), alt(step), alt(stl), frame, log, alt(design))
        if not r2.get('err') and r2.get('valid') and os.path.exists(alt(step)):
            w2 = cq.importers.importStep(alt(step)).val()
            h2 = _find_hollows(w2, src, _file_frame(frame, r2.get('file_turn'), r2.get('file_shift')), lambda s: None)
            if [h for h in h2 if 'rect' not in h]:           # the plain part is the part: the hollows are cut into it
                log(f"built again from the scan with its {len(free)} free-form hollow{'s' if len(free) > 1 else ''} filled flat: {r2.get('faces')} faces (with the hollow in the way: {r.get('faces')})")
                world, hs, r2['seconds'] = w2, h2, round(float(r.get('seconds') or 0) + float(r2.get('seconds') or 0), 1)
                r = r2
                if design and os.path.exists(alt(design)):
                    shutil.copyfile(alt(design), design)     # (no rename: the temporary folder can be on another drive)
                    r['design'] = design
                elif design and os.path.exists(design):
                    os.remove(design)
                if design and r.get('features'):             # (its feature list lies beside the design script)
                    lst = design[:-3] + '-features.json'
                    shutil.copyfile(r['features']['file'], lst)
                    r['features']['file'] = lst
        world = cut_hollows(world, hs, log)
        done = [h for h in hs if h.get('built')]
        rewrite(world, step, stl, r.get('file_turn'))
        r['faces'], r['volume'], r['hollows'] = len(world.Faces()), round(float(world.Volume()), 1), len(done)
        if 'kinds' in r or 'simple_area' in r:
            r.update(structure(world))
        if design and os.path.exists(design) and done:
            _script_hollows(design, done)
        if done and r.get('features'):                       # the list was written before the hollows were cut: checked again
            _features_again(r, step, log)
        return r
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _features_again(r, step, log):
    """The feature list has no hollows: it stays only when it still makes the part as it is now written."""
    import json
    import oak_features
    ft = r['features']
    try:
        with open(ft['file'], encoding='utf-8') as fi:
            ft['check'] = oak_features.check(json.load(fi)['commands'], step)
    except Exception as e:
        ft['check'] = {'same': False, 'error': str(e)[:120]}
    if ft['check']['same']:
        ft['left_out'].append('the hollows in its flat faces')
        return
    log(f"feature list not kept ({ft['check']})")
    del r['features']
    if os.path.exists(ft['file']):
        os.remove(ft['file'])


def _script_turn(design, turn):
    """The small turn between the scan's frame and the part's squared axes, in the design script: its STL carries it too."""
    if turn is None or np.allclose(np.asarray(turn, float), np.eye(3), atol=1e-12):
        return
    with open(design, encoding='utf-8') as fi:
        src = fi.read()
    i = src.rfind("if __name__ == '__main__':")
    j = src.find('    _w = export(', i)
    e = src.find('\n', j)
    if i < 0 or j < 0 or not src[j:e].endswith(')'):
        return
    data = "# how the scan lies against these axes (a turn of a fraction of a degree): for Oakbloom's comparison with the scan only\nTURN = " + repr(np.asarray(turn, float).tolist()) + '\n\n\n'
    with open(design, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write(src[:i] + data + src[i:e - 1] + ', TURN)' + src[e:])


def _script_hollows(design, hollows):
    """The hollows in the design script: cut from the part after it is written, then written again."""
    with open(design, encoding='utf-8') as fi:
        src = fi.read()
    mark = "if __name__ == '__main__':"
    i = src.rfind(mark)
    j = src.find('    _w = export(', i)
    if i < 0 or j < 0:
        return
    e = src.find('\n', j)
    keys = ('axes', 'rect', 'top', 'box', 'h', 'deep', 'area', 'heights')
    data = '# hollows in the flat faces: a free-form one is one smooth face seen along its flat face\'s own direction (heights = its control heights, mm); one with rect is a square step at the face\'s edge\nHOLLOWS = [\n' + \
        ''.join('    {' + ', '.join(f'{k!r}: {h[k]!r}' for k in keys if k in h) + '},\n' for h in hollows) + ']\n\n\n'
    if 'class _SkinBits' not in src:                         # (the smooth face's own code, when the script has none yet)
        import inspect
        S = _S()
        data = '\n'.join([inspect.getsource(S.smooth_surface).rstrip(), '', '', 'class _SkinBits:', '    smooth_surface = staticmethod(smooth_surface)', '', '',
                          'def _S():', '    return _SkinBits', '', '', '']) + data
    cut = "\n    _w = rewrite(cut_hollows(reread(_stem + '.step'), HOLLOWS, print), _stem + '.step', _stem + '.stl', globals().get('TURN'))"
    with open(design, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write(src[:i] + data + src[i:e] + cut + src[e:])


def build(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """build_levels, for a scan that may be an open skin or have free-form hollows in its flat faces (_with_hollows)."""
    return _with_hollows(build_levels, scan, step, stl, frame, log, design)


def build_sides(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """build_sides_cast, for a scan that may be an open skin or have free-form hollows in its flat faces (_with_hollows)."""
    return _with_hollows(build_sides_cast, scan, step, stl, frame, log, design)


TURN_SURE = 0.90                                             # a turned part this close to its scan is the part: nothing else is built
TURN_GAIN = 0.03                                             # else it must be this much closer than the other builds' best


def build_sides_cast(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """2.144: a part that is round about one axis is first built as a turned part (oak_turned: one half section spun,
    then cuts along the axis). Close to its scan, that is the part. Else the other builds run (_build_sides_cast) and
    the turned part stays only when it is clearly the closer one with no more faces to speak of."""
    if 'turned' in os.environ.get('OAK_OFF', '').split(','):
        return _build_sides_cast(scan, step, stl, frame, log, design)
    alt = lambda f: (f[:f.rfind('.')] + '-turned' + f[f.rfind('.'):]) if f else f
    try:
        import oak_turned
        rt = oak_turned.build(scan, alt(step), alt(stl), frame, log, design=alt(design))
    except Exception as e:
        rt = {'err': 'turned: ' + str(e)[:160]}
    ok = bool(not rt.get('err') and rt.get('valid'))
    r = None
    if not (ok and rt['near03'] >= TURN_SURE):
        r = _build_sides_cast(scan, step, stl, frame, log, design)
        if ok:
            r_ok = bool(not r.get('err') and r.get('valid'))
            ok = not r_ok or (rt['near03'] >= float(r.get('near03') or 0.0) + TURN_GAIN and rt['faces'] <= 1.15 * int(r.get('faces') or 0) + 8)
            log(f"as a turned part: {rt['faces']} faces, {round(100 * rt['near03'], 1)} % of the scan within 0.3 mm" + (f" (the other builds' best: {r['faces']} faces, {round(100 * float(r.get('near03') or 0), 1)} %)" if r_ok else '') + f"; kept: {'the turned part' if ok else 'the other'}")
    else:
        log(f"as a turned part: {rt['faces']} faces, {round(100 * rt['near03'], 1)} % of the scan within 0.3 mm: kept")
    for f in (step, stl):
        if f and os.path.exists(alt(f)):
            if ok:
                os.replace(alt(f), f)
            else:
                os.remove(alt(f))
    lst = (alt(design)[:-3] + '-features.json') if design else None
    if not ok:
        if lst and os.path.exists(lst):
            os.remove(lst)
        return r
    if design and os.path.exists(design):                    # (the other build's script does not make this part)
        os.remove(design)
    if lst and rt.get('features') and os.path.exists(lst):   # its feature list, under the asked name
        os.replace(lst, design[:-3] + '-features.json')
        rt['features'] = dict(rt['features'], file=design[:-3] + '-features.json')
    else:
        rt.pop('features', None)
    rt['seconds'] = round(float((r or {}).get('seconds') or 0) + float(rt.get('seconds') or 0), 1)
    return rt


def _build_sides_cast(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """The part as a cast part (oak_cast: nested outlines seen from above and from below, ribs, round bodies, ramps) and
    from its sides (_build_sides_both). A thin housing with ribs, leaning walls and rounded edges is no set of levels
    and regions: when the cast build shows a cast part's own features and the scan lies close to it, it is the part,
    and the other build is not run at all. Otherwise both are built and the cast part must be clearly closer."""
    if 'cast' in os.environ.get('OAK_OFF', '').split(','):
        return _build_sides_both(scan, step, stl, frame, log, design)
    alt = lambda f: (f[:f.rfind('.')] + '-cast' + f[f.rfind('.'):]) if f else f
    try:
        import oak_cast
        rc = oak_cast.build(scan, alt(step), alt(stl), frame, log, design=alt(design))
    except Exception as e:
        rc = {'err': str(e)[:160]}
    ok = bool(not rc.get('err') and rc.get('valid'))
    castlike = ok and (rc.get('ribs', 0) + rc.get('ramps', 0) + rc.get('round_bodies', 0)) >= 2
    told = f"as a cast part: {str(rc['faces']) + ' faces, ' + str(round(100 * rc['near03'], 1)) + ' % of the scan within 0.3 mm' if ok else rc.get('err', 'not one sound solid')}"
    r, win = None, castlike and rc['near03'] >= CAST_SURE
    if win and rc['near03'] < CAST_OPEN and int(rc.get('faces') or 0) <= CAST_SMALL and 'castopen' not in os.environ.get('OAK_OFF', ''):
        # 2.139: a part taken for a cast one on thin evidence (two small bosses lying at an angle; a cast build of few
        # faces, where the cover's has 625) and not close: the
        # part from its sides is built as well and takes over when it is far closer and still a part of few faces
        # (a block with holes and pockets from three sides: 43 faces and 70 % as a cast part, 92 % from its sides)
        r = _build_sides_both(scan, step, stl, frame, log, design)
        sides_ok = bool(not r.get('err') and r.get('valid'))
        near_s = float(r.get('near03') or 0.0) if sides_ok else 0.0
        win = not (sides_ok and near_s >= rc['near03'] + CAST_FAR and int(r.get('faces') or 0) <= 300)
        log(told + (f" (from its sides: {r['faces']} faces, {round(100 * near_s, 1)} %)" if sides_ok else '') + f"; kept: {'the cast part' if win else 'the part from its sides, far closer'}")
        if win and sides_ok:
            rc['other_faces'], rc['other_near03'] = r['faces'], r.get('near03')
    elif win:
        log(told + '; ribs, sloping faces or round bodies at an angle make it a cast part: kept')
    else:
        r = _build_sides_both(scan, step, stl, frame, log, design)
        sides_ok = bool(not r.get('err') and r.get('valid'))
        near_s = float(r.get('near03') or 0.0) if sides_ok else 0.0
        win = ok and (not sides_ok or rc['near03'] >= near_s + CAST_GAIN or (castlike and rc['near03'] >= near_s - 0.01))
        log(told + (f" (from its sides: {r['faces']} faces, {round(100 * near_s, 1)} %)" if sides_ok else '') + f"; kept: {'the cast part' if win else 'the part from its sides'}")
        if win and sides_ok:
            rc['other_faces'], rc['other_near03'] = r['faces'], r.get('near03')
    for f in (step, stl):
        if f and os.path.exists(alt(f)):
            if win:
                os.replace(alt(f), f)
            else:
                os.remove(alt(f))
    if win:
        if design and os.path.exists(design):                # (the other build's script does not make this part)
            os.remove(design)
        if design and os.path.exists(alt(design)):           # 2.122: the cast build's own script does
            a_, b_ = os.path.splitext(os.path.basename(alt(design)))[0], os.path.splitext(os.path.basename(design))[0]
            with open(alt(design), encoding='utf-8') as fi, open(design, 'w', encoding='utf-8', newline='\n') as fo:
                fo.write(fi.read().replace(a_, b_))
            os.remove(alt(design))
            rc['design'] = design
        else:
            rc.pop('design', None)
        rc['seconds'] = round(float((r or {}).get('seconds') or 0) + float(rc.get('seconds') or 0), 1)
        return rc
    if design and os.path.exists(alt(design)):
        os.remove(alt(design))
    if not r.get('err'):
        r['seconds'] = round(float(r.get('seconds') or 0) + float(rc.get('seconds') or 0), 1)
    return r


CAST_SURE = 0.70                                             # a part with a cast part's features is kept as one when this much of the scan lies within 0.3 mm
CAST_GAIN = 0.03                                             # the cast build wins with this much more of the scan within 0.3 mm
CAST_OPEN = 0.85                                             # under this a cast part is checked against the part from its sides
CAST_FAR = 0.15                                              # which takes over when this much closer (and of at most 300 faces)
CAST_SMALL = 150                                             # only a cast build of at most this many faces is so checked (the cover: 625, and minutes saved)


HULL = 'hullplanes' not in os.environ.get('OAK_OFF', '')      # sloping flat faces that the whole part lies under are cut last


def _hull_planes(m, log=lambda s: None):
    """Sloping flat faces of a side's maps that the WHOLE part lies under (an outer chamfer, a wedge's back, the facets
    of a block): seen from this side such a face is no level, and came out as stairs. Its cells are raised to one flat
    level at its highest point, so that the side draws a plain block there, and the plane is returned: the finished
    part is cut by it, which is right everywhere because nothing of the part lies beyond it.
    Returns the maps and [{'n', 'd'}] in the side's own frame (the part lies where n.p <= d)."""
    res, sil, lo = m['res'], m['sil'], m['lo']
    Hh, Ww = sil.shape
    X, Y = np.meshgrid(lo[0] + (np.arange(Ww) + 0.5) * res - (lo[0] + 0.5 * Ww * res), lo[1] + (np.arange(Hh) + 0.5) * res - (lo[1] + 0.5 * Hh * res))
    maps, out = {'top': m['top'].copy(), 'bot': m['bot'].copy()}, []
    n_sil = max(1, int(sil.sum()))
    w = max(3, int(round(1.2 / res)))
    rng = np.random.default_rng(7)
    for side, up in (('top', 1.0), ('bot', -1.0)):
        f0 = np.where(sil, m[side], np.nan)
        with np.errstate(invalid='ignore'):
            gy, gx = np.gradient(f0, res)
            free = sil & np.isfinite(gx) & np.isfinite(gy) & (np.hypot(gx, gy) > 0.04) & (np.hypot(gx, gy) < 2.0)
        for _ in range(16):
            ys, xs = np.nonzero(free)
            if len(ys) * res * res < 30.0:
                break
            best = None
            for j in rng.choice(len(ys), min(len(ys), 80), replace=False):
                y0, x0 = int(ys[j]), int(xs[j])
                sl = (slice(max(0, y0 - w), y0 + w + 1), slice(max(0, x0 - w), x0 + w + 1))
                ok = free[sl]
                if ok.sum() < 0.8 * (2 * w + 1) ** 2:
                    continue
                q, _, _, _ = np.linalg.lstsq(np.c_[X[sl][ok], Y[sl][ok], np.ones(int(ok.sum()))], f0[sl][ok], rcond=None)
                with np.errstate(invalid='ignore'):
                    inl = free & (np.abs(f0 - (q[0] * X + q[1] * Y + q[2])) < 0.1)
                if best is None or inl.sum() > best[0]:
                    best = (int(inl.sum()), q, inl)
            if best is None or best[0] * res * res < 30.0:
                break
            q, inl = best[1], best[2]
            for _r in range(2):                              # the plane of all its cells
                q, _, _, _ = np.linalg.lstsq(np.c_[X[inl], Y[inl], np.ones(int(inl.sum()))], f0[inl], rcond=None)
                with np.errstate(invalid='ignore'):
                    inl = free & (np.abs(f0 - (q[0] * X + q[1] * Y + q[2])) < 0.1)
            free = free & ~inl
            a, b, c = float(q[0]), float(q[1]), float(q[2])
            Zp = a * X + b * Y + c
            if inl.sum() * res * res < 30.0 or not 0.05 <= math.hypot(a, b) <= 1.5:
                continue
            with np.errstate(invalid='ignore'):
                over = np.where(sil & np.isfinite(f0), up * (f0 - Zp), -1.0)
            if (over > 0.3).sum() > 0.002 * n_sil or (over > 1.0).any():
                continue                                     # something of the part stands beyond it: a face like any other
            maps[side][inl] = up * float((up * Zp[inl]).max())
            nm = np.array([-a, -b, 1.0])
            ln = float(np.linalg.norm(nm))
            # (X and Y are counted from the middle of the maps)
            c0 = c - a * (lo[0] + 0.5 * Ww * res) - b * (lo[1] + 0.5 * Hh * res)
            out.append({'n': (up * nm / ln).tolist(), 'd': up * c0 / ln, 'area': round(float(inl.sum() * res * res), 1)})
    if out:
        log(f"{len(out)} sloping flat faces that the whole part lies under: drawn as plain blocks from this side, the part is cut by their planes last")
    return dict(m, top=maps['top'], bot=maps['bot']), out


def _hull_edge_on(R, hull):
    """Those planes as a side sees them edge-on: [(the line's unit normal in the side's plan, its offset)]."""
    out = []
    for g in hull:
        n = np.asarray(R, float) @ np.asarray(g['n'], float)
        if abs(n[2]) <= 0.02:
            ln = math.hypot(n[0], n[1])
            out.append((n[:2] / ln, float(g['d']) / ln))
    return out


def _build_sides_both(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """_build_sides, and for a part with sloping bodies once more with the part turned upside down: what one way up
    hides (an arm's underside over the frame) the other shows. The tidier of the two is kept."""
    r1 = _build_sides(scan, step, stl, frame, log, design)
    # 2.137: big sloping flat faces that the whole part lies under (the facets of a block, a wedge's back) and that the
    # part as built does not hold: built once more with those faces cut as planes, kept when the scan lies closer to it
    if HULL and not r1.get('err') and r1.get('hull_planes') and r1.get('hull_near', 1.0) < 0.9 and r1.get('hull_share', 0.0) >= 0.08:
        alt_ = lambda f: (f[:f.rfind('.')] + '-planes' + f[f.rfind('.'):]) if f else f
        try:
            rh = _build_sides(scan, alt_(step), alt_(stl), frame, log, alt_(design), hull=True)
        except Exception as e:
            rh = {'err': str(e)}
        better = bool(not rh.get('err') and rh.get('valid') and rh['near03'] > r1['near03'] + 0.01 and rh['faces'] <= 1.15 * r1['faces'])
        log(f"{r1['hull_planes']} sloping flat faces that the whole part lies under, {round(100 * r1['hull_near'])} % of their points on the part as built; "
            f"with those faces cut as planes: {rh.get('err') or str(rh['faces']) + ' faces, ' + str(round(100 * rh['near03'], 1)) + ' % of the scan within 0.3 mm'} "
            f"(was {r1['faces']} faces, {round(100 * r1['near03'], 1)} %); kept: {'the planes' if better else 'as it was'}")
        fl_ = [f for f in (step, stl, design, (design[:-3] + '-features.json') if design else None) if f]
        for f in fl_:
            if better and os.path.exists(alt_(f) if not f.endswith('-features.json') else alt_(design)[:-3] + '-features.json'):
                os.replace(alt_(f) if not f.endswith('-features.json') else alt_(design)[:-3] + '-features.json', f)
            else:
                for q in (alt_(f), (alt_(design)[:-3] + '-features.json') if design else None):
                    if q and os.path.exists(q):
                        os.remove(q)
                if better and f.endswith('-features.json') and os.path.exists(f):
                    os.remove(f)                             # (the other build's list)
        if better:
            if design:
                with open(design, encoding='utf-8') as fi:
                    txt = fi.read()
                for f in (step, stl, design):
                    if f:
                        txt = txt.replace(os.path.basename(os.path.splitext(alt_(f))[0]), os.path.basename(os.path.splitext(f)[0]))
                with open(design, 'w', encoding='utf-8', newline='\n') as fo:
                    fo.write(txt)
                rh['design'] = design
                if rh.get('features'):
                    rh['features'] = dict(rh['features'], file=design[:-3] + '-features.json') if os.path.exists(design[:-3] + '-features.json') else None
                    if not rh['features']:
                        rh.pop('features')
            rh['seconds'] = round(r1.get('seconds', 0) + rh.get('seconds', 0), 1)
            r1 = rh
        else:
            r1['seconds'] = round(r1.get('seconds', 0) + rh.get('seconds', 0), 1)
    if r1.get('err') or not r1.get('layers') or not r1.get('surface_bodies') or 'flip' in os.environ.get('OAK_OFF', ''):
        return r1
    alt = lambda f: (f[:f.rfind('.')] + '-other' + f[f.rfind('.'):]) if f else f
    # 2.153: the part turned over is a second try for fewer faces, of a part that is built already. It gets three times
    # the first one's time, five minutes at least: a printed motor plate's took 16 minutes in the kernel (the sides'
    # bodies met a hair apart) for the same part again.
    _GIVE_UP[0] = None if 'fliplimit' in os.environ.get('OAK_OFF', '') else time.time() + max(300.0, 3.0 * float(r1.get('seconds') or 0))
    try:
        r2 = _build_sides(scan, alt(step), alt(stl), frame, log, alt(design), flip=True, hull=bool(r1.get('hull')))
    except Exception as e:
        r2 = {'err': str(e)}
    finally:
        _GIVE_UP[0] = None
    files = [f for f in (step, stl, design) if f]
    ok2 = bool(not r2.get('err') and r2.get('valid') and r2.get('layers'))
    lo1, lo2 = int(r1.get('bodies_left_out') or 0), int(r2.get('bodies_left_out') or 0) if ok2 else 0
    if ok2 and lo1 != lo2:                                   # a build that lost a body (an arm that would not join) loses
        better = lo2 < lo1
    else:
        better = ok2 and r2['faces'] < r1['faces'] - max(4, 0.05 * r1['faces']) and abs(r2['volume'] - r1['volume']) < 0.02 * r1['volume']
    log(f"the part turned over: {r2.get('faces', r2.get('err'))} faces (as it came: {r1['faces']}); kept: {'turned over' if better else 'as it came'}")
    for f in files:
        if better and os.path.exists(alt(f)):
            os.replace(alt(f), f)
        elif os.path.exists(alt(f)):
            os.remove(alt(f))
    if better:
        if design:
            with open(design, encoding='utf-8') as fi:
                txt = fi.read()
            for f in files:
                txt = txt.replace(os.path.basename(os.path.splitext(alt(f))[0]), os.path.basename(os.path.splitext(f)[0]))
            with open(design, 'w', encoding='utf-8', newline='\n') as fo:
                fo.write(txt)
            r2['design'] = design
        r2['seconds'] = round(r1.get('seconds', 0) + r2.get('seconds', 0), 1)
        r2['turned_over'] = True
        return r2
    r1['seconds'] = round(r1.get('seconds', 0) + r2.get('seconds', 0), 1)
    return r1


def _build_sides(scan, step, stl, frame=None, log=lambda s: None, design=None, flip=False, hull=False):
    """The scan as what its three sides agree on: along each axis a solid of flat levels and upright walls that holds
    the whole part, and their common volume. For a part with faces in more than one direction (a bracket with
    uprights, a block with cross holes). Returns what was built, or {'err': why} (nothing is written then)."""
    t0 = time.time()
    if os.environ.get('OAK_LOGF') or os.environ.get('OAK_FRAME'):   # (debug: the build's notes and its frame, on disk)
        import json
        if os.environ.get('OAK_LOGF'):
            log0, lf_ = log, os.environ['OAK_LOGF']
            if frame:
                json.dump(frame, open(lf_ + '.frame', 'w'))

            def log(s_):
                open(lf_, 'a').write(s_ + '\n')
                log0(s_)
        if frame is None and os.environ.get('OAK_FRAME'):
            frame = json.load(open(os.environ['OAK_FRAME']))
    S = _S()
    hullp = []
    sides, tried, ms = [], [], {}
    m0_ = S.maps(scan, frame, square=True)
    if m0_.get('info', {}).get('alt_turn') and 'sidewalls' not in os.environ.get('OAK_OFF', ''):
        # 2.169: most of the flat walls stand another way than the mean of all walls (a sloping or faceted wall pulls the
        # mean off them): the sides are drawn square to those walls, else every wall of the part stands a few degrees askew
        log(f"the sides square to the part's flat walls ({m0_['info']['alt_turn']} degrees from the mean of all walls)")
        m0_ = S.maps(scan, frame, square='walls')
    main = np.asarray(m0_['R'], float)                       # the part's axes: its main direction, walls along x and y
    if flip:                                                 # the same axes, the part the other way up
        main = np.diag([1.0, -1.0, -1.0]) @ main
    mks = {}
    for k in range(3):                                       # 2.137: first what every side sees of faces that the whole part lies under
        try:
            mks[k] = S.maps(scan, frame, axis=k, square=True, axes=main, fixed=FIXED)
        except Exception as e:
            mks[k] = {'err': str(e)[:160]}
            continue
        if HULL:
            try:
                mh_, hp_ = _hull_planes(mks[k], log if hull else (lambda s_: None))
                if hull:
                    mks[k] = mh_
                for g_ in hp_:                               # in the caller's frame, each plane once
                    n_ = np.asarray(mks[k]['R'], float).T @ np.asarray(g_['n'], float)
                    if not any(float(n_ @ np.asarray(h_['n'])) > 0.9995 and abs(g_['d'] - h_['d']) < 0.2 for h_ in hullp):
                        hullp.append({'n': [round(float(v), 9) for v in n_], 'd': round(float(g_['d']), 5)})
            except Exception as e:
                log(f'planes the whole part lies under: {str(e)[:100]}')
    turns3 = []
    if 'sideseats' not in os.environ.get('OAK_OFF', ''):     # 2.168: turned seats lying in the part, read on each side's own map
        for k in range(3):
            mk = mks[k]
            if mk.get('err') or mk.get('T') is None:
                continue
            try:
                m2, tn = lying_seats(mk, *S.sample(mk['T'], mk['N'], mk['A'], 400000, seed=3), log)
            except Exception as e:
                log(f'turned seats lying in the part: {str(e)[:100]}')
                continue
            if not tn:
                continue
            mks[k] = m2
            Rk = np.asarray(mk['R'], float)
            for g_ in tn:
                ca_, sa_ = math.cos(math.radians(g_['dir'])), math.sin(math.radians(g_['dir']))
                o_ = np.array([-g_['c'][0] * sa_, g_['c'][0] * ca_, g_['c'][1]]) @ Rk
                a_ = np.array([ca_, sa_, 0.0]) @ Rk
                if any(np.linalg.norm(np.cross(a_, h_['seat']['a'])) < 0.03 and np.linalg.norm(np.cross(o_ - np.asarray(h_['seat']['o']), a_)) < 0.5 for h_ in turns3):
                    continue                                 # (the same seat, seen from a second side)
                o_ = o_ - (o_ @ a_) * a_ + 0.0
                turns3.append({'seat': {'o': [round(float(v), 5) for v in o_], 'a': [round(float(v), 9) for v in a_],
                                        'u': [round(float(v), 9) for v in np.array([0.0, 0.0, 1.0]) @ Rk], 'pts': g_['pts']}, 'side': k})
        for g_ in turns3:
            for k in range(3):
                if k != g_['side'] and not mks[k].get('err'):
                    try:
                        mks[k] = seat_clear(mks[k], g_['seat'])
                    except Exception:
                        pass
    for k in range(3):
        try:
            mk = mks[k]
            if mk.get('err'):
                raise ValueError(mk['err'])
            if hullp and hull:
                mk = dict(mk, edge_on=_hull_edge_on(mk['R'], hullp))
            r = recipe(outward(mk), log, plain=True)
        except Exception as e:
            r = {'err': str(e)[:160]}
        tried.append('xyz'[k] + ': ' + (r.get('err') or f"{len(r['top'])}+{len(r['bot'])} levels"))
        if not r.get('err'):
            r['R'], r['axis'] = np.asarray(mk['R'], float), 'xyz'[k]
            sides.append(r)
            last = ms[k] = mk
    if hullp and sides and hull:
        sides[0]['hull'] = hullp
    log('sides ' + '; '.join(tried))
    if len(sides) < 2:
        return {'err': 'the part could not be drawn from at least two sides', 'seconds': round(time.time() - t0, 1)}

    def pattern_in(r, sewer):                                # round outlines that form a pattern, when the side still closes
        old = None
        try:
            old = patterns(r, log)
            if r['patterns'] and sewer(r)[0] is None:
                raise ValueError('the side did not close')
        except Exception as e:
            log(f"pattern along {r.get('axis', '?')} not kept ({str(e)[:60]})")
            if old is not None:
                unpattern(r, old)
            r['patterns'] = []

    def mirror_in(r, sewer):                                 # a layers side's outlines that are their own mirror image, likewise
        old = None
        try:
            old = symmetry(r, log)
            if r['mirror'] and sewer(r)[0] is None:
                raise ValueError('the side did not close')
        except Exception as e:
            log(f"mirror along {r.get('axis', '?')} not kept ({str(e)[:60]})")
            if old is not None:
                unsymmetry(r, old)
            r['mirror'] = []

    for r in sides:
        pattern_in(r, lambda q: sew(dict(q, whole=True), lambda s_: None))
    for r in sides:
        _round_levels(r)
    body = None
    keep = [[list(c['pieces']) for c in r['chains']] for r in sides]
    try:
        agree(sides, log)
        body = solid_sides(sides, log)
    except Exception as e:                                   # a moved wall can spoil an outline: that side as fitted, then
        back = []
        sewn_ = lambda r_: (sew_layers(r_, lambda s_: None) if 'layers' in r_ else sew(dict(r_, whole=True), lambda s_: None))
        for r, ks in zip(sides, keep):
            try:
                got_ = sewn_(r)
                good, bad_ = got_[0] is not None, list(got_[2] or [])
            except Exception:
                good, bad_ = False, []
            if not good and bad_ and 'sidepart' not in os.environ.get('OAK_OFF', ''):
                # 2.142: only the corners of the faces that no longer close stay where they were fitted; the side's
                # other walls go onto the levels they share (a whole side as fitted meets the others a hair apart
                # everywhere: the foot's corner that its file showed rotten)
                moved_ = [list(c['pieces']) for c in r['chains']]
                ring_ = set(bad_)
                for _ in range(3):
                    for c, k_ in zip(r['chains'], ks):
                        c['pieces'] = list(k_)
                    try:
                        _agree_one(r, sides, ring_)
                        got_ = sewn_(r)
                        good, more_ = got_[0] is not None, set(got_[2] or [])
                    except Exception:
                        good, more_ = False, set()
                    if good or not (more_ - ring_):
                        break
                    ring_ |= more_
                if good:
                    log(f"side {r['axis']}: the corners of {len(ring_)} face{'s' if len(ring_) > 1 else ''} that did not close with their walls moved stay as fitted")
                    back.append(r['axis'] + ' (in part)')
                    continue
                for c, k_ in zip(r['chains'], moved_):
                    c['pieces'] = k_
            if not good:
                back.append(r['axis'])
                for c, k_ in zip(r['chains'], ks):
                    c['pieces'] = k_
        log(f"with walls moved onto shared levels: {str(e)[:80]}; " + (f"side {', '.join(b_ for b_ in back if not b_.endswith(' (in part)'))} built as fitted" if any(not b_.endswith(' (in part)') for b_ in back) else 'only those corners left as fitted' if back else 'tried once more'))
        try:
            body = solid_sides(sides, log) if back else None
            part_ = [r for r in sides if r['axis'] + ' (in part)' in back]
            if body is not None and part_:                   # (believed only when it is the same part as with those sides as fitted)
                mine_ = [[list(c['pieces']) for c in r['chains']] for r in part_]
                for r in part_:
                    for c, k_ in zip(r['chains'], keep[sides.index(r)]):
                        c['pieces'] = k_
                try:
                    whole_ = solid_sides(sides, lambda s_: None)
                except Exception:
                    whole_ = None
                if whole_ is not None and abs(body.Volume() - whole_.Volume()) > 0.015 * whole_.Volume():
                    log(f'not the same part with only those corners as fitted ({body.Volume():.0f} mm3 against {whole_.Volume():.0f}): the whole side as fitted')
                    body = whole_
                else:
                    for r, ms_ in zip(part_, mine_):
                        for c, k_ in zip(r['chains'], ms_):
                            c['pieces'] = k_
                    body = solid_sides(sides, lambda s_: None)
        except Exception as e2:
            log(f'still: {str(e2)[:80]}; all sides built as fitted')
        if body is None:
            for r, ks in zip(sides, keep):
                for c, k_ in zip(r['chains'], ks):
                    c['pieces'] = k_
    if body is None:
        try:
            body = solid_sides(sides, log)
        except Exception as e:
            return {'err': str(e)[:160], 'seconds': round(time.time() - t0, 1)}
    # faces hidden behind other faces (the underside of an upright's foot, a slot's floor) are seen by no side: one
    # side drawn as layers between ALL of its level planes instead, kept when the scan lies closer to that solid
    rng = np.random.default_rng(7)
    pick = rng.choice(len(last['T']), size=min(1500, len(last['T'])), p=last['A'] / last['A'].sum())
    pts = last['T'][pick].mean(1) @ np.asarray(last['R'], float)
    for g_ in turns3:                                        # (the turned seats first: the sides were drawn without them, and
        try:                                                 # what they hold is no hidden face to go looking for)
            c_ = {'seat': g_['seat']}
            b7 = cut_boxes(body, [c_], log)
            if c_.get('cut') and near_share(b7, pts) > near_share(body, pts) - 0.005:
                body, g_['early'] = b7, True
        except Exception:
            pass
    best = near_share(body, pts)
    t1 = time.time()
    T = last['T']
    full = abs(float(np.einsum('ij,ij->i', T[:, 0], np.cross(T[:, 1], T[:, 2])).sum()) / 6)
    hidden = body.Volume() > 1.03 * full                     # the sides hold more than the scan: something is filled in
    log(f'sides: volume {body.Volume():.0f}, the scan {full:.0f}, within 0.3 mm {100 * best:.1f} %' + ('' if hidden else '; no hidden faces to look for'))
    if best < 0.3:                                           # the kernel's common volume can be a valid crumb (2.99: 12 mm3 of a bracket)
        return {'err': 'the sides do not meet in the part the scan shows', 'seconds': round(time.time() - t0, 1)}
    todo_ = list(LAYER_AXES)
    _ONE_SKIP[0] = False
    while todo_:
        k = todo_.pop(0)
        if not hidden or k not in ms or (time.time() - t1 > 60 and not _ONE_SKIP[0]):
            continue
        n_one = _ONE_N[0]
        try:
            mk = dict(ms[k])
            if PATCHES:
                mk['patch'] = patches(mk, log, 100.0)
            lr = layer_recipe(mk, log)
            if lr.get('err'):
                if _ONE_N[0] > n_one and not _ONE_SKIP[0]:
                    raise ValueError(lr['err'])
                log(f"layers along {'xyz'[k]}: {lr['err']}")
                _ONE_SKIP[0] = False
                continue
            lr.pop('body')
            lr['R'], lr['axis'] = np.asarray(ms[k]['R'], float), 'xyz'[k]
            _round_levels(lr)
            mirror_in(lr, lambda q: sew_layers(q, lambda s_: None))
            pattern_in(lr, lambda q: sew_layers(q, lambda s_: None))
            alt = [lr if r['axis'] == lr['axis'] and 'layers' not in r else r for r in sides]
            b2 = solid_sides(alt, log)
            ok = b2.isValid() and len(b2.Solids()) == 1 and 0.75 * body.Volume() < b2.Volume() < 1.02 * body.Volume()
            if not ok and _ONE_N[0] > n_one and not _ONE_SKIP[0]:
                raise ValueError('no sound solid')
            _ONE_SKIP[0] = False
            got = near_share(b2, pts) if ok else 0.0
            log(f"layers along {'xyz'[k]}: {len(lr['levels'])} level planes, {len(lr['layers'])} regions, volume {b2.Volume():.0f} "
                f"(sides {body.Volume():.0f}), scan within 0.3 mm {100 * got:.1f} % (sides {100 * best:.1f} %)")
            if got > best + 0.01:
                sides, body, best = alt, b2, got
                # the layers side is the part as it stands; the other sides take away only pieces thicker than 0.4 mm.
                # Half of the faces were strips where two sides drew the same face a hair apart (race bracket: 1,086
                # -> about 620 faces, and closer to the true model at every distance).
                try:
                    lr['lead'] = float(os.environ.get('OAK_LEAD', '1.5'))
                    b3 = solid_sides(sides, log)
                    g3 = near_share(b3, pts) if b3.isValid() and len(b3.Solids()) == 1 else 0.0
                    log(f"with the layers side leading: {len(b3.Faces())} faces (else {len(body.Faces())}), scan within 0.3 mm {100 * g3:.1f} % ({100 * got:.1f} %)")
                    if g3 > got - (0.05 if len(b3.Faces()) < 0.5 * len(body.Faces()) else 0.03) and len(b3.Faces()) < 0.85 * len(body.Faces()) and (abs(b3.Volume() - body.Volume()) < 0.04 * body.Volume() or (g3 >= got and body.Volume() < b3.Volume() < 1.1 * body.Volume())):   # (closer to the scan with more of the part: a body the other build left out)
                        body, best = b3, g3
                    else:
                        lr.pop('lead')
                except Exception as e:
                    lr.pop('lead', None)
                    log(f'with the layers side leading: {str(e)[:100]}')
                break
        except Exception as e:
            log(f"layers along {'xyz'[k]}: {str(e)[:120]}")
            if _ONE_N[0] > n_one and not _ONE_SKIP[0]:       # (walls ended exactly on a cut-up round's circle and the kernel
                _ONE_SKIP[0] = True                          # would not have it: once more with those corners left where they were)
                todo_.insert(0, k)
                log('once more, with the corners at cut-up rounds left where they were')
            else:
                _ONE_SKIP[0] = False
            if os.environ.get('OAK_LOGF'):
                import traceback
                log(traceback.format_exc()[-900:])
    _ONE_SKIP[0] = False
    if any(sd.get('lpatch') for sd in sides) and 'crumbs' not in os.environ.get('OAK_OFF', ''):
        try:                                                 # the strips where a body under a surface joins the rest
            b5 = no_crumbs(body, log)
            g5 = near_share(b5, pts)
            if b5.isValid() and len(b5.Solids()) == 1 and g5 > best - 0.005:
                body, best = b5, g5
                for sd in sides:
                    if sd.get('lpatch'):
                        sd['crumbs'] = True
        except Exception as e:
            log(f'smallest faces: {str(e)[:100]}')
        if any(sd.get('crumbs') and sd.get('lead') for sd in sides):
            body = _merged(body, log)
    # 2.116: flat faces that lie on one of the scan's sloping planes (seen whole from one side) become that plane
    planes = []
    try:
        if 'scanplanes' not in os.environ.get('OAK_OFF', '') and len(body.Faces()) <= 600:   # (thousands of faces: no tidy part, and it would take minutes)
            for k in sorted(ms):
                pt_ = patches(dict(ms[k]), lambda s_: None, 40.0)
                Rk = np.asarray(ms[k]['R'], float)
                for i_, sd_ in enumerate(pt_['surf']):
                    if sd_['kind'] != 'plane' or (pt_[sd_['side']] == i_).sum() * ms[k]['res'] ** 2 < 60.0:
                        continue
                    nm = np.array([-float(sd_['a']), -float(sd_['b']), 1.0])
                    ln_ = float(np.linalg.norm(nm))
                    g_ = {'n': (Rk.T @ (nm / ln_)).tolist(), 'd': float(sd_['c']) / ln_, 'z': (Rk.T @ np.array([0.0, 0.0, 1.0 if sd_['side'] == 'top' else -1.0])).tolist()}
                    if not any(abs(float(np.dot(g_['n'], h_['n']))) > 0.999 and abs(abs(g_['d']) - abs(h_['d'])) < 0.2 for h_ in planes):
                        planes.append(g_)
            if planes:
                b6 = onto_planes(body, planes, log)
                g6 = near_share(b6, pts)
                if any(g_['done'] for g_ in planes) and g6 > best - 0.005:
                    body, best = b6, max(best, g6)
                else:
                    planes = []
            planes = [g_ for g_ in planes if g_['done']]
    except Exception as e:
        log(f'faces onto the scan\'s planes: {str(e)[:100]}')
        planes = []
    # 2.116.3: round holes that run along none of the three sides' directions (a tapped hole in a sloping face): no
    # side's levels can hold them, so they are cut from the finished part as the build along one direction cuts them
    slant = []
    try:
        if 'slantholes' not in os.environ.get('OAK_OFF', ''):
            import cadquery as cq
            cands = []
            for k in sorted(ms):
                Rk = np.asarray(ms[k]['R'], float)
                for h in S.thread_holes(ms[k]) + S.side_holes(ms[k], lambda s_: None):
                    cands.append({'p': Rk.T @ np.asarray(h['p'], float), 'a': Rk.T @ np.asarray(h['a'], float), 'r': float(h['r']), 'len': float(h['len']),
                                  'through': bool(h['through']), 'thread': bool(h.get('thread'))})
            if cands:
                Pd, Nd = S.sample(last['T'], last['N'], last['A'], 400000, seed=7)[:2]
                Pd, Nd = Pd @ np.asarray(last['R'], float), Nd @ np.asarray(last['R'], float)
                per_ = float(last['A'].sum()) / len(Pd)
                flat_ = [(f, np.array(f.normalAt().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
            for h in sorted(cands, key=lambda h: not h['thread']):   # (a tapped hole is measured best as one)
                p_, a_, r_ = h['p'], h['a'], h['r']
                if os.environ.get('OAK_LOGF'):
                    log(f"   hole seen: at {np.round(p_, 1)} along {np.round(a_, 2)} r {r_:.2f} len {h['len']:.1f} {'tapped' if h['thread'] else ''} in the part {body.isInside(cq.Vector(*(p_ + 0.5 * min(h['len'], 6.0 * r_) * a_).tolist()))}")
                open_ = not body.isInside(cq.Vector(*(p_ + 0.5 * min(h['len'], 6.0 * r_) * a_).tolist()))
                if open_:                                    # the hole is in the part already, one of a side's own. As a round hole?
                    if h['thread'] or 'redrill' in os.environ.get('OAK_OFF', ''):
                        continue
                    round_ = False
                    for f in body.Faces():
                        if f.geomType() == 'CYLINDER':
                            try:
                                from OCP.BRepAdaptor import BRepAdaptor_Surface
                                cy = BRepAdaptor_Surface(f.wrapped).Cylinder()      # (the face's surface may be a trimmed one)
                            except Exception:
                                continue
                            ad, al = cy.Axis().Direction(), cy.Axis().Location()
                            ad, al = np.array([ad.X(), ad.Y(), ad.Z()]), np.array([al.X(), al.Y(), al.Z()])
                            if abs(float(ad @ a_)) > 0.999 and np.linalg.norm(np.cross(p_ - al, ad)) < 0.25 * r_ + 0.15 and abs(cy.Radius() - r_) < 0.25 * r_ + 0.1:
                                round_ = True
                                break
                    if round_:
                        continue
                # a hole is drilled square to the flat face it opens in: within 20 degrees of that, it is square to it
                v_ = cq.Vertex.makeVertex(*p_.tolist())
                at = [(float(-a_ @ n_), f, n_) for f, n_ in flat_ if float(-a_ @ n_) > 0.94 and f.distance(v_) < max(1.5, r_)]
                if h['len'] < 2.0 * r_:                      # (a dimple)
                    continue
                if not at:
                    f_ = None
                else:
                    _, f_, n_ = max(at, key=lambda q: q[0])
                    a_ = -n_
                # its centre and size from the scan's points round that axis
                d_ = Pd - p_
                t_ = d_ @ a_
                rho = np.linalg.norm(d_ - np.outer(t_, a_), axis=1)
                e1, e2 = S._basis(a_)
                near = (t_ > 0.3) & (t_ < h['len'] + r_) & (rho < 1.8 * r_ + 0.5)
                c_ = p_.copy()
                for _ in range(3):
                    d_ = Pd[near] - c_
                    u_, w_ = d_ @ e1, d_ @ e2
                    rr_ = np.hypot(u_, w_)
                    kp = np.abs(rr_ - r_) < 0.3 * r_ + 0.2
                    if kp.sum() < 20:
                        break
                    sol = np.linalg.lstsq(np.c_[2 * u_[kp], 2 * w_[kp], np.ones(int(kp.sum()))], (u_ * u_ + w_ * w_)[kp], rcond=None)[0]
                    c_ = c_ + sol[0] * e1 + sol[1] * e2
                    r_ = float(np.median(np.hypot(u_[kp] - sol[0], w_[kp] - sol[1])))
                if f_ is not None:                           # the mouth: where the axis meets the face
                    q_ = np.array(f_.Center().toTuple())
                    c_ = c_ + float((q_ - c_) @ n_) / float(a_ @ n_) * a_
                d_ = Pd - c_
                t_ = d_ @ a_
                rho = np.linalg.norm(d_ - np.outer(t_, a_), axis=1)
                fl = (rho < 0.55 * r_) & (t_ > 0.5 * r_) & (t_ < h['len'] + 2.0 * r_ + 2.0) & (np.abs(Nd @ a_) > 0.5)
                wall = (np.abs(rho - r_) < 0.3 * r_ + 0.2) & (t_ > 0) & (t_ < h['len'] + 2.0 * r_ + 2.0)
                if fl.sum() * per_ >= 0.3 * math.pi * (0.55 * r_) ** 2:
                    ln_, thr = float(np.median(t_[fl])), False
                elif open_:                                  # through: to the flat face it comes out of
                    if f_ is None or wall.sum() <= 20:
                        continue
                    ln_ = float(np.percentile(t_[wall], 98))
                    far_ = [float((np.array(f.Center().toTuple()) - c_) @ a_) for f, n2 in flat_ if float(a_ @ n2) > 0.999
                            and f.distance(cq.Vertex.makeVertex(*(c_ + float((np.array(f.Center().toTuple()) - c_) @ a_) * a_).tolist())) < r_ + 1.0]
                    far_ = [t for t in far_ if abs(t - ln_) < 1.0]
                    if not far_:
                        continue
                    ln_, thr = min(far_, key=lambda t: abs(t - ln_)), True
                else:
                    ln_ = float(np.percentile(t_[wall], 98)) if wall.sum() > 20 else h['len']
                    steps = np.arange(0.5, 60.0, 0.5)
                    out_ = [s_ for s_ in steps if not body.isInside(cq.Vector(*(c_ + (ln_ + s_) * a_).tolist()))]
                    thr = bool(out_ and out_[0] <= 1.5 * r_ + 3.0)
                    if thr:
                        ln_ += out_[0] + 0.5
                if os.environ.get('OAK_LOGF'):
                    log(f"      as cut: at {np.round(c_, 1)} along {np.round(a_, 2)} r {r_:.2f} len {ln_:.1f} through {thr} floor {fl.sum() * per_:.1f} mm2 wall {wall.sum()}")
                if ln_ < 2.0 * r_ or not 0.8 <= r_ <= 15.0:
                    continue
                mid_ = c_ + 0.5 * ln_ * a_
                same_ = [o for o in slant if abs(float(a_ @ o['a'])) > 0.9 and np.linalg.norm(np.cross(mid_ - o['p'], o['a'])) < o['r'] + r_
                         and -0.25 * ln_ < float((mid_ - o['p']) @ o['a']) < o['len'] + 0.25 * ln_]
                if same_:                                    # the same hole again
                    for o in same_:
                        # seen from the face at its other end too, as wide and as deep: it is drilled through (a few
                        # points of noise at its bottom had made it a blind hole a hair short of the far face, and
                        # its cut was then refused: the Voron rear bed mount lost one of its four front holes)
                        L_ = float((c_ - o['p']) @ o['a'])
                        if f_ is not None and not o['through'] and float(a_ @ o['a']) < -0.9 and abs(r_ - o['r']) < 0.15 * o['r'] and abs(L_ - o['len']) < 1.0 + 0.1 * o['len'] and abs(ln_ - o['len']) < 1.0 + 0.1 * o['len']:
                            o.update({'len': L_, 'through': True})
                            log(f"hole of d {2 * o['r']:.2f} seen from both its ends: drilled through, {L_:.1f} long")
                    continue
                if open_ and f_ is None:
                    continue
                slant.append({'p': c_, 'a': a_, 'r': r_, 'len': ln_, 'through': thr, 'thread': h['thread'], 'sq': f_ is not None, **({'plug': 1.45 * r_ + 0.3} if open_ else {})})
            for h in list(slant):                            # two holes that face each other on one line and meet: one hole, drilled through
                for o in slant:
                    if o is h or h.get('gone') or o.get('gone') or float(h['a'] @ o['a']) > -0.96 or abs(h['r'] - o['r']) > 0.25 * o['r']:
                        continue
                    ax_ = o['p'] - h['p']
                    L_ = float(np.linalg.norm(ax_))
                    ax_ = ax_ / max(L_, 1e-9)
                    if float(ax_ @ h['a']) > 0.96 and L_ < h['len'] + o['len'] + 1.0:
                        h.update({'a': ax_, 'len': L_, 'r': 0.5 * (h['r'] + o['r']), 'through': True, 'thread': h['thread'] or o['thread']})
                        o['gone'] = True
                        log(f"two holes of d {2 * h['r']:.2f} face each other on one line and meet: one hole through, {L_:.1f} long")
                        break
            slant = [h for h in slant if not h.get('gone')]
            if slant:
                b7 = cut_side_holes(body, slant, log)
                slant = [h for h in slant if h.get('cut')]
                g7 = near_share(b7, pts)
                if slant and b7.isValid() and len(b7.Solids()) == 1 and g7 > best - 0.005:
                    log(f"{len(slant)} round holes that no side's levels hold, each square to the face it opens in: " + ', '.join(f"d {2 * h['r']:.2f} x {h['len']:.1f}" + (' (tapped)' if h['thread'] else '') for h in slant) + f', {len(body.Faces())} -> {len(b7.Faces())} faces')
                    body, best = b7, max(best, g7)
                else:
                    slant = []
    except Exception as e:
        log(f'holes along none of the sides: {str(e)[:100]}')
        slant = []
    slopes = []
    try:
        if len(body.Faces()) > SLOPE_FACES:
            raise ValueError('not looked for on a body of so many faces')
        Ps, Ns = S.sample(last['T'], last['N'], last['A'], 24000, seed=11)[:2]
        Ps, Ns = Ps @ np.asarray(last['R'], float), Ns @ np.asarray(last['R'], float)
        b8, slopes = slope_cuts(body, Ps, Ns, float(last['A'].sum()) / len(Ps), lambda b_: near_share(b_, pts, 4000), log)
        if slopes:
            body, best = b8, max(best, near_share(b8, pts))
    except Exception as e:
        log(f'sloping faces inside the part: {str(e)[:100]}')
        slopes = []
    for g_ in turns3:                                        # 2.168: each turned seat cut as one shape
        try:
            c_ = {'seat': g_['seat']}
            v7 = body.Volume()
            b7 = cut_boxes(body, [c_], log)
            if g_.get('early') and b7.Volume() > v7 - 1.0:   # (it is cut already, and nothing was drawn anew since)
                slopes = list(slopes) + [c_]
            elif c_.get('cut') and near_share(b7, pts) > best - 0.005:
                body, slopes, best = b7, list(slopes) + [c_], max(best, near_share(b7, pts))
            else:
                log('a turned seat lying in the part: its cut is not kept')
        except Exception as e:
            log(f'turned seat: {str(e)[:100]}')
    try:                                                     # 2.154: nut seats that a side drew round
        Pf, Nf = S.sample(last['T'], last['N'], last['A'], 300000, seed=13)[:2]
        b9, fs_ = flat_seats(body, Pf @ np.asarray(last['R'], float), Nf @ np.asarray(last['R'], float), log)
        if fs_ and near_share(b9, pts) > best - 0.005:
            body, slopes = b9, list(slopes) + fs_
        b9, we_ = wide_ends(body, Pf @ np.asarray(last['R'], float), Nf @ np.asarray(last['R'], float), log)
        if we_ and near_share(b9, pts) > best - 0.005:
            body, slopes = b9, list(slopes) + we_
        b9, sh_ = small_holes(body, Pf @ np.asarray(last['R'], float), Nf @ np.asarray(last['R'], float), log)
        if sh_ and near_share(b9, pts) > best - 0.005:
            body, slopes = b9, list(slopes) + sh_
        R9 = np.asarray(last['R'], float)
        b9, lr_ = lip_room(body, Pf @ R9, Nf @ R9, float(last['A'].sum()) / len(Pf), log)
        if lr_ and near_share(b9, pts) > near_share(body, pts) + 0.002:
            body, slopes = b9, list(slopes) + lr_
        b9, bb_ = ball_boss(body, Pf @ R9, Nf @ R9, float(last['A'].sum()) / len(Pf), log)
        if bb_ and near_share(b9, pts) > near_share(body, pts) - 0.002:
            body, slopes = b9, list(slopes) + bb_
        b9, fr_ = foot_round(body, Pf @ R9, Nf @ R9, float(last['A'].sum()) / len(Pf), log)
        if fr_ and near_share(b9, pts) > near_share(body, pts) - 0.002:
            body, slopes = b9, list(slopes) + fr_
    except Exception as e:
        log(f"nut seats: {str(e)[:100]}")
    # 2.98: rounds last, on the finished part. The edges the scan shows rounded are measured; the kernel rounds those
    # it can, biggest first, and the rest stay sharp and are named with their size (race bracket: most refusals are a
    # very short edge next to the end of the rounded one).
    rounds = []
    try:
        if 'siderounds' not in os.environ.get('OAK_OFF', ''):
            dense = S.sample(last['T'], last['N'], last['A'], 400000, seed=3)[0] @ np.asarray(last['R'], float)
            rounds = group_rounds(find_square_rounds(body, dense, log))
            if rounds:
                # one size at a time, and a size stays only when nearly all of its edges could be rounded: a part with
                # some of its like edges round and the rest sharp is not what anyone drew
                b4, t_r = body, time.time()
                for g in rounds:
                    if time.time() - t_r > 60:
                        g['built'], g['done'] = 0, []
                        continue
                    b5 = round_edges(b4, [g], log, 30.0, 0.8)
                    if g['built'] >= 0.8 * len(g['at']):
                        b4 = b5
                    else:
                        g['built'], g['done'] = 0, []
                g4 = near_share(b4, pts)
                n_b = sum(g['built'] for g in rounds)
                log(f"rounds: {n_b} of {sum(len(g['at']) for g in rounds)} edges rounded, {len(body.Faces())} -> {len(b4.Faces())} faces, scan within 0.3 mm {100 * g4:.1f} % ({100 * best:.1f} %)")
                if n_b and b4.isValid() and len(b4.Solids()) == 1 and g4 > best - 0.005:
                    body, best = b4, g4
                else:
                    for g in rounds:
                        g['built'] = 0
    except Exception as e:
        log(f'rounds: {str(e)[:120]}')
        for g in rounds:
            g['built'] = 0
    body = mended(body, log, 'the part from its sides')       # 2.138.1: as the levels build (the spool holder: 86 % close, dropped for one face)
    world = export(body, np.eye(3), step, stl)
    plain = [r for r in sides if 'layers' not in r]
    lays = [r for r in sides if 'layers' in r]
    circles = sorted(round(2 * float(p[2]), 2) for r in sides for c in r['chains'] for p in c['pieces'] if p[0] == 'circle')
    info = {'axis': ''.join(r['axis'] for r in sides), 'sides': len(sides), 'cell': last['info']['cell'], 'on_level': 1.0, 'near03': round(float(best), 4),
            'levels': [sum(len(r['top']) for r in plain), sum(len(r['bot']) for r in plain)], 'regions': sum(len(r['layers' if 'layers' in r else 'regions']) for r in sides),
            'layers': ''.join(r['axis'] for r in lays), 'layer_planes': sum(len(r['levels']) for r in lays),
            'surface_bodies': sum(len(r.get('lpatch') or {}) for r in lays),
            'bodies_left_out': sum(int(r.get('left_out') or 0) for r in lays),
            'valid': sound(world, step) and len(world.Solids()) == 1, 'volume': round(float(world.Volume()), 1), 'round_holes': circles,
            'side_holes': [], 'rounds': [{'r': g['r'], 'edges': g['built']} for g in rounds if g.get('built')],
            'rounds_seen': [{'r': g['r'], 'inside': g['inside'], 'edges': len(g['at']), 'built': g.get('built') or 0, 'mm': g['len']} for g in rounds],
            'drafts': [], 'warp': max([r['warp'] for r in plain] + [0.0]),
            'drawn_as_cells': sum(r['raw_chains'] for r in sides), 'regions_merged': sum(r['regions_merged'] for r in sides), **structure(world)}
    # what was left out or simplified on purpose, in plain words (the honest list that goes with the part)
    out_ = []
    for g in rounds:
        if not g.get('built'):
            out_.append(f"{len(g['at'])} rounded {'inside' if g['inside'] else 'outside'} edges of r {g['r']:.2f} ({g['len']:.0f} mm) drawn sharp")
    sh_ = sum(float(r.get('sharp_mm2') or 0) for r in lays)
    if sh_:
        out_.append(f'rounds where faces meet walls drawn as sharp corners (about {sh_:.0f} mm2 seen from above and below)')
    fl_ = sum(len(r.get('flat_instead') or []) for r in lays)
    if fl_:
        out_.append(f'{fl_} sloping or curved faces drawn flat')
    if info['bodies_left_out']:
        out_.append(f"{info['bodies_left_out']} ribs, bosses or sloping faces could not be joined and are missing")
    raw_ = sum(r['raw_chains'] for r in (lays or sides))       # (with a layers side, that side's outlines are the part's)
    if raw_:
        out_.append(f"{raw_} outline pieces follow the scan instead of clean lines and arcs")
    mk_ = sum(sum(r.get('marks') or []) for r in sides)
    if mk_:
        out_.append(f'pressed-in lettering or marks ({mk_:.0f} mm2)')
    info['left_out'] = out_
    for k_, n_ in (('wide', 'wide_ends'), ('room', 'lip_rooms'), ('boss', 'ball_bosses'), ('foot', 'round_feet'), ('hole', 'small_holes'), ('depth', 'hole_depths')):   # 2.204: said in the answer
        if any(g_.get('made') == k_ for g_ in slopes or []):
            info[n_] = sum(1 for g_ in slopes if g_.get('made') == k_)
    pts_ = [_pattern_info(r, q) for r in sides for q in r.get('patterns') or []]
    if pts_:
        info['patterns'] = pts_
    if any(r.get('mirror') for r in sides):
        info['mirror'] = max(len(r.get('mirror') or []) for r in sides)
    if design and info['valid']:
        try:
            info['names'] = write_design_sides(design, sides, scan, [g for g in rounds if g.get('built')], planes, slant, slopes)
            info['design'] = design
        except Exception as e:                               # the part is still built
            log(f'design not saved ({e})')
        if info.get('design') and 'featurelist' not in os.environ.get('OAK_OFF', '') and int(info.get('faces') or 0) <= 400:
            # 2.134: the sides build as features too (each side a body of its own, the part what all of them hold).
            # 2.134.1: not for a build of very many faces (a plate with a free-form bulge, 1,396 faces: building its
            # sides again from the list to check it, in up to six orders, took over twenty minutes)
            # 2.157.1: up to 400 faces (was 300: the Prusa X carriage back, 351 faces, got none; its list takes 25 s)
            try:
                import oak_features
                _in_case(step, info)
                ft = oak_features.write(design, design[:-3] + '-features.json', step, log)
                if ft and not (ft.get('check') or {}).get('same'):
                    os.remove(ft['file'])
                    log(f"feature list not kept ({ft.get('check')})")
                elif ft:
                    info['features'] = ft
            except Exception as e:
                log(f'feature list not written ({e})')
            _in_case(step)
    if hullp:                                                # 2.137: how well the part holds the sloping faces the whole scan lies under
        info['hull'] = bool(hull)
        info['hull_planes'] = len(hullp)
        try:
            on_ = np.zeros(len(pts), bool)
            for g_ in hullp:
                on_ |= np.abs(pts @ np.asarray(g_['n'], float) - float(g_['d'])) < 0.15
            info['hull_share'] = round(float(on_.mean()), 3)   # (of the scan's surface)
            if on_.sum() >= 40:
                info['hull_near'] = round(float(near_share(body, pts[on_])), 3)
        except Exception as e:
            log(f'planes the whole part lies under, measured: {str(e)[:80]}')
    info['seconds'] = round(time.time() - t0, 1)
    return info


def closeness(body, m, n=1500, tol=0.3):
    """The share of the scan (n points spread over its surface) within 0.3 mm of the body, both in the build's axes."""
    import cadquery as cq
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.BRepExtrema import BRepExtrema_DistShapeShape
    from OCP.gp import gp_Pnt
    T, A = m['T'], m['A']
    rng = np.random.default_rng(7)
    pick = rng.choice(len(T), size=min(n, len(T)), p=A / A.sum())
    hit = 0
    skin = cq.Compound.makeCompound(body.Faces()).wrapped    # the faces alone: inside the solid is not "on" it
    for x, y, z in T[pick].mean(1):
        d = BRepExtrema_DistShapeShape(BRepBuilderAPI_MakeVertex(gp_Pnt(float(x), float(y), float(z))).Vertex(), skin)
        hit += d.IsDone() and d.Value() < tol
    return hit / len(pick)


def _inside_pts(body, P, want=None, any_=False):
    """Which of the scan's points P lie inside the body, more than 0.45 mm from its faces, and which lie that far from
    them at all (none inside when nearly half of them lie that far: not this body with things cut out of it)."""
    import cadquery as cq
    S = _S()
    v, t = body.tessellate(0.05, 0.3)
    Tb = np.array([[q.x, q.y, q.z] for q in v])[np.array(t)]
    Nb, Ab = S.normals_areas(Tb)
    B, _ = S.sample(Tb, Nb, Ab, int(min(1500000, max(20000, Ab.sum() / 0.03))), seed=5)
    g, o = 0.5, np.minimum(B.min(0), P.min(0)) - 1.0
    kb = np.floor((B - o) / g).astype(np.int64)
    dim = np.floor((np.maximum(B.max(0), P.max(0)) + 1.0 - o) / g).astype(np.int64) + 2
    key = (kb[:, 0] * dim[1] + kb[:, 1]) * dim[2] + kb[:, 2]
    order = np.argsort(key, kind='stable')
    key, B = key[order], B[order]
    kp = np.floor((P - o) / g).astype(np.int64)
    d2 = np.full(len(P), 9.0)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                kq = ((kp[:, 0] + dx) * dim[1] + kp[:, 1] + dy) * dim[2] + kp[:, 2] + dz
                lo_, hi_ = np.searchsorted(key, kq, 'left'), np.searchsorted(key, kq, 'right')
                for c in range(int((hi_ - lo_).max()) if len(kq) else 0):
                    w = np.where(lo_ + c < hi_)[0]
                    if not len(w):
                        break
                    d2[w] = np.minimum(d2[w], ((P[w] - B[lo_[w] + c]) ** 2).sum(1))
    far = d2 > 0.45 ** 2
    ins = np.zeros(len(P), bool)
    if far.sum() > 0.45 * len(P) and not any_:               # (any_: P is a chosen few of the points, not the scan)
        return ins, far
    idx = np.where(far if want is None else far & want)[0]   # (want: only these are asked about)
    if len(idx):
        # inside = a ray from the point crosses the body's skin an odd number of times. Counted on the skin's triangles,
        # along a direction that lies in no face of a part built square (asking the kernel point by point cost the
        # race bracket over a minute)
        a_, b_ = 0.3711, 0.2173
        Rz = np.array([[math.cos(a_), -math.sin(a_), 0.0], [math.sin(a_), math.cos(a_), 0.0], [0.0, 0.0, 1.0]])
        Rx = np.array([[1.0, 0.0, 0.0], [0.0, math.cos(b_), -math.sin(b_)], [0.0, math.sin(b_), math.cos(b_)]])
        Rr = Rx @ Rz
        Q, Tr = P[idx] @ Rr.T, Tb @ Rr.T
        A2, B2, C2 = Tr[:, 0], Tr[:, 1], Tr[:, 2]
        den = (B2[:, 1] - C2[:, 1]) * (A2[:, 0] - C2[:, 0]) + (C2[:, 0] - B2[:, 0]) * (A2[:, 1] - C2[:, 1])
        ok = np.abs(den) > 1e-12
        A2, B2, C2, den = A2[ok], B2[ok], C2[ok], den[ok]
        cnt = np.zeros(len(Q), np.int64)
        for s0 in range(0, len(Q), 256):
            q = Q[s0:s0 + 256]
            u = ((B2[:, 1] - C2[:, 1])[None] * (q[:, 0, None] - C2[None, :, 0]) + (C2[:, 0] - B2[:, 0])[None] * (q[:, 1, None] - C2[None, :, 1])) / den[None]
            v = ((C2[:, 1] - A2[:, 1])[None] * (q[:, 0, None] - C2[None, :, 0]) + (A2[:, 0] - C2[:, 0])[None] * (q[:, 1, None] - C2[None, :, 1])) / den[None]
            w = 1.0 - u - v
            hit = (u >= 0) & (v >= 0) & (w >= 0)
            z = u * A2[None, :, 2] + v * B2[None, :, 2] + w * C2[None, :, 2]
            cnt[s0:s0 + 256] = (hit & (z > q[:, 2, None])).sum(1)
        ins[idx] = cnt % 2 == 1
    return ins, far


SLOPE_MM2 = 20.0     # a sloping flat face of the scan inside the body counts from this area on
SLOPE_FACES = 300    # not looked for on a body of more faces (the race bracket's 1,122-face levels build: minutes, for nothing)
SLOPE_SMALL = 8.0    # (2.196: from this area on, with a bar on the gain that goes with the face's size)
SLOPE_GAIN = 0.003   # and its cut stays when the part comes this much closer to the scan


def gap_cuts(body, rec, P, Np, per, score, log=lambda s: None):
    """2.155: two ears on one axis. Drawn along that axis both ears are one outline pushed straight through, and the
    gap between them is hidden from that side (a Prusa extruder idler: its two ears came out as one barrel). The scan
    shows it all the same: its points P (the ways they look Np, each standing for per mm2, in the levels' frame) that
    lie INSIDE the body on flat faces square to the axis are the faces the ears turn to each other, one looking up at
    height a, one looking down at b above it. A region of the plan that these faces cover is air between a and b: its
    outline is cut away there. Kept when the body stays one sound solid and comes closer to the scan
    (score(body) -> share within 0.3 mm). Returns (body, gaps: [{'regions', 'lo', 'hi'}])."""
    if 'gapcuts' in os.environ.get('OAK_OFF', ''):
        return body, []
    import cadquery as cq
    flat = np.abs(Np[:, 2]) > 0.95
    ins, _ = _inside_pts(body, P, want=flat)
    B, up = P[ins], Np[ins, 2] > 0
    if len(B) * per < 10.0:
        return body, []
    def levels(Z):                                           # heights that hold at least 5 mm2 of such faces
        out = []
        if len(Z):
            h, e = np.histogram(Z, bins=np.arange(Z.min() - 0.3, Z.max() + 0.5, 0.1))
            hs = h + np.r_[h[1:], 0] + np.r_[0, h[:-1]]
            while hs.max() * per >= 5.0:
                k = int(hs.argmax())
                z_ = Z[np.abs(Z - (e[k] + 0.05)) < 0.2]
                out.append(round(float(np.median(z_)), 2))
                hs[max(k - 3, 0):k + 4] = 0
        return out
    los, his = levels(B[up, 2]), levels(B[~up, 2])
    gaps, s0 = [], score(body)
    for a in sorted(los):
        for b in sorted(his):
            if b < a + 0.8:
                continue
            if any(a < q < b for q in los + his if q not in (a, b)) and any(a < q < b - 0.01 and q > a + 0.01 for q in his):   # (the nearest face above: one gap at a time)
                continue
            rs = []
            for r, (t, bt) in enumerate(rec['regions']):
                z0, z1 = _span_of(rec, r)
                if not (z0 < a - 0.3 and z1 > b + 0.3) or any(r in g['regions'] and g['lo'] < b and g['hi'] > a for g in gaps):
                    continue
                try:
                    pr = _patch_solid(rec, r, a, b)
                    area = pr.Volume() / (b - a)
                    if area < 4.0:
                        continue
                    bb = pr.BoundingBox()
                    # (points within 0.45 mm of the body's walls do not count as inside: that band along the outline is not seen)
                    area = max(area - 0.45 * (pr.Area() - 2.0 * area) / (b - a), 0.3 * area)
                    seen = []
                    for sel, zf in ((up, a), (~up, b)):
                        q = B[sel & (np.abs(B[:, 2] - zf) < 0.25) & (B[:, 0] > bb.xmin) & (B[:, 0] < bb.xmax) & (B[:, 1] > bb.ymin) & (B[:, 1] < bb.ymax)]
                        if len(q) > 4000:
                            q = q[np.random.default_rng(3).choice(len(q), 4000, replace=False)]
                        n_in = sum(1 for v in q if pr.isInside(cq.Vector(float(v[0]), float(v[1]), 0.5 * (a + b))))
                        tot = (sel & (np.abs(B[:, 2] - zf) < 0.25) & (B[:, 0] > bb.xmin) & (B[:, 0] < bb.xmax) & (B[:, 1] > bb.ymin) & (B[:, 1] < bb.ymax)).sum()
                        seen.append(n_in / max(len(q), 1) * tot * per / area)
                    # one face covers the region and the other is there (another side's pocket may have laid part of one bare already)
                    if max(seen) >= 0.6 and min(seen) >= 0.15:
                        rs.append(r)
                except Exception:
                    continue
            def channel():
                # 2.173: the gap takes up only part of a region (a channel for a cable tie, right through the part): the
                # two faces themselves give its outline in plan, a rectangle; where an end of it lies at the part's
                # skin it runs out through it
                if 'gapchannel' in os.environ.get('OAK_OFF', ''):
                    return None
                qa, qb = B[up & (np.abs(B[:, 2] - a) < 0.25)][:, :2], B[~up & (np.abs(B[:, 2] - b) < 0.25)][:, :2]
                if os.environ.get('OAK_GDBG'): log(f'GDBG {a} {b} faces {len(qa) * per:.1f} {len(qb) * per:.1f} mm2')
                if min(len(qa), len(qb)) * per < 2.0:
                    return None
                U = np.vstack([qa, qb])
                o_ = U.min(0) - 0.5                           # where both faces lie over each other, the biggest patch of it
                sh_ = tuple(np.ceil((U.max(0) + 0.5 - o_) / 0.25).astype(int)[::-1] + 1)
                ga, gb = np.zeros(sh_, bool), np.zeros(sh_, bool)
                for q, g_ in ((qa, ga), (qb, gb)):
                    ij = np.floor((q - o_) / 0.25).astype(int)
                    g_[ij[:, 1], ij[:, 0]] = True
                S_ = _S()
                cl, n_ = components(np.where(S_.dilate(ga, 1) & S_.dilate(gb, 1), 0, -1))
                if not n_:
                    return None
                big = cl == int(np.bincount(cl[cl >= 0]).argmax())
                kk = big[np.floor((U[:, 1] - o_[1]) / 0.25).astype(int), np.floor((U[:, 0] - o_[0]) / 0.25).astype(int)]
                qa, qb = qa[kk[:len(qa)]], qb[kk[len(qa):]]
                U = U[kk]
                if min(len(qa), len(qb)) * per < 2.0:
                    return None
                x0, y0 = np.percentile(U, 0.5, axis=0)
                x1, y1 = np.percentile(U, 99.5, axis=0)
                if min(x1 - x0, y1 - y0) < 0.8 or (x1 - x0) * (y1 - y0) < 4.0:
                    return None
                gx, gy = max(1, int((x1 - x0) / 0.25)), max(1, int((y1 - y0) / 0.25))
                for q in (qa, qb):                           # both faces over the whole rectangle
                    k = (q[:, 0] >= x0) & (q[:, 0] <= x1) & (q[:, 1] >= y0) & (q[:, 1] <= y1)
                    ij = np.c_[np.minimum(((q[k, 0] - x0) / (x1 - x0) * gx).astype(int), gx - 1), np.minimum(((q[k, 1] - y0) / (y1 - y0) * gy).astype(int), gy - 1)]
                    if os.environ.get('OAK_GDBG'): log(f'GDBG rect {x0:.2f} {x1:.2f} {y0:.2f} {y1:.2f} fill {len(np.unique(ij[:, 0] * gy + ij[:, 1])) / (gx * gy):.2f}')
                    if len(np.unique(ij[:, 0] * gy + ij[:, 1])) < 0.7 * gx * gy:
                        return None
                lo, hi = [float(x0), float(y0), float(a)], [float(x1), float(y1), float(b)]
                zm, opens = 0.5 * (a + b), 0
                for ax_, (c0, c1) in enumerate(((x0, x1), (y0, y1))):
                    for end, c in ((0, c0), (1, c1)):
                        out_ = 0                                 # (all along that end: a hole of the part beside it is no way out)
                        for f_ in (0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92):
                            pt = [x0 + f_ * (x1 - x0), y0 + f_ * (y1 - y0), zm]
                            pt[ax_] = c + (0.7 if end else -0.7)
                            out_ += not body.isInside(cq.Vector(*pt))
                        if out_ >= 6:
                            (hi if end else lo)[ax_] = c + (2.0 if end else -2.0)
                            opens += 1
                if not opens:
                    return None
                for c_ in rec.get('cuts') or []:             # it ends where another side's pocket ends, when within 0.05 (no hair-thin strip)
                    if isinstance(c_.get('lo'), (list, tuple)) and isinstance(c_.get('hi'), (list, tuple)) and len(c_['lo']) == 3:
                        for i_ in range(3):
                            for e_ in (lo, hi):
                                for v_ in (c_['lo'][i_], c_['hi'][i_]):
                                    if 1e-9 < abs(e_[i_] - v_) < 0.05:
                                        e_[i_] = float(v_)
                return {'lo': [round(v, 7) for v in lo], 'hi': [round(v, 7) for v in hi]}
            def boxed(why):
                nonlocal body, s0
                bx = channel()
                if bx is None:
                    return False
                try:
                    nb_ = body.cut(cq.Solid.makeBox(*(bx['hi'][i] - bx['lo'][i] for i in range(3)), cq.Vector(*bx['lo']))).clean()
                    s2 = score(nb_) if nb_.isValid() and len(nb_.Solids()) == 1 else -1.0
                except Exception:
                    return False
                if s2 > s0 + 0.002 and 0 < nb_.Volume() < body.Volume():
                    log(f"a channel through the part between two flat faces that the scan shows inside it, from {a:.2f} to {b:.2f}: a box {bx['hi'][0] - bx['lo'][0]:.1f} x {bx['hi'][1] - bx['lo'][1]:.1f} cut out, {len(body.Faces())} -> {len(nb_.Faces())} faces, {round(100 * s0, 1)} -> {round(100 * s2, 1)} % of the scan within 0.3 mm")
                    body, s0 = nb_.Solids()[0], s2
                    gaps.append({'box': bx, 'lo': a, 'hi': b, 'regions': []})
                    return True
                return False
            if not rs:
                boxed('no region')
                continue
            g = {'regions': rs, 'lo': a, 'hi': b}
            try:
                nb = body.cut(_patch_solid(rec, rs, a, b)).clean()
                s1 = score(nb) if nb.isValid() and len(nb.Solids()) == 1 else -1.0
            except Exception:
                s1 = -1.0
            if not (s1 > s0 + 0.002 and 0 < nb.Volume() < body.Volume()) and boxed('region cut not kept'):
                continue
            if s1 > s0 + 0.002 and 0 < nb.Volume() < body.Volume():
                log(f"a gap hidden from this side, between two flat faces that the scan shows inside the part, from {a:.2f} to {b:.2f} ({b - a:.2f} wide): cut out of {len(rs)} region{'s' if len(rs) > 1 else ''}, {len(body.Faces())} -> {len(nb.Faces())} faces, {round(100 * s0, 1)} -> {round(100 * s1, 1)} % of the scan within 0.3 mm")
                body, s0 = nb.Solids()[0], s1
                gaps.append(g)
            else:
                log(f"a gap from {a:.2f} to {b:.2f} seen inside the part: its cut not kept ({round(100 * s0, 1)} -> {round(100 * s1, 1)} %)")
    return body, gaps


def flats_round(Q, Nq, cc, r):
    """A round hole whose wall is a few flat walls, all alike (a nut's hexagon, a square): the ways the scan's wall
    points look fall on n directions evenly round. Q, Nq: wall points and the way each looks, in the hole's plane.
    Returns (n, the way one wall looks, half the width across the flats, the middle) or None."""
    w = Q - cc
    d = np.hypot(*w.T)
    rad = (Nq * w).sum(1) / np.maximum(d, 1e-9) / np.maximum(np.hypot(*Nq.T), 1e-9)
    wide = (d > 0.8 * r) & (d < 1.3 * r + 0.2) & (rad < -0.7)    # (not the wall of a bolt hole inside a seat)
    if wide.sum() < 60:
        return None
    N2 = Nq[wide] / np.maximum(np.hypot(*Nq[wide].T), 1e-9)[:, None]
    th = np.arctan2(N2[:, 1], N2[:, 0])
    for n in (6, 4, 8):
        z = np.exp(1j * n * th).mean()
        if abs(z) < 0.9:
            continue
        ph = float(np.angle(z)) / n
        kq = np.round((th - ph) / (2 * math.pi / n)).astype(int) % n
        if min((kq == k).sum() for k in range(n)) < 6:       # every one of its walls is seen
            return None
        A, b = [], []
        for k in range(n):
            nk = np.array([math.cos(ph + 2 * math.pi * k / n), math.sin(ph + 2 * math.pi * k / n)])
            A.append([nk[0], nk[1], -1.0])
            b.append(float(np.median(w[wide][kq == k] @ nk)))
        sol = np.linalg.lstsq(np.array(A), np.array(b), rcond=None)[0]
        if np.abs(np.array(A) @ sol - np.array(b)).max() < 0.12 and 0.8 * r < sol[2] < 1.25 * r and math.hypot(sol[0], sol[1]) < 0.5:
            q = math.radians(15.0)                           # along the part's own directions when it nearly is
            if abs(ph - round(ph / q) * q) < math.radians(2.5):
                ph = round(ph / q) * q
            return n, ph, float(sol[2]), np.asarray(cc, float) + sol[:2]
        return None
    return None


def flat_seats(body, P, Np, log=lambda s: None):
    """2.154: a nut's seat. Traced on a side's map the six short walls of a nut trap pass for a circle, and two seats
    on one line (the nut's at one end of a bolt hole, the bolt head's at the other) are one outline to that side, so
    only one shape can be drawn for both. On the finished part: every round hole wall whose scan points (P, the ways
    they look Np, in the body's axes) lie on n flat walls, all alike, is cut to them over its own length, when the
    flats lie outside the round. Returns (body, cuts as cut_boxes takes them: {'poly': ...})."""
    if 'flatseats' in os.environ.get('OAK_OFF', ''):
        return body, []
    import cadquery as cq
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    seen, cuts = [], []
    flat = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    for f in body.Faces():
        if f.geomType() != 'CYLINDER':
            continue
        try:
            cy = BRepAdaptor_Surface(f.wrapped).Cylinder()
        except Exception:
            continue
        r = float(cy.Radius())
        if not 1.5 <= r <= 15.0:
            continue
        ad, al = cy.Axis().Direction(), cy.Axis().Location()
        a, o = np.array([ad.X(), ad.Y(), ad.Z()]), np.array([al.X(), al.Y(), al.Z()])
        j = int(np.argmax(np.abs(a)))
        if a[j] < 0:
            a = -a
        V = np.array([v.toTuple() for v in f.Vertices()])
        if len(V) < 2:
            continue
        o = o - (o @ a) * a                                  # the axis' point nearest the origin: one hole, one entry
        t0, t1 = float((V @ a).min()), float((V @ a).max())
        lev = [float(c_ @ a) for n_, c_ in flat if abs(float(n_ @ a)) > 0.999999]   # it ends on flat faces of the part: exactly there
        t0, t1 = (min(lev, key=lambda q: abs(q - t)) if lev and min(abs(q - t) for q in lev) < 0.05 else t for t in (t0, t1))
        if t1 - t0 < 1.0:
            continue
        if any(abs(float(a @ a2)) > 0.9999 and np.linalg.norm(o - o2) < 0.05 and abs(r - r2) < 0.02 and t0 < u1 and t1 > u0 for a2, o2, r2, u0, u1 in seen):
            continue
        seen.append((a, o, r, t0, t1))
        e1 = np.eye(3)[int(np.argmin(np.abs(a)))]
        e1 = e1 - (e1 @ a) * a
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)
        d = P - o
        t = d @ a
        pad = 0.15 if t1 - t0 > 1.5 else 0.0
        k = (t > t0 + pad) & (t < t1 - pad) & (np.abs(Np @ a) < 0.35)
        k[k] = np.linalg.norm(d[k] - np.outer(t[k], a), axis=1) < 1.5 * r + 0.5
        if k.sum() < 60:
            continue
        fr = flats_round(np.c_[d[k] @ e1, d[k] @ e2], np.c_[Np[k] @ e1, Np[k] @ e2], np.zeros(2), r)
        if fr is None:
            continue
        n, ph, half, c2 = fr
        reach = float(np.hypot(*c2)) + r                     # how far from the seat's middle the hole drawn there goes
        if reach > half / math.cos(math.pi / n) + 0.4:
            continue
        cen = o + c2[0] * e1 + c2[1] * e2
        u = math.cos(ph) * e1 + math.sin(ph) * e2
        u = np.where(np.abs(u) < 1e-9, 0.0, u)
        rc = half / math.cos(math.pi / n)
        if not all(body.isInside(cq.Vector(*(cen + 0.5 * (t0 + t1) * a + (max(reach, rc) + 0.3) * (math.cos(q) * e1 + math.sin(q) * e2)).tolist())) for q in ph + np.arange(2 * n) * math.pi / n):
            continue                                         # (a seat open to one side, or with no wall to speak of: left as it is)
        ends = []
        for te, way in ((t0, -1.0), (t1, 1.0)):              # past an end that opens to the air, not into a floor
            ring = [cen + (te + 0.3 * way) * a + 0.9 * r * (math.cos(q) * e1 + math.sin(q) * e2) for q in np.arange(6) * math.pi / 3 + 0.3]
            ends.append(0.5 if not any(body.isInside(cq.Vector(*q.tolist())) for q in ring) else 0.0)
        cuts.append({'poly': {'p': (cen + (t0 - ends[0]) * a).tolist(), 'a': a.tolist(), 'u': u.tolist(), 'n': int(n), 'af': 2.0 * half, 'len': float(t1 - t0 + ends[0] + ends[1]),
                              **({'plug': [round(max(reach, rc) + 0.15, 3), ends[0], float(t1 - t0)]} if reach > half + 0.03 else {})}, 'r': r, 'cen': cen, 't': (t0, t1)})
    one = []                                                 # (a seat drawn as several arcs: one seat)
    for g in cuts:
        if not any(abs(float(np.dot(g['poly']['a'], h['poly']['a']))) > 0.999 and np.linalg.norm(g['cen'] - h['cen'] - ((g['cen'] - h['cen']) @ np.asarray(h['poly']['a'])) * np.asarray(h['poly']['a'])) < 0.5
                   and g['t'][0] < h['t'][1] and g['t'][1] > h['t'][0] for h in one):
            one.append(g)
    cuts = one
    for g in cuts:                                           # nuts of one size are one size
        same = [h for h in cuts if h['poly']['n'] == g['poly']['n'] and abs(h['poly']['af'] - g['poly']['af']) < 0.12]
        g['af2'] = float(np.mean([h['poly']['af'] for h in same]))
    kept = []
    for g in cuts:
        c_ = g['poly']
        c_['af'] = round(g.pop('af2'), 3)
        r = g.pop('r')
        g.pop('cen'), g.pop('t')
        try:
            nb = seat_cut(cq, body, c_)
            n_ = c_['n']
            took = body.Volume() - nb.Volume()
            most = (n_ * math.tan(math.pi / n_) * (0.5 * c_['af']) ** 2 - math.pi * r * r) * c_['len']
            if nb.isValid() and len(nb.Solids()) == 1 and (c_.get('plug') or 0 < took) and abs(took) < 1.5 * abs(most) + 2.0 and len(nb.Faces()) <= len(body.Faces()) + n_ + 2:
                body = nb.Solids()[0]
                kept.append(g)
                log(f"a round hole of d {2 * r:.2f} is {n_} flat walls, all alike, in the scan (a nut's seat): cut to them, {c_['af']:.2f} across the flats, {c_['len']:.1f} long")
            else:
                log(f"a round hole of d {2 * r:.2f} that is {n_} flat walls in the scan: its cut not kept (valid {nb.isValid()}, {len(nb.Solids())} solids, {took:.1f} mm3 taken of {most:.1f}, {len(body.Faces())} -> {len(nb.Faces())} faces)")
        except Exception as e:
            log(f"a round hole of d {2 * r:.2f} that is flat walls in the scan: {str(e)[:80]}")
    return body, kept


def wide_ends(body, P, Np, log=lambda s: None):
    """2.204: a round hole that is wider at an end (a counterbore for a screw head or a nut), along any axis. A ring
    under a millimetre wide round a hole's mouth is too thin for a level of its own and passed for the rim of a
    rounded edge, so the hole was drawn with its narrow size over its whole length. On the finished part: for every
    round hole, the scan's walls (P, the ways they look Np, in the body's axes) that look at the hole's axis from
    further out than its own wall, where the body is solid. A steady wider radius that starts at an end of the hole and
    runs at least 0.75 mm is cut as a cylinder down to its shoulder. Holes of one size get one size and one depth.
    Returns (body, cuts as cut_boxes takes them: {'cyl': ...})."""
    if 'wideends' in os.environ.get('OAK_OFF', ''):
        return body, []
    import cadquery as cq
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    seen, cuts = [], []
    flat = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    ins = lambda q: body.isInside(cq.Vector(*np.asarray(q, float).tolist()))
    for f in body.Faces():
        if f.geomType() != 'CYLINDER':
            continue
        try:
            cy = BRepAdaptor_Surface(f.wrapped).Cylinder()
        except Exception:
            continue
        r = float(cy.Radius())
        if not 0.7 <= r <= 15.0:
            continue
        ad, al = cy.Axis().Direction(), cy.Axis().Location()
        a, o = np.array([ad.X(), ad.Y(), ad.Z()]), np.array([al.X(), al.Y(), al.Z()])
        if a[int(np.argmax(np.abs(a)))] < 0:
            a = -a
        V = np.array([v.toTuple() for v in f.Vertices()])
        if len(V) < 2:
            continue
        o = o - (o @ a) * a
        t0, t1 = float((V @ a).min()), float((V @ a).max())
        lev = [float(c_ @ a) for n_, c_ in flat if abs(float(n_ @ a)) > 0.999999]
        t0, t1 = (min(lev, key=lambda q: abs(q - t)) if lev and min(abs(q - t) for q in lev) < 0.05 else t for t in (t0, t1))
        if t1 - t0 < 2.0 or ins(o + 0.5 * (t0 + t1) * a):   # (too short to have a wider end, or no hole: a boss, a rounded corner)
            continue
        if any(abs(float(a @ a2)) > 0.9999 and np.linalg.norm(o - o2) < 0.05 and abs(r - r2) < 0.02 and t0 < u1 and t1 > u0 for a2, o2, r2, u0, u1 in seen):
            continue
        seen.append((a, o, r, t0, t1))
        e1 = np.eye(3)[int(np.argmin(np.abs(a)))]
        e1 = e1 - (e1 @ a) * a
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)
        d = P - o
        t = d @ a
        w = d - np.outer(t, a)
        rad = np.linalg.norm(w, axis=1)
        k = (t > t0 - 0.2) & (t < t1 + 0.2) & (np.abs(Np @ a) < 0.2) & (rad > r + 0.25) & (rad < 2.6 * r + 0.5)
        if k.sum() < 40:
            continue
        k[k] = -(w[k] * Np[k]).sum(1) / rad[k] > 0.9         # (a hole's wall looks at its axis)
        if k.sum() < 40:
            continue
        tk, rk, ang = t[k], rad[k], np.arctan2(w[k] @ e2, w[k] @ e1)
        n = int(math.ceil((t1 - t0) / 0.25))
        prof = np.full(n, np.nan)
        b_ = np.clip(np.floor((tk - t0) / 0.25).astype(int), 0, n - 1)
        for q in range(n):
            s_ = rk[b_ == q]
            if len(s_) >= 6 and np.percentile(s_, 90) - np.percentile(s_, 10) < 0.2:
                prof[q] = float(np.median(s_))
        for end, order in ((-1, range(n)), (1, range(n - 1, -1, -1))):
            run, gap = [], 0
            for q in order:
                if not np.isfinite(prof[q]):
                    gap += 1
                    if run or gap > 2:                       # (two bins at a rounded or chamfered mouth may be missing)
                        break
                    continue
                if not run or abs(prof[q] - np.median(prof[run])) < 0.1:
                    run.append(q)
                else:
                    break
            if len(run) * 0.25 < 0.75 or len(run) * 0.25 > (t1 - t0) - 0.75:
                continue
            rw = float(np.median(prof[run]))
            sel = np.isin(b_, run) & (np.abs(rk - rw) < 0.1)
            if sel.sum() < 30 or len(set(np.floor((ang[sel] + math.pi) / (math.pi / 6)).astype(int).tolist())) < 9:
                continue                                     # (walls three quarters of the way round, at least)
            te = float(np.percentile(tk[sel], 98) if end < 0 else np.percentile(tk[sel], 2))     # where the wider wall ends
            sh = (np.abs(Np @ a) > 0.9) & (rad > r + 0.1) & (rad < rw - 0.1) & (np.abs(t - te) < 0.5) & (np.sign(Np @ a) == end)
            if sh.sum() >= 6:                                # its shoulder: the flat ring between the two radii
                te = float(np.median(t[sh]))
            dp = abs((t1 if end > 0 else t0) - te)
            tm = 0.5 * ((t1 if end > 0 else t0) + te)
            if dp < 0.75 or sum(1 for q in np.arange(6) * math.pi / 3 + 0.3 if ins(o + tm * a + 0.5 * (r + rw) * (math.cos(q) * e1 + math.sin(q) * e2))) < 5:
                continue                                     # (the body is wide there already)
            te_ = t1 if end > 0 else t0
            ring = [o + (te_ + 0.3 * end) * a + 0.9 * r * (math.cos(q) * e1 + math.sin(q) * e2) for q in np.arange(6) * math.pi / 3 + 0.3]
            out_ = 0.5 if not any(ins(q) for q in ring) else 0.0     # past an end that opens to the air
            cuts.append({'end': end, 'at': te_, 'o': o, 'a': a, 'r0': r, 'rw': rw, 'dp': dp, 'out': out_})
    for g in cuts:                                           # one size, one depth for wider ends that are alike
        same = [h for h in cuts if abs(h['rw'] - g['rw']) < 0.12 and abs(h['r0'] - g['r0']) < 0.12]
        g['rw2'] = float(np.mean([h['rw'] for h in same]))
        same = [h for h in same if abs(h['dp'] - g['dp']) < 0.25]
        g['dp2'] = float(np.mean([h['dp'] for h in same]))
    kept = []
    for g in cuts:
        rw, dp = round(g['rw2'], 3), g['dp2']
        if abs(dp - round(dp * 20) / 20) <= 0.03:             # (a sampled face lies a few hundredths off: the depth to the nearest 0.05)
            dp = round(dp * 20) / 20
        a, end = g['a'], g['end']
        p0 = g['o'] + (g['at'] + g['out'] * end) * a
        c_ = {'p': p0.tolist(), 'a': (-end * a).tolist(), 'r': rw, 'len': float(dp + g['out'])}
        try:
            nb = body.cut(cq.Solid.makeCylinder(c_['r'], c_['len'], cq.Vector(*c_['p']), cq.Vector(*c_['a'])))
            took, most = body.Volume() - nb.Volume(), math.pi * (rw * rw - g['r0'] ** 2) * dp
            if nb.isValid() and len(nb.Solids()) == 1 and 0.5 * most < took < 1.2 * most + 1.0 and len(nb.Faces()) <= len(body.Faces()) + 3:
                body = nb.Solids()[0]
                kept.append({'cyl': c_, 'cut': True, 'made': 'wide'})
                log(f"a round hole of d {2 * g['r0']:.2f} is d {2 * rw:.2f} for {dp:.2f} mm at one end in the scan (a counterbore): cut so")
            else:
                log(f"a round hole of d {2 * g['r0']:.2f} that is wider at one end in the scan: its cut not kept (valid {nb.isValid()}, {len(nb.Solids())} solids, {took:.1f} mm3 taken of {most:.1f}, {len(nb.Faces()) - len(body.Faces())} more faces)")
        except Exception as e:
            log(f"a round hole of d {2 * g['r0']:.2f} that is wider at one end in the scan: {str(e)[:80]}")
    return body, kept


def small_holes(body, P, Np, log=lambda s: None):
    """2.210: small round blind holes that the levels lost (screw holes in the top of posts: a floor of a few mm2 at a
    height where no other face lies gets no level of its own). On the finished part, along each of its axes: the
    scan's walls (P, the ways they look Np, in the body's axes) that look at one axis from one radius of 0.8 to 3 mm,
    all the way round, where the body is solid. The hole is cut from the body's face at its mouth down to its floor
    in the scan (flat points inside it), or to where its wall ends. Holes of one size get one size and one depth.
    Returns (body, cuts as cut_boxes takes them: {'cyl': ...})."""
    if 'smallholes' in os.environ.get('OAK_OFF', ''):
        return body, []
    import cadquery as cq
    ins = lambda q: body.isInside(cq.Vector(*np.asarray(q, float).tolist()))
    flat = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    found = []
    for j in range(3):
        a = np.eye(3)[j]
        e1, e2 = np.eye(3)[(j + 1) % 3], np.eye(3)[(j + 2) % 3]
        up = np.abs(Np @ a) < 0.15
        if up.sum() < 200:
            continue
        Q = np.c_[P[up] @ e1, P[up] @ e2]
        Nq = np.c_[Np[up] @ e1, Np[up] @ e2]
        Nq = Nq / np.maximum(np.hypot(*Nq.T), 1e-9)[:, None]
        tq = P[up] @ a
        lo, hi = Q.min(0) - 3.5, Q.max(0) + 3.5
        nx, ny = int((hi[0] - lo[0]) / 0.15) + 1, int((hi[1] - lo[1]) / 0.15) + 1
        if nx * ny > 6e6:
            continue
        cand = []
        for r in np.arange(0.8, 3.01, 0.1):                   # (a hole's wall looks at its axis: the centre lies r along the way it looks)
            c = Q + r * Nq
            ix, iy = ((c[:, 0] - lo[0]) / 0.15).astype(int), ((c[:, 1] - lo[1]) / 0.15).astype(int)
            H = np.bincount(ix * ny + iy, minlength=nx * ny)
            for q in np.flatnonzero(H >= max(25, 0.5 * H.max())) if H.max() >= 25 else []:
                cand.append((int(H[q]), float(r), lo[0] + (q // ny + 0.5) * 0.15, lo[1] + (q % ny + 0.5) * 0.15))
        cand.sort(reverse=True)
        took = []
        for n_, r, cx, cy in cand[:400]:
            if any(math.hypot(cx - x, cy - y) < rr + r for x, y, rr in took):
                continue
            w = Q - np.array([cx, cy])
            rad = np.hypot(*w.T)
            k = (np.abs(rad - r) < 0.25) & (-(w * Nq).sum(1) / np.maximum(rad, 1e-9) > 0.9)
            if k.sum() < 40:
                continue
            A_ = np.c_[2 * Q[k], np.ones(k.sum())]             # the circle through them
            sol = np.linalg.lstsq(A_, (Q[k] ** 2).sum(1), rcond=None)[0]
            cc = sol[:2]
            rf = math.sqrt(max(sol[2] + cc @ cc, 1e-9))
            w = Q - cc
            rad = np.hypot(*w.T)
            k = (np.abs(rad - rf) < 0.08) & (-(w * Nq).sum(1) / np.maximum(rad, 1e-9) > 0.95)
            if k.sum() < 40 or not 0.75 <= rf <= 3.05 or float(np.sqrt(np.mean((rad[k] - rf) ** 2))) > 0.04:
                continue
            ang = np.arctan2(w[k, 1], w[k, 0])
            if len(set(np.floor((ang + math.pi) / (math.pi / 6)).astype(int).tolist())) < 12:
                continue                                     # (all the way round: a hole that breaks out of a side is not this)
            t0, t1 = float(np.percentile(tq[k], 1)), float(np.percentile(tq[k], 99))
            if t1 - t0 < max(1.0, 0.8 * rf):
                continue
            took.append((float(cc[0]), float(cc[1]), rf))
            o = cc[0] * e1 + cc[1] * e2
            # its mouth: the end past which the body ends; the other end is its floor
            air = [not ins(o + (t0 - 0.3) * a), not ins(o + (t1 + 0.3) * a)]
            if air[0] == air[1]:
                continue                                     # (open at both ends, or at none: not a blind hole from a face)
            end = 1 if air[1] else -1                        # (the mouth is at the high end, or at the low one)
            tm, tf = (t1, t0) if end > 0 else (t0, t1)
            lev = [float(c_ @ a) for n2, c_ in flat if abs(float(n2 @ a)) > 0.999999]
            if not lev or min(abs(q - tm) for q in lev) > 0.6:
                continue
            tm = min(lev, key=lambda q: abs(q - tm))
            fl = up_ = None
            inn = P - o
            ri = np.linalg.norm(inn - np.outer(inn @ a, a), axis=1)
            fl = (np.abs(Np @ a) > 0.9) & (ri < rf - 0.15) & (np.abs(P @ a - tf) < 0.6)
            if fl.sum() >= 5:
                tf = float(np.median((P @ a)[fl]))
            dp = abs(tm - tf)
            mid = o + 0.5 * (tm + tf) * a
            if dp < max(1.0, 0.8 * rf) or not ins(mid) or sum(1 for q in np.arange(6) * math.pi / 3 + 0.3 if ins(mid + 0.8 * rf * (math.cos(q) * e1 + math.sin(q) * e2))) < 6:
                continue                                     # (the body has a hole there already)
            found.append({'o': o, 'a': a, 'end': end, 'tm': tm, 'r': rf, 'dp': dp})
    if 'holedepth' not in os.environ.get('OAK_OFF', ''):
        # a small blind hole that the part has, drawn to another depth than the scan shows (a floor of a few mm2 took
        # the nearest level of the part): closed and cut again to the scan's floor
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        seen = []
        for f in body.Faces():
            if f.geomType() != 'CYLINDER':
                continue
            try:
                cy = BRepAdaptor_Surface(f.wrapped).Cylinder()
            except Exception:
                continue
            r = float(cy.Radius())
            if not 0.75 <= r <= 3.05:
                continue
            ad, al = cy.Axis().Direction(), cy.Axis().Location()
            a, o = np.array([ad.X(), ad.Y(), ad.Z()]), np.array([al.X(), al.Y(), al.Z()])
            if a[int(np.argmax(np.abs(a)))] < 0:
                a = -a
            if float(np.abs(a).max()) < 0.999999:
                continue
            V = np.array([v.toTuple() for v in f.Vertices()])
            if len(V) < 2:
                continue
            o = o - (o @ a) * a
            t0, t1 = float((V @ a).min()), float((V @ a).max())
            if t1 - t0 < 1.0 or ins(o + 0.5 * (t0 + t1) * a) or any(np.linalg.norm(o - o2) < 0.05 for o2 in seen):
                continue
            seen.append(o)
            air = [not ins(o + (t0 - 0.3) * a), not ins(o + (t1 + 0.3) * a)]
            if air[0] == air[1]:
                continue
            end = 1 if air[1] else -1
            tm, tb = (t1, t0) if end > 0 else (t0, t1)
            e1 = np.eye(3)[int(np.argmin(np.abs(a)))]
            e2 = np.cross(a, e1)
            ring = lambda t, rr: [o + t * a + rr * (math.cos(q) * e1 + math.sin(q) * e2) for q in np.arange(8) * math.pi / 4 + 0.3]
            if not all(ins(q) for q in ring(tm - 0.05 * end, r + 0.25)) or any(ins(q) for q in ring(tm + 0.05 * end, r + 0.25)):
                continue                                     # (its mouth is no plain edge in a flat face: a seat, a chamfer, a thin wall)
            d = P - o
            t = d @ a
            rad = np.linalg.norm(d - np.outer(t, a), axis=1)
            fl = (Np @ a * end > 0.9) & (rad < r - 0.15) & ((t - tm) * end < -1.0) & (np.abs(t - tb) < 4.0)
            if fl.sum() < 12:
                continue
            tf = float(np.median(t[fl]))
            if float(np.median(np.abs(t[fl] - tf))) > 0.05 or abs(tf - tb) < 0.4:
                continue
            wl = (np.abs(Np @ a) < 0.2) & (np.abs(rad - r) < 0.25) & ((t - tf) * end > 0.1) & ((t - tm) * end < -0.1)
            if wl.sum() < 40:
                continue                                     # (the scan's hole is not this one)
            g = {'o': o, 'a': a, 'end': end, 'tm': tm, 'r': r, 'dp': abs(tm - tf), 'was': abs(tm - tb), 'fix': True}
            # closed from its mouth to 0.3 past its floor, if the body is solid round it, then cut to the scan's depth
            if not all(ins(q) for q in ring(tb - 0.3 * end, r + 0.25) + ring(0.5 * (tm + tb), r + 0.25)):
                continue
            g['plug'] = [r + 0.25, 0.5, abs(tm - tb) + 0.3]
            found.append(g)
    for g in found:                                          # one size, one depth for holes that are alike
        same = [h for h in found if abs(h['r'] - g['r']) < 0.06]
        g['r2'] = float(np.mean([h['r'] for h in same]))
        same = [h for h in same if abs(h['dp'] - g['dp']) < 0.25]
        g['dp2'] = float(np.mean([h['dp'] for h in same]))
    kept = []
    for g in found:
        r, dp = round(g['r2'], 3), g['dp2']
        if abs(dp - round(dp * 20) / 20) <= 0.03:
            dp = round(dp * 20) / 20
        a, end = g['a'], g['end']
        if g.get('fix'):
            r = round(g['r'], 4)                             # (its size stays as the part has it)
        c_ = {'p': (g['o'] + (g['tm'] + 0.5 * end) * a).tolist(), 'a': (-end * a).tolist(), 'r': r, 'len': float(dp + 0.5)}
        if g.get('plug'):
            c_['plug'] = [float(v) for v in g['plug']]
        try:
            if g.get('fix'):
                nb = cut_boxes(body, [{'cyl': dict(c_), 'cut': True}], lambda s: None)
                took_, most = body.Volume() - nb.Volume(), math.pi * r * r * (dp - g['was'])
                if nb.isValid() and len(nb.Solids()) == 1 and abs(took_ - most) < 0.15 * abs(most) and len(nb.Faces()) <= len(body.Faces()):
                    body = nb.Solids()[0]
                    kept.append({'cyl': c_, 'cut': True, 'made': 'depth'})
                    log(f"a round hole of d {2 * r:.2f} drawn {g['was']:.2f} deep is {dp:.2f} deep in the scan: cut so")
                else:
                    log(f"a round hole of d {2 * r:.2f} that is {dp:.2f} deep in the scan and {g['was']:.2f} in the part: not changed (valid {nb.isValid()}, {len(nb.Solids())} solids, {took_:.1f} mm3 taken of {most:.1f}, {len(nb.Faces()) - len(body.Faces())} more faces)")
                continue
            nb = body.cut(cq.Solid.makeCylinder(c_['r'], c_['len'], cq.Vector(*c_['p']), cq.Vector(*c_['a'])))
            took_, most = body.Volume() - nb.Volume(), math.pi * r * r * dp
            if nb.isValid() and len(nb.Solids()) == 1 and 0.85 * most < took_ < 1.05 * most and len(nb.Faces()) <= len(body.Faces()) + 2:
                body = nb.Solids()[0]
                kept.append({'cyl': c_, 'cut': True, 'made': 'hole'})
                log(f"a round hole of d {2 * r:.2f}, {dp:.2f} deep, that the scan shows and the part did not have: cut")
            else:
                log(f"a round hole of d {2 * r:.2f} that the scan shows: its cut not kept (valid {nb.isValid()}, {len(nb.Solids())} solids, {took_:.1f} mm3 taken of {most:.1f}, {len(nb.Faces()) - len(body.Faces())} more faces)")
        except Exception as e:
            log(f"a round hole of d {2 * r:.2f} that the scan shows: {str(e)[:80]}")
    return body, kept


def lip_room(body, P, Np, per, log=lambda s: None, plain=False, tight=False):
    """2.204: a pocket that is wider below its rim (a lip round its opening). From above only the opening shows, so
    the levels drew the pocket with the opening's size all the way down and its walls came out too thick. On the
    finished part: flat scan walls square to the part's axes (P, the ways they look Np, in the body's axes; per = mm2
    a point stands for) that stand INSIDE the body, 0.75 to 6 mm behind a wall of the body that looks the same way.
    The room between such a hidden wall and the body's wall is cut as a plain box over the wall's own rectangle; its
    ends go onto the body's faces and the other hidden walls. Returns (body, cuts as cut_boxes takes them)."""
    if 'liproom' in os.environ.get('OAK_OFF', '') or len(body.Faces()) > 400:
        return body, []
    import cadquery as cq
    # the part's own walls may stand a little turned about z (the levels' direction): everything in their frame
    ang, wt = [], []
    for f in body.Faces():
        if f.geomType() == 'PLANE':
            n_ = f.normalAt().toTuple()
            if abs(n_[2]) < 1e-6:
                ang.append((math.degrees(math.atan2(n_[1], n_[0])) + 45.0) % 90.0 - 45.0)
                wt.append(f.Area())
    turn = 0.0
    if ang:
        ang, wt = np.array(ang), np.array(wt)
        t_ = float(ang[int(np.argmax(wt))])
        k_ = np.abs((ang - t_ + 45.0) % 90.0 - 45.0) < 0.05
        t_ = t_ + float((((ang[k_] - t_ + 45.0) % 90.0 - 45.0) * wt[k_]).sum() / wt[k_].sum())
        turn = t_ if abs(t_) > 0.005 else 0.0
    if 'roomframe' not in os.environ.get('OAK_OFF', ''):
        # 2.210: the rooms stand in the part's own direction. The part's upright flat walls stand a few thousandths
        # of a degree turned (the fit of its outlines); rooms drawn square to the axes then lay that hair askew to
        # them, and a rounding of the part and the same rounding of a room, 0.0005 mm apart over a few mm, cut
        # each other into slivers. When the hidden walls' direction is the part's within 0.05 degrees, it is the part's.
        try:
            an_, wt_ = [], []
            for f_ in body.Faces():
                if f_.geomType() != 'PLANE' or f_.Area() < 4.0:
                    continue
                n_ = f_.normalAt()
                if abs(n_.z) > 1e-6:
                    continue
                an_.append((math.degrees(math.atan2(n_.y, n_.x)) + 45.0) % 90.0 - 45.0)
                wt_.append(f_.Area())
            if an_:
                an_, wt_ = np.array(an_), np.array(wt_)
                near_ = np.abs(an_ - turn) < 0.05
                if wt_[near_].sum() > 0.5 * wt_.sum():
                    t0_ = float(an_[near_][int(np.argmax(wt_[near_]))])      # (the biggest wall's own direction, and the others that share it to a hair)
                    k_ = near_ & (np.abs(an_ - t0_) < 1e-6)
                    turn = float((an_[k_] * wt_[k_]).sum() / wt_[k_].sum())
                    log(f'   the rooms stand in the direction of the part\'s own walls ({turn:.5f} degrees)') if os.environ.get('OAK_LDBG') else None
        except Exception:
            pass
    c_, s_ = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    R = np.array([[c_, -s_, 0.0], [s_, c_, 0.0], [0.0, 0.0, 1.0]])     # the walls' frame -> the body's
    P0, Np0 = P, Np
    if turn:
        P, Np = P @ R, Np @ R
    ins = lambda q: body.isInside(cq.Vector(*(R @ np.asarray(q, float)).tolist()))
    flats = {}                                               # the body's own flat faces square to an axis: (axis, sign) -> heights
    for f in body.Faces():
        if f.geomType() == 'PLANE':
            n_ = np.array(f.normalAt().toTuple()) @ R
            j = int(np.argmax(np.abs(n_)))
            if abs(n_[j]) > (0.9999995 if 'roomaslant' in os.environ.get('OAK_OFF', '') else 0.99999):   # (a wall drawn a quarter of a degree off is still the wall)
                flats.setdefault((j, 1 if n_[j] > 0 else -1), []).append(float((np.array(f.Center().toTuple()) @ R)[j]))
    walls, tests, ncell = [], 0, {}
    coarse_ = 'roomorder' not in os.environ.get('OAK_OFF', '')
    cap_ = 24000 if coarse_ else 6000
    for j in range(3):
        for s in (1, -1):
            k = np.nonzero(Np[:, j] * s > 0.995)[0]
            if len(k) * per < 12.0:
                continue
            c = P[k, j]
            h, ed = np.histogram(c, bins=np.arange(c.min() - 0.15, c.max() + 0.25, 0.1))
            for b in np.nonzero(h * per >= 6.0)[0]:
                if b + 1 < len(h) and h[b + 1] > h[b] or b > 0 and h[b - 1] >= h[b]:
                    continue
                kk = k[np.abs(c - 0.5 * (ed[b] + ed[b + 1])) < 0.15]
                c0 = float(np.median(P[kk, j]))
                # a wall of the body that looks the same way, in front of this one
                if not any(0.75 <= (q - c0) * s <= 6.0 for q in flats.get((j, s), [])):
                    walls.append((j, s, c0, None))           # (kept as a height that box ends may take)
                    continue
                u, v = [q for q in range(3) if q != j]
                cu, cv = np.floor(P[kk, u]).astype(int), np.floor(P[kk, v]).astype(int)
                cells = {}
                for a_, b_, i_ in zip(cu.tolist(), cv.tolist(), kk.tolist()):
                    cells.setdefault((a_, b_), []).append(i_)
                hid, done_ = set(), set()

                def test(key):
                    nonlocal tests
                    idx = cells.get(key)
                    if key in done_ or idx is None or len(idx) * per < 0.3 or tests > cap_:
                        return
                    done_.add(key)
                    q = P[idx].mean(0)
                    q[j] = c0 + 0.5 * s
                    tests += 1
                    if ins(q):                               # the body is solid where the scan has air in front of this wall
                        hid.add(key)
                if coarse_:                                  # every second cell each way first, then outwards from each hit
                    for key in list(cells):                  # (most walls hide nothing, and the tests ran out before the last one)
                        if key[0] % 2 == 0 and key[1] % 2 == 0:
                            test(key)
                    todo = list(hid)
                    while todo:
                        q = todo.pop()
                        for nb_ in ((q[0] + 1, q[1]), (q[0] - 1, q[1]), (q[0], q[1] + 1), (q[0], q[1] - 1), (q[0] + 1, q[1] + 1), (q[0] - 1, q[1] - 1), (q[0] + 1, q[1] - 1), (q[0] - 1, q[1] + 1)):
                            if nb_ not in done_:
                                test(nb_)
                                if nb_ in hid:
                                    todo.append(nb_)
                else:
                    for key in list(cells):
                        test(key)
                while hid:                                   # each connected piece of hidden wall
                    todo, comp = [next(iter(hid))], set()
                    while todo:
                        q = todo.pop()
                        if q in hid:
                            hid.discard(q)
                            comp.add(q)
                            todo += [(q[0] + 1, q[1]), (q[0] - 1, q[1]), (q[0], q[1] + 1), (q[0], q[1] - 1)]
                    idx = np.array([i_ for q in comp for i_ in cells[q]])
                    if len(idx) * per < 12.0:
                        continue
                    walls.append((j, s, c0, idx))
                    ncell[id(idx)] = len(comp)
    own = {}                                                 # the body's own faces across each axis
    for (j, s), v in flats.items():
        own.setdefault(j, []).extend(v)
    if 'roomown' not in os.environ.get('OAK_OFF', ''):
        # 2.210: on a real scan a hidden face lies a few hundredths off the face of the part that it is (the floor
        # of a room 0.02 above the pocket's floor, a room's end 0.01 beside the part's wall): a box end that took
        # the scan's height there left a sliver along the whole room, and the room was thrown away. The scan's
        # heights within 0.1 of a face of the part are that face.
        walls = [(j, s, (min(own[j], key=lambda z: abs(z - c0)) if own.get(j) and min(abs(z - c0) for z in own[j]) < 0.1 else c0), idx) for j, s, c0, idx in walls]
    hts = {}
    for j, s, c0, idx in walls:
        hts.setdefault(j, []).append(c0)
    for (j, s), v in flats.items():
        hts.setdefault(j, []).extend(v)
    cuts, lows = [], []

    def runs_on(j, s, lo, hi, fls, psts, c0, given=False):
        u, v = [q for q in range(3) if q != j]
        # 2.206: the wall runs on past an end, but lower (under a gap in it): too low a strip to be found as a flat
        # wall, but its rounding at the floor shows. Where the scan has that same rounding on past the end, the room
        # goes on there, up to the height the wall reaches.
        for q in (u, v) if 'roomwide' not in os.environ.get('OAK_OFF', '') and not plain else ():
            w = v if q == u else u
            for fw in [fl for fl in fls if fl['q'] == w and bool(fl.get('given')) == given]:
                wend, dw, r_ = (lo[w] if not fw['end'] else hi[w]), (1.0 if not fw['end'] else -1.0), fw['r']
                for end, dq in ((0, -1.0), (1, 1.0)):
                    if any(fl['q'] == q and fl['end'] == end for fl in fls) or any(p_['q'] == q and p_['end'] == end for p_ in psts):
                        continue
                    qe0 = lo[q] if not end else hi[q]
                    dj, dz, dv = (P[:, j] - c0) * s - r_, (P[:, w] - wend) * dw - r_, (P[:, q] - qe0) * dq
                    on_ = (dv > 0.0) & (dv < 40.0) & (dj < 0.0) & (dz < 0.0) & (dj > -r_ - 0.1) & (np.abs(np.hypot(dj, dz) - r_) < 0.08) & (np.abs(Np[:, q]) < 0.2) & (Np[:, j] * s > 0.08) & (Np[:, w] * dw > 0.08)
                    hb = np.bincount(np.clip(np.floor(dv[on_] / 0.5).astype(int), 0, 79), minlength=80) * per > 0.3 * 0.5 * 1.5708 * r_
                    nb_ = int(np.argmin(hb)) if not hb.all() else 80
                    if os.environ.get('OAK_LDBG'):
                        log(f"   on past end {end} along {'xyz'[q]} of the wall along {'xyz'[j]} at {c0:.2f}: rounding seen in bins {''.join('x' if h_ else '.' for h_ in hb[:30])}")
                    if nb_ < 3:
                        continue
                    t_ = qe0 + dq * 0.5 * nb_
                    k_ = np.nonzero((np.abs(P[:, j] - c0) < 0.06) & (Np[:, j] * s > 0.9) & (dv > 0.2) & (dv < 0.5 * nb_ - 0.2) & ((P[:, w] - wend) * dw > r_ - 0.1) & ((P[:, w] - wend) * dw < r_ + 30.0))[0]
                    tops = [float(np.percentile((P[k2, w] - wend) * dw, 98)) for b2 in range(nb_) for k2 in [k_[np.floor(dv[k_] / 0.5).astype(int) == b2]] if len(k2) * per > 0.02]
                    top = wend + dw * (r_ if len(tops) < 0.5 * nb_ else float(np.median(tops)))
                    if len(tops) < 0.5 * nb_ and 'roomalike' not in os.environ.get('OAK_OFF', ''):
                        # (2.210: the strip of flat wall above the rounding was not seen: the wall runs up to the part's
                        # next face there, the gap's floor, when that lies within 4 mm; it stopped at the rounding's top)
                        up_ = [z for (a_, sg_), v_ in flats.items() if a_ == w and sg_ * dw > 0 for z in v_ if r_ - 0.05 < (z - wend) * dw < r_ + 4.0]
                        if up_:
                            top = min(up_, key=lambda z: (z - wend) * dw)
                    if hts.get(w) and min(abs(z - top) for z in hts[w]) < 0.35:
                        top = min(hts[w], key=lambda z: abs(z - top))
                    if abs(top - wend) < r_ - 0.05 or abs(top - wend) > abs((hi[w] if not fw['end'] else lo[w]) - wend) - 0.3:
                        continue
                    l2, h2 = lo.copy(), hi.copy()
                    l2[q], h2[q] = min(qe0, t_), max(qe0, t_)
                    l2[w], h2[w] = min(wend, top), max(wend, top)
                    lows.append((j, s, l2, h2, [{k_: v_ for k_, v_ in fw.items() if k_ != 'given'}], [], c0, q, end))
                    log(f"   the wall runs on {0.5 * nb_:.1f} mm past its {'low' if not end else 'high'} end along {'xyz'[q]}, up to {'xyz'[w]} {top:.2f}") if os.environ.get('OAK_LDBG') else None

    for j, s, c0, idx in walls:
        if idx is None:
            continue
        u, v = [q for q in range(3) if q != j]
        lo, hi = np.zeros(3), np.zeros(3)
        for q in (u, v):
            a_, b_ = float(np.percentile(P[idx, q], 0.5)), float(np.percentile(P[idx, q], 99.5))
            a_, b_ = (min(hts.get(q, [t]), key=lambda z: abs(z - t)) if hts.get(q) and min(abs(z - t) for z in hts[q]) < 0.35 else t for t in (a_, b_))
            lo[q], hi[q] = a_, b_
        if hi[u] - lo[u] < 2.0 or hi[v] - lo[v] < 2.0:
            continue
        # (2.210: or by the 1 mm cells it was found on: on a real scan a third of a wall's points look more than 5 degrees
        # off it, and a whole wall was left out as no rectangle)
        if len(idx) * per < 0.75 * (hi[u] - lo[u]) * (hi[v] - lo[v]) and ('roomcells' in os.environ.get('OAK_OFF', '') or ncell.get(id(idx), 0) < 0.8 * (hi[u] - lo[u]) * (hi[v] - lo[v])):
            log(f"a flat wall of {len(idx) * per:.0f} mm2 hidden inside the part along {'xyz'[j]} that is no rectangle: left out" + (f' ({np.round(lo, 2).tolist()} {np.round(hi, 2).tolist()} at {c0:.3f} {s:+d})' if os.environ.get('OAK_LDBG') else ''))
            continue
        # how far the body is solid in front of it: up to its own wall
        pts = [np.array([0.0, 0.0, 0.0]) for _ in range(9)]
        for n_, (fu, fv) in enumerate((a, b) for a in (0.2, 0.5, 0.8) for b in (0.2, 0.5, 0.8)):
            pts[n_][u], pts[n_][v] = lo[u] + fu * (hi[u] - lo[u]), lo[v] + fv * (hi[v] - lo[v])
        d = None
        for t in np.arange(0.5, 6.3, 0.25):
            for q in pts:
                q[j] = c0 + t * s
            if sum(1 for q in pts if ins(q)) < 5:
                d = t
                break
        if d is None:
            continue
        near_ = [q for q in flats.get((j, s), []) if abs(q - (c0 + (d - 0.125) * s)) < 0.3]
        if not near_:
            continue
        e = min(near_, key=lambda q: abs(q - (c0 + (d - 0.125) * s)))
        if abs(e - c0) < 0.75:
            continue
        e2 = e + 0.5 * s                                     # (half a millimetre on into the opening: a box that ends on the wall leaves a skin)
        # the scan must show nothing standing in that room (a channel behind a thin outer wall: its far wall stands
        # between this one and the part's own, and the cut would take the outer wall away with it)
        if 'roomclear' not in os.environ.get('OAK_OFF', ''):
            g_ = min(0.3, 0.25 * abs(e - c0))
            w_ = (P[:, u] > lo[u] + 0.3) & (P[:, u] < hi[u] - 0.3) & (P[:, v] > lo[v] + 0.3) & (P[:, v] < hi[v] - 0.3) \
                & ((P[:, j] - c0) * s > g_) & ((e - P[:, j]) * s > g_)
            if int(w_.sum()) * per > 0.15 * (hi[u] - lo[u]) * (hi[v] - lo[v]):
                log(f"a wall hidden inside the part along {'xyz'[j]}: the scan shows {int(w_.sum()) * per:.0f} mm2 of surface in the room in front of it, so no room is cut there")
                continue
        lo[j], hi[j] = min(c0, e2), max(c0, e2)
        # 2.204: the rounding where the hidden wall meets the room's floor, or the lip's underside: the box ran only
        # as far as the wall is flat, so the room was the rounding's size too short there. Beyond each end of the
        # wall's rectangle: the scan's points on one circle that leaves the wall where it stops being flat. The box
        # then runs on to where that circle ends, and the rounding is left standing in its corner.
        fls = []
        for q in (u, v) if 'roomrounds' not in os.environ.get('OAK_OFF', '') else ():
            w = v if q == u else u
            for end, dq in ((0, -1.0), (1, 1.0)):
                qe0 = lo[q] if not end else hi[q]
                # 2.206: a bigger rounding (a pocket's corner beside a screw post, milled with a wide cutter) is looked
                # for only where no small one is found: the box stopped at the flat wall's end and left the corner filled.
                for big_ in (4.0, 12.0) if 'roomwide' not in os.environ.get('OAK_OFF', '') and not plain else (4.0,):
                    if big_ > 4.0 and any(fl['q'] == q and fl['end'] == end for fl in fls):
                        break
                    k_ = np.nonzero((P[:, w] > lo[w] + 0.3) & (P[:, w] < hi[w] - 0.3) & ((P[:, q] - qe0) * dq > (-0.4 if big_ <= 4.0 else -1.2)) & ((P[:, q] - qe0) * dq < big_ + 0.6)
                                    & ((P[:, j] - c0) * s > 0.03) & ((P[:, j] - c0) * s < big_ + 0.6) & (Np[:, j] * s > 0.08) & (Np[:, q] * dq < -0.08) & (np.abs(Np[:, w]) < 0.2))[0]
                    if os.environ.get('OAK_LDBG'):
                        log(f"   end {end} along {'xyz'[q]} of the wall along {'xyz'[j]}: {len(k_) * per:.1f} mm2 of sloping points, wall {hi[w] - lo[w]:.1f} long")
                    if len(k_) * per < 1.0 * (hi[w] - lo[w]):
                        continue
                    dj, dv = (P[k_, j] - c0) * s, (P[k_, q] - qe0) * dq          # (out from the wall, on past its end)
                    best_ = None
                    for r_ in np.arange(0.5 if big_ <= 4.0 else 4.05, big_ + 0.01, 0.05):
                        inn = r_ * r_ - (dj - r_) ** 2
                        ok_ = (inn > 0) & (dj < r_ + 0.05)
                        if int(ok_.sum()) < 0.7 * len(k_):
                            continue
                        st_ = dv[ok_] - np.sqrt(inn[ok_])                         # where the rounding leaves the wall, by each point
                        q0_ = float(np.median(st_))
                        rms_ = float(np.sqrt(np.mean(np.minimum(np.abs(st_ - q0_), 0.5) ** 2)))
                        if best_ is None or rms_ < best_[0]:
                            best_ = (rms_, float(r_), q0_, ok_)
                    if os.environ.get('OAK_LDBG') and best_ is not None:
                        log(f'     best r {best_[1]:.2f}, rms {best_[0]:.3f}, leaves the wall {best_[2]:+.2f} from its end')
                    if best_ is None or best_[0] > 0.08 or best_[2] > 0.4 or best_[2] < -(0.4 if big_ <= 4.0 else 0.2 + (0.06 * best_[1]) ** 0.5):    # (a wide rounding leaves the wall so gently that the wall still looks flat a little past where it begins)
                        continue
                    rms_, r_, q0_, ok_ = best_
                    ang_ = np.degrees(np.arctan2(dv[ok_] - q0_, r_ - dj[ok_]))        # (0 at the wall, 90 where the rounding ends)
                    log(f'     seen over {np.percentile(ang_, 95) - np.percentile(ang_, 5):.0f} degrees, {int(ok_.sum()) * per:.1f} mm2') if os.environ.get('OAK_LDBG') else None
                    if np.percentile(ang_, 95) - np.percentile(ang_, 5) < (55.0 if big_ <= 4.0 else 62.0) or int(ok_.sum()) * per < 0.5 * 1.5708 * r_ * (hi[w] - lo[w]):
                        continue
                    ne = qe0 + dq * (q0_ + r_)
                    if hts.get(q) and min(abs(z - ne) for z in hts[q]) < 0.2:
                        ne = min(hts[q], key=lambda z: abs(z - ne))
                    if not end:
                        lo[q] = ne
                    else:
                        hi[q] = ne
                    fls.append({'j': j, 'at': 0 if c0 <= e2 else 1, 'q': q, 'end': end, 'r': round(r_, 2)})
                    if big_ > 4.0:                           # how far the scan shows the flat wall this rounding turns into
                        on_ = (np.abs(P[:, q] - ne) < 0.08) & (Np[:, q] * dq < -0.9) & (P[:, w] > lo[w] + 0.3) & (P[:, w] < hi[w] - 0.3) & ((P[:, j] - c0) * s > r_ - 0.2) & ((P[:, j] - c0) * s < r_ + 6.0)
                        hb = np.bincount(np.clip(np.floor(((P[on_, j] - c0) * s - r_ + 0.2) / 0.2).astype(int), 0, 31), minlength=32) * per > 0.1 * (hi[w] - lo[w])
                        nb_ = int(np.argmin(hb)) if not hb.all() else 32
                        if nb_ >= 30 and 'lowstub' not in os.environ.get('OAK_OFF', ''):
                            # 1.7: the wall runs on, but only low down (under a gap, as high as the gap's floor): the piece
                            # before the gap that stands to the lip is a stub all the same. Told by how much of the
                            # room's height the scan shows it over: more than half along the stub, less beyond.
                            hc = np.bincount(np.clip(np.floor(((P[on_, j] - c0) * s - r_ + 0.2) / 0.2).astype(int), 0, 31), minlength=32) * per
                            h5 = hc > 0.5 * (hi[w] - lo[w])
                            n5 = int(np.argmin(h5)) if not h5.all() else 32
                            if 2 <= n5 < 30 and not (hc[n5:n5 + 5] > 0.45 * (hi[w] - lo[w])).any():
                                nb_ = n5
                        if 2 <= nb_ < 30:
                            t_ = c0 + s * (r_ - 0.2 + 0.2 * nb_)
                            if hts.get(j) and min(abs(z - t_) for z in hts[j]) < 0.35:
                                t_ = min(hts[j], key=lambda z: abs(z - t_))
                            if (t_ - c0) * s - r_ > 0.15:
                                fls[-1]['stub_'] = (ne, float(t_))
                    log(f"   rounding r {r_:.2f} at the {'low' if not end else 'high'} end along {'xyz'[q]} (rms {rms_:.3f})") if os.environ.get('OAK_LDBG') else None
        # 2.206: a round post standing in the room past an end of the wall (a screw post in a pocket's corner, or half
        # out of a wall): the box stopped where the wall stops being flat, and the corner behind the post stayed
        # filled. The scan's upright points past that end on one circle that bulges into the room: the box runs on
        # past the post (to the wall it meets there, when there is one) and the post is left standing in it.
        psts = []
        for q in (u, v) if 'roomposts' not in os.environ.get('OAK_OFF', '') and not plain else ():
            w = v if q == u else u
            for end, dq in ((0, -1.0), (1, 1.0)):
                if any(fl['q'] == q and fl['end'] == end for fl in fls):
                    continue
                qe0 = lo[q] if not end else hi[q]
                k_ = np.nonzero((P[:, w] > lo[w] + 0.3) & (P[:, w] < hi[w] - 0.3) & ((P[:, q] - qe0) * dq > -0.4) & ((P[:, q] - qe0) * dq < 12.6)
                                & ((P[:, j] - c0) * s > 0.03) & ((P[:, j] - c0) * s < 12.6) & (Np[:, j] * s > 0.08) & (Np[:, q] * dq < -0.08) & (np.abs(Np[:, w]) < 0.2))[0]
                if len(k_) * per < 1.0 * (hi[w] - lo[w]):
                    continue
                dj, dv = (P[k_, j] - c0) * s, (P[k_, q] - qe0) * dq
                nj, nq = Np[k_, j] * s, Np[k_, q] * dq
                nn = np.hypot(nj, nq)
                nj, nq = nj / nn, nq / nn
                best_ = None
                for r_ in np.arange(1.0, 12.01, 0.05):
                    aj, aq = dj - r_ * nj, dv - r_ * nq
                    mj, mq = float(np.median(aj)), float(np.median(aq))
                    ok_ = np.hypot(aj - mj, aq - mq) < 0.3
                    if int(ok_.sum()) < 0.7 * len(k_):
                        continue
                    mj, mq = float(np.mean(aj[ok_])), float(np.mean(aq[ok_]))
                    rms_ = float(np.sqrt(np.mean((np.hypot(dj[ok_] - mj, dv[ok_] - mq) - r_) ** 2)))
                    if best_ is None or rms_ < best_[0]:
                        best_ = (rms_, float(r_), mj, mq, ok_)
                if os.environ.get('OAK_LDBG') and best_ is not None:
                    log(f"   post? end {end} along {'xyz'[q]} of the wall along {'xyz'[j]}: r {best_[1]:.2f}, rms {best_[0]:.3f}, centre {best_[2]:+.2f} from the wall, {best_[3]:+.2f} past its end, {int(best_[4].sum()) * per:.1f} mm2")
                if best_ is None or best_[0] > 0.06:
                    continue
                rms_, r_, mj, mq, ok_ = best_
                ang_ = np.degrees(np.arctan2(nq[ok_], nj[ok_]))
                span_ = float(np.percentile(ang_, 95) - np.percentile(ang_, 5))
                if span_ < 50.0 or int(ok_.sum()) * per < 0.5 * math.radians(span_) * r_ * (hi[w] - lo[w]) or mq - r_ > 0.6 or mq + r_ < 1.0:
                    continue
                psts.append({'q': q, 'end': end, 'cj': c0 + s * mj, 'cq': qe0 + dq * mq, 'r': round(r_ * 20.0) / 20.0})
                log(f"   round post r {r_:.2f} past the {'low' if not end else 'high'} end along {'xyz'[q]} (rms {rms_:.3f}, seen over {span_:.0f} degrees)") if os.environ.get('OAK_LDBG') else None
        runs_on(j, s, lo, hi, fls, psts, c0)
        cuts.append((j, s, lo, hi, fls, psts, c0))
    at_ = lambda j, lo, hi, c0: 0 if abs(lo[j] - c0) <= abs(hi[j] - c0) else 1
    if 'roomalike' not in os.environ.get('OAK_OFF', ''):
        # 2.210 (a), see (b) below: a rounding along the floor or under the lip that one wall of the rooms has is given to
        # every wall that stops within its radius of the same face; such a wall is then looked at again for running on lower
        got_ = []
        for q in range(3):
            for end in (0, 1):
                have = [(c_, fl) for c_ in cuts for fl in c_[4] if fl['q'] == q and fl['end'] == end and c_[0] != q]
                for c_ in cuts:
                    j, s, lo, hi, fls, psts, c0 = c_
                    if j == q or any(fl['q'] == q and fl['end'] == end for fl in fls):
                        continue
                    e_ = lo[q] if not end else hi[q]
                    for c2, fl in have:
                        E = c2[2][q] if not end else c2[3][q]
                        gap = (e_ - E) * (1.0 if not end else -1.0)      # (how far this wall's flat part stops short of that face)
                        w = [a_ for a_ in range(3) if a_ not in (q, c2[0])][0]
                        if c2[0] == j and not (c2[2][w] < hi[w] + 6.0 and lo[w] < c2[3][w] + 6.0):
                            continue
                        if -0.05 <= gap <= fl['r'] + 0.6 and abs(lo[q] - c2[2][q] if end else hi[q] - c2[3][q]) < 3.0 + 0.5 * (hi[q] - lo[q]):
                            if not end:
                                lo[q] = E
                            else:
                                hi[q] = E
                            fls.append({'j': j, 'at': at_(j, lo, hi, c0), 'q': q, 'end': end, 'r': fl['r'], 'given': 1})
                            got_.append(c_)
                            log(f"   the rounding r {fl['r']:.2f} at the {'low' if not end else 'high'} end along {'xyz'[q]} given to the wall along {'xyz'[j]} too") if os.environ.get('OAK_LDBG') else None
                            break
        for c_ in got_ if not plain else []:
            runs_on(*c_, given=True)
    for j, s, l2, h2, fls, psts, c0, q, end in lows:          # (its far end: onto the corner rounding or the wall it meets there)
        t_ = l2[q] if not end else h2[q]
        near_ = [c2[6] for c2 in cuts if c2[0] == q] + [c2[6] + c2[1] * fl['r'] for c2 in cuts if c2[0] == q for fl in c2[4] if fl['q'] == j and fl['r'] > 4.0]
        if near_ and min(abs(z - t_) for z in near_) < 1.5:
            t_ = min(near_, key=lambda z: abs(z - t_))
        if not end:
            l2[q] = t_
        else:
            h2[q] = t_
        if h2[q] - l2[q] > 0.5:
            cuts.append((j, s, l2, h2, fls, psts, c0))
    for j, s, lo, hi, fls, psts, c0 in cuts:               # (a stub is a wall that no room of its own was found for)
        for fl in fls:
            if fl.get('stub_'):
                ne, t_ = fl.pop('stub_')
                q = fl['q']
                a_, b_ = sorted((c0 + s * fl['r'], t_))
                if not any(c2[0] == q and abs(c2[6] - ne) < 0.15 and c2[2][j] < b_ + 0.3 and a_ - 0.3 < c2[3][j]
                           and ('lowstub' in os.environ.get('OAK_OFF', '') or c2[3][3 - j - q] > hi[3 - j - q] - 0.5) for c2 in cuts):   # (1.7: a low room there, under a gap, is not the stub's own room)
                    fl['stub'] = round(b_ - a_, 4)
    posts = []
    for j, s, lo, hi, fls, psts, c0 in cuts:
        for p_ in psts:
            q, dq = p_['q'], (1.0 if p_['end'] else -1.0)
            w = 3 - j - q
            qe0 = lo[q] if not p_['end'] else hi[q]
            ne = p_['cq'] + dq * p_['r']
            for c2 in cuts:                                  # (the wall it meets there: the room's corner)
                if c2[0] == q and (c2[6] - qe0) * dq > 0.0 and (c2[6] - ne) * dq < 0.3 and c2[1] * dq < 0.0:
                    ne = c2[6]
            if (ne - qe0) * dq <= 0.0:
                continue
            if not p_['end']:
                lo[q] = ne
            else:
                hi[q] = ne
            c = [0.0, 0.0, 0.0]
            c[j], c[q], c[w] = p_['cj'], p_['cq'], lo[w] - 0.5
            same_ = [o for o in posts if o['a'] == w and math.hypot(o['c'][j] - c[j], o['c'][q] - c[q]) < 0.3 and abs(o['r'] - p_['r']) < 0.25]
            if same_:                                        # (seen from two walls: one post)
                o = same_[0]
                o['c'] = [round(0.5 * (o['c'][i_] + c[i_]), 7) if i_ != w else min(o['c'][i_], c[i_]) for i_ in range(3)]
                o['len'] = round(max(o['len'], hi[w] - lo[w] + 1.0), 7)
            else:
                posts.append({'c': [round(float(v_), 7) for v_ in c], 'a': w, 'r': p_['r'], 'len': round(float(hi[w] - lo[w] + 1.0), 7)})
    if 'roomalike' not in os.environ.get('OAK_OFF', ''):
        # 2.210: a post in a corner is seen past the end of one wall and missed past the end of the other (noise): that
        # wall's room stopped before the post, and the two rooms did not meet. It runs on past the post as well.
        for o in posts:
            w = o['a']
            for c_ in cuts:
                j, s, lo, hi, fls, psts, c0 = c_
                if j == w or abs(o['c'][j] - c0) > o['r'] + 0.5 or not (lo[w] < o['c'][w] + o['len'] - 1.0 and o['c'][w] < hi[w] - 1.0):
                    continue
                q = 3 - j - w
                for end, dq in ((0, -1.0), (1, 1.0)):
                    eA = lo[q] if not end else hi[q]
                    if any(p_['q'] == q and p_['end'] == end for p_ in psts) or any(fl['q'] == q and fl['end'] == end for fl in fls) or not -0.3 < (o['c'][q] - eA) * dq < o['r'] + 1.5:
                        continue
                    ne = o['c'][q] + dq * o['r']
                    for c2 in cuts:
                        if c2[0] == q and (c2[6] - eA) * dq > 0.0 and (c2[6] - ne) * dq < 0.3 and c2[1] * dq < 0.0:
                            ne = c2[6]
                    if (ne - eA) * dq <= 0.0:
                        continue
                    if not end:
                        lo[q] = ne
                    else:
                        hi[q] = ne
                    log(f"   the wall along {'xyz'[j]} at {c0:.2f} runs on past the post r {o['r']:.2f} that another wall showed, to {'xyz'[q]} {ne:.2f}") if os.environ.get('OAK_LDBG') else None
    for o in posts:                                          # what of each post's wall the scan shows: over which height, and on which side of the rooms' walls
        a_, r_ = o['a'], o['r']
        i_, k_ = [q for q in range(3) if q != a_]
        di, dk = P[:, i_] - o['c'][i_], P[:, k_] - o['c'][k_]
        dd = np.hypot(di, dk)
        on = np.nonzero((np.abs(dd - r_) < 0.1) & (np.abs(Np[:, a_]) < 0.2) & (Np[:, i_] * di + Np[:, k_] * dk > 0.9 * dd))[0]
        if len(on) * per < 3.0:
            continue
        z0, z1 = float(np.percentile(P[on, a_], 0.5)), float(np.percentile(P[on, a_], 99.5))
        z0, z1 = (min(hts.get(a_, [t]), key=lambda z: abs(z - t)) if hts.get(a_) and min(abs(z - t) for z in hts[a_]) < 0.35 else t for t in (z0, z1))
        ins_ = [[c2[0], round(float(c2[6]), 7), c2[1]] for c2 in cuts if c2[0] != a_ and abs(c2[6] - o['c'][c2[0]]) < r_ - 0.05
               and all(c2[2][q] - 0.3 < o['c'][q] + r_ and o['c'][q] - r_ < c2[3][q] + 0.3 for q in range(3) if q != a_)]
        ang = np.arctan2(dk[on], di[on])
        got = np.zeros(72, bool)
        got[np.floor((ang + math.pi) / (2 * math.pi) * 72).astype(int) % 72] = True
        mid = (np.arange(72) + 0.5) / 72 * 2 * math.pi - math.pi
        sec = np.ones(72, bool)                               # (the part of the post's wall that stands in the rooms)
        for ax, at, sd in ins_:
            sec &= (o['c'][ax] + r_ * (np.cos(mid) if ax == i_ else np.sin(mid)) - at) * sd > 0.3
        if int(sec.sum()) < 6 or float(got[sec].mean()) < 0.8:
            continue
        if z1 - z0 > 1.0 and ins_:
            o.update({'z0': round(float(z0), 7), 'z1': round(float(z1), 7), 'in': ins_, 'ring': round(min(1.5, 0.4 * r_), 3)})
    rr_ = sorted(fl['r'] for c_ in cuts for fl in c_[4])        # roundings of nearly one size are one size
    for c_ in cuts:
        for fl in c_[4]:
            same_ = [q for q in rr_ if abs(q - fl['r']) <= (0.35 if fl['r'] > 4.0 and 'roomalike' not in os.environ.get('OAK_OFF', '') else 0.1)]   # (2.210: a wide corner's size is read less surely)
            fl['r'] = round(float(np.median(same_)) * 20.0) / 20.0
    if 'roomalike' not in os.environ.get('OAK_OFF', ''):
        # 2.210: one pocket, one corner size and one size along each of its faces: read on a real scan, four corners
        # came out as four sizes within half a millimetre, and each corner was cut with two of them (slivers)
        for pick in (lambda c_, fl: fl['r'] > 4.0,) + tuple((lambda c_, fl, q=q, e=e: fl['r'] <= 4.0 and fl['q'] == q and fl['end'] == e) for q in range(3) for e in (0, 1)):
            grp = [fl for c_ in cuts for fl in c_[4] if pick(c_, fl)]
            if len(grp) > 1 and max(fl['r'] for fl in grp) - min(fl['r'] for fl in grp) <= 1.0 + 1e-6:
                r1 = round(float(np.median([fl['r'] for fl in grp])) * 20.0) / 20.0
                for fl in grp:
                    fl['r'] = r1
        pass
    wider_ = [False]
    if 'roomalike' not in os.environ.get('OAK_OFF', ''):
        # 2.210: a rounding along the floor (or under the lip) a little wider than the lip is deep would reach on into
        # the opening as a wedge a few hundredths high, and stand as a step where the opening's wall is; the lip is
        # not equally deep at every wall of a traced part, so the wedges and steps did not meet in the corners
        # (slivers). Such a rounding ends at the opening's wall: one size for the pocket, the shallowest lip's depth.
        for q in range(3):
            for end in (0, 1):
                have = [(c_, fl) for c_ in cuts for fl in c_[4] if fl['q'] == q and fl['end'] == end and c_[0] != q and fl['r'] <= 4.0]
                if not have:
                    continue
                d_ = min(float(c_[3][c_[0]] - c_[2][c_[0]]) - 0.5 for c_, fl in have)
                # (the lip's depth at its shallowest place along each wall, just off that face: the opening's wall as the
                # part has it may bulge a few tenths, and the rounding reached past it there: a wedge 0.02 high)
                for c_, fl in have:
                    j, s, lo, hi, fls, psts, c0 = c_
                    w = 3 - j - q
                    skip = max([f2['r'] for f2 in fls if f2['q'] == w] + [1.0])
                    pt = np.zeros(3)
                    pt[q] = (lo[q] + 0.3) if not end else (hi[q] - 0.3)
                    D = float(hi[j] - lo[j]) - 0.5
                    for t in np.arange(lo[w] + skip, hi[w] - skip + 1e-9, 0.5):
                        pt[w] = t
                        a_, b_ = 0.3, min(d_, D) + 0.02
                        pt[j] = c0 + s * b_
                        if ins(pt):
                            continue                         # (solid at least as far as the depth in hand)
                        pt[j] = c0 + s * a_
                        if not ins(pt):
                            continue                         # (open at the wall already: a gap, not the lip)
                        for _ in range(7):
                            m_ = 0.5 * (a_ + b_)
                            pt[j] = c0 + s * m_
                            a_, b_ = (m_, b_) if ins(pt) else (a_, m_)
                        if a_ < 0.75 * D:
                            continue                         # (no lip there: the wall under a gap, a post)
                        if a_ < d_ - 0.02 and os.environ.get('OAK_LDBG'):
                            log(f"   the lip is {a_:.2f} deep at {'xyz'[w]} {t:.1f} of the wall along {'xyz'[j]} at {c0:.2f}")
                        d_ = min(d_, a_)
                d_ = math.floor(d_ * 100.0) / 100.0
                if os.environ.get('OAK_LDBG'):
                    log('   lip depth %.3f against roundings %s (tight %s)' % (d_, [round(float(fl['r']), 3) for c_, fl in have], tight))
                for c_, fl in have:
                    # (1.7, 'neardepth': not when it is within a tenth of the lip's depth. That is the rounding ending at the
                    # opening's wall, as near as a scan can say, and drawn a hundredth wider its face touches the floor
                    # right under that wall: the kernel's tidying after the cut took gigabytes of memory on such a part)
                    if d_ >= 0.5 and d_ < fl['r'] <= d_ + 0.75 and not tight and (fl['r'] > d_ + 0.1 or 'neardepth' in os.environ.get('OAK_OFF', '')):
                        wider_[0] = True                     # (first with the rounding as measured: on a clean part that is the closer one and the kernel takes it; only when that leaves slivers is the shape made once more with the rounding ending at the wall)
                        continue
                    if d_ >= 0.5 and d_ < fl['r'] <= d_ + 0.75:
                        log(f"   the rounding r {fl['r']:.2f} at the {'low' if not end else 'high'} end along {'xyz'[q]} of the wall along {'xyz'[c_[0]]} ends at the opening's wall: r {d_:.2f}") if os.environ.get('OAK_LDBG') else None
                        fl['r'] = d_
    if 'roomalike' not in os.environ.get('OAK_OFF', ''):
        # 2.210: one pocket is one design. On a real scan a rounding is found at one wall's end and missed at the
        # next (noise, a wall with gaps), and the rooms then end at different heights: slivers, and the whole shape
        # thrown away. (a) A rounding along the floor or under the lip that one wall has is given to every wall of
        # the rooms that stops within its radius of the same face. (b) A corner rounding that one wall has at its
        # end is the other wall's too: that wall runs on to this one and gets the same rounding.
        for c_ in list(cuts):
            j, s, lo, hi, fls, psts, c0 = c_
            for fl in list(fls):
                q, end = fl['q'], fl['end']
                if fl['r'] <= 4.0 or fl.get('given'):
                    continue
                neA = lo[q] if not end else hi[q]
                for c2 in cuts:
                    j2, s2, lo2, hi2, fls2, psts2, c02 = c2
                    if j2 != q or abs(c02 - neA) > 0.3 or (s2 > 0) != (end == 0):
                        continue                             # (the wall this rounding turns into looks back along it)
                    w = [a_ for a_ in range(3) if a_ not in (j, q)][0]
                    if not (lo2[w] < hi[w] - 1.0 and lo[w] < hi2[w] - 1.0):
                        continue
                    end2 = 0 if abs(lo2[j] - c0) < abs(hi2[j] - c0) else 1
                    if (s > 0) != (end2 == 0) or any(f2['q'] == j and f2['end'] == end2 for f2 in fls2):
                        continue
                    e2_ = lo2[j] if not end2 else hi2[j]
                    gap = (e2_ - c0) * (1.0 if not end2 else -1.0)
                    if -0.05 <= gap <= fl['r'] + 1.5:
                        if not end2:
                            lo2[j] = c0
                        else:
                            hi2[j] = c0
                        if not end:
                            lo[q] = c02
                        else:
                            hi[q] = c02
                        fls2.append({'j': j2, 'at': at_(j2, lo2, hi2, c02), 'q': j, 'end': end2, 'r': fl['r'], 'given': 1})
                        log(f"   the corner rounding r {fl['r']:.2f} of the wall along {'xyz'[j]} given to the wall along {'xyz'[j2]} it turns into") if os.environ.get('OAK_LDBG') else None
        # (c) the pocket's corners are alike: where two of its walls stop about a wide rounding's size short of each
        # other and neither end was read (noise, a wall that is low there), the pocket's wide rounding is tried: the
        # scan must show its cylinder over a third of the corner, and next to nothing standing inside it (a post).
        wide = sorted(fl['r'] for c_ in cuts for fl in c_[4] if fl['r'] > 4.0)
        r = wide[len(wide) // 2] if wide else None
        for c_ in list(cuts) if r else []:
            j, s, lo, hi, fls, psts, c0 = c_
            for q in [a_ for a_ in range(3) if a_ != j]:
                w = 3 - j - q
                for end in (0, 1):
                    if any(fl['q'] == q and fl['end'] == end for fl in fls) or any(p_['q'] == q and p_['end'] == end for p_ in psts):
                        continue
                    eA, sq = (lo[q], 1.0) if not end else (hi[q], -1.0)
                    for c2 in cuts:
                        j2, s2, lo2, hi2, fls2, psts2, c02 = c2
                        if j2 != q or (s2 > 0) != (end == 0) or not r - 1.5 <= (eA - c02) * sq <= r + 1.5 or not (lo2[w] < hi[w] - 1.0 and lo[w] < hi2[w] - 1.0):
                            continue
                        end2 = 0 if s > 0 else 1
                        e2_ = lo2[j] if not end2 else hi2[j]
                        if any(f2['q'] == j and f2['end'] == end2 for f2 in fls2) or any(p_['q'] == j and p_['end'] == end2 for p_ in psts2) or not -0.05 <= (e2_ - c0) * s <= r + 1.5:
                            continue
                        dj, dq = (P[:, j] - c0) * s, (P[:, q] - c02) * sq
                        box_ = (dj > -0.2) & (dj < r) & (dq > -0.2) & (dq < r) & (P[:, w] > lo[w] + 0.5) & (P[:, w] < hi[w] - 0.5)
                        rad = np.hypot(dj - r, dq - r)
                        on_ = box_ & (np.abs(rad - r) < 0.2) & (np.abs(Np[:, w]) < 0.3)
                        in_ = box_ & (rad < r - 0.5) & (dj > 0.5) & (dq > 0.5)
                        most = 0.5 * math.pi * r * max(hi[w] - lo[w] - 1.0, 0.1)
                        log(f"   corner of the walls along {'xyz'[j]} at {c0:.2f} and {'xyz'[q]} at {c02:.2f}: {int(on_.sum()) * per:.0f} mm2 on a rounding r {r:.2f} of {most:.0f}, {int(in_.sum()) * per:.0f} mm2 inside it") if os.environ.get('OAK_LDBG') else None
                        if int(on_.sum()) * per < 0.35 * most or int(in_.sum()) * per > 0.1 * most:
                            continue
                        if not end:
                            lo[q] = c02
                        else:
                            hi[q] = c02
                        low2 = hi2[w] - lo2[w] < hi[w] - lo[w] - 0.5      # (the other wall is low there, under a gap: it runs up to the rounding, which this wall carries)
                        if not end2:
                            lo2[j] = c0 + (s * r if low2 else 0.0)
                        else:
                            hi2[j] = c0 + (s * r if low2 else 0.0)
                        fls.append({'j': j, 'at': at_(j, lo, hi, c0), 'q': q, 'end': end, 'r': r})
                        if not low2:
                            fls2.append({'j': j2, 'at': at_(j2, lo2, hi2, c02), 'q': j, 'end': end2, 'r': r})
                        break
        for c_ in list(cuts):                                # (a low piece that now lies in a room that was run on past it)
            if any(c2 is not c_ and c2[0] == c_[0] and abs(c2[6] - c_[6]) < 1e-9 and all(c2[2][a_] <= c_[2][a_] + 0.01 and c_[3][a_] <= c2[3][a_] + 0.01 for a_ in range(3)) for c2 in cuts):
                cuts[:] = [c2 for c2 in cuts if c2 is not c_]
        for c_ in cuts:
            for fl in c_[4]:
                fl.pop('given', None)
        # the rooms' ends that lie within 0.1 of each other are one face (the lip's underside, read at four heights):
        # the part's own face there when it has one, else their middle one
        for q in range(3):
            for e_ in (2, 3):
                vals = sorted((float(c_[e_][q]), id(c_)) for c_ in cuts)
                runs = []
                for v_, i_ in vals:
                    if runs and v_ - runs[-1][-1][0] < 0.1:
                        runs[-1].append((v_, i_))
                    else:
                        runs.append([(v_, i_)])
                for run in runs:
                    vs = [v_ for v_, i_ in run]
                    t_ = vs[len(vs) // 2]
                    if own.get(q) and min(abs(z - t_) for z in own[q]) < 0.1:
                        t_ = min(own[q], key=lambda z: abs(z - t_))
                    if max(abs(v_ - t_) for v_ in vs) > 1e-9:
                        ids = {i_ for v_, i_ in run}
                        for c_ in cuts:
                            if id(c_) in ids:
                                c_[e_][q] = t_
    # 2.211: a hidden wall that ends in a rounding at a gap (the wall's end, rounded where it turns into the gap's
    # wall). The flat wall stops where the rounding begins, so the room stopped there too and left a stub as long as
    # the rounding is wide, with a sharp corner. Where the part's wall behind the room's end comes out into the air
    # within 4 mm, material still stands in the room before that, and the scan shows a rounding there that touches
    # both the hidden wall and that air's wall: the room runs on to it and the wall's end gets the rounding ('ends').
    ends_ = {}
    if 'wallends' not in os.environ.get('OAK_OFF', ''):
        try:
            for j, s, lo, hi, fls, psts, c0 in cuts:
                if j == 2 or psts or hi[2] - lo[2] < 2.5:
                    continue
                q = 1 - j
                at = 0 if abs(lo[j] - c0) <= abs(hi[j] - c0) else 1
                sj = 1.0 if not at else -1.0                 # (from the wall into the room)
                for end in (0, 1):
                    if any(int(fl['q']) == q and bool(fl['end']) == bool(end) for fl in fls):
                        continue
                    sg = 1.0 if end else -1.0
                    e0 = float((hi if end else lo)[q])

                    def pt_(jj, qq, z):
                        v = [0.0, 0.0, float(z)]
                        v[j], v[q] = float(jj), float(qq)
                        return v

                    def air_(z):                             # how far beyond the room's end the wall behind it comes out into the air
                        prev = 0.0
                        for t in np.arange(0.1, 4.01, 0.1):
                            if not ins(pt_(c0 - sj * 0.3, e0 + sg * t, z)):
                                a_, b_ = prev, float(t)
                                for _ in range(8):
                                    m_ = 0.5 * (a_ + b_)
                                    a_, b_ = (a_, m_) if not ins(pt_(c0 - sj * 0.3, e0 + sg * m_, z)) else (m_, b_)
                                return 0.5 * (a_ + b_)
                            prev = float(t)
                        return None
                    zs_ = np.arange(lo[2] + 0.25, hi[2] - 0.2, 0.5)
                    ts_ = [(float(z), air_(z)) for z in zs_]
                    vals = [t for z, t in ts_ if t is not None and t >= 0.4]
                    if len(vals) < 4:
                        log(f"   wall end {'xyz'[j]} {end}: no air behind it within 4 mm ({[None if t is None else round(t, 2) for z, t in ts_]})") if os.environ.get('OAK_LDBG') else None
                        continue
                    d = float(np.median(vals))
                    zk = [z for z, t in ts_ if t is not None and abs(t - d) < 0.15]
                    if len(zk) < max(4, 0.8 * len(vals)) or max(zk) - min(zk) > 0.5 * (len(zk) - 1) + 0.01:
                        log(f"   wall end {'xyz'[j]} {end}: the air is not at one distance ({[None if t is None else round(t, 2) for z, t in ts_]})") if os.environ.get('OAK_LDBG') else None
                        continue
                    z0, z1 = min(zk) - 0.25, max(zk) + 0.25
                    for z_ in sorted(set(own.get(2) or []) | {float(lo[2]), float(hi[2])}):
                        z0 = z_ if abs(z_ - z0) < 0.3 else z0
                        z1 = z_ if abs(z_ - z1) < 0.3 else z1
                    ef = e0 + sg * d
                    zm_ = float(zk[len(zk) // 2])
                    hit = None                               # the part's flat face that stands there, at the wall's end
                    for f_ in body.Faces():
                        if f_.geomType() != 'PLANE':
                            continue
                        n_ = np.array(f_.normalAt().toTuple()) @ R
                        if abs(n_[q]) < 0.99999:
                            continue
                        c_ = np.array(f_.Center().toTuple()) @ R
                        qv = float(c_[q] - (n_[j] * (c0 - c_[j]) + n_[2] * (zm_ - c_[2])) / n_[q])
                        if abs(qv - ef) < 0.05 and (hit is None or abs(qv - ef) < abs(hit - ef)):
                            v_ = cq.Vertex.makeVertex(*(R @ np.asarray(pt_(c0 - sj * 0.3, qv, zm_), float)).tolist())
                            if v_.distance(f_) < 0.02:
                                hit, hitp = qv, (n_, c_)
                    if hit is None:
                        log(f"   wall end {'xyz'[j]} {end}: no flat wall of the part where the air begins ({ef:.3f})") if os.environ.get('OAK_LDBG') else None
                        continue
                    ef = hit                                 # (the gap's own wall, to the last decimal: a hair beside it the STEP read back as not valid)
                    d = abs(ef - e0)
                    dep = abs(hi[j] - lo[j]) - 0.5           # (the room runs 0.5 past the part's wall)
                    if not all(ins(pt_(c0 + sj * min(0.5, 0.5 * dep), e0 + sg * f_ * d, z_)) for f_ in (0.3, 0.6) for z_ in (zk[0], zk[len(zk) // 2], zk[-1])):
                        log(f"   wall end {'xyz'[j]} {end}: no stub stands there (d {d:.2f})") if os.environ.get('OAK_LDBG') else None
                        continue                             # (no stub stands there)
                    m = (np.abs(Np[:, 2]) < 0.3) & (P[:, 2] > z0 + 0.2) & (P[:, 2] < z1 - 0.2) \
                        & (sj * (P[:, j] - c0) < 0.3) & (sj * (P[:, j] - c0) > -4.6) & (sg * (P[:, q] - ef) < 0.3) & (sg * (P[:, q] - ef) > -4.6)
                    if m.sum() < 12:
                        log(f"   wall end {'xyz'[j]} {end}: {int(m.sum())} scan points") if os.environ.get('OAK_LDBG') else None
                        continue
                    A, B = sj * (P[m, j] - c0), sg * (P[m, q] - ef)      # (the corner at 0, 0; the wall's block where both are negative)
                    best = None
                    for r in np.arange(math.ceil(max(0.4, 0.8 * d) / 0.05) * 0.05, 4.001, 0.05):   # (sizes in steps of 0.05; the room may have run on into the rounding already)
                        sq_ = (A > -r - 0.05) & (B > -r - 0.05)
                        if sq_.sum() < 12:
                            continue
                        res_ = np.hypot(A[sq_] + r, B[sq_] + r) - r
                        on_ = np.abs(res_) < 0.08
                        sc_ = (float(on_.mean()), int(sq_.sum()), float(np.sqrt((res_ ** 2).mean())))
                        if on_.mean() >= 0.7 and (best is None or sc_[2] < best[0][2]):
                            best = (sc_, float(r))
                    if best is None:
                        log(f"   wall end {'xyz'[j]} {end}: no rounding fits (d {d:.2f}, {int(m.sum())} points)") if os.environ.get('OAK_LDBG') else None
                        continue
                    r = round(best[1], 2)
                    (hi if end else lo)[q] = ef
                    # 2.212: the gap's wall stands a hair turned (0.005 mm over its length). 'et': where its plane is at the
                    # line where the rounding touches it; the rounding is set there, and its piece runs on past the wall
                    # into the gap. Ending on the wall, a strip of the piece's face stood 0.004 mm beside it.
                    n_, c_ = hitp
                    et = float(c_[q] - (n_[j] * ((c0 - sj * r) - c_[j]) + n_[2] * (zm_ - c_[2])) / n_[q])
                    ends_.setdefault(id(lo), []).append({'j': int(j), 'at': int(at), 'q': int(q), 'end': int(end), 'r': r, 'c': float(c0), 'e': float(ef), 'z0': float(z0), 'z1': float(z1),
                                                         **({'et': et} if 'endpast' not in os.environ.get('OAK_OFF', '') else {})})
                    log(f"a hidden wall along {'xyz'[j]} ends in a rounding of r {r:.2f} at a gap: its room runs on {d:.2f} mm to the gap ({100 * best[0][0]:.0f} % of {best[0][1]} scan points there on the rounding)")
        except Exception as e:
            log(f'wall ends at a gap: {str(e)[:80]}')
            ends_ = {}
    kept, first = [], body
    thin = lambda b_: sum(1 for f_ in b_.Faces() if f_.Area() < 0.5)

    def rec_(lo, hi, fls):
        g = {'lo': [round(float(q), 7) for q in lo], 'hi': [round(float(q), 7) for q in hi], 'cut': True, 'made': 'room'}
        if any(c1[2] is lo and c2[2] is not lo and c2[0] == c1[0] and c2[1] == c1[1] and abs(c2[6] - c1[6]) < 1e-6 and c2[3][2] > hi[2] + 0.5 for c1 in cuts for c2 in cuts):
            g['low'] = True                                  # (the same wall has a higher room: this one runs on under a gap)
        if turn:
            g['turn'] = float(turn) if 'roomframe' not in os.environ.get('OAK_OFF', '') else round(turn, 5)
        if fls:
            g['fillets'] = fls
        if ends_.get(id(lo)):
            g['ends'] = ends_[id(lo)]
        st_ = [dict(fl, lo=[round(float(q), 7) for q in c2[2]], hi=[round(float(q), 7) for q in c2[3]]) for c2 in cuts if c2[2] is not lo for fl in c2[4]
               if all(c2[2][a_] < hi[a_] and lo[a_] < c2[3][a_] for a_ in range(3))]
        if st_:
            g['stay'] = st_
        ps_ = [o for o in posts if all(o['c'][a_] - o['r'] < hi[a_] and lo[a_] < o['c'][a_] + o['r'] for a_ in range(3) if a_ != o['a'])]
        if ps_:
            g['posts'] = [{k_: ([[int(h[0]), float(h[1]), int(h[2])] for h in v_] if k_ == 'in' else [float(q) for q in v_] if k_ == 'c' else int(v_) if k_ == 'a' else float(v_))
                           for k_, v_ in o.items()} for o in ps_]
        return g
    # 2.206: with a wide corner rounding or a post, the rooms are cut as one shape (room_group). When that leaves a
    # sliver or too many faces, the rooms are read again the plain way (boxes that stop at the flat walls' ends).
    if os.environ.get('OAK_LDBG') and not plain:             # (what the part has near the rooms before they are cut)
        for f_ in body.Faces():
            if f_.geomType() == 'CYLINDER' and f_.Area() < 400.0:
                try:
                    c_, b_ = f_._geomAdaptor().Cylinder(), f_.BoundingBox()
                    if c_.Radius() < 12.0:
                        log(f'   the part has: CYLINDER r {c_.Radius():.3f} axis {[round(q, 3) for q in (c_.Axis().Direction().X(), c_.Axis().Direction().Y(), c_.Axis().Direction().Z())]} through {[round(q, 3) for q in (c_.Location().X(), c_.Location().Y(), c_.Location().Z())]} box {[round(q, 3) for q in (b_.xmin, b_.xmax, b_.ymin, b_.ymax, b_.zmin, b_.zmax)]}')
                except Exception:
                    pass
    if not plain and (posts or any(fl['r'] > hi[j] - lo[j] + 0.01 and fl['r'] > 4.0 for j, s, lo, hi, fls, psts, c0 in cuts for fl in fls)):   # (a wide corner; a floor rounding a hair wider than its room is deep is none)
        gs = [dict(rec_(lo, hi, fls), grp=1) for j, s, lo, hi, fls, psts, c0 in cuts]
        nb = None
        if os.environ.get('OAK_LDBG'):
            for (j, s, lo, hi, fls, psts, c0), g in zip(cuts, gs):
                log(f"   room along {'xyz'[j]} ({s:+d}) wall at {c0:.3f}: {np.round(lo, 3).tolist()} {np.round(hi, 3).tolist()} roundings {[(fl['q'], fl['end'], fl['r']) for fl in fls]}")
        try:
            nb = room_group(cq, body, gs)
        except Exception as e:
            log(f'rooms under a lip as one shape: {str(e)[:80]}')
            if os.environ.get('OAK_LDBG'):
                import traceback
                log(traceback.format_exc()[-1500:])
        def hair(b_):                                        # (faces under 0.05 mm wide; a small face where a rounding ends on a post is no fault)
            n_ = 0
            for f_ in b_.Faces():
                if f_.Area() < 0.5:
                    x_ = f_.BoundingBox()
                    n_ += f_.Area() < 0.05 * max(x_.xlen, x_.ylen, x_.zlen, 1e-9)
            return n_
        if nb is not None and len(nb.Faces()) <= len(body.Faces()) + 10 * len(gs) + 4 * len(posts) + 2 and hair(nb) <= hair(body):
            log(f"{len(gs)} walls hidden under a lip, with {sum(1 for g in gs for fl in g.get('fillets') or [] if fl['r'] > g['hi'][fl['j']] - g['lo'][fl['j']] + 0.01) // 2} wide corner roundings and {len(posts)} round posts: the room in front of them cut as one shape ({body.Volume() - nb.Volume():.0f} mm3)")
            return nb, gs
        if os.environ.get('OAK_LDBG') and nb is not None:
            for f_ in nb.Faces():
                if f_.Area() < 0.5:
                    b_ = f_.BoundingBox()
                    y_ = ''
                    if f_.geomType() == 'CYLINDER':
                        try:
                            c_ = f_._geomAdaptor().Cylinder()
                            y_ = f' r {c_.Radius():.3f} axis {[round(q, 3) for q in (c_.Axis().Direction().X(), c_.Axis().Direction().Y(), c_.Axis().Direction().Z())]} through {[round(q, 3) for q in (c_.Location().X(), c_.Location().Y(), c_.Location().Z())]}'
                        except Exception:
                            pass
                    log(f'     small {f_.geomType()} {f_.Area():.4f} {[round(q, 3) for q in (b_.xmin, b_.xmax, b_.ymin, b_.ymax, b_.zmin, b_.zmax)]}{y_} (turn {turn:.4f})')
        why_ = (f"rooms under a lip as one shape not kept ({'no valid part' if nb is None else f'{len(body.Faces())} -> {len(nb.Faces())} faces, {hair(nb) - hair(body)} slivers'}): read again the plain way")
        if wider_[0] and not tight:
            log(f"rooms under a lip as one shape, the floor rounding as wide as measured, not kept ({'no valid part' if nb is None else f'{hair(nb) - hair(body)} slivers'}): once more with the rounding ending at the opening's wall")
            return lip_room(body, P0, Np0, per, log, False, True)
        log(why_)
        return lip_room(body, P0, Np0, per, log, True)
    for j, s, lo, hi, fls, psts, c0 in cuts:
        log(f"   box {np.round(lo, 2).tolist()} {np.round(hi, 2).tolist()}") if os.environ.get('OAK_LDBG') else None
        g = {'lo': [round(float(q), 7) for q in lo], 'hi': [round(float(q), 7) for q in hi], 'cut': True, 'made': 'room'}
        try:
            if turn:
                g['turn'] = float(turn) if 'roomframe' not in os.environ.get('OAK_OFF', '') else round(turn, 5)
            if fls:
                g['fillets'] = fls
            if ends_.get(id(lo)):
                g['ends'] = ends_[id(lo)]
            st_ = [dict(fl, lo=[round(float(q), 7) for q in c2[2]], hi=[round(float(q), 7) for q in c2[3]]) for c2 in cuts if c2[2] is not lo for fl in c2[4]
                   if all(c2[2][a_] < hi[a_] and lo[a_] < c2[3][a_] for a_ in range(3))]
            if st_:
                g['stay'] = st_
            ps_ = [o for o in posts if all(o['c'][a_] - o['r'] < hi[a_] and lo[a_] < o['c'][a_] + o['r'] for a_ in range(3) if a_ != o['a'])]
            if ps_:
                g['posts'] = [{k_: ([[int(h[0]), float(h[1]), int(h[2])] for h in v_] if k_ == 'in' else [float(q) for q in v_] if k_ == 'c' else int(v_) if k_ == 'a' else float(v_))
                               for k_, v_ in o.items()} for o in ps_]
            tool = room_tool(cq, g)
            nb = cut_tidy(body, tool, again=not g.get('ends'))                        # (a face of no area where the tool's end lies on the floor: cut again, a hair's width counted as touching)
            took, most = body.Volume() - nb.Volume(), float(np.prod(np.array(g['hi']) - np.array(g['lo'])))
            if (g.get('posts') or g.get('fillets')) and nb.isValid():
                nb = room_whole(cq, nb, g)
            # (a room with its floor, walls, the lip's underside and what they split is 6 to 10 more faces; what must not
            # come is a sliver: a face under 0.5 mm2 that was not there. A plain limit of 7 threw away the right cut.)
            if nb.isValid() and len(nb.Solids()) == 1 and took > 0.3 * most and len(nb.Faces()) <= len(body.Faces()) + 14 and thin(nb) <= thin(body):
                body = nb.Solids()[0]
                kept.append(g)
                log(f"a wall hidden under a lip, {abs(hi[j] - lo[j]) - 0.5:.2f} mm behind the part's wall along {'xyz'[j]}: the room in front of it cut ({most:.0f} mm3)")
            else:
                if os.environ.get('OAK_LDBG'):
                    for f_ in nb.Faces():
                        if f_.Area() < 0.5:
                            b_ = f_.BoundingBox()
                            log(f'     small {f_.geomType()} {f_.Area():.4f} {[round(q, 3) for q in (b_.xmin, b_.xmax, b_.ymin, b_.ymax, b_.zmin, b_.zmax)]} {[[round(q, 4) for q in v_.toTuple()] for v_ in f_.Vertices()]} turn {turn}')
                log(f"a wall hidden under a lip along {'xyz'[j]}: its cut not kept (valid {nb.isValid()}, {len(nb.Solids())} solids, {took:.1f} mm3 taken of {most:.1f}, {len(nb.Faces()) - len(body.Faces())} more faces, {thin(nb) - thin(body)} of them slivers)")
        except Exception as e:
            log(f"a wall hidden under a lip along {'xyz'[j]}: {str(e)[:80]}")
    if len(body.Faces()) > len(first.Faces()) + 10 * len(kept) + 2 or thin(body) > thin(first):      # (rooms that leave slivers or steps: none of them)
        log(f"rooms under a lip not kept ({len(first.Faces())} -> {len(body.Faces())} faces for {len(kept)} cuts)")
        return first, []
    return body, kept


def foot_round(body, P, Np, per, log=lambda s: None):
    """2.204: a round boss with a rounded foot (a hollow rounding where the boss meets the face it stands on). The
    levels drew the boss upright with a straight slope at its foot, or sharp. On the finished part, for each round
    boss along one of the part's axes: the scan's sloping points round its foot, as (distance from the axis, height).
    When they lie on one circle that touches both the boss and the face, all the way round, the foot is made that
    rounding (foot_cut). Returns (body, cuts as cut_boxes takes them)."""
    if 'roundfoot' in os.environ.get('OAK_OFF', '') or len(body.Faces()) > 400:
        return body, []
    import cadquery as cq
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    flats = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    kept, seen = [], []
    cands = []
    for f in body.Faces():
        kind = f.geomType()
        if kind == 'CYLINDER':
            try:
                cy = BRepAdaptor_Surface(f.wrapped).Cylinder()
            except Exception:
                continue
            rb = float(cy.Radius())
            ad, al = cy.Axis().Direction(), cy.Axis().Location()
            a0, o = np.array([ad.X(), ad.Y(), ad.Z()]), np.array([al.X(), al.Y(), al.Z()])
            j = int(np.argmax(np.abs(a0)))
            if not 2.0 <= rb <= 60.0 or abs(a0[j]) < 0.999999:
                continue
            try:
                v0_ = f.Vertices()[0].Center()               # (a point on the wall: the face's own middle lies on the axis)
                m_ = np.array(v0_.toTuple())
                out_ = m_ - o - ((m_ - o) @ a0) * a0
                if float(np.array(f.normalAt(v0_).toTuple()) @ out_) < 0.0:
                    continue                                 # (a hole's wall)
            except Exception:
                continue
            cands.append((f, j, o, rb, rb))
        elif kind not in ('PLANE', 'TORUS', 'SPHERE') and 'bosssloped' not in os.environ.get('OAK_OFF', ''):
            # a boss drawn with a sloping side all the way (its outline was read on the rounding): a face turned round
            # one of the part's axes, a little wider at one end
            try:
                vs_, tr_ = f.tessellate(0.05, 0.1)
                Q = np.array([q.toTuple() for q in vs_])
                if len(Q) < 24 or f.Area() < 15.0:
                    continue
                Qn = np.array([f.normalAt(cq.Vector(*q.tolist())).toTuple() for q in Q[::max(1, len(Q) // 40)]])
                Qs = Q[::max(1, len(Q) // 40)]
            except Exception:
                continue
            for j in range(3):
                u_, v_ = [q for q in range(3) if q != j]
                tq = Q[:, j] - Q[:, j].mean()
                A = np.c_[2.0 * Q[:, u_], 2.0 * Q[:, v_], np.ones(len(Q)), tq, tq * tq]
                sol = np.linalg.lstsq(A, Q[:, u_] ** 2 + Q[:, v_] ** 2, rcond=None)[0]
                rho = np.hypot(Q[:, u_] - sol[0], Q[:, v_] - sol[1])
                fit = np.sqrt(np.maximum(sol[2] + sol[0] ** 2 + sol[1] ** 2 + sol[3] * tq + sol[4] * tq * tq, 1e-9))
                sect = len(set(np.floor((np.arctan2(Q[:, v_] - sol[1], Q[:, u_] - sol[0]) + math.pi) / (math.pi / 6)).astype(int).tolist()))
                if float(np.sqrt(np.mean((rho - fit) ** 2))) > 0.03 or sect < 11 or not 2.0 <= rho.min() <= rho.max() <= 60.0 or rho.max() - rho.min() > 3.0 or rho.max() - rho.min() < 0.05:
                    continue
                o = np.zeros(3)
                o[u_], o[v_], o[j] = float(sol[0]), float(sol[1]), float(Q[:, j].mean())
                rad = Qs - o
                rad[:, j] = 0.0
                if float(np.mean((Qn * rad).sum(1) > 0.0)) < 0.9:
                    continue                                 # (a hole's wall)
                cands.append((f, j, o, float(rho.min()), float(rho.max())))
                break
    for f, j, o, rb, rhi in cands:
        for s_ in (1.0, -1.0):                               # the boss stands up along a from a face at its foot
            a = np.zeros(3)
            a[j] = s_
            if any(abs(rb - q[0]) < 0.05 and np.linalg.norm(np.cross(o - q[1], a)) < 0.05 and q[2] == (j, s_) for q in seen):
                continue
            v = P - o
            t = v @ a
            w = v - t[:, None] * a
            rho = np.linalg.norm(w, axis=1)
            na = Np @ a
            nr = (Np * w).sum(1) / np.maximum(rho, 1e-9)
            near = np.nonzero((rho > rb - 0.3) & (rho < rb + 16.0) & (na > 0.2) & (na < 0.97) & (nr > 0.2))[0]
            if os.environ.get('OAK_LDBG'):
                log(f'   boss r {rb:.2f} along {s_ * (j + 1):+.0f}: {len(near) * per:.0f} mm2 of sloping points round it')
            if len(near) * per < 15.0:
                continue
            # the face the boss stands on: a flat face of the part looking along a, under the sloping points
            lev = sorted({round(float((c_ - o) @ a), 6) for n_, c_ in flats if float(n_ @ a) > 0.999999})
            u_, v_ = [q for q in range(3) if q != j]
            best = None
            for tf in lev:
                k = near[(t[near] > tf - 0.2) & (t[near] < tf + 16.0)]
                if len(k) * per < 15.0:
                    continue
                o2, R, rc, tc = o.copy(), None, None, None
                for it in range(6):                          # the circle through (distance from the axis, height), then the
                    w2 = P[near] - o2                        # axis from the rounding's own middle line, in turn
                    t2 = w2 @ a
                    rho2 = np.linalg.norm(w2 - t2[:, None] * a, axis=1)
                    sel = np.isin(near, k)
                    A = np.c_[2.0 * rho2[sel], 2.0 * t2[sel], np.ones(int(sel.sum()))]
                    sol = np.linalg.lstsq(A, rho2[sel] ** 2 + t2[sel] ** 2, rcond=None)[0]
                    rc, tc = float(sol[0]), float(sol[1])
                    R = math.sqrt(max(sol[2] + rc * rc + tc * tc, 1e-9))
                    d = np.abs(np.hypot(rho2 - rc, t2 - tc) - R)
                    k2 = near[(d < (0.3 if it < 2 else 0.08)) & (rho2 < rc + 0.1) & (t2 < tc + 0.1) & (t2 > tf - 0.2)]
                    if len(k2) < 30 or not 0.3 <= R <= 20.0:
                        k = k2
                        break
                    k = k2
                    Q = P[k] + R * Np[k]                     # (each point's way out leads to the middle line: a circle round the axis)
                    B = np.c_[2.0 * Q[:, u_], 2.0 * Q[:, v_], np.ones(len(k))]
                    cs = np.linalg.lstsq(B, Q[:, u_] ** 2 + Q[:, v_] ** 2, rcond=None)[0]
                    if abs(cs[0] - o[u_]) > 1.0 or abs(cs[1] - o[v_]) > 1.0:
                        break
                    o2[u_], o2[v_] = float(cs[0]), float(cs[1])
                if os.environ.get('OAK_LDBG'):
                    log(f'     face at {tf:.2f}: {len(k)} points, circle r {R:.2f} at ({rc:.2f}, {tc:.2f}), axis moved {np.linalg.norm(o2 - o):.2f}')
                if len(k) < 30 or not 0.5 <= R <= 15.0:
                    continue
                w2 = P[k] - o2
                t2 = w2 @ a
                rho2 = np.linalg.norm(w2 - t2[:, None] * a, axis=1)
                rms = float(np.sqrt(np.mean((np.hypot(rho2 - rc, t2 - tc) - R) ** 2)))
                if rms > 0.04 or not rb - 0.5 <= rc - R <= rhi + 0.5 or abs(tc - R - (tf + float((o - o2) @ a))) > 0.15:
                    continue                                 # (no one circle, or it does not touch both the boss and the face)
                if best is None or len(k) > len(best[0]):
                    best = (k, R, tf, rms, o2, rc - R)
            if best is None:
                continue
            k, R, tf, rms, o2, rb2 = best
            R = round(R, 2)
            w2 = P[k] - o2
            t2 = w2 @ a
            rho2 = np.linalg.norm(w2 - t2[:, None] * a, axis=1)
            sect = len(set(np.floor((np.arctan2(w2[:, v_], w2[:, u_]) + math.pi) / (math.pi / 6)).astype(int).tolist()))
            ang = np.degrees(np.arctan2(t2 - (tf + R), rho2 - (rb2 + R)))        # (-180 at the boss, -90 at the face)
            if sect < 10 or np.percentile(ang, 97) - np.percentile(ang, 3) < 30.0 or len(k) * per < 15.0:
                if os.environ.get('OAK_LDBG'):
                    log(f'     r {R:.2f}: not all the way round or too little of a rounding ({sect} of 12 sectors, {len(k) * per:.0f} mm2)')
                continue                                     # (not all the way round, or too little of a rounding to tell it from a slope)
            if near_share(body, P[k], 1500, 0.1) >= 0.8:
                if os.environ.get('OAK_LDBG'):
                    log(f'     r {R:.2f}: the part is that rounding there already')
                continue                                     # (the part is that rounding there already)
            bb_ = f.BoundingBox()
            top = max(float((np.array([bb_.xmin, bb_.ymin, bb_.zmin]) - o) @ a), float((np.array([bb_.xmax, bb_.ymax, bb_.zmax]) - o) @ a)) - tf
            ends_ = [q - tf for q in lev if abs(q - tf - top) < 0.25]     # (a sloping face's box is loose: the boss ends on its flat end)
            if ends_:
                top = min(ends_, key=lambda q: abs(q - top))
            c = o2 + (tf - float((o2 - o) @ a)) * a
            g = {'foot': {'c': [round(float(q), 6) for q in c], 'a': a.tolist(), 'rb': round(float(rb2), 3), 'r': R, 'was': round(rhi, 4), **({'was0': round(rb, 4)} if rhi > rb + 1e-6 else {}), 'off': round(float(np.linalg.norm((o2 - o) - ((o2 - o) @ a) * a)), 4), 'top': round(top, 6)}, 'cut': True, 'made': 'foot'}
            holes, bad = [], False                             # holes along the boss that open under the rounding
            for f2 in body.Faces():
                if f2.geomType() != 'CYLINDER':
                    continue
                try:
                    c2 = BRepAdaptor_Surface(f2.wrapped).Cylinder()
                except Exception:
                    continue
                d2, l2 = c2.Axis().Direction(), c2.Axis().Location()
                if abs(abs(float(np.array([d2.X(), d2.Y(), d2.Z()]) @ a)) - 1.0) > 1e-6:
                    continue
                h0 = np.array([l2.X(), l2.Y(), l2.Z()])
                h0 = h0 + float((c - h0) @ a) * a
                dd, rh = float(np.linalg.norm(h0 - c)), float(c2.Radius())
                b2 = f2.BoundingBox()
                ts = [float((np.array(q) - c) @ a) for q in ((b2.xmin, b2.ymin, b2.zmin), (b2.xmax, b2.ymax, b2.zmax))]
                if dd < 0.05 or dd - rh > rb2 + R or dd + rh < rb2 or max(ts) < -0.05 or min(ts) > 0.05:
                    continue                                 # (the boss itself or its own hole, clear of the rounding, or not reaching the face)
                try:                                         # only a hole's wall: a rounded outer corner of the part near the boss is none
                    v2 = f2.Vertices()[0].Center()
                    m2 = np.array(v2.toTuple()) - h0
                    m2 = m2 - (m2 @ a) * a
                    if float(np.array(f2.normalAt(v2).toTuple()) @ m2) > 0.0:
                        continue
                except Exception:
                    continue
                if dd - rh < rb2 + 0.02:
                    bad = True                               # (it cuts into the boss too: left as it is)
                elif not any(np.linalg.norm(h0 - np.array(q[:3])) < 0.01 for q in holes):
                    holes.append([float(q) for q in h0] + [rh])   # (as the part has them, to the last digit: the cut lies on the hole's own wall)
            if bad:
                log(f"a round boss of d {2 * rb2:.2f} with a rounded foot of r {R:.2f} in the scan: a hole cuts into the boss there, left as it is")
                continue
            if holes:
                g['foot']['holes'] = holes
            if os.environ.get('OAK_LDBG'):
                log(f'     {g}')
            try:
                nb = foot_cut(cq, body, g['foot'])
                n2 = near_share(nb, P[k], 1500, 0.1) if nb.isValid() and len(nb.Solids()) == 1 else 0.0
                if n2 >= 0.9 and len(nb.Faces()) <= len(body.Faces()) + 2 + 3 * len(holes):
                    body = nb.Solids()[0]
                    kept.append(g)
                    seen.append((rb, o, (j, s_)))
                    log(f"a round boss of d {2 * rb2:.2f} with a rounded foot of r {R:.2f} in the scan ({len(k) * per:.0f} mm2, all the way round along {'xyz'[j]}): its foot made that rounding")
                else:
                    log(f"a round boss of d {2 * rb2:.2f} with a rounded foot of r {R:.2f} in the scan: not kept ({round(100 * n2)} % of the rounding within 0.1 mm, {len(nb.Faces()) - len(body.Faces())} more faces, valid {nb.isValid()}, {len(nb.Solids())} solids)")
            except Exception as e:
                log(f"a round boss with a rounded foot in the scan: {str(e)[:80]}")
    return body, kept


def ball_boss(body, P, Np, per, log=lambda s: None):
    """2.204: a round boss whose flank is part of a ball (a domed boss with a flat end). The flank is a ring too narrow
    for a face of its own, so it was drawn as a straight chamfer round an upright boss. On the finished part: the
    scan's sloping points (P, the ways they look Np, in the body's axes; per = mm2 a point stands for) that lie on one
    ball all the way round one of the part's axes, where the part is not that ball yet. The boss is cut to the ball
    between its flat end and the face it stands on (dome_cut). Returns (body, cuts as cut_boxes takes them)."""
    if 'ballboss' in os.environ.get('OAK_OFF', '') or len(body.Faces()) > 400:
        return body, []
    import cadquery as cq
    rng = np.random.default_rng(5)
    flats = [(np.array(f.normalAt().toTuple()), np.array(f.Center().toTuple())) for f in body.Faces() if f.geomType() == 'PLANE']
    kept = []
    for j in range(3):
        for s in (1.0, -1.0):
            a = np.zeros(3)
            a[j] = s
            idx = np.nonzero((Np[:, j] * s > 0.2) & (Np[:, j] * s < 0.97))[0]
            for _ in range(3):
                if len(idx) * per < 40.0:
                    break
                sub = idx if len(idx) <= 6000 else rng.choice(idx, 6000, replace=False)
                i1, i2 = rng.choice(idx, 600), rng.choice(idx, 600)
                n1, n2, w = Np[i1], Np[i2], P[i1] - P[i2]
                d = (n1 * n2).sum(1)
                den = np.where(1.0 - d * d > 0.02, 1.0 - d * d, np.nan)
                t = ((w * n1).sum(1) - d * (w * n2).sum(1)) / den
                u = t * d - (w * n2).sum(1)
                c1, c2 = P[i1] - t[:, None] * n1, P[i2] - u[:, None] * n2
                ok = np.isfinite(t) & (t > 3.0) & (t < 80.0) & (np.abs(t - u) < 0.3) & (np.linalg.norm(c1 - c2, axis=1) < 0.2)
                best = None
                for q in np.nonzero(ok)[0][:80]:
                    c, r = 0.5 * (c1[q] + c2[q]), 0.5 * (t[q] + u[q])
                    v = P[sub] - c
                    dist = np.linalg.norm(v, axis=1)
                    n_ = int(((np.abs(dist - r) < 0.1) & ((v * Np[sub]).sum(1) > 0.98 * dist)).sum())
                    if best is None or n_ > best[0]:
                        best = (n_, c, r)
                if best is None or best[0] * per * len(idx) / len(sub) < 40.0:
                    break
                c, r = best[1], best[2]
                inl = None
                for tol in (0.1, 0.06, 0.06):                # the ball through its own points
                    v = P[idx] - c
                    dist = np.linalg.norm(v, axis=1)
                    inl = idx[(np.abs(dist - r) < tol) & ((v * Np[idx]).sum(1) > 0.98 * dist)]
                    if len(inl) < 30:
                        break
                    A = np.c_[2.0 * P[inl], np.ones(len(inl))]
                    sol = np.linalg.lstsq(A, (P[inl] ** 2).sum(1), rcond=None)[0]
                    c, r = sol[:3], math.sqrt(max(sol[3] + sol[:3] @ sol[:3], 1e-9))
                if inl is None or len(inl) * per < 40.0:
                    break
                idx = np.setdiff1d(idx, inl)
                v = P[inl] - c
                rms = float(np.sqrt(np.mean((np.linalg.norm(v, axis=1) - r) ** 2)))
                tt = v @ a
                u_, v_ = [q for q in range(3) if q != j]
                sect = len(set(np.floor((np.arctan2(v[:, v_], v[:, u_]) + math.pi) / (math.pi / 6)).astype(int).tolist()))
                lo, hi = float(np.percentile(tt, 1)), float(np.percentile(tt, 99))
                if rms > 0.04 or sect < 10 or hi - lo < 1.0 or math.degrees(math.acos(min(1.0, max(-1.0, lo / r))) - math.acos(min(1.0, max(-1.0, hi / r)))) < 10.0:
                    continue                                 # (not all the way round, or too little of a ball to tell it from a cone)
                lev = [float((c_ - c) @ a) for n_, c_ in flats if float(n_ @ a) > 0.999999]
                t0 = min(lev, key=lambda q: abs(q - hi), default=None)
                t1 = min(lev, key=lambda q: abs(q - lo), default=None)
                if t0 is None or abs(t0 - hi) > 0.4 or abs(t1 - lo) > 0.4 or t1 < 0.0 or t0 - t1 < 1.0 or r * r - t0 * t0 < 0.25:
                    continue                                 # (no flat end, no face it stands on, or past its widest)
                if near_share(body, P[inl], 1500, 0.1) >= 0.8:
                    continue                                 # (the part is that ball there already)
                g = {'dome': {'c': [round(float(q), 4) for q in c], 'a': a.tolist(), 'r': round(float(r), 3), 't0': round(t0, 4), 't1': round(t1, 4)}, 'cut': True}
                try:
                    nb = dome_cut(cq, body, g['dome'])
                    n2 = near_share(nb, P[inl], 1500, 0.1) if nb.isValid() and len(nb.Solids()) == 1 else 0.0
                    if n2 >= 0.9 and len(nb.Faces()) <= len(body.Faces()) + 2:
                        body = nb.Solids()[0]
                        g['made'] = 'boss'
                        kept.append(g)
                        log(f"a round boss whose flank is a ball of r {r:.2f} in the scan ({len(inl) * per:.0f} mm2, all the way round along {'xyz'[j]}): cut to that ball over {t0 - t1:.2f} mm")
                    else:
                        log(f"a round boss whose flank is a ball of r {r:.2f} in the scan: its cut not kept ({round(100 * n2)} % of the flank within 0.1 mm, {len(nb.Faces()) - len(body.Faces())} more faces)")
                except Exception as e:
                    log(f"a round boss whose flank is a ball in the scan: {str(e)[:80]}")
    return body, kept


def slope_cuts(body, P, Np, per, score, log=lambda s: None):
    """2.145: sloping flat faces that the build drew as a square block (the Voron front bed mount: the ramp behind its
    middle boss stood up to 3.7 mm proud). Scan points P (normals Np, each standing for per mm2; all in the body's
    axes) that lie INSIDE the body and look along none of its axes are faces of something cut off it. The planes that
    hold most of them are found one at a time; each cuts away what lies beyond it, between the two ends its points
    reach along the axis it runs along most nearly (set onto flat faces of the body within 0.8 mm). A cut stays only
    when the scan shows no face of the part in what it takes away, the body stays one sound solid of at most 4 more
    faces, and the part comes closer to the scan (score(body) -> share within 0.3 mm). Returns (body, cuts)."""
    if 'slopecuts' in os.environ.get('OAK_OFF', ''):
        return body, []
    import cadquery as cq
    t0 = time.time()
    slo = np.abs(Np).max(1) < 0.99
    ins, far = _inside_pts(body, P, slo)
    sl = ins & slo
    # 2.196: a small sloping face counts too (the Prusa motor plate's foot is a wedge of 3 x 6 mm that was drawn as a
    # block: 14 mm2 of it lie inside the body). The part then has to come closer by three quarters of that face's share
    # of the scan at least (and by 0.1 %), where the fixed bar asks more than so small a face can give. (Half the share
    # and 0.05 % let a flat spot of 9 mm2 on a free-form face through: a cut for no gain.)
    SLOPE_MM2 = globals()['SLOPE_MM2'] if 'tinyramps' in os.environ.get('OAK_OFF', '') else SLOPE_SMALL
    if sl.sum() * per < SLOPE_MM2:
        return body, []
    Y = P[_inside_pts(body, P, ~slo)[0]]                     # square faces of the scan inside the body: of cuts not made (yet)
    X, Nx = P[sl], Np[sl]
    left = np.ones(len(X), bool)
    rng = np.random.default_rng(3)
    found = []
    for _ in range(4):
        idx = np.where(left)[0]
        if len(idx) * per < SLOPE_MM2:
            break
        best = None
        for i in rng.choice(idx, size=min(300, len(idx)), replace=False):
            m = left & (np.abs((X - X[i]) @ Nx[i]) < 0.12) & (Nx @ Nx[i] > 0.97)
            if best is None or m.sum() > best.sum():
                best = m
        if best.sum() * per < SLOPE_MM2:
            break
        n = Nx[best].mean(0)
        n /= np.linalg.norm(n)
        own = best & (Nx @ n > 0.99)                         # (without the points of a neighbour face that leans a few degrees another way)
        if own.sum() * per >= SLOPE_MM2:
            best = own
            n = Nx[best].mean(0)
            n /= np.linalg.norm(n)
        left &= ~best
        if best.sum() * per < globals()['SLOPE_MM2'] and (Nx[best] @ n > 0.9976).mean() < 0.7:
            # (2.196: a small face has to be flat by its normals too, 70 % within 4 degrees. A strip of a rounded edge
            #  lies within the 0.12 mm as well, and its cut left a chamfer that ended in a notch: a door latch)
            continue
        o = X[best].mean(0)
        j = int(np.argmin(np.abs(n)))
        found.append({'n': n, 'o': o, 'j': j, 'm': best, 'lo': float(X[best][:, j].min()), 'hi': float(X[best][:, j].max()), 'free': [True, True]})
    for f in found:
        # the ends: on flat faces of the body just outside them. Points inside the body start 0.45 mm from its faces,
        # so a face that runs out to a wall is seen to end up to a millimetre short of it (0.8 mm was too little: the
        # Voron panel clip's chamfer left a thin fin standing at each end)
        ends = sorted(fc.Center().toTuple()[f['j']] for fc in body.Faces() if fc.geomType() == 'PLANE' and abs(abs(fc.normalAt().toTuple()[f['j']]) - 1.0) < 1e-6)
        lo_ = [q for q in ends if -0.3 < f['lo'] - q < 1.5]
        hi_ = [q for q in ends if -0.3 < q - f['hi'] < 1.5]
        if lo_:
            f['lo'], f['free'][0] = min(lo_), False
        if hi_:
            f['hi'], f['free'][1] = max(hi_), False
        # an end still loose, where the part itself ends within 3 mm under the plane (a chamfer that meets its
        # neighbour's in a corner, an end wall that leans): the cut runs out of the part there
        for k_, (e_, sg) in enumerate((('lo', -1.0), ('hi', 1.0))):
            if not f['free'][k_]:
                continue
            Xm = X[f['m']]
            c = Xm[np.abs(Xm[:, f['j']] - f[e_]) < 1.0].mean(0) - 0.3 * f['n']
            for t in np.arange(0.25, 3.01, 0.25):
                q = c + sg * t * np.eye(3)[f['j']]
                if not body.isInside(cq.Vector(*q.tolist())):
                    f[e_], f['free'][k_] = float(c[f['j']] + sg * (t + 0.5)), False
                    break
    if 'tinyramps' not in os.environ.get('OAK_OFF', ''):
        vs = np.array([v.toTuple() for v in body.Vertices()])
        for f in found:
            # 2.196: an end set onto a face where the part itself ends (a wedge standing out of a wall, as long as its
            # block): the cut runs a millimetre on, or a wall of no thickness is left standing in that face
            for k_, (e_, sg) in enumerate((('lo', -1.0), ('hi', 1.0))):
                if f['free'][k_]:
                    continue
                Xm = X[f['m']]
                nr_ = Xm[np.abs(Xm[:, f['j']] - f[e_]) < 1.5]
                if not len(nr_):
                    continue
                c = nr_.mean(0) - 0.3 * f['n']
                c[f['j']] = f[e_] + sg * 0.3
                if not body.isInside(cq.Vector(*c.tolist())):
                    f[e_] += sg * 1.0
            # and a plane that passes a corner line of the body by a hair goes through it (else a face a few
            # thousandths wide is left along that line)
            d = (vs - f['o']) @ f['n']
            k = (np.abs(d) < 0.05) & (vs[:, f['j']] > f['lo'] - 1e-3) & (vs[:, f['j']] < f['hi'] + 1e-3)
            if k.sum() >= 2 and np.ptp(d[k]) < 0.01:
                vk = vs[k][np.argsort(vs[k][:, f['j']])]
                t_ = vk[-1] - vk[0]
                if np.linalg.norm(t_) > 1.0:                 # (the plane turned by that hair too, to hold the line itself)
                    t_ /= np.linalg.norm(t_)
                    n_ = f['n'] - (f['n'] @ t_) * t_
                    f['n'] = n_ / np.linalg.norm(n_)
                f['o'] = f['o'] + float((vk[0] - f['o']) @ f['n']) * f['n']
    for a in found:                                          # two faces that meet end to end along one axis
        for b in found:
            if a is b or a['j'] != b['j'] or not (a['free'][1] and b['free'][0]) or abs(a['hi'] - b['lo']) > 1.5:
                continue
            j = a['j']
            if (b['n'] - a['n'])[j] > 0:                     # a ridge: each plane runs on past it, above the other, so both cuts overlap and meet in the ridge's own line
                a['hi'], b['lo'] = a['hi'] + 1.0, b['lo'] - 1.0
            else:                                            # a valley: one end for both
                a['hi'] = b['lo'] = 0.5 * (a['hi'] + b['lo'])
            a['free'][1] = b['free'][0] = False
    cuts, base = [], None
    nd_ = 4 if 'tinyramps' in os.environ.get('OAK_OFF', '') else 7        # (2.196: four decimals left the cut a hair off the body's own faces: faces of no area)
    for f in found:
        n, o, j, best, lo, hi = f['n'], f['o'], f['j'], f['m'], f['lo'], f['hi']
        if hi - lo < 1.0:
            continue
        # where the face ends INSIDE the part (a ramp that comes down onto a plate), the cut ends with it: at the foot
        # of the face along each other axis, when the plane carried on 1.5 mm past it lies in the part's material
        frm = {}
        for q in range(3):
            if q == j or abs(n[q]) < 0.2:
                continue
            sg = 1.0 if n[q] > 0 else -1.0
            e = float((X[best][:, q] * sg).min()) * sg
            d = -sg * np.eye(3)[q]
            d = d - (d @ n) * n
            d /= np.linalg.norm(d)
            foot = X[best][np.abs(X[best][:, q] - e) < 0.5][:40]
            deep = sum(body.isInside(cq.Vector(*(f_ + 1.5 * d - 0.3 * n).tolist())) for f_ in foot)
            if len(foot) and deep > 0.6 * len(foot):
                e0_, big_ = e, 0.0
                for fc in body.Faces():
                    if fc.geomType() == 'PLANE' and abs(abs(fc.normalAt().toTuple()[q]) - 1.0) < 1e-6 and abs(fc.Center().toTuple()[q] - (e if nd_ == 4 else e0_)) < 0.8:
                        if nd_ == 4:
                            e = fc.Center().toTuple()[q]
                        elif fc.Area() > big_:               # (2.196: the biggest such face, not the last one met)
                            e, big_ = fc.Center().toTuple()[q], fc.Area()
                frm[str(q)] = round(float(e), nd_)
        # the scan's own faces beyond the plane, between the ends, where the body has its faces: the part is there
        up = (P - o) @ n                                     # (a face that curves a little lies up to a millimetre off its plane: that is the same face)
        over = (~far) & (up > 0.35) & ((up > 1.0) | (Np @ n < 0.9)) & (P[:, j] > lo + 0.2) & (P[:, j] < hi - 0.2)
        if over.sum() <= 0.1 * best.sum():                   # (next to nothing of the part beyond the plane anywhere: the plain cut, with no foot to end at.
                                                             #  Ending it at a foot that is only the block drawn too big left fins standing on the Voron front bed mount)
            frm = {}
        for q_, v_ in frm.items():
            over &= (P[:, int(q_)] > v_ + 0.2) if n[int(q_)] > 0 else (P[:, int(q_)] < v_ - 0.2)
        if over.sum() > 0.1 * best.sum():
            log(f'a sloping face of {best.sum() * per:.0f} mm2 inside the part: no cut (the scan has {over.sum() * per:.0f} mm2 of the part beyond it)')
            continue
        g = {'slope': {'o': [round(float(v), nd_) for v in o], 'n': [round(float(v), max(6, nd_)) for v in n], 'axis': j, 'lo': round(lo, nd_), 'hi': round(hi, nd_), **({'from': frm} if frm else {})}}
        nb = cut_boxes(body, [g], log)
        if not g.get('cut') or len(nb.Faces()) > len(body.Faces()) + 4:
            log(f"a sloping face of {best.sum() * per:.0f} mm2 inside the part: its cut not kept ({'no sound solid' if not g.get('cut') else f'{len(body.Faces())} -> {len(nb.Faces())} faces'})")
            continue
        # square faces of the scan near the sloping one (within its own size) that are still buried in the body after
        # the cut, half its area or more: the face is a wall of a bigger square cut that is not made, and is left to
        # the step that makes it (the mould block: the two leaning end walls of its side notch were cut first, and the
        # step that cuts the notch square then no longer saw one notch). A ramp's own foot is laid bare by its cut.
        Xm = X[best][::max(1, int(best.sum()) // 400)]
        nr = np.zeros(len(Y), bool)
        for s0 in range(0, len(Y), 512):
            nr[s0:s0 + 512] = ((Y[s0:s0 + 512, None, :] - Xm[None]) ** 2).sum(2).min(1) < best.sum() * per
        bur = int(_inside_pts(nb, Y[nr], None, True)[0].sum()) if nr.any() else 0
        if bur * per > max(SLOPE_MM2, 0.5 * best.sum() * per):
            log(f'a sloping face of {best.sum() * per:.0f} mm2 inside the part: no cut (beside it {bur * per:.0f} mm2 of square faces stay buried in the part: a wall of a bigger cut)')
            continue
        base = score(body) if base is None else base
        now = score(nb)
        if now < base + (SLOPE_GAIN if 'tinyramps' in os.environ.get('OAK_OFF', '') else max(0.001, min(SLOPE_GAIN, 0.75 * best.sum() / len(P)))):
            log(f'a sloping face of {best.sum() * per:.0f} mm2 inside the part: its cut not kept ({100 * now:.1f} % against {100 * base:.1f} % within 0.3 mm)')
            continue
        log(f"a sloping flat face of {best.sum() * per:.0f} mm2 that was drawn as a block: cut to its plane, {len(body.Faces())} -> {len(nb.Faces())} faces, {100 * base:.1f} -> {100 * now:.1f} % within 0.3 mm")
        body, base = nb, now
        cuts.append(g)
    if time.time() - t0 > 20:
        log(f'sloping faces inside the part: looked for in {time.time() - t0:.0f} s')
    return body, cuts


def cross_cuts(body, m, log=lambda s: None, only=None):
    """What the other two directions cut into a part drawn along one (2.129): a side profile pushed through, with
    holes and pockets from above. The scan's points that lie INSIDE the body, away from its faces, are faces of
    something cut out of it. Among them, along each of the other two axes: walls on a circle are a round hole (down to
    its floor when the points show one, else through); flat faces square to the axis are the floor of a pocket, cut
    from the floor out of the part, as a box when its floor is a rectangle. Returns (body, holes, boxes)."""
    import cadquery as cq
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.BRepExtrema import BRepExtrema_DistShapeShape
    from OCP.gp import gp_Pnt
    S = _S()
    if 'crosscuts' in os.environ.get('OAK_OFF', ''):
        return body, [], []
    P, Np = S.sample(m['T'], m['N'], m['A'], 24000, seed=11)
    per = float(m['A'].sum()) / len(P)                       # mm2 a point stands for

    def inside(bd):
        # far from the body's faces: against points spread 0.2 mm apart over them, found through a grid of 0.5 mm cells
        # (a distance to the solid itself for each of 24,000 points took minutes on a part of many faces)
        v, t = bd.tessellate(0.05, 0.3)
        Tb = np.array([[q.x, q.y, q.z] for q in v])[np.array(t)]
        Nb, Ab = S.normals_areas(Tb)
        B, _ = S.sample(Tb, Nb, Ab, int(min(1500000, max(20000, Ab.sum() / 0.03))), seed=5)
        g, o = 0.5, np.minimum(B.min(0), P.min(0)) - 1.0
        kb = np.floor((B - o) / g).astype(np.int64)
        dim = np.floor((np.maximum(B.max(0), P.max(0)) + 1.0 - o) / g).astype(np.int64) + 2
        key = (kb[:, 0] * dim[1] + kb[:, 1]) * dim[2] + kb[:, 2]
        order = np.argsort(key, kind='stable')
        key, B = key[order], B[order]
        kp = np.floor((P - o) / g).astype(np.int64)
        d2 = np.full(len(P), 9.0)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    kq = ((kp[:, 0] + dx) * dim[1] + kp[:, 1] + dy) * dim[2] + kp[:, 2] + dz
                    lo_, hi_ = np.searchsorted(key, kq, 'left'), np.searchsorted(key, kq, 'right')
                    for c in range(int((hi_ - lo_).max()) if len(kq) else 0):
                        w = np.where(lo_ + c < hi_)[0]
                        if not len(w):
                            break
                        d2[w] = np.minimum(d2[w], ((P[w] - B[lo_[w] + c]) ** 2).sum(1))
        far = d2 > 0.45 ** 2
        ins = np.zeros(len(P), bool)
        if far.sum() > 0.45 * len(P):                        # (not a part that is this body with things cut out of it)
            return ins
        for i in np.where(far)[0]:
            ins[i] = bd.isInside(cq.Vector(*P[i].tolist()))
        return ins

    ins = inside(body)
    if ins.sum() < (0.002 if only else 0.01) * len(P):
        return body, [], []
    # the cuts stand square to faces of their own, which need not be the outline's: the ways those faces look, seen
    # along the levels' direction, give the turns to look in (the fullest first, and none last)
    turns = []
    up = ins & (np.abs(Np[:, 2]) < 0.2)
    if up.sum() >= 30:
        ang = np.degrees(np.arctan2(Np[up, 1], Np[up, 0])) % 90.0
        hist = np.bincount(np.round(ang * 2).astype(int) % 180, minlength=180).astype(float)     # (half degrees: flat faces make a sharp peak)
        hist = hist + np.roll(hist, 1) + np.roll(hist, -1)
        for _ in range(3):
            k = int(hist.argmax())
            if hist[k] < 0.15 * up.sum():
                break
            d_ = (ang - 0.5 * k + 45.0) % 90.0 - 45.0
            t_ = float(0.5 * k + np.mean(d_[np.abs(d_) < 1.0]))
            t_ = (t_ + 45.0) % 90.0 - 45.0
            hist[[(k + q) % 180 for q in range(-8, 9)]] = 0
            if all(abs(t_ - q) > 1.5 for q in turns):
                turns.append(0.0 if abs(t_) < 1.0 else t_)
    if all(abs(q) > 1.5 for q in turns):
        turns.append(0.0)
    nb, holes, boxes = body, [], []
    for it, turn in enumerate(turns):
        if it:
            ins = inside(nb)
            if ins.sum() < 0.005 * len(P):
                break
        c_, s_ = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        Rt = np.array([[c_, s_, 0.0], [-s_, c_, 0.0], [0.0, 0.0, 1.0]])     # (map frame -> the turned one)
        bt = nb.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), -turn) if turn else nb
        hs, bx = _cross_frame(bt, P[ins] @ Rt.T, Np[ins] @ Rt.T, per, log, P @ Rt.T, Np @ Rt.T, only)
        many_ = sum(1 for h_ in hs + holes if not h_.get('step')) + len(bx) + len(boxes)   # (a hole's wider ends count with their hole)
        if many_ > 16:                                       # (no few clean cuts: a body that is not the part's)
            log(f'cuts from the other sides not kept: {many_} of them (no few clean cuts)')
            return body, [], []
        for h in hs:
            h['p'], h['a'] = (np.asarray(h['p'], float) @ Rt).tolist(), (np.asarray(h['a'], float) @ Rt).tolist()
        for g in bx:
            if g.get('cyl'):
                g['cyl']['p'], g['cyl']['a'] = (np.asarray(g['cyl']['p'], float) @ Rt).tolist(), (np.asarray(g['cyl']['a'], float) @ Rt).tolist()
            elif g.get('round') or g.get('poly'):
                y_ = g.get('round') or g['poly']
                for q in ('p', 'a', 'u'):
                    y_[q] = (np.asarray(y_[q], float) @ Rt).tolist()
            elif turn:
                g['turn'] = round(turn, 3)
        if 'boxends' not in os.environ.get('OAK_OFF', ''):   # 2.173: pockets that end within 0.01 of each other end on one plane (no hair-thin step)
            plain_ = lambda g_: isinstance(g_.get('lo'), list) and isinstance(g_.get('hi'), list) and len(g_['lo']) == 3 and set(g_) <= {'lo', 'hi', 'cut'}   # (a plain box only: an arched or turned pocket carries more that must fit it)
            seen_ = [g_ for g_ in boxes if plain_(g_)]
            for g in bx:
                if not plain_(g):
                    continue
                for i_ in range(3):
                    for e_ in ('lo', 'hi'):
                        for o_ in seen_:
                            v_ = [w_ for w_ in (o_['lo'][i_], o_['hi'][i_]) if 1e-12 < abs(g[e_][i_] - w_) < 0.01]
                            if v_:
                                g[e_][i_] = float(v_[0])
                                break
                seen_.append(g)
        nb = cut_boxes(cut_side_holes(nb, hs, lambda s_: None), bx, log)
        holes += [h for h in hs if h.get('cut')]
        boxes += [g for g in bx if g.get('cut')]
    if holes or boxes:
        log(f"cut in from the other sides: {len(holes)} round holes ({', '.join('d %.2f' % (2 * h['r']) + ('' if h['through'] else ' x %.1f' % h['len']) for h in holes)}), {sum(1 for g in boxes if not g.get('round'))} pockets with a flat floor{', ' + str(sum(1 for g in boxes if g.get('round'))) + ' rounded bodies' if any(g.get('round') for g in boxes) else ''}; {len(body.Faces())} -> {len(nb.Faces())} faces")
    return nb, holes, boxes


def _hole_steps(Ua, Na, j, a, b, cc, r0, lo, hi):
    """2.202: a round hole through the part along axis j that is wider at one or both ends (a counterbore for a screw
    head or a nut). Read from ALL the scan's points: the walls that look at the hole's axis, their distance from it
    along the hole. Returns (bore radius, [(end +1/-1, wider radius, where it ends along j)]) or None when the hole
    has one radius. The found radius r0 may be the bore's or the wider part's."""
    if 'holesteps' in os.environ.get('OAK_OFF', ''):
        return None
    w = Ua[:, [a, b]] - cc
    d = np.hypot(*w.T)
    dall, tall, flat = d, Ua[:, j], np.abs(Na[:, j]) > 0.9
    k = (np.abs(Na[:, j]) < 0.2) & (d > 0.35 * r0) & (d < 2.6 * r0 + 0.5) & (d > 0.3)
    if k.sum() < 60:
        return None
    inward = -(w[k] * Na[k][:, [a, b]]).sum(1) / np.maximum(d[k], 1e-9)
    k[np.where(k)[0][inward < 0.9]] = False                  # (a hole's wall looks at its axis)
    if k.sum() < 60:
        return None
    t, d = Ua[k, j], d[k]
    bins = np.floor((t - lo) / 0.25).astype(int)
    n = int(math.ceil((hi - lo) / 0.25))
    rad = np.full(n, np.nan)
    for q in range(n):
        s_ = d[bins == q]
        if len(s_) >= 4 and np.percentile(s_, 90) - np.percentile(s_, 10) < 0.12:
            rad[q] = float(np.median(s_))
    ok = np.isfinite(rad)
    if ok.sum() < 0.6 * n:
        return None
    vals = rad[ok]
    rb = float(np.median(vals[np.abs(vals - vals.min()) < 0.1]))                     # the narrowest steady radius: the bore
    if (np.abs(vals - rb) < 0.1).sum() * 0.25 < 1.0 or not (0.5 * r0 < rb < r0 + 0.1):
        return None
    out = []
    for end, order in ((-1, range(n)), (1, range(n - 1, -1, -1))):
        run = []
        for q in order:
            if not ok[q]:
                if run:
                    break
                continue                                    # (the first bins at a rounded or chamfered mouth)
            if rad[q] > rb + 0.3 and (not run or abs(rad[q] - np.median([rad[x] for x in run])) < 0.1):
                run.append(q)
            else:
                break
        if len(run) * 0.25 >= 0.75:
            rw = float(np.median([rad[x] for x in run]))
            sel = (np.abs(d - rw) < 0.1) & (t >= lo + 0.25 * min(run)) & (t <= lo + 0.25 * (max(run) + 1))   # (the run's own stretch: a mouth in a sloping face lies well inside the part's box)
            if sel.sum() >= 12:
                te = float(np.percentile(t[sel], 98) if end < 0 else np.percentile(t[sel], 2))   # where the wider wall ends
                sh = flat & (dall > rb + 0.1) & (dall < rw - 0.1) & (np.abs(tall - te) < 0.5) & (np.sign(Na[:, j]) == end)
                if sh.sum() >= 6:                            # its shoulder: the flat ring between the two radii
                    te = float(np.median(tall[sh]))
                    dp_ = abs((hi if end > 0 else lo) - te)
                    if abs(dp_ - round(dp_ * 20) / 20) <= 0.02:      # (a sampled face lies a hundredth off: the depth to the nearest 0.05)
                        te = (hi - round(dp_ * 20) / 20) if end > 0 else (lo + round(dp_ * 20) / 20)
                out.append((end, rw, te))
    if len(out) == 2 and abs(out[0][1] - out[1][1]) < 0.1 and abs((out[0][2] - lo) - (hi - out[1][2])) < 0.2:
        rw = 0.5 * (out[0][1] + out[1][1])                   # the same at both ends: one size, one depth
        dp = 0.5 * ((out[0][2] - lo) + (hi - out[1][2]))
        out = [(-1, rw, lo + dp), (1, rw, hi - dp)]
    if not out or (hi - lo) - sum(abs((hi if e > 0 else lo) - te) for e, _, te in out) < 1.0:
        return None
    return rb, out


def _cross_frame(body, U, Nu, per, log, Ua=None, Na=None, only=None):
    """cross_cuts in one frame: the holes and boxes that the points U (normals Nu) inside the body show there."""
    S = _S()
    bb = body.BoundingBox()
    blo, bhi = np.array([bb.xmin, bb.ymin, bb.zmin]), np.array([bb.xmax, bb.ymax, bb.zmax])
    holes, boxes, taken, dones = [], [], [], {}
    rounds_on = Ua is not None and 'crossrounds' not in os.environ.get('OAK_OFF', '')
    for phase, j in (((2, 0), (2, 1)) if rounds_on else ()) + (() if only == 'round' else ((0, 0), (0, 1), (1, 0), (1, 1))):   # rounded bodies, then round holes and slots along both axes, then what is left: flat floors
        a, b = [q for q in range(3) if q != j]
        wall = np.abs(Nu[:, j]) < 0.2
        Q, N2 = U[wall][:, [a, b]], Nu[wall][:, [a, b]]
        N2 = N2 / np.maximum(np.linalg.norm(N2, axis=1), 1e-9)[:, None]
        T_ = U[wall][:, j]
        done = dones.setdefault(j, [])
        if phase == 2:
            # 2.136: a body rounded about an axis along this side (a hinge's barrel, a block's end rounded over its
            # whole thickness). The body drawn along the levels' direction has corners there, so the scan's round face
            # lies inside it: walls that look AWAY from one axis. The round itself is then read from all the scan's
            # points (near its tangent lines it lies too close to the body's faces to count as inside).
            if len(Q) < 20:
                continue
            g = 0.25
            o = np.array([blo[a], blo[b]]) - 1.0
            nx, ny = int((bhi[a] - blo[a] + 2.0) / g) + 1, int((bhi[b] - blo[b] + 2.0) / g) + 1
            acc = np.zeros(nx * ny)
            for t in np.arange(1.2, 12.01, 0.2):
                ij = np.floor((Q - t * N2 - o) / g).astype(int)
                kk = (ij[:, 0] >= 0) & (ij[:, 0] < nx) & (ij[:, 1] >= 0) & (ij[:, 1] < ny)
                acc += np.bincount(ij[kk, 1] * nx + ij[kk, 0], minlength=nx * ny)
            acc = acc.reshape(ny, nx)
            sm = sum(np.roll(np.roll(acc, u, 0), v, 1) for u in (-1, 0, 1) for v in (-1, 0, 1))
            wa = np.abs(Na[:, j]) < 0.2
            QA, NA2, TA = Ua[wa][:, [a, b]], Na[wa][:, [a, b]], Ua[wa][:, j]
            NA2 = NA2 / np.maximum(np.linalg.norm(NA2, axis=1), 1e-9)[:, None]
            found, ends_j = [], None
            for _ in range(12):
                i0, j0 = np.unravel_index(int(sm.argmax()), sm.shape)
                if sm[i0, j0] < 20:
                    break
                c = o + (np.array([j0, i0]) + 0.5) * g
                sm[max(i0 - 4, 0):i0 + 5, max(j0 - 4, 0):j0 + 5] = 0
                w = Q - c
                d = np.hypot(*w.T)
                outw = (d > 1.0) & (d < 12.5) & ((N2 * w).sum(1) / np.maximum(d, 1e-9) > 0.95)
                hist = np.bincount(np.round(d[outw] / 0.1).astype(int), minlength=130).astype(float)
                kb = int(hist.argmax())
                sel = outw & (np.abs(d - kb * 0.1) < 0.25)
                if sel.sum() < 12:
                    continue
                cc, r_, rms, _ = S.fit_circle(Q[sel])
                if rms > 0.1 or r_ < 1.2 or r_ > 12.0 or math.hypot(*(cc - c)) > 0.8:
                    continue
                for _ in range(2):                           # on all the scan's points of this round
                    w2 = QA - cc
                    d2 = np.hypot(*w2.T)
                    sa = (np.abs(d2 - r_) < 0.15) & ((NA2 * w2).sum(1) / np.maximum(d2, 1e-9) > 0.95)
                    if sa.sum() < 30:
                        break
                    cc, r_, rms, _ = S.fit_circle(QA[sa])
                if sa.sum() < 30 or rms > 0.08 or r_ < 1.2 or r_ > 12.0:
                    continue
                t0, t1 = np.percentile(TA[sa], [1, 99])
                sa &= (TA > t0 - 0.2) & (TA < t1 + 0.2)
                w2 = QA[sa] - cc
                nb_ = 36
                bins = np.bincount(np.floor((np.arctan2(w2[:, 1], w2[:, 0]) + math.pi) / (2 * math.pi) * nb_).astype(int) % nb_, minlength=nb_) >= 2
                if bins.all() or not bins.any():             # (a full ring is a pin or a boss, not a rounded body)
                    continue
                k0 = next(k for k in range(nb_) if bins[k] and not bins[k - 1])
                run, best = 0, (0, 0)
                for q in range(nb_):
                    run = run + 1 if bins[(k0 + q) % nb_] else 0
                    if run > best[0]:
                        best = (run, (k0 + q - run + 1) % nb_)
                if best[0] < 9:                              # a quarter turn at least
                    continue
                th0 = -math.pi + best[1] * 2 * math.pi / nb_
                th1 = th0 + best[0] * 2 * math.pi / nb_
                snap = lambda t: round(t / (math.pi / 2)) * (math.pi / 2) if abs(t - round(t / (math.pi / 2)) * (math.pi / 2)) < math.radians(14) else t
                th0, th1 = snap(th0), snap(th1)
                if sa.sum() * per < 0.4 * (th1 - th0) * r_ * (t1 - t0) or t1 - t0 < 1.0:
                    continue
                if any(math.hypot(*(f_[0] - cc)) < 0.5 and abs(f_[1] - r_) < 0.5 for f_ in found):
                    continue
                # a round over the whole thickness of what it rounds (between two of the body's flat faces, its radius
                # half the way between them): exactly that, half a turn from one face to the other, tangent to both
                tm = 0.5 * (t0 + t1)
                for q_ in (0, 1):
                    ax_q, ax_o = (a, b)[q_], (a, b)[1 - q_]
                    lo_f, hi_f = None, None
                    for f_ in body.Faces():
                        try:
                            if f_.geomType() != 'PLANE' or abs(f_.normalAt().toTuple()[ax_q]) < 0.9999:
                                continue
                            fb = f_.BoundingBox()
                            lo3_, hi3_ = (fb.xmin, fb.ymin, fb.zmin), (fb.xmax, fb.ymax, fb.zmax)
                            if not (lo3_[j] - 0.1 < tm < hi3_[j] + 0.1 and lo3_[ax_o] - r_ < cc[1 - q_] < hi3_[ax_o] + r_) or hi3_[ax_o] - lo3_[ax_o] < r_:   # (no strip of a step along the rounded edge)
                                continue
                            v_ = float(f_.Center().toTuple()[ax_q])
                            if v_ < cc[q_] and (lo_f is None or v_ > lo_f):
                                lo_f = v_
                            if v_ > cc[q_] and (hi_f is None or v_ < hi_f):
                                hi_f = v_
                        except Exception:
                            pass
                    mean_o = float((QA[sa] - cc)[:, 1 - q_].mean())
                    if lo_f is None or hi_f is None or abs(0.5 * (hi_f - lo_f) - r_) > 0.2 or abs(0.5 * (hi_f + lo_f) - cc[q_]) > 0.2 or abs(mean_o) < 0.2 * r_ or th1 - th0 < math.radians(150):
                        continue
                    sg_ = 1.0 if mean_o > 0 else -1.0
                    rn = 0.5 * (hi_f - lo_f)
                    cc = cc.copy()
                    cc[q_] = 0.5 * (hi_f + lo_f)
                    cc[1 - q_] += sg_ * (r_ - rn)            # (the round's far point stays where the scan has it)
                    r_ = rn
                    mid = math.atan2(sg_ if q_ == 0 else 0.0, sg_ if q_ == 1 else 0.0)
                    th0, th1 = mid - math.pi / 2, mid + math.pi / 2
                    break
                found.append((cc, r_))
                if ends_j is None:                           # the body's flat faces square to the axis: the round runs to one of them
                    ends_j = []
                    for f_ in body.Faces():
                        try:
                            if f_.geomType() == 'PLANE' and abs(f_.normalAt().toTuple()[j]) > 0.9999:
                                ends_j.append(float(f_.Center().toTuple()[j]))
                        except Exception:
                            pass
                    ends_j += [float(blo[j]), float(bhi[j])]
                # (a round that stops in the middle of a body is a piece of something else: a rim rounded all the way
                # about, read along one stretch only, would be cut as a notch in one corner)
                if min(abs(e - t0) for e in ends_j) >= 1.2 or min(abs(e - t1) for e in ends_j) >= 1.2:
                    continue
                near_ = lambda t: min(ends_j, key=lambda e: abs(e - t))
                t0, t1 = near_(t0), near_(t1)
                lo_j = blo[j] - 0.5 if t0 < blo[j] + 0.8 else float(t0)
                hi_j = bhi[j] + 0.5 if t1 > bhi[j] - 0.8 else float(t1)
                # an end where the rounded body stops in the open: the cut runs on a little past it (a cut that ends
                # exactly in the body's own end face leaves that face's corners standing as a skin)
                import cadquery as cq
                thm = 0.5 * (th0 + th1)
                def open_(t):
                    q3 = np.zeros(3)
                    q3[a], q3[b], q3[j] = cc[0] + 0.5 * r_ * math.cos(thm), cc[1] + 0.5 * r_ * math.sin(thm), t
                    return not body.isInside(cq.Vector(*q3.tolist()))
                if lo_j > blo[j] and open_(lo_j - 0.3):
                    lo_j -= 0.5
                if hi_j < bhi[j] and open_(hi_j + 0.3):
                    hi_j += 0.5
                pnt, ax, u3 = np.zeros(3), np.zeros(3), np.zeros(3)
                pnt[a], pnt[b], pnt[j] = cc[0], cc[1], lo_j
                ax[j] = 1.0
                u3[a], u3[b] = math.cos(th0), math.sin(th0)
                ea_ = np.zeros(3)
                ea_[a] = 1.0
                if np.cross(ax, ea_)[b] < 0:                 # (the sweep runs from u towards axis x u: the other way round for this pair of axes)
                    u3[a], u3[b] = math.cos(th1), math.sin(th1)
                boxes.append({'round': {'p': pnt.tolist(), 'a': ax.tolist(), 'u': u3.tolist(), 'r': float(r_), 'sweep': float(math.degrees(th1 - th0)), 'len': float(hi_j - lo_j)}})
            continue
        if phase == 0 and len(Q) >= 30:
            g = 0.25
            o = np.array([blo[a], blo[b]]) - 1.0
            nx, ny = int((bhi[a] - blo[a] + 2.0) / g) + 1, int((bhi[b] - blo[b] + 2.0) / g) + 1
            acc = np.zeros(nx * ny)
            for t in np.arange(0.5, 8.01, 0.2):
                ij = np.floor((Q + t * N2 - o) / g).astype(int)
                kk = (ij[:, 0] >= 0) & (ij[:, 0] < nx) & (ij[:, 1] >= 0) & (ij[:, 1] < ny)
                acc += np.bincount(ij[kk, 1] * nx + ij[kk, 0], minlength=nx * ny)
            acc = acc.reshape(ny, nx)
            sm = sum(np.roll(np.roll(acc, u, 0), v, 1) for u in (-1, 0, 1) for v in (-1, 0, 1))
            for _ in range(40):
                i0, j0 = np.unravel_index(int(sm.argmax()), sm.shape)
                if sm[i0, j0] < 25:
                    break
                c = o + (np.array([j0, i0]) + 0.5) * g
                sm[max(i0 - 4, 0):i0 + 5, max(j0 - 4, 0):j0 + 5] = 0
                w = Q - c
                d = np.hypot(*w.T)
                inw = (d > 0.3) & (d < 9.0) & (-(N2 * w).sum(1) / np.maximum(d, 1e-9) > 0.95)
                hist = np.bincount(np.round(d[inw] / 0.1).astype(int), minlength=100).astype(float)
                for _ in range(3):                           # each radius about this axis: a hole, or a step of one
                    kb = int(hist.argmax())
                    if hist[kb] < 15:
                        break
                    sel = inw & (np.abs(d - kb * 0.1) < 0.2)
                    hist[max(kb - 2, 0):kb + 3] = 0
                    if sel.sum() < 15:
                        continue
                    cc, r_, rms, _ = S.fit_circle(Q[sel])
                    if rms > 0.08 or r_ < 0.6 or r_ > 8.0 or math.hypot(*(cc - c)) > 0.6:
                        continue
                    w2 = Q - cc
                    d2 = np.hypot(*w2.T)
                    sel = (np.abs(d2 - r_) < 0.15) & (-(N2 * w2).sum(1) / np.maximum(d2, 1e-9) > 0.95)
                    ang = np.arctan2(w2[sel, 1], w2[sel, 0])
                    cov = len(np.unique(np.floor((ang + math.pi) / (2 * math.pi) * 24).astype(int) % 24)) / 24.0
                    if cov < 0.6 or sel.sum() * per < 0.3 * 2 * math.pi * r_ * 0.5:
                        continue
                    t0, t1 = np.percentile(T_[sel], [2, 98])
                    poly = None
                    if 'polyholes' not in os.environ.get('OAK_OFF', '') and r_ >= 1.5:
                        # 2.150: its walls are a few flat ones, all alike (a nut's hexagon, a square): the ways they look
                        # fall on n directions evenly round; the middle and the width across the flats from all of them
                        wide = (d2 > 0.5 * r_) & (d2 < 1.45 * r_ + 0.3) & (-(N2 * w2).sum(1) / np.maximum(d2, 1e-9) > 0.7) & (T_ > t0 - 0.2) & (T_ < t1 + 0.2)
                        if wide.sum() >= 30:
                            th = np.arctan2(N2[wide, 1], N2[wide, 0])
                            for n_p in (6, 4, 8):
                                z_ = np.exp(1j * n_p * th).mean()
                                if abs(z_) < 0.9:
                                    continue
                                ph = np.angle(z_) / n_p
                                kq = np.round((th - ph) / (2 * math.pi / n_p)).astype(int) % n_p
                                Am, bm = [], []
                                for k_ in range(n_p):
                                    if (kq == k_).sum() < 4:
                                        continue
                                    nk = np.array([math.cos(ph + 2 * math.pi * k_ / n_p), math.sin(ph + 2 * math.pi * k_ / n_p)])
                                    Am.append([nk[0], nk[1], -1.0])
                                    bm.append(float(np.median(w2[wide][kq == k_] @ nk)))
                                if len(Am) < n_p - 1:
                                    break
                                sol = np.linalg.lstsq(np.array(Am), np.array(bm), rcond=None)[0]
                                res_ = np.abs(np.array(Am) @ sol - np.array(bm)).max()
                                if res_ < 0.12 and 0.8 * r_ < sol[2] < 1.2 * r_ and math.hypot(sol[0], sol[1]) < 0.5:
                                    cc = cc + sol[:2]
                                    poly = (n_p, float(ph), float(sol[2]))       # (walls, the way one looks, half the width across flats)
                                    r_ = float(sol[2])
                                    w2 = Q - cc
                                    d2 = np.hypot(*w2.T)
                                break
                    # the floor: flat points square to the axis, inside the circle, at one end
                    dd = np.hypot(U[:, a] - cc[0], U[:, b] - cc[1])
                    fl = (np.abs(Nu[:, j]) > 0.9) & (dd < r_ - 0.1)
                    sgn, floor, need, ends = 0, None, 0.2 * math.pi * r_ * r_ * min(1.0, cov) / per, {}
                    most = need
                    for sg, te in ((1, t0), (-1, t1)):       # normal +j at the low end: opens towards +j
                        f_ = fl & (np.sign(Nu[:, j]) == sg) & (np.abs(U[:, j] - te) < 0.6)
                        if f_.sum() > need:
                            ends[sg] = float(np.median(U[f_, j]))
                        if f_.sum() > most:
                            sgn, floor, most = sg, float(np.median(U[f_, j])), f_.sum()
                    closed = len(ends) == 2 and ends[-1] - ends[1] > 0.5   # an end wall at both ends
                    if any(abs(h_[1] - r_) < 0.6 and math.hypot(*(h_[0] - cc)) < 0.3 and (floor is None) == (h_[2] is None) for h_ in done):
                        continue
                    done.append((cc, r_ if poly is None else r_ / math.cos(math.pi / poly[0]), floor))
                    pnt, ax = np.zeros(3), np.zeros(3)
                    pnt[a], pnt[b] = cc
                    arch = None
                    if poly is not None:
                        u3 = np.zeros(3)
                        u3[a], u3[b] = -math.cos(poly[1]), -math.sin(poly[1])
                        ax[j] = 1.0
                        if closed:
                            lo_p, hi_p = ends[1], ends[-1]
                        elif floor is None:
                            lo_p, hi_p = blo[j] - 0.5, bhi[j] + 0.5
                        else:
                            lo_p, hi_p = (floor, bhi[j] + 0.5) if sgn > 0 else (blo[j] - 0.5, floor)
                        pnt[j] = lo_p
                        boxes.append({'poly': {'p': pnt.tolist(), 'a': ax.tolist(), 'u': u3.tolist(), 'n': poly[0], 'af': 2.0 * poly[2], 'len': float(hi_p - lo_p)}})
                        continue
                    if cov < 0.8:                            # half a ring: the round roof of a slot that is open to one side
                        mean = w2[sel].mean(0)
                        q_ = int(np.argmax(np.abs(mean)))
                        if abs(mean[q_]) > 0.3 * r_:
                            arch = (q_, -1.0 if mean[q_] > 0 else 1.0)
                    if closed:
                        pnt[j], ax[j] = ends[1], 1.0
                        boxes.append({'cyl': {'p': pnt.tolist(), 'a': ax.tolist(), 'r': float(r_), 'len': ends[-1] - ends[1]}})
                    elif floor is None:
                        pnt[j], ax[j] = blo[j] - 0.5, 1.0
                        wide = [] if arch is not None or Ua is None else _hole_steps(Ua, Na, j, a, b, cc, r_, blo[j], bhi[j])
                        if wide:                             # 2.202: wider at an end (a counterbore): the narrow bore through, the wider part as a blind hole
                            r_ = wide[0]
                            done.append((cc, float(r_), None))
                            for end_, rw_, t_ in wide[1]:
                                p2, a2 = pnt.copy(), np.zeros(3)
                                p2[j], a2[j] = (bhi[j] + 0.5, -1.0) if end_ > 0 else (blo[j] - 0.5, 1.0)
                                holes.append({'p': p2.tolist(), 'a': a2.tolist(), 'r': float(rw_), 'len': float(abs(p2[j] - t_)), 'through': False, 'step': True})
                                done.append((cc, float(rw_), t_))
                            import cadquery as cq_
                            pm_ = pnt.copy()                 # the middle of the narrow stretch
                            pm_[j] = 0.5 * (max([blo[j]] + [t_ for end_, rw_, t_ in wide[1] if end_ < 0]) + min([bhi[j]] + [t_ for end_, rw_, t_ in wide[1] if end_ > 0]))
                            ring_ = []
                            for q_ in range(6):
                                p6_ = pm_.copy()
                                p6_[a] += (r_ + 0.4) * math.cos(q_ * math.pi / 3 + 0.3)
                                p6_[b] += (r_ + 0.4) * math.sin(q_ * math.pi / 3 + 0.3)
                                ring_.append(body.isInside(cq_.Vector(*p6_.tolist())))
                            # the bore is in the body already (a hole read before; empty on its axis, material round it): only its wider ends are cut
                            if not body.isInside(cq_.Vector(*pm_.tolist())) and sum(ring_) >= 4:
                                log(f"a hole from the side is wider at {'both ends' if len(wide[1]) == 2 else 'one end'}: " + ', '.join(f'd {2 * rw_:.2f} to {abs((bhi[j] if end_ > 0 else blo[j]) - t_):.2f} deep' for end_, rw_, t_ in wide[1]))
                                continue
                            log(f"a hole from the side is wider at {'both ends' if len(wide[1]) == 2 else 'one end'}: d {2 * r_:.2f} through, " + ', '.join(f'd {2 * rw_:.2f} to {abs((bhi[j] if end_ > 0 else blo[j]) - t_):.2f} deep' for end_, rw_, t_ in wide[1]))
                        holes.append({'p': pnt.tolist(), 'a': ax.tolist(), 'r': float(r_), 'len': float(bhi[j] - blo[j] + 1.0), 'through': True})
                    else:
                        end = (bhi[j] + 0.5) if sgn > 0 else (blo[j] - 0.5)
                        pnt[j], ax[j] = end, -float(sgn)
                        holes.append({'p': pnt.tolist(), 'a': ax.tolist(), 'r': float(r_), 'len': float(abs(end - floor)), 'through': False})
                    if arch is not None:
                        ent = boxes[-1]['cyl'] if closed else holes[-1]
                        lo3, hi3 = np.zeros(3), np.zeros(3)
                        lo3[j], hi3[j] = (ends[1], ends[-1]) if closed else (blo[j] - 0.5, bhi[j] + 0.5) if floor is None else ((floor, bhi[j] + 0.5) if sgn > 0 else (blo[j] - 0.5, floor))
                        q_, way = arch
                        ax_q, ax_o = (a, b)[q_], (a, b)[1 - q_]
                        lo3[ax_o], hi3[ax_o] = cc[1 - q_] - r_, cc[1 - q_] + r_
                        # how far the slot's straight walls run from the round end: to the part's edge (open there), or
                        # to where its other round end closes it
                        sw = (np.abs(Nu[:, ax_o]) > 0.9) & (np.abs(np.abs(U[:, ax_o] - cc[1 - q_]) - r_) < 0.3) & (way * (U[:, ax_q] - cc[q_]) > 0) & (U[:, j] > lo3[j] - 0.3) & (U[:, j] < hi3[j] + 0.3)
                        if sw.sum() < 8:
                            continue
                        # (its radius is half the way between those walls: a fit to half a ring, with the walls' first
                        # millimetres on it, reads a tenth too wide; the round end's far point stays where it is)
                        r_sw = float(np.median(np.abs(U[sw, ax_o] - cc[1 - q_])))
                        if abs(r_sw - r_) < 0.3:
                            cc = cc.copy()
                            cc[q_] += way * (r_sw - r_)
                            ent['p'][ax_q] = float(cc[q_])
                            ent['r'] = r_ = r_sw
                            lo3[ax_o], hi3[ax_o] = cc[1 - q_] - r_, cc[1 - q_] + r_
                        reach = float(np.percentile(way * (U[sw, ax_q] - cc[q_]), 98))
                        edge = (bhi[ax_q] - cc[q_]) if way > 0 else (cc[q_] - blo[ax_q])
                        reach = edge + 0.5 if reach > edge - 1.0 else reach
                        lo3[ax_q], hi3[ax_q] = (cc[q_], cc[q_] + reach) if way > 0 else (cc[q_] - reach, cc[q_])
                        twin = [gx for gx in boxes if gx.get('arch') and gx['_k'][:2] == (j, ax_q) and gx['_k'][2] == -way and abs(gx['_k'][4] - cc[1 - q_]) < 0.25 and abs(gx['_k'][5] - r_) < 0.2 and way * (gx['_k'][3] - cc[q_]) > 0 and abs(way * (gx['_k'][3] - cc[q_]) - reach) < 0.5 * r_ + 1.0]
                        if twin:                                 # the slot's other round end: one box between the two centres
                            gx = twin[0]
                            gx['lo'][ax_q], gx['hi'][ax_q] = float(min(cc[q_], gx['_k'][3])), float(max(cc[q_], gx['_k'][3]))
                            e0 = gx['_e']                        # both ends one radius, on one middle line
                            rm = 0.5 * (float(e0['r']) + float(r_))
                            e0['r'] = ent['r'] = rm
                            ent['p'][ax_o] = e0['p'][ax_o]
                            gx['lo'][ax_o], gx['hi'][ax_o] = e0['p'][ax_o] - rm, e0['p'][ax_o] + rm
                        else:
                            boxes.append({'lo': lo3.tolist(), 'hi': hi3.tolist(), 'arch': True, '_k': (j, ax_q, way, float(cc[q_]), float(cc[1 - q_]), float(r_)), '_e': ent})
                        done[-1] = (cc, r_ + 0.3, floor, lo3, hi3)
                        l4, h4 = lo3.copy(), hi3.copy()          # the slot with its round roof: nothing else is looked for in it
                        l4[ax_q], h4[ax_q] = min(l4[ax_q], cc[q_] - r_), max(h4[ax_q], cc[q_] + r_)
                        taken.append((l4, h4))
        if phase == 0:
            continue
        # pockets: flat floors square to the axis that are no hole's floor
        fl = np.abs(Nu[:, j]) > 0.95
        for l4, h4 in taken:
            fl &= ~((U > l4 - 0.3) & (U < h4 + 0.3)).all(1)
        for h_ in done:
            fl &= np.hypot(U[:, a] - h_[0][0], U[:, b] - h_[0][1]) > h_[1] + 0.2
            if len(h_) > 3:                                  # (and what lies in an arched slot's box)
                fl &= ~((U > h_[3] - 0.3) & (U < h_[4] + 0.3)).all(1)
        for sg in (1, -1):
            idx = np.where(fl & (np.sign(Nu[:, j]) == sg))[0]
            while len(idx) * per >= 6.0:
                hh = np.round(U[idx, j] / 0.1).astype(int)
                vals, cnt = np.unique(hh, return_counts=True)
                t_f = vals[cnt.argmax()] * 0.1
                lvl = idx[np.abs(U[idx, j] - t_f) < 0.2]
                idx = idx[np.abs(U[idx, j] - t_f) >= 0.2]
                if len(lvl) * per < 6.0:
                    continue
                gc = 0.6
                ij = np.floor((U[lvl][:, [a, b]] - np.array([blo[a], blo[b]]) + 1.0) / gc).astype(int)
                grid = np.zeros((ij[:, 1].max() + 3, ij[:, 0].max() + 3), bool)
                grid[ij[:, 1] + 1, ij[:, 0] + 1] = True
                comp, n_ = components(np.where(S.dilate(grid, 1), 0, -1))
                for ci in range(n_):
                    inc = comp[ij[:, 1] + 1, ij[:, 0] + 1] == ci
                    pts = U[lvl][inc]
                    if len(pts) * per < 6.0:
                        continue
                    lo2, hi2 = pts[:, [a, b]].min(0) - 0.5 * math.sqrt(per), pts[:, [a, b]].max(0) + 0.5 * math.sqrt(per)
                    area = float(np.prod(hi2 - lo2))
                    # (2.150: a hole or an opening already read in this floor is no gap in its rectangle)
                    holed = sum(math.pi * float(h_[1]) ** 2 for h_ in done if lo2[0] < h_[0][0] < hi2[0] and lo2[1] < h_[0][1] < hi2[1]) if 'floorholes' not in os.environ.get('OAK_OFF', '') else 0.0
                    if len(pts) * per + min(holed, 0.6 * area) < 0.75 * area or min(hi2 - lo2) < 1.0:
                        log(f"a flat floor of {len(pts) * per:.0f} mm2 cut in along {'xyz'[j]} that is no rectangle: left out")
                        continue
                    wl = np.abs(Nu[:, j]) < 0.2                # the walls about it, where the scan shows them
                    for q_, ax_ in ((0, a), (1, b)):
                        other = b if ax_ == a else a
                        oq = 1 - q_
                        for side in (0, 1):
                            edge = (lo2, hi2)[side][q_]
                            ww = wl & (np.abs(U[:, ax_] - edge) < 0.6) & (np.abs(Nu[:, ax_]) > 0.9) & (U[:, other] > lo2[oq]) & (U[:, other] < hi2[oq]) & (sg * (U[:, j] - t_f) > 0)
                            if ww.sum() >= 8:
                                (lo2, hi2)[side][q_] = float(np.median(U[ww, ax_]))
                            elif (edge < blo[ax_] + 1.0) if side == 0 else (edge > bhi[ax_] - 1.0):
                                (lo2, hi2)[side][q_] = (blo[ax_] - 0.5) if side == 0 else (bhi[ax_] + 0.5)   # open at the part's edge
                    floor = float(np.median(pts[:, j]))
                    nm = Nu[lvl][inc].mean(0)
                    if abs(nm[j]) / max(float(np.linalg.norm(nm)), 1e-9) < 0.9994:       # (2 degrees: a sloping face's strip at one height is no floor)
                        continue
                    # a pocket is open the way its floor looks: a face looking back at it there makes this a wall of
                    # a pocket cut from another side, not a floor
                    back = (Nu[:, j] * sg < -0.9) & (sg * (U[:, j] - floor) > 0.3) & (U[:, a] > lo2[0] + 0.3) & (U[:, a] < hi2[0] - 0.3) & (U[:, b] > lo2[1] + 0.3) & (U[:, b] < hi2[1] - 0.3)
                    if back.sum() * per > 0.25 * area:
                        continue
                    lo3, hi3 = np.zeros(3), np.zeros(3)
                    lo3[[a, b]], hi3[[a, b]] = lo2, hi2
                    lo3[j], hi3[j] = (floor, bhi[j] + 0.5) if sg > 0 else (blo[j] - 0.5, floor)
                    boxes.append({'lo': lo3.tolist(), 'hi': hi3.tolist()})
    return holes, boxes


# ---- the design as a script: level heights, hole sizes and round radii as named values ------------------------------------
def _write_design(path, rec, R, scan='', named=True):
    """<name>.py with the sizes on top, the outlines as data and the first half of this file copied in. Running it
    (CadQuery's Python) writes <name>.step and <name>.stl again. Returns the names of the sizes."""
    import json
    name = os.path.basename(os.path.splitext(path)[0])
    f = lambda v: repr(round(float(v), 3))
    # 2.210: the build's own numbers are written with all their decimals. With 7 the kernel built a rounded edge or
    # not on that hair (an arc that meets its line 1e-8 off is no longer in line with it, and a round that ran on
    # along it stops; leaning walls that sewed did not): the script alone gave another part than the STEP beside it.
    EXACT = 'scriptnums' not in os.environ.get('OAK_OFF', '')
    J = lambda v: json.dumps(np.asarray(v, float).tolist() if EXACT else np.round(np.asarray(v, float), 7).tolist())
    J10 = lambda v: json.dumps(np.round(np.asarray(v, float), 10).tolist())   # (the cut line of two planes: a wall a hair beside it leaves slivers)
    fine_ = any(sd and sd.get('facet') is not None for sd in (rec.get('tsurf') or []) + (rec.get('bsurf') or []))
    base = min(rec['bot'])
    # 2.210: a level's height keeps what it had beyond the three decimals of its size (as the walls' places do): the
    # script alone built levels up to 0.0005 mm off the STEP's.
    def rest_(z, d=None):                                    # (also a round outline's radius beyond its size's decimals)
        on_ = EXACT and 'heightrest' not in os.environ.get('OAK_OFF', '')
        d = (d if on_ else 0.0) if d is not None else float(z) - (float(base) + float(f(z - base))) if on_ and abs(z - base) >= 1e-9 else 0.0
        return '' if abs(d) < 1e-12 else (' + ' if d > 0 else ' - ') + repr(abs(d))   # (a rest like 1e-17 is the adding's own, no height)
    sizes, names = [], []
    # Add-on 1.2 ('platename'): a part of one level above the one it stands on (a plate) has that height as its
    # "thickness": asked to make the plate thicker, the model did not take top_1 for it and drew the plate anew.
    # (only when that height is the part's smallest size: an L profile pushed through its width is no plate)
    ext_ = [q[:2] for c in rec['chains'] for p in c['pieces'] for q in (p[1:] if p[0] != 'circle' else [])]
    ext_ = (np.max(ext_, axis=0) - np.min(ext_, axis=0)) if len(ext_) >= 2 else np.zeros(2)
    plate_ = (len(rec['top']) == 1 and len(rec['bot']) == 1 and abs(rec['bot'][0] - base) < 1e-9
              and float(rec['top'][0] - base) < 0.8 * float(min(ext_)) and not rec.get('sheet')   # (a sheet seen on edge has its own "thickness")
              and 'platename' not in os.environ.get('OAK_OFF', ''))
    said_ = {}                                               # (add-on 1.3: levels said from another level, 'depthsize')
    tname_ = lambda i: said_.get(i) or ('thickness' if plate_ else f'top_{i}')
    for kind, zs in (('top', rec['top']), ('bottom', rec['bot'])):
        for i, z in enumerate(zs, 1):
            if kind == 'bottom' and abs(z - base) < 1e-9:
                sizes.append(f'{kind}_{i} = 0.0      # the part stands on this level')
            elif kind == 'top' and plate_:
                sizes.append(f"thickness = {f(z - base)}   # the part's one level, above the level it stands on")
                names.append('thickness')
            else:
                sizes.append(f'{kind}_{i} = {f(z - base)}')
                names.append(f'{kind}_{i}')
    used = sorted({q[1] for c in rec['chains'] for q in c.get('draft_of') or [] if q})
    for k, g in enumerate(used, 1):
        sizes.append(f"draft_{k}_deg = {rec['draft_sizes'][g]}")
        names.append(f'draft_{k}_deg')
    chains = []
    ws = None if fine_ or not named or 'outlinesizes' in os.environ.get('OAK_OFF', '') else _wall_sizes(rec, f)
    if ws:
        sizes += ws[0]
        names += ws[1]
    # Add-on 1.3 ('depthsize'): a pocket's floor (a raised block's top) is a level of its own, measured from the face
    # round it: "pocket_1_depth". As a height from the level the part stands on, a plate made 2 mm thicker got a pocket
    # 2 mm deeper. Only where the level is that pocket's alone. A plate with such pockets has one height left: its
    # "thickness".
    # Add-on 1.4 ('underside'): the same for a pocket or a raised block in the underside (a part scanned lying on its
    # face): the block's height is counted out of the underside, and the thickness from the underside up.
    rest2_, brest_, bsaid_ = {}, {}, {}
    bname_ = lambda i: bsaid_.get(i) or f'bottom_{i}'
    if ws and getattr(_wall_sizes, 'pockets', None) and 'depthsize' not in os.environ.get('OAK_OFF', '') and rec.get('regions'):
        tops_, bots_, regs_ = list(rec['top']), list(rec['bot']), rec['regions']
        under_ = 'underside' not in os.environ.get('OAK_OFF', '')
        lev_, blev_ = {}, {}                                 # level -> [(name, the level round it, the region inside)]
        for ci, nm_ in sorted(_wall_sizes.pockets.items(), key=lambda q: (q[1].split('_')[0], int(q[1].split('_')[1]))):
            if nm_.startswith('opening') or ci >= len(rec['chains']):
                continue
            c = rec['chains'][ci]
            in_ = [r_ for r_ in c['pair'] if r_ >= 0 and all(cj == ci or r_ not in o['pair'] for cj, o in enumerate(rec['chains']))]
            out_ = [r_ for r_ in c['pair'] if r_ >= 0 and r_ not in in_]
            if len(in_) == 1 and len(out_) == 1:
                if regs_[in_[0]][0] != regs_[out_[0]][0] or not under_:
                    lev_.setdefault(regs_[in_[0]][0] + 1, []).append((nm_, regs_[out_[0]][0] + 1, in_[0]))
                elif regs_[in_[0]][1] != regs_[out_[0]][1]:
                    blev_.setdefault(regs_[in_[0]][1] + 1, []).append((nm_, regs_[out_[0]][1] + 1, in_[0]))
        tch_, bch_, bpar_ = {}, {}, {}
        def swap_(old, line):
            k = next((k for k, q in enumerate(sizes) if q.startswith(f'{old} = ')), None)
            if k is None or old not in names:
                return False
            sizes[k] = line
            names[names.index(old)] = line.split(' = ')[0]
            return True
        for ti, ps_ in sorted(lev_.items()):                 # (a level is said so when every region at it is such a pocket, all in one face)
            to, nm_ = ps_[0][1], ps_[0][0]
            d_ = float(tops_[to - 1] - tops_[ti - 1])
            if (ti == to or to in lev_ or any(q[1] != to or q[0].split('_')[0] != nm_.split('_')[0] for q in ps_) or abs(d_) < 0.2 or (d_ > 0) != nm_.startswith('pocket')
                    or {k for k, r_ in enumerate(regs_) if r_[0] + 1 == ti} != {q[2] for q in ps_}):
                continue
            dn_ = f'{nm_}_depth' if d_ > 0 else f'{nm_}_height'
            n_ = len(ps_)
            if swap_(f'top_{ti}', f'{dn_} = {f(abs(d_))}   # ' + ((('a pocket, how deep it is' if n_ == 1 else f'{n_} pockets, how deep they are') + ' below the face round it') if d_ > 0 else
                                                               (('a raised block, how high it stands' if n_ == 1 else f'{n_} raised blocks, how high they stand') + ' over the face round it'))):
                tch_[ti] = (to, dn_, '-' if d_ > 0 else '+')
        for bi, ps_ in sorted(blev_.items()):                # (the underside: a pocket's floor lies higher, a block's face lower)
            bo, nm_ = ps_[0][1], ps_[0][0]
            d_ = float(bots_[bi - 1] - bots_[bo - 1])
            if (bi == bo or bo in blev_ or any(q[1] != bo or q[0].split('_')[0] != nm_.split('_')[0] for q in ps_) or abs(d_) < 0.2 or (d_ > 0) != nm_.startswith('pocket')
                    or {k for k, r_ in enumerate(regs_) if r_[1] + 1 == bi} != {q[2] for q in ps_}):
                continue
            dn_ = f'{nm_}_depth' if d_ > 0 else f'{nm_}_height'
            n_ = len(ps_)
            say_ = f'{dn_} = {f(abs(d_))}   # ' + ((('a pocket in the underside, how deep it is' if n_ == 1 else f'{n_} pockets in the underside, how deep they are') + ' above the face round it') if d_ > 0 else
                                                   (('a raised block on the underside, how far it stands' if n_ == 1 else f'{n_} raised blocks on the underside, how far they stand') + ' out of the face round it'))
            if d_ < 0 and abs(bots_[bi - 1] - base) < 1e-9:   # (the part stands on the block: the underside is said from there)
                if bo not in bpar_ and swap_(f'bottom_{bo}', say_):
                    bpar_[bo] = (bi, dn_)
            elif swap_(f'bottom_{bi}', say_):
                bch_[bi] = (bo, dn_, '+' if d_ > 0 else '-')
        for i, (j_, dn_) in bpar_.items():
            bsaid_[i] = f'bottom_{j_} + {dn_}'
        for i, (j_, dn_, sg_) in bch_.items():
            bsaid_[i] = f'{bname_(j_)} {sg_} {dn_}'
        left_ = [i for i in range(1, len(tops_) + 1) if i not in tch_]
        bleft_ = [i for i in range(1, len(bots_) + 1) if i not in bch_ and i not in {q[0] for q in bpar_.values()}]
        block_ = ("the plate's own thickness, without the raised block" if any(q[1].endswith('height') for q in list(tch_.values()) + list(bch_.values()) + list(bpar_.values())) else
                  "the part's height, above the level it stands on")   # (the plate and its block together are higher than "thickness")
        if ((tch_ or bch_ or bpar_) and len(left_) == 1 and len(bleft_) == 1 and (abs(bots_[bleft_[0] - 1] - base) < 1e-9 or bleft_[0] in bpar_)
                and float(tops_[left_[0] - 1] - bots_[bleft_[0] - 1]) < 0.8 * float(min(ext_)) and not rec.get('sheet') and 'platename' not in os.environ.get('OAK_OFF', '')):
            if swap_(f'top_{left_[0]}', f"thickness = {f(tops_[left_[0] - 1] - bots_[bleft_[0] - 1])}   # " + block_):
                said_[left_[0]] = 'thickness' if bleft_[0] not in bpar_ else f'{bname_(bleft_[0])} + thickness'
        for i, (to, dn_, sg_) in tch_.items():
            said_[i] = f'{said_.get(to) or f"top_{to}"} {sg_} {dn_}'
        if EXACT and 'heightrest' not in os.environ.get('OAK_OFF', ''):
            import re
            ns_ = {}
            for q in sizes:
                m_ = re.match(r'([a-z]\w*) = (-?[\d.]+)', q)
                if m_:
                    ns_[m_.group(1)] = float(m_.group(2))
            for i in tch_.keys() | ({left_[0]} if len(left_) == 1 and left_[0] in said_ and said_[left_[0]] != 'thickness' else set()):
                rest2_[i] = float(tops_[i - 1]) - (float(base) + float(eval(said_[i], {'__builtins__': {}}, ns_)))
            for i in bsaid_:
                brest_[i] = float(bots_[i - 1]) - (float(base) + float(eval(bsaid_[i], {'__builtins__': {}}, ns_)))
    cs_, cn_, dia, cen = _circle_sizes(rec, '', f)
    sizes += cs_
    names += cn_
    bend = {}
    if rec.get('sheet'):
        sizes.append(f"thickness = {f(rec['sheet']['t'])}   # the sheet's thickness: its outline lies half of this to both sides of its centre line")
        names.append('thickness')
        every = [v for c in rec['chains'] for v in (c.get('strip') or {}).get('inside') or []]
        for v in sorted(set(every)):
            bend[v] = f'bend_{len(bend) + 1}_r'
            sizes.append(f'{bend[v]} = {f(v)}   # inside radius of ' + ('a bend' if every.count(v) == 1 else f'{every.count(v)} bends'))
            names.append(bend[v])
    for ci, c in enumerate(rec['chains']):
        ps = []
        for p in ([] if c.get('strip') else c['pieces']):
            if p[0] == 'circle':
                ps.append(f"('circle', {cen.get(ci) or J(p[1])}, {dia[ci]} / 2{rest_(None, float(p[2]) - float(f(2 * round(float(p[2]), 3))) / 2)})")
            else:
                ps.append('(' + repr(p[0]) + ', ' + ', '.join(ws[3](ci, len(ps), k) if ws else (J10 if fine_ else J)(v) for k, v in enumerate(p[1:], 1)) + ')')
        more = ''
        if c.get('ends'):
            more += f", 'ends': {json.dumps(c['ends'])}"
        if c.get('closed') and 'ccw' in c:
            more += f", 'ccw': {bool(c['ccw'])}"
        if any(c.get('draft_of') or []):                     # [lean in mm per mm of height, height where the wall stays], one per wall
            more += ", 'draft': [" + ', '.join('None' if not q else f"[{'-' if q[0] < 0 else ''}math.tan(math.radians(draft_{used.index(q[1]) + 1}_deg)), {d[1]}]"
                                                 for q, d in zip(c['draft_of'], c['draft'])) + ']'
        if c.get('strip'):                                   # corner points and bend radii (inside radius + half the thickness)
            q = c['strip']
            chains.append("{'pair': %s, 'pieces': lambda: _sheet(_bent(%s, [%s]), thickness)%s}" % (list(c['pair']), J(q['pts']), ', '.join(f'{bend[v]} + thickness / 2' for v in q['inside']), more))
        else:
            chains.append("{'pair': %s, 'pieces': [%s]%s}" % (list(c['pair']), ', '.join(ps), more))
    rounds = []
    for k, g in enumerate(rec.get('rounds') or [], 1):
        rname = f'chamfer_{k}' if g.get('chamfer') else f'round_{k}_r'   # (a chamfer: the distance it takes off both faces)
        sizes.append(f'{rname} = {f(g["r"])}')
        names.append(rname)
        # an edge's height follows its level when the level is changed
        at = []
        for q in g['at']:
            lv = min([('top', i, z) for i, z in enumerate(rec['top'], 1)] + [('bottom', i, z) for i, z in enumerate(rec['bot'], 1)], key=lambda t: abs(t[2] - q[2]))
            qx, qy = ws[5](q[0], q[1]) if ws else (f(q[0]), f(q[1]))
            at.append(f'[{qx}, {qy}, BASE + {tname_(lv[1]) if lv[0] == "top" else bname_(lv[1])}]' if abs(lv[2] - q[2]) < 1e-3 else J(q))
        rounds.append("{'r': %s, %s'at': [%s]}" % (rname, "'chamfer': True, " if g.get('chamfer') else '', ', '.join(at)))
    holes = []
    for k, h in enumerate(rec.get('holes') or [], 1):
        sizes.append(f'side_hole_{k}_d = {f(2 * h["r"])}')
        names.append(f'side_hole_{k}_d')
        ln = f(h['len'])
        if not h['through']:
            sizes.append(f'side_hole_{k}_depth = {ln}')
            names.append(f'side_hole_{k}_depth')
            ln = f'side_hole_{k}_depth'
        holes.append("{'p': %s, 'a': %s, 'r': side_hole_%d_d / 2, 'len': %s, 'through': %s%s}" % (J(h['p']), json.dumps(np.round(h['a'], 6).tolist()), k, ln, bool(h['through']), (", 'air': %s" % [bool(v_) for v_ in h['air']]) if h.get('air') is not None else ''))
    bores, bore_n = [], {}
    turns_ = [g for g in rec.get('turns') or [] if g.get('built')]
    leans_ = [{k_: v_ for k_, v_ in g.items() if k_ != 'built'} for g in rec.get('leans') or [] if g.get('built')]
    gaps_ = [g for g in rec.get('gaps') or [] if g.get('cut', True)]
    for g in [g for g in rec.get('bores') or [] if g.get('built')]:
        key = g.get('size') or ('own', len(bore_n))
        if key not in bore_n:                                # holes of one size share its names
            bore_n[key] = k = len(bore_n) + 1
            n_ = sum(1 for h in rec['bores'] if h.get('built') and h.get('size') == g.get('size')) if g.get('size') else 1
            sizes.append(f'seat_hole_{k}_d = {f(2 * g["r"])}' + (f'      # {n_} of them' if n_ > 1 else ''))
            names.append(f'seat_hole_{k}_d')
            if not g['through']:
                sizes.append(f'seat_hole_{k}_depth = {f(g["depth"])}')
                names.append(f'seat_hole_{k}_depth')
            for q in g['seats']:
                nm = f"seat_hole_{k}_{'counterbore' if q['kind'] == 'cb' else 'countersink'}" + (('_top' if q['end'] == 1 else '_under') if len(g['seats']) > 1 else '')
                sizes += [f'{nm}_d = {f(2 * q["r"])}', f'{nm}_depth = {f(q["depth"])}']
                names += [f'{nm}_d', f'{nm}_depth']
        k = bore_n[key]
        st = ', '.join("{'end': %d, 'kind': '%s', 'r': %s_d / 2, 'depth': %s_depth}" % (q['end'], q['kind'], nm, nm) for q in g['seats']
                       for nm in [f"seat_hole_{k}_{'counterbore' if q['kind'] == 'cb' else 'countersink'}" + (('_top' if q['end'] == 1 else '_under') if len(g['seats']) > 1 else '')])
        bores.append("{'c': %s, 'r': seat_hole_%d_d / 2, 'top': %d, 'bot': %d, 'depth': %s, 'through': %s, 'open': %d, 'seats': [%s]}"
                     % (J(g['c']), k, g['top'], g['bot'], 'None' if g['through'] else f'seat_hole_{k}_depth', bool(g['through']), g['open'], st))
    cuts = []                                                # pockets cut in from another side: boxes, and round roofs
    for g in [g for g in rec.get('cuts') or [] if g.get('cut')]:
        if g.get('cyl'):
            c_ = g['cyl']
            cuts.append("{'cyl': {'p': %s, 'a': %s, 'r': %s, 'len': %s%s}}" % (J(c_['p']), json.dumps([float(v) for v in c_['a']]), f(c_['r']), f(c_['len']), (", 'plug': %s" % json.dumps([float(v) for v in c_['plug']])) if c_.get('plug') else ''))
        elif g.get('slope'):                                 # (2.145: a sloping flat face cut to its plane)
            cuts.append(repr({'slope': g['slope']}))
        elif g.get('dome'):
            cuts.append(repr({'dome': g['dome']}))
        elif g.get('foot'):
            cuts.append(repr({'foot': g['foot']}))
        elif g.get('poly'):
            c_ = g['poly']
            cuts.append("{'poly': {'p': %s, 'a': %s, 'u': %s, 'n': %d, 'af': %s, 'len': %s%s}}" % (J(c_['p']), json.dumps([float(v) for v in c_['a']]), json.dumps([round(float(v), 9) for v in c_['u']]), int(c_['n']), f(c_['af']), f(c_['len']),
                                                                                                    (", 'plug': %s" % json.dumps([float(v) for v in c_['plug']])) if c_.get('plug') else ''))
        elif g.get('round'):
            c_ = g['round']
            cuts.append("{'round': {'p': %s, 'a': %s, 'u': %s, 'r': %s, 'sweep': %s, 'len': %s}}" % (J(c_['p']), json.dumps([float(v) for v in c_['a']]), J(c_['u']), f(c_['r']), f(c_['sweep']), f(c_['len'])))
        else:
            cuts.append("{'lo': %s, 'hi': %s%s%s%s" % (J(g['lo']), J(g['hi']), (", 'turn': %s" % (repr(float(g['turn'])) if EXACT else f(g['turn']))) if g.get('turn') else '', (", 'fillets': %s" % repr(g['fillets'])) if g.get('fillets') else '', (", 'stay': %s" % repr(g['stay'])) if g.get('stay') else '') + ((", 'posts': %s" % repr(g['posts'])) if g.get('posts') else '') + (", 'made': 'room'" if g.get('made') == 'room' else '') + (", 'low': True" if g.get('low') else '') + ((", 'ends': %s" % repr(g['ends'])) if g.get('ends') else '') + (", 'grp': 1}" if g.get('grp') else '}'))
    studs = []
    stud_n = {}
    for g in [g for g in rec.get('studs') or [] if g.get('built')]:
        key = g.get('size') or ('own', len(stud_n))
        if key not in stud_n:                                # studs of one size share its name
            stud_n[key] = len(stud_n) + 1
            n_ = sum(1 for h in rec['studs'] if h.get('built') and h.get('size') == g.get('size')) if g.get('size') else 1
            sizes.append(f'stud_{stud_n[key]}_d = {f(2 * g["r"])}' + (f'      # {n_} of them' if n_ > 1 else ''))
            names.append(f'stud_{stud_n[key]}_d')
        studs.append("{'c': %s, 'r': stud_%d_d / 2, 'side': %d, 'lo': %d, 'hi': %d}" % (J(g['c']), stud_n[key], g['side'], g['lo'], g['hi']))
    roofs = ["{'side': %d, 'planes': %r, 'pts': %r, 'convex': %r%s}" % (g['side'], g['planes'], g['pts'], g['convex'], '' if g.get('lo') is None else ", 'lo': %d" % g['lo'])
             for g in rec.get('roofs') or [] if g.get('built')]
    with open(os.path.abspath(__file__), encoding='utf-8') as fsrc:
        lib = fsrc.read()
    lib = lib[lib.index('import math\n'):lib.index('\n# ---- ANALYSIS')]
    extra_ = {k: rec[k] for k in ('hosted', 'tsurf', 'bsurf', 'zmed', 'areas', 'whole', 'fstrips', 'zlim') if rec.get(k) is not None}
    if rec.get('hosted') or any(v is not None for v in (rec.get('tsurf') or []) + (rec.get('bsurf') or [])):
        extra_ = ['# sloping, curved and round bodies of the part, as measured (packed)', f'EXTRA = {_pack(extra_)!r}', '', *_skin_bits()]
    else:
        extra_ = []
    if ws:                                                   # the outlines said from the sizes must be the outlines that were built
        ns = {'math': math}
        exec('\n'.join([q for q in sizes if not q.startswith('#')] + ws[2] + ['CHAINS = ['] + [f'    {c},' for c in chains] + [']']), ns)
        for c, c2 in zip(rec['chains'], ns['CHAINS']):
            for p, p2 in zip(c['pieces'], c2['pieces']):
                for v, v2 in zip(*([], []) if p[0] == 'circle' else (p[1:], p2[1:])):   # (circles have their own sizes)
                    if np.max(np.abs(np.asarray(v, float)[:2] - np.asarray(v2, float)[:2])) > 2e-6:
                        raise ValueError('named walls: an outline point moved')
        for nid, nd in (rec.get('nodes') or {}).items():
            if np.max(np.abs(np.asarray(eval(ws[4](nid), ns), float) - np.asarray(nd['pos'], float)[:2])) > 2e-6:
                raise ValueError('named walls: a point where outlines meet moved')
    out = [f'# {name}: the part Oakbloom built from the scan {os.path.basename(scan)} out of flat levels, upright walls, round holes',
           '# and rounds. The sizes below can be changed; then run this file with CadQuery\'s Python and it writes',
           f'# {name}.step and {name}.stl again, next to itself. Lengths are in mm, heights are measured up from the level',
           '# the part stands on, and the outlines are in the part\'s own axes.',
           *(['# The outlines are their own mirror image across ' + ' and '.join(f"{'xy'[a_]} = {c_}" for a_, c_ in rec['mirror']) + ': they are drawn exactly so.'] if rec.get('mirror') else []),
           'import math', '', '# ---- sizes --------------------------------------------------------------------------------------------------------',
           *sizes, '',
           '# ---- the part, drawn from the sizes: levels, regions (top level, bottom level), borders between regions ------------',
           f'BASE = {repr(float(base) if EXACT else round(float(base), 4))}',
           *(['# (the small numbers are what the heights had beyond three decimals)'] if any(rest_(z) for z in list(rec['top']) + list(rec['bot'])) else []),
           'TOP = [' + ', '.join(f'BASE + {tname_(i)}' + (rest_(z, rest2_[i]) if i in rest2_ else rest_(z)) for i, z in enumerate(rec['top'], 1)) + ']',
           'BOTTOM = [' + ', '.join(f'BASE + {bname_(i)}' + (rest_(z, brest_[i]) if i in brest_ else rest_(z)) for i, z in enumerate(rec['bot'], 1)) + ']',
           f"REGIONS = {json.dumps(rec['regions'])}",
           *(["# the places of the straight walls along x (X0, X1, ...) and along y, from the sizes; the small numbers are what",
              "# the fit to the scan had beyond three decimals", *ws[2]] if ws else []),
           'CHAINS = [', *[f'    {c},' for c in chains], ']',
           'NODES = ' + (json.dumps({k: {'pos': (np.asarray(v['pos'], float) if EXACT else np.round(v['pos'], 7)).tolist(), 'ends': v['ends']} for k, v in (rec.get('nodes') or {}).items()}) if not ws else
                        '{' + ', '.join('%s: {"pos": %s, "ends": %s}' % (json.dumps(k), ws[4](k), json.dumps(v['ends'])) for k, v in (rec.get('nodes') or {}).items()) + '}'),
           'ROUNDS = [', *[f'    {g},' for g in rounds], ']',
           'HOLES = [', *[f'    {h},' for h in holes], ']',
           *(['# round studs and round pockets: one cylinder each, between two of the levels above (side 0: top levels, 1: bottom)',
              'STUDS = [', *[f'    {g},' for g in studs], ']'] if studs else []),
           *(["# pockets cut in from another side than the levels': a box from corner 'lo' to corner 'hi', or the round roof of a",
              "# slot ('cyl': from 'p' along 'a', radius 'r', length 'len'); 'turn': the box stands turned that many degrees",
              "# about the levels' direction",
              'CUTS = [', *[f'    {g},' for g in cuts], ']'] if cuts else []),
           *(["# holes with a seat: the hole ('r'), in the face between the levels 'top' and 'bot', and at its mouth ('end' 1 on top, -1 underneath)",
              "# a counterbore ('cb') or a countersink ('cs') of the size 'r' at the face and 'depth' deep",
              'BORES = [', *[f'    {g},' for g in bores], ']'] if bores else []),
           *(["# turned seats lying in the part: the outline 'pts' ([place along the axis, radius]) turned about a level axis that runs",
              "# at 'dir' degrees in plan (0: along x), 'c' = [how far across from the origin, height]; cut out as one shape",
              'TURNS = [', *["    {'dir': %s, 'c': %s, 'pts': %s}," % (repr(float(g['dir'])), g['c'], g['pts']) for g in turns_], ']'] if turns_ else []),
           *(["# faces cut through the whole part along an axis that leans a few degrees: a cylinder (through 'o' along 'a', radius 'r')",
              "# or the wedge beyond a flat wall ('n' . point = 'd', from 't'[0] to 't'[1] along the wall, out to 's1' across it)",
              "# or a wall hollowed to a round (with 'len': only that length of the cylinder, from 'o' along 'a')",
              'LEANS = [', *[f'    {g},' for g in leans_], ']'] if leans_ else []),
           *(["# gaps hidden from the levels' side (between two ears on one axis): the outline of these regions, taken away from height 'lo' to 'hi'",
              'GAPS = [', *["    {'regions': %s, 'lo': %s, 'hi': %s}," % ([int(q) for q in g['regions']], repr(float(g['lo'])), repr(float(g['hi']))) for g in gaps_], ']'] if gaps_ else []),
           *(['# flat faces that slope gently and meet in a ridge or a valley: each is the plane z = a x + b y + c, cut into the block under it',
              'ROOFS = [', *[f'    {g},' for g in roofs], ']'] if roofs else []),
           f'R = {json.dumps(np.round(np.asarray(R, float), 9).tolist())}', '',
           "# ---- Oakbloom's own code for this build (app/core/cad/oak_levels.py), copied in so that this file runs alone ---------",
           lib.rstrip(), '', '', *extra_,
           "if __name__ == '__main__':",
           '    import os',
           '    _stem = os.path.splitext(os.path.abspath(__file__))[0]',
           *(['    for _c in CHAINS:                                    # a sheet: its outline from the centre line and the thickness',
              "        if callable(_c['pieces']):",
              "            _c['pieces'] = _c['pieces']()"] if rec.get('sheet') else []),
           "    _body = solid_from({'top': TOP, 'bot': BOTTOM, 'regions': REGIONS, 'chains': CHAINS, 'nodes': NODES, 'rounds': ROUNDS, 'holes': HOLES" + (", 'studs': STUDS" if studs else '') + (", 'bores': BORES" if bores else '') + (", 'turns': TURNS" if turns_ else '') + (", 'leans': LEANS" if leans_ else '') + (", 'cuts': CUTS" if cuts else '') + (", 'gaps': GAPS" if gaps_ else '') + (", 'roofs': ROOFS" if roofs else '') + (", **_unpack(EXTRA)" if extra_ else '') + "}, print)",
           "    _w = export(_body, R, _stem + '.step', _stem + '.stl')",
           "    print(f'{os.path.basename(_stem)}.step written: one solid, valid {_w.isValid()}, {len(_w.Faces())} faces, volume {_w.Volume():.0f} mm3')", '']
    with open(path, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write('\n'.join(out))
    return names


def _level_names(rec):
    """A side's levels as the design script writes them: [(height as written, its expression or None)]; the lowest
    level is 0 and has no name of its own."""
    ax = rec['axis']
    lay = 'layers' in rec
    base = min(rec['levels'] if lay else rec['bot'])
    b4 = round(float(base), 4)
    out = [(b4, None)]
    for kind, zs in ((('level', rec['levels']),) if lay else (('top', rec['top']), ('bottom', rec['bot']))):
        for i, z in enumerate(zs, 1):
            if abs(z - base) >= 1e-9:
                out.append((b4 + round(float(z - base), 3), f'({b4!r} + {ax}_{kind}_{i})'))
    return out


AT = '''def _at(lo, hi, a, b):
    """A place between two levels of another side, a above the lower one and b below the upper one as measured. When
    the levels move, what lies within 2.5 mm of a level (a round, a small step) keeps its distance to it and the
    stretch in between takes up the change; when they come too close for that, everything between them shrinks alike."""
    w, w0 = hi - lo, a + b
    d = min(2.5, w0 / 4)
    if w0 < 1e-9 or w < 2 * d:
        return lo + (a * w / w0 if w0 >= 1e-9 else 0.0)
    return lo + a if a <= d else hi - b if b <= d else lo + d + (a - d) * (w - 2 * d) / (w0 - 2 * d)'''


def _level_ties(sides):
    """A flat face is a level of the side that looks along it and an edge in the outlines of the other sides. So that a
    changed height moves the part in every side (rounds 289 / 293: a raised level added nothing, the other sides still
    ended the part where it was), each point of a side's outlines is written, along either of its two directions, by
    the two levels of the side that looks along that direction between which it lies (_at in the script); beyond the
    outermost level it keeps its distance to that one.
    Returns per side {((x, y) rounded, 0 or 1): expression for that coordinate}."""
    out = []
    key = lambda v: (round(float(v[0]), 6), round(float(v[1]), 6))
    for b, B in enumerate(sides):
        RB = np.asarray(B['R'], float)
        tie = {}
        for a, A in enumerate(sides):
            if a == b:
                continue
            za = np.asarray(A['R'], float)[2]
            lv = sorted(_level_names(A), key=lambda q: q[0])
            if len(lv) < 2:
                continue
            hs = np.array([v for v, _ in lv])
            ex = [e or repr(float(v)) for v, e in lv]
            for j in (0, 1):
                sg = float(RB[j] @ za)
                if abs(sg) < 0.999:
                    continue
                neg = '-' if sg < 0 else ''
                for c in B['chains']:
                    for p in c['pieces']:
                        for v in ((p[1],) if p[0] == 'circle' else p[1:]):
                            h = float(v[j]) * (-1.0 if sg < 0 else 1.0)
                            k = int(np.searchsorted(hs, h))
                            if k == 0:
                                e = f'{ex[0]} - {round(float(hs[0] - h), 7)!r}' if lv[0][1] else None
                            elif k == len(hs):
                                e = f'{ex[-1]} + {round(float(h - hs[-1]), 7)!r}'
                            else:
                                e = f'_at({ex[k - 1]}, {ex[k]}, {round(float(h - hs[k - 1]), 7)!r}, {round(float(hs[k] - h), 7)!r})'
                            if e:
                                tie[(key(v), j)] = f'{neg}({e})' if neg else e
        out.append(tie)
    return out


def find_square_rounds(body, P, log, seconds=40.0):
    """Rounds the scan has where the finished part has a sharp, straight edge between two flat faces at a right angle,
    whatever way they face (2.98; find_rounds knows only a level against a wall): [{'r', 'inside', 'len', 'at': middle}].
    Off both faces by a and b, a point of a round of radius r lies at r = a + b + sqrt(2 a b)."""
    import time
    t0 = time.time()
    owner = {}
    for f in body.Faces():
        for e in f.Edges():
            owner.setdefault(e.hashCode(), []).append((e, f))
    cell = 4.0
    lo = P.min(0)
    ijk = np.floor((P - lo) / cell).astype(int)
    dims = ijk.max(0) + 1
    key = (ijk[:, 0] * dims[1] + ijk[:, 1]) * dims[2] + ijk[:, 2]
    order = np.argsort(key)
    ks = key[order]

    def near(bb, pad):
        a = np.maximum(np.floor((np.array([bb.xmin, bb.ymin, bb.zmin]) - pad - lo) / cell).astype(int), 0)
        b = np.minimum(np.floor((np.array([bb.xmax, bb.ymax, bb.zmax]) + pad - lo) / cell).astype(int), dims - 1)
        if (b < a).any():
            return P[:0]
        out = [order[np.searchsorted(ks, (i * dims[1] + j) * dims[2] + a[2]):np.searchsorted(ks, (i * dims[1] + j) * dims[2] + b[2], side='right')]
               for i in range(a[0], b[0] + 1) for j in range(a[1], b[1] + 1)]
        return P[np.concatenate(out)] if out else P[:0]

    found, tried = [], 0
    for lst in sorted(owner.values(), key=lambda q: -q[0][0].Length()):
        if len(lst) != 2 or lst[0][0].Length() < 2.0 or lst[0][0].geomType() != 'LINE':
            continue
        if time.time() - t0 > seconds:
            log(f'rounds: out of time after {seconds:.0f} s, shorter edges not looked at')
            break
        e, f1, f2 = lst[0][0], lst[0][1], lst[1][1]
        if f1.geomType() != 'PLANE' or f2.geomType() != 'PLANE':
            continue
        mid = e.positionAt(0.5)
        n1, n2 = f1.normalAt(mid), f2.normalAt(mid)
        if abs(n1.dot(n2)) > 0.05:
            continue
        tried += 1
        Q0 = near(e.BoundingBox(), 6.0)
        if len(Q0) < 20:
            continue
        v1, v2 = np.array([n1.x, n1.y, n1.z]), np.array([n2.x, n2.y, n2.z])
        A, B, stations = [], [], 0
        for u in np.linspace(0.1, 0.9, max(3, min(30, int(e.Length() / 1.5)))):
            E, t = e.positionAt(u), e.tangentAt(u)
            Q = Q0 - np.array([E.x, E.y, E.z])
            Q = Q[np.abs(Q @ np.array([t.x, t.y, t.z])) < 0.5]
            A.append(-(Q @ v1))
            B.append(-(Q @ v2))
            stations += 1
        a, b = np.concatenate(A), np.concatenate(B)
        for conv in (True, False):                           # an outside corner's round lies behind both faces, an inside one's in front
            aa, bb = (a, b) if conv else (-a, -b)
            k = (aa > 0.1) & (bb > 0.1) & (aa < 8) & (bb < 8)
            x, y = aa[k], bb[k]
            if len(x) < 6 * stations:
                continue
            ri = (x + y) + np.sqrt(2 * x * y)
            if (ri < 9).sum() < 5 * stations:
                continue
            r = float(np.median(ri[ri < 9]))
            for _ in range(3):
                inl = (x < r * 1.15) & (y < r * 1.15) & (np.abs(np.hypot(x - r, y - r) - r) < 0.2)
                if inl.sum() < 20:
                    break
                r = float(np.median(ri[inl]))
            nearm = (x < r * 1.1) & (y < r * 1.1)
            inl = nearm & (np.abs(np.hypot(x - r, y - r) - r) < 0.2)
            if 0.5 <= r <= 4.0 and inl.sum() >= 4 * stations and inl.sum() > 0.6 * max(1, nearm.sum()):
                ang = np.degrees(np.arctan2(r - y[inl], r - x[inl]))
                if np.percentile(ang, 95) - np.percentile(ang, 5) > 40:
                    found.append({'r': r, 'inside': not conv, 'len': float(e.Length()), 'at': [mid.x, mid.y, mid.z]})
                    break
    log(f'rounds: {tried} square edges between flat faces looked at, {len(found)} are rounded in the scan, {time.time() - t0:.0f} s')
    return found


def group_rounds(found):
    """Edges with about the same radius share one size: [{'r' (to 0.05 mm), 'inside', 'at': [middles], 'len'}], biggest first."""
    groups = []
    for q in sorted(found, key=lambda q: (q['inside'], -q['r'])):
        g = groups[-1] if groups else None
        if g and g['inside'] == q['inside'] and abs(g['all'][0]['r'] - q['r']) < 0.12 * g['all'][0]['r'] + 0.1:
            g['all'].append(q)
        else:
            groups.append({'inside': q['inside'], 'all': [q]})
    out = []
    for g in groups:
        w = np.array([q['len'] for q in g['all']])
        r = round(float((w * np.array([q['r'] for q in g['all']])).sum() / w.sum()) * 20) / 20
        qs = sorted(g['all'], key=lambda q: -q['len'])
        out.append({'r': r, 'inside': bool(g['inside']), 'at': [q['at'] for q in qs], 'len': round(float(w.sum()), 1)})
    return sorted(out, key=lambda g: -g['r'])


def _tie_along(A, h):
    """The place h along side A's own direction, written by A's named levels (as _level_ties does), or the number."""
    lv = sorted(_level_names(A), key=lambda q: q[0])
    if len(lv) < 2:
        return repr(round(float(h), 6))
    hs = np.array([v for v, _ in lv])
    ex = [e or repr(float(v)) for v, e in lv]
    k = int(np.searchsorted(hs, h))
    if k == 0:
        return f'{ex[0]} - {round(float(hs[0] - h), 7)!r}' if lv[0][1] else repr(round(float(h), 6))
    if k == len(hs):
        return f'{ex[-1]} + {round(float(h - hs[-1]), 7)!r}'
    return f'_at({ex[k - 1]}, {ex[k]}, {round(float(h - hs[k - 1]), 7)!r}, {round(float(hs[k] - h), 7)!r})'


def _skin_bits():
    """Script lines: the two things of oak_skin.py that free-form bodies need, copied in so the script runs alone."""
    import inspect
    S = _S()
    return ['# from oak_skin.py: a height field read between its cells, and a smooth surface through measured heights',
            inspect.getsource(S.bilinear).rstrip(), '', '', inspect.getsource(S.smooth_surface).rstrip(), '', '',
            'class _SkinBits:', '    bilinear = staticmethod(bilinear)', '    smooth_surface = staticmethod(smooth_surface)', '', '',
            'def _S():', '    return _SkinBits', '', '']


def _pack(o, seen=None):
    """A side's extra data (surfaces under sloping bodies, ribs, round bodies) as plain Python the design script can
    hold: a number field goes in as whole thousandths of a mm, differences along its rows, packed."""
    import base64
    import zlib
    seen = {} if seen is None else seen
    if isinstance(o, dict) and 'kind' in o:                  # a surface: shared ones stay shared
        if id(o) in seen:
            return {'__ref__': seen[id(o)]}
        seen[id(o)] = len(seen)
        return {'__def__': seen[id(o)], 'v': {k: _pack(v, seen) for k, v in o.items()}}
    if isinstance(o, np.ndarray):
        if o.dtype.kind == 'f' and np.isfinite(o).all() and o.ndim >= 1 and o.size > 64:
            q = np.round(o * 1000.0).astype(np.int64)
            dlt = np.diff(q, axis=-1, prepend=0).astype('<i4')
            return {'__nd__': base64.b64encode(zlib.compress(dlt.tobytes(), 9)).decode(), 't': '<i4', 'shape': list(o.shape), 'q': 1000}
        if o.dtype.kind in 'fiub' and o.size > 64:
            a = np.ascontiguousarray(o)
            return {'__nd__': base64.b64encode(zlib.compress(a.tobytes(), 9)).decode(), 't': a.dtype.str, 'shape': list(o.shape)}
        return _pack(o.tolist(), seen)
    if isinstance(o, dict):
        if all(isinstance(k, str) for k in o):
            return {k: _pack(v, seen) for k, v in o.items()}
        return {'__d__': [[_pack(k, seen), _pack(v, seen)] for k, v in o.items()]}
    if isinstance(o, (list, tuple)):
        return [_pack(v, seen) for v in o]
    if isinstance(o, (np.floating, float)):
        return float(o) if np.isfinite(o) else {'__f__': repr(float(o))}
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return o


def write_design(path, rec, R, scan=''):
    """The design script, with the straight walls' places as named sizes when the outlines allow it."""
    try:
        return _write_design(path, rec, R, scan, True)
    except Exception:
        return _write_design(path, rec, R, scan, False)


def write_design_sides(path, sides, scan='', rounds=None, planes=None, slant=None, slopes=None):
    """<name>.py for a part built from its sides: per side the level heights and circle sizes on top, the outlines as
    data, the first half of this file copied in. Returns the names of the sizes."""
    import json
    name = os.path.basename(os.path.splitext(path)[0])
    f = lambda v: repr(round(float(v), 3))
    sizes, names, blocks = [], [], []
    ties = _level_ties(sides)
    for si, rec in enumerate(sides):
        ax = rec['axis']
        lay = 'layers' in rec
        base = min(rec['levels'] if lay else rec['bot'])
        tie = ties[si]
        key = lambda v: (round(float(v[0]), 6), round(float(v[1]), 6))
        P_ = lambda v: '[' + ', '.join(tie.get((key(v), j)) or repr(round(float(v[j]), 7)) for j in (0, 1)) + ']'
        sizes.append(f'# seen along {ax}: heights up from the lowest level on that side' + (' (every level plane, also hidden ones)' if lay else ''))
        for i, z in enumerate(rec['levels'] if lay else [], 1):
            if i == 1:
                sizes.append(f'{ax}_level_1 = 0.0')
            else:
                sizes.append(f'{ax}_level_{i} = {f(z - base)}')
                names.append(f'{ax}_level_{i}')
        for kind, zs in (() if lay else (('top', rec['top']), ('bottom', rec['bot']))):
            for i, z in enumerate(zs, 1):
                if kind == 'bottom' and abs(z - base) < 1e-9:
                    sizes.append(f'{ax}_{kind}_{i} = 0.0')
                else:
                    sizes.append(f'{ax}_{kind}_{i} = {f(z - base)}')
                    names.append(f'{ax}_{kind}_{i}')
        chains = []
        cs_, cn_, dia, cen = _circle_sizes(rec, ax + '_', f)
        sizes += cs_
        names += cn_
        for ci, c in enumerate(rec['chains']):
            ps = []
            for p in c['pieces']:
                if p[0] == 'circle':
                    ps.append(f"('circle', {cen.get(ci) or P_(p[1])}, {dia[ci]} / 2)")
                else:
                    ps.append('(' + repr(p[0]) + ', ' + ', '.join(P_(v) for v in p[1:]) + ')')
            chains.append("{'pair': %s, 'pieces': [%s]}" % (list(c['pair']), ', '.join(ps)))
        if lay:
            blocks += ["    {'levels': [" + ', '.join(f'{repr(round(float(base), 4))} + {ax}_level_{i}' for i in range(1, len(rec['levels']) + 1)) + '],',
                       f"     'layers': {json.dumps([int(v) for v in rec['layers']])},",
                       *([f"     'hull': {json.dumps(rec['hull'])},   # planes the whole part lies under (n.p <= d): cut last"] if rec.get('hull') else []),
                       *([f"     'lead': {float(rec['lead'])!r},"] if rec.get('lead') else []),
                       f"     'R': {json.dumps(np.round(np.asarray(rec['R'], float), 9).tolist())},",
                       "     'chains': [", *[f'        {c},' for c in chains], '     ],']
            extra = {k: v for k, v in rec.items() if k in ('lpatch', 'ribs', 'round_any', 'crumbs', 'feet', 'areas', 'zmed', 'nodes', 'res')}
            if extra.get('lpatch') or extra.get('ribs') or extra.get('round_any'):
                blocks += ['     # sloping and curved bodies, ribs and round bodies of this side, as measured (packed)',
                           f"     'extra': {_pack(extra)!r},"]
            blocks += ['    },']
            continue
        blocks += ["    {'top': [" + ', '.join(f'{repr(round(float(base), 4))} + {ax}_top_{i}' for i in range(1, len(rec['top']) + 1)) + '],',
                   "     'bot': [" + ', '.join(f'{repr(round(float(base), 4))} + {ax}_bottom_{i}' for i in range(1, len(rec['bot']) + 1)) + '],',
                   f"     'regions': {json.dumps([list(r) for r in rec['regions']])},",
                   *([f"     'hull': {json.dumps(rec['hull'])},   # planes the whole part lies under (n.p <= d): cut last"] if rec.get('hull') else []),
                   *([f"     'lead': {float(rec['lead'])!r},"] if rec.get('lead') else []),
                   f"     'R': {json.dumps(np.round(np.asarray(rec['R'], float), 9).tolist())},",
                   "     'chains': [", *[f'        {c},' for c in chains], '     ]},']
    # 2.98: the rounds built last, each edge by its middle. With three sides at right angles the middle is written by
    # the sides' levels, so a changed height takes its rounds along.
    rlines, Z = [], np.array([np.asarray(r['R'], float)[2] for r in sides[:3]])
    tied = len(sides) >= 3 and abs(np.linalg.det(Z)) > 0.5
    for k, g in enumerate(rounds or [], 1):
        sizes.append(f"round_{k}_r = {float(g['r'])!r}   # {'inside' if g['inside'] else 'outside'} corners, {g['built']} edges")
        names.append(f'round_{k}_r')
        ats = []
        for q in [g['at'][i] for i in g.get('done', range(len(g['at'])))]:
            q = np.asarray(q, float)
            ats.append(f"_on_sides([{', '.join(_tie_along(sides[i], float(q @ Z[i])) for i in range(3))}], SIDES)" if tied else repr([round(float(v), 5) for v in q]))
        rlines.append("    {'r': round_%d_r, 'inside': %r, 'at': [%s]}," % (k, bool(g['inside']), ', '.join(ats)))
    if rlines:
        rlines = ['# rounded edges, built last: the radius and the middle of each edge', 'ROUNDS = [', *rlines, ']', '']
    with open(os.path.abspath(__file__), encoding='utf-8') as fsrc:
        lib = fsrc.read()
    lib = lib[lib.index('import math\n'):lib.index('\n# ---- ANALYSIS')]
    skin_ = _skin_bits() if any("'extra':" in b_ for b_ in blocks) else []
    out = [f'# {name}: the part Oakbloom built from the scan {os.path.basename(scan)} as what its sides agree on: seen along each',
           '# direction it is flat levels and upright walls, and the part is what all sides hold. The sizes below can be',
           "# changed; then run this file with CadQuery's Python and it writes " + f'{name}.step and {name}.stl again, next to',
           '# itself. Lengths are in mm.',
           'import math', '', '# ---- sizes --------------------------------------------------------------------------------------------------------',
           *sizes, '',
           '# ---- the part, drawn from the sizes: per side its levels, regions (top level, bottom level) and borders -------------',
           AT, '', 'SIDES = [', *blocks, ']', '',
           "# ---- Oakbloom's own code for this build (app/core/cad/oak_levels.py), copied in so that this file runs alone ---------",
           lib.rstrip(), '', '', *skin_, *rlines,
           *(['# sloping faces of the scan, each one plane: normal, offset and the direction it was seen from',
              'PLANES = [', *["    {'n': %r, 'd': %r, 'z': %r}," % ([float(v) for v in g['n']], float(g['d']), [float(v) for v in g['z']]) for g in planes], ']', ''] if planes else []),   # (every digit: the strips' outline has to meet its neighbours exactly)
           *(['# round holes that run along none of the three sides: a point at the mouth, the direction into the part, the size', *[f'slant_hole_{k_}_d = {round(2 * float(h["r"]), 2)}' + ('      # tapped: the middle of the thread' if h.get('thread') else '') for k_, h in enumerate(slant, 1)],
              'SLANT_HOLES = [', *["    {'p': %r, 'a': %r, 'r': slant_hole_%d_d / 2, 'len': %r, 'through': %r%s}," % ([float(v) for v in h['p']], [float(v) for v in h['a']], k_, round(float(h['len']), 2), bool(h['through']), (", 'plug': %r" % round(float(h['plug']), 3)) if h.get('plug') else '') for k_, h in enumerate(slant, 1)], ']', ''] if slant else []),
           *(['# sloping flat faces cut to their planes: a point on the plane, its direction out of the part, and the two ends along one axis',
              "# ('poly': a nut's seat, a round hole cut to n flat walls: where it starts, along, towards one wall, across the flats, length)",
              'SLOPE_CUTS = [', *[f'    {dict(slope=g["slope"]) if g.get("slope") else dict(seat=g["seat"]) if g.get("seat") else dict(poly=g["poly"]) if g.get("poly") else {k_: v_ for k_, v_ in g.items() if k_ != "cut"}!r},' for g in slopes], ']', ''] if slopes else []),
           "if __name__ == '__main__':",
           '    import os',
           '    _stem = os.path.splitext(os.path.abspath(__file__))[0]',
           '    for _s in SIDES:',
           "        _s.update(_unpack(_s.pop('extra', {})))",
           '    _b = solid_sides(SIDES, print)',
           *(["    _b = onto_planes(_b, PLANES, print)"] if planes else []),
           *(["    _b = cut_side_holes(_b, SLANT_HOLES, print)"] if slant else []),
           *(["    _b = cut_boxes(_b, SLOPE_CUTS, print)"] if slopes else []),
           *(["    _b = round_edges(_b, ROUNDS, print, 600.0)"] if rlines else []),
           '    _w = export(_b, np.eye(3), _stem + \'.step\', _stem + \'.stl\')',
           "    print(f'{os.path.basename(_stem)}.step written: valid {_w.isValid()}, {len(_w.Faces())} faces, volume {_w.Volume():.0f} mm3')", '']
    with open(path, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write('\n'.join(out))
    return names


if __name__ == '__main__':
    import json
    import sys
    if sys.argv[1] == 'sides':
        print(json.dumps(build_sides(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None, log=lambda s: sys.stderr.write(s + '\n'),
                                     design=sys.argv[5] if len(sys.argv) > 5 else None)))
        sys.exit(0)
    print(json.dumps(build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None, log=lambda s: sys.stderr.write(s + '\n'),
                           design=sys.argv[4] if len(sys.argv) > 4 else None)))
