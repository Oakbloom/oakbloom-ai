"""A scan build as a CAD program's own features: sketches drawn from named sizes, extrudes, pockets, studs, drafts, fillets
and hole features, as a list of commands in SolidCraft's shapes ({"commands": [{"command", "params"}]}, the file
`solidcraft-cli run <file> --save part.sc` takes). Written from a levels design script's own sizes and outlines, so it
costs the model nothing. `replay` builds the same list with CadQuery, to check it against the STEP before anyone opens it.

  python oak_features.py <name>.py <name>-features.json [<name>.step]
"""
import json
import os
import math
import re
import sys

import numpy as np


def read(path):
    """The sizes and outlines of a levels design script (its part above Oakbloom's own code), and the size names in order."""
    with open(path, encoding='utf-8') as f:
        src = f.read()
    head = src[:src.index("# ---- Oakbloom's own code")]
    g = {}
    exec(head, g)
    sizes = [l.split('=')[0].strip() for l in head.split('# ---- sizes')[1].split('# ---- the part')[0].splitlines() if '=' in l and not l.startswith('#')]
    m = re.search(r'^((?:slant_hole_\d+_d = .*\n)*)SLANT_HOLES = \[\n(?:    \{.*\n)*\]\n', src[len(head):], re.M)
    if m:                                                    # a sides build's holes along none of its sides stand under the code
        exec(m.group(0), g)
        sizes += [l.split('=')[0].strip() for l in m.group(1).splitlines()]
    m = re.search(r'^SLOPE_CUTS = \[\n(?:    \{.*\n)*\]\n', src[len(head):], re.M)
    if m:                                                    # (2.145: and its sloping flat faces cut to their planes)
        exec(m.group(0), g)
    m = re.search(r'^EXTRA = \{.*\}\n', src[len(head):], re.M)
    if m and 'EXTRA' not in g:                               # (2.146: faces that are no levels stand under the code too)
        try:
            exec(m.group(0), g)
        except Exception:
            g['EXTRA'] = {'hosted': [1]}                     # (not read: as a kind that is not written)
    return g, sizes


def circle3(a, b, c):
    ax, ay, bx, by, cx, cy = *a, *b, *c
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
    uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
    return (ux, uy), math.hypot(ax - ux, ay - uy)


def loops(chains, S):
    """Closed loops of the border of a set of regions: lists of pieces, joined end to end."""
    ps = []
    for ci, c in enumerate(chains):
        a, b = c['pair']
        if (a in S) != (b in S):
            ps += [(*p, ci) if p[0] == 'circle' else p for p in c['pieces'] if not (p[0] == 'line' and np.allclose(p[1], p[2], atol=1e-6))]
    out = [[p] for p in ps if p[0] == 'circle']
    ps = [p for p in ps if p[0] != 'circle']
    ends = lambda p: (np.asarray(p[1], float), np.asarray(p[-1], float))
    rev = lambda p: (p[0], *p[:0:-1])
    while ps:
        loop = [ps.pop(0)]
        while True:
            s, e = ends(loop[0])[0], ends(loop[-1])[1]
            if np.linalg.norm(s - e) < 1e-3 and (len(loop) > 1 or loop[0][0] == 'arc'):
                break
            for i, p in enumerate(ps):
                a, b = ends(p)
                if np.linalg.norm(a - e) < 1e-3:
                    loop.append(ps.pop(i)); break
                if np.linalg.norm(b - e) < 1e-3:
                    loop.append(rev(ps.pop(i))); break
            else:
                raise ValueError('open loop')
        out.append(loop)
    return out


def features(path):
    """(commands, left out): the part of a levels design script as features. None when the script is not one this can write."""
    g, sizes = read(path)
    FRAME.clear()
    if 'SIDES' in g:
        return _sides(g, sizes)
    out = _levels(g, sizes)
    # (2.205) where a point of the written file lies in this list: the build's axes (R), its plan turned so that the
    # longest wall lies along an axis, heights from the level the part stands on
    FRAME.update(R=g.get('R'), t=float(g.get('_t') or 0.0), base=float(g.get('BASE') or 0.0))
    return out


FRAME = {}


def _slope_cut(c_, k, left, whole=None, W=None, D=None):
    """2.145: the commands for one sloping flat face cut to its plane (oak_levels.slope_cuts). W and D take a point
    and a direction from the build's axes to the list's."""
    W = W or (lambda q: np.asarray(q, float))
    D = D or (lambda q: np.asarray(q, float))
    r6 = lambda v: [0.0 if abs(float(q)) < 5e-10 else round(float(q), 6) for q in v]
    tg = {'targets': [whole]} if whole else {}
    out = []
    if True:
        # 2.145: what lies beyond a sloping flat face, between two ends along one axis: a construction plane through
        # three of its points, and a rectangle drawn clear of the part on that side, cut down to the plane
        o, n, j = np.asarray(c_['o'], float), np.asarray(c_['n'], float), int(c_['axis'])
        n = n / np.linalg.norm(n)
        frm = {int(q): float(v) for q, v in (c_.get('from') or {}).items()}
        oth = [q for q in range(3) if q != j]
        free = [q for q in oth if q not in frm and abs(n[q]) > 0.2]
        kk = max(free or oth, key=lambda q: abs(n[q]))       # the axis the cut runs down along
        mm = 3 - j - kk
        if abs(n[kk]) < 0.2 or (kk in frm and (mm not in frm or abs(n[mm]) < 0.2)):
            left.append('a sloping flat face cut to its plane')
            return out
        u = np.cross(n, np.eye(3)[kk])
        u /= np.linalg.norm(u)
        out.append({'command': 'construct.plane.three_points', 'params': {'a': {'point': r6(W(o))}, 'b': {'point': r6(W(o + 20.0 * u))}, 'c': {'point': r6(W(o + 20.0 * np.cross(n, u)))}, 'name': f'SlopeCut{k}Plane'}})
        lo_, hi_ = float(c_['lo']), float(c_['hi'])
        m0, m1 = float(o[mm]) - 400.0, float(o[mm]) + 400.0
        if mm in frm:
            m0, m1 = (frm[mm], m1) if n[mm] > 0 else (m0, frm[mm])
        poly, foot = [[lo_, m0], [hi_, m0], [hi_, m1], [lo_, m1]], None
        if kk in frm:
            # the face ends along the cut's own axis too, on a level: down to the plane as far as the line where the
            # plane meets that level, and beyond that line a plain cut down to the level
            at = lambda xj: float(o[mm] - (n[j] * (xj - o[j]) + n[kk] * (frm[kk] - o[kk])) / n[mm])
            far = m1 if n[mm] > 0 else m0
            poly = [[lo_, frm[mm]], [hi_, frm[mm]], [hi_, at(hi_)], [lo_, at(lo_)]]
            foot = [[lo_, at(lo_)], [hi_, at(hi_)], [hi_, far], [lo_, far]]
        # (the sketch stands off far enough for the plane to stay under it all over)
        off = 100.0 + (abs(n[mm]) * max(abs(q[1] - o[mm]) for q in poly) + abs(n[j]) * max(abs(lo_ - o[j]), abs(hi_ - o[j]))) / abs(n[kk])
        org = np.zeros(3)
        org[kk] = round(float(o[kk]) + (off if n[kk] > 0 else -off), 3)
        zdir = np.cross(np.eye(3)[j], np.eye(3)[mm])        # (the sketch's own way out: along the axis the cut runs down, one way or the other)
        way = 'negative' if zdir[kk] * n[kk] > 0 else 'positive'
        pl = {'origin': r6(W(org)), 'x_dir': r6(D(np.eye(3)[j])), 'y_dir': r6(D(np.eye(3)[mm]))}
        out.append({'command': 'sketch.create', 'params': {'plane': pl, 'name': f'SlopeCut{k}Sketch', 'offset': 0}})
        out.append({'command': 'sketch.line', 'params': {'points': [[round(a_, 4), round(b_, 4)] for a_, b_ in poly], 'closed': True}})
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.extrude', 'params': {'direction': way, 'to': {'plane': f'SlopeCut{k}Plane'}, 'operation': 'cut', **tg, 'name': f'SlopeCut{k}'}})
        if foot:
            out.append({'command': 'sketch.create', 'params': {'plane': pl, 'name': f'SlopeCut{k}FootSketch', 'offset': 0}})
            out.append({'command': 'sketch.line', 'params': {'points': [[round(a_, 4), round(b_, 4)] for a_, b_ in foot], 'closed': True}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(abs(float(org[kk]) - frm[kk]), 4), 'direction': way, 'operation': 'cut', **tg, 'name': f'SlopeCut{k}Foot'}})
    return out


def _clip_half(loop, f, over):
    """A closed outline cut down to where a*x + b*y + c is positive (over) or negative."""
    sg = 1.0 if over else -1.0
    d = [sg * (f[0] * x + f[1] * y + f[2]) for x, y in loop]
    out = []
    for i in range(len(loop)):
        (p, dp), (q, dq) = (loop[i], d[i]), (loop[(i + 1) % len(loop)], d[(i + 1) % len(loop)])
        if dp >= 0:
            out.append([float(p[0]), float(p[1])])
        if (dp >= 0) != (dq >= 0):
            t = dp / (dp - dq)
            out.append([float(p[0] + t * (q[0] - p[0])), float(p[1] + t * (q[1] - p[1]))])
    return [q for i, q in enumerate(out) if math.dist(q, out[i - 1]) > 1e-6]


def _hosted_way(h, zl):
    """How oak_levels builds a patch that stands on the level at zl: 1 raised from it, -1 sunk into it, 0 both or neither."""
    up = h['zmax'] > zl + 0.3
    down = h['zmin'] < zl - 0.3 and not (up and zl - h['zmin'] < 0.25 * (h['zmax'] - zl))
    return 1 if up and not down else (-1 if down and not up else 0)


def _plane_patches(g):
    """The sloping planes of a levels build as cuts like oak_levels.slope_cuts makes them, or None when the build has
    any other kind of face that is not a level (curved, free-form, joined strips): those are not written yet."""
    ex = g['EXTRA']
    val = lambda o: o['v'] if isinstance(o, dict) and '__def__' in o else o
    if ex.get('hosted') or ex.get('fstrips') or any(k not in ('hosted', 'tsurf', 'bsurf', 'zmed', 'areas', 'fstrips', 'zlim') for k in ex):
        return None
    out = []
    for key, col, up in (('tsurf', 0, 1.0), ('bsurf', 1, -1.0)):
        for i, sf in enumerate(ex.get(key) or []):
            sf = val(sf)
            if sf is None:
                continue
            if not isinstance(sf, dict) or sf.get('kind') != 'plane' or '__ref__' in sf:
                return None
            for r, rg in enumerate(g['REGIONS']):
                if rg[col] != i:
                    continue
                pts = [q for c in g['CHAINS'] if r in c['pair'] for p in c['pieces'] for q in p[1:] if hasattr(q, '__len__') and len(q) == 2]
                if any(p[0] != 'line' for c in g['CHAINS'] if r in c['pair'] for p in c['pieces']) or len(pts) < 3:
                    return None
                X = np.array(pts, float)
                n = np.array([-sf['a'], -sf['b'], 1.0]) * up
                n /= np.linalg.norm(n)
                c0 = X.mean(0)
                j = 0 if abs(n[0]) <= abs(n[1]) else 1
                lo_, hi_ = float(X[:, j].min()), float(X[:, j].max())
                same = next((c for c in out if c['_s'] == (key, i) and c['lo'] < hi_ + 0.5 and lo_ < c['hi'] + 0.5), None)
                if same:                                     # regions side by side under one plane: one cut
                    same.update(lo=min(same['lo'], lo_), hi=max(same['hi'], hi_))
                    continue
                out.append({'o': [float(c0[0]), float(c0[1]), float(sf['a'] * c0[0] + sf['b'] * c0[1] + sf['c'])], 'n': n.tolist(), 'axis': j,
                            'lo': lo_, 'hi': hi_, '_s': (key, i)})
    return out


def _facets(g):
    """2.148: the faces of facets of a levels build (oak_levels._facet_body: sloping flat faces that meet in straight
    creases), each as the ground it covers: {'regs' (the regions, those between facets given the block's own top and
    bottom), 'tops', 'bots' (indices of TOP and BOTTOM that become the block's), 'cuts': [{'side' (0 top, 1 bottom),
    'plane' (a, b, c) or None, 'z' (a level's height), 'faces' (flat faces in the plan)}], 'hi', 'lo' (how far the
    planes reach, in the build's heights)}. None when the build has another kind of face that is not a level."""
    import cadquery as cq
    ex = g['EXTRA']
    val = lambda o: o['v'] if isinstance(o, dict) and '__def__' in o else o
    if ex.get('hosted') or any(k not in ('hosted', 'tsurf', 'bsurf', 'zmed', 'areas', 'fstrips', 'zlim') for k in ex):
        return None
    sides = [[val(q) for q in ex.get(key) or []] for key in ('tsurf', 'bsurf')]
    fac = lambda sd: isinstance(sd, dict) and sd.get('kind') == 'plane' and sd.get('facet') is not None and '__ref__' not in sd
    # 2.172: and an upright cone (a countersink around an opening of any outline): cut as a turned shape about its axis
    cone = lambda sd: isinstance(sd, dict) and sd.get('kind') == 'cone' and '__ref__' not in sd and 'conecuts' not in os.environ.get('OAK_OFF', '')
    if any(sd is not None and not fac(sd) and not cone(sd) for l in sides for sd in l):
        return None
    sf = lambda k, i: sides[k][i] if i < len(sides[k]) else None
    chains = g['CHAINS']
    regs = [list(r) for r in g['REGIONS']]
    drawn = {q for c in chains for q in c['pair']}
    frs = [r for r in range(len(regs)) if r in drawn and (sf(0, regs[r][0]) or sf(1, regs[r][1]))]
    if not frs:
        return None
    V = cq.Vector

    def face_of(r):                                          # a region's ground as a flat face
        ws = []
        for lp in loops(chains, {r}):
            es, at = [], None
            for n_, pc in enumerate(lp):                    # (pieces meet within a thousandth: each starts where the last one ended)
                if pc[0] == 'circle':
                    es.append(cq.Edge.makeCircle(float(pc[2]), V(*pc[1], 0)))
                    continue
                a_ = at if at is not None else V(*pc[1], 0)
                b_ = es[0].startPoint() if n_ == len(lp) - 1 and es else V(*pc[-1], 0)
                if pc[0] == 'line':
                    es.append(cq.Edge.makeLine(a_, b_))
                else:
                    es.append(cq.Edge.makeThreePointArc(a_, V(*pc[2], 0), b_))
                at = b_
            w = cq.Wire.assembleEdges(es)
            if not w.IsClosed():
                raise ValueError('open outline')
            ws.append(w)
        ws.sort(key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
        return cq.Face.makeFromWires(ws[0], ws[1:])

    def tidy(s):                                             # faces side by side in one plane: one face
        try:
            from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing
            from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
            sw = BRepBuilderAPI_Sewing(1e-7)
            for f in s.Faces():
                sw.Add(f.wrapped)
            sw.Perform()
            un = ShapeUpgrade_UnifySameDomain(sw.SewedShape(), False, True, False)   # (faces only: every corner of the borders stays, as the block's own outline has it)
            un.Build()
            c = cq.Shape.cast(un.Shape())
            return c if abs(c.Area() - s.Area()) < 1e-6 * max(1.0, s.Area()) else s
        except Exception:
            return s

    try:
        rf = {r: face_of(r) for r in frs}
        out = {'regs': regs, 'cuts': [], 'tops': [], 'bots': []}
        for k in (0, 1):
            G = {}
            for r in frs:
                i = regs[r][k]
                G[i] = rf[r] if i not in G else tidy(G[i].fuse(rf[r]))
            moved = set()
            for q in ex.get('fstrips') or []:                # a face that runs on under the next one, as far as the two planes' cut line
                if q[0] != k or q[2] not in G or q[3] not in G:
                    continue
                poly, to, frm = q[1], q[2], q[3]
                pr = cq.Face.makeFromWires(cq.Wire.makePolygon([V(x, y, 0) for x, y in poly] + [V(poly[0][0], poly[0][1], 0)]))
                mv = G[frm].intersect(pr)
                if mv.Area() < 1e-6:
                    continue
                G[frm], G[to] = tidy(G[frm].cut(pr)), tidy(G[to].fuse(mv))
                moved |= {to, frm}
            for i in sorted(G):
                sd = sf(k, i)
                if sd is None and i not in moved:           # a level that stays as its regions have it
                    continue
                fs = [f for f in G[i].Faces() if f.Area() > 1e-6]
                if not fs or any(e.geomType() not in ('LINE', 'CIRCLE') for f in fs for e in f.Edges()):
                    return None
                if sd and cone(sd):
                    rr = [math.hypot(q.x - sd['c'][0], q.y - sd['c'][1]) for f in fs for e in f.Edges() for q in (e.positionAt(t_ / 8.0) for t_ in range(9))]
                    out['cuts'].append({'side': k, 'i': i, 'plane': None, 'cone': (float(sd['c'][0]), float(sd['c'][1]), float(sd['z0']), float(sd['k']), max(rr) + 0.01, min(rr)),
                                        'z': float(sd['z0'] + sd['k'] * max(rr)), 'faces': fs})
                else:
                    out['cuts'].append({'side': k, 'i': i, 'plane': (float(sd['a']), float(sd['b']), float(sd['c'])) if sd else None,
                                        'z': float((g['BOTTOM'] if k else g['TOP'])[i]), 'faces': fs})
                for r in frs:
                    if regs[r][k] == i:
                        regs[r][k] = -1 - k                  # (the block's own top or bottom)
                if sd:
                    out['bots' if k else 'tops'].append(i)
        hs = [(c['side'], c['plane'][0] * v.X + c['plane'][1] * v.Y + c['plane'][2]) for c in out['cuts'] if c['plane'] for f in c['faces'] for v in f.Vertices()]
        hs += [(c['side'], c['z']) for c in out['cuts'] if not c['plane']]
        hs += [(c['side'], c['cone'][2] + c['cone'][3] * c['cone'][5]) for c in out['cuts'] if c.get('cone')]
        out['hi'] = max((h for s_, h in hs if s_ == 0), default=None)
        out['lo'] = min((h for s_, h in hs if s_ == 1), default=None)
        return out
    except Exception:
        return None


def _crease_points(cuts, W, levels, base, drawn):
    """Where the outlines of facets must end for two facets to meet in ONE edge: on the cut line of their two planes
    (a border a hair beside it leaves a hair-high step, a sliver face). W takes a point of the build's plan to the
    list's, unrounded; levels are the flat heights a facet may run out on, per side, above base; drawn are the corners
    the build's own borders have (in the list's plan). Returns [(point, where it is written)] in the list's plan:
    a corner on one crease is moved onto it, one on two is where they cross; where a crease ends on a straight wall
    the corner stays on that wall; a corner that only the facets' ground has (where a face runs on under the next
    one) is put on the straight wall it divides. Every other corner is written rounded as in any list."""
    verts, edges = [], {}                                    # (per side) (corner, corner) -> [(cut, straight)]
    def vid(q):
        w = np.asarray(W((q.x, q.y)), float)
        for i, v in enumerate(verts):
            if abs(v[0] - w[0]) < 2e-4 and abs(v[1] - w[1]) < 2e-4:
                return i
        verts.append(w)
        return len(verts) - 1
    o, ex, ey = np.asarray(W((0.0, 0.0)), float), np.asarray(W((1.0, 0.0)), float), np.asarray(W((0.0, 1.0)), float)
    def plane(c):                                            # z = a x + b y + c0 in the list's plan
        if not c['plane']:
            return np.array([0.0, 0.0, c['z'] - base])
        a, b, c0 = c['plane']
        ab = a * (ex - o) + b * (ey - o)                    # (the plan is only turned)
        return np.array([ab[0], ab[1], c0 - base - ab @ o])
    for ci, c in enumerate(cuts):
        for f in c['faces']:
            for e in f.Edges():
                i, j = vid(e.startPoint()), vid(e.endPoint())
                if i != j:
                    edges.setdefault((c['side'], min(i, j), max(i, j)), []).append((ci, e.geomType() == 'LINE'))
    D = np.array([q for q in drawn], float).reshape(-1, 2)
    own = [len(D) > 0 and bool(np.any((np.abs(D[:, 0] - v[0]) < 2e-4) & (np.abs(D[:, 1] - v[1]) < 2e-4))) for v in verts]
    lines = {i: [] for i in range(len(verts))}             # corner -> [(normal, distance, how steeply the two planes part)]
    walls = {i: {} for i in range(len(verts))}             # corner -> {next corner along a wall: straight}
    h = lambda pl, v: pl[0] * v[0] + pl[1] * v[1] + pl[2]
    for (side, i, j), l in edges.items():
        pls = [plane(cuts[ci]) for ci, _ in l]
        straight = all(s_ for _, s_ in l)
        if len(l) == 1 and straight and cuts[l[0][0]]['plane']:   # a facet that runs out on a level beside it
            lv = [z for z in levels[side] if abs(h(pls[0], verts[i]) - z) < 0.02 and abs(h(pls[0], verts[j]) - z) < 0.02]
            pls += [np.array([0.0, 0.0, lv[0]])] if lv else []
        d = pls[0] - pls[1] if len(pls) == 2 else None
        if d is not None and straight and np.hypot(d[0], d[1]) > 1e-3 and all(abs(h(d, verts[q])) < 0.02 for q in (i, j)):
            n = np.hypot(d[0], d[1])
            for q in (i, j):
                lines[q].append((d[:2] / n, -d[2] / n, n))
        else:
            walls[i][j] = walls[i].get(j, True) and straight
            walls[j][i] = walls[j].get(i, True) and straight
    def opp(i, j):                                           # the wall that runs straight on at corner i, coming from j
        if not walls[i][j]:
            return None
        d0 = (verts[j] - verts[i]) / np.linalg.norm(verts[j] - verts[i])
        for k, s_ in walls[i].items():
            d1 = (verts[k] - verts[i]) / np.linalg.norm(verts[k] - verts[i])
            if k != j and s_ and abs(d0[0] * d1[1] - d0[1] * d1[0]) < 1e-3 and d0 @ d1 < 0:
                return k
        return None
    def through(i):                                          # the two walls of ONE straight wall that passes this corner
        return next(((j, opp(i, j)) for j in walls[i] if opp(i, j) is not None), None)
    def far(i, j):                                           # along a straight wall from i over j, to the first corner the build has
        seen = {i}
        while not own[j] and j not in seen:
            seen.add(j)
            k = opp(j, i)
            if k is None:
                break
            i, j = j, k
        return j
    fin = {}
    at = lambda j: fin[j] if j in fin else np.round(verts[j], 4)
    # a corner of the walls, or the end of an arc, that a crease runs into stays where the build has it, to ten decimals
    # (the build draws its creases on the planes' cut lines; rounded to four it would stand a hair beside one)
    for i in range(len(verts)):
        if own[i] and lines[i] and walls[i] and through(i) is None:
            fin[i] = np.round(verts[i], 10)
    for first in (True, False):                              # the build's own corners first: the others are put between them
        for i, v in enumerate(verts):
            pair = through(i)
            if i in fin or own[i] != first or (own[i] and not lines[i]) or (not lines[i] and pair is None):
                continue
            wall = None
            if pair:
                a_, b_ = at(far(i, pair[0])), at(far(i, pair[1]))
                t_ = (b_ - a_) / np.linalg.norm(b_ - a_)
                wall = (np.array([-t_[1], t_[0]]), float(np.array([-t_[1], t_[0]]) @ a_))
            A = np.array([n_ for n_, _, _ in lines[i]] + [[1e-6, 0.0], [0.0, 1e-6]])
            b = np.array([d_ for _, d_, _ in lines[i]] + [1e-6 * v[0], 1e-6 * v[1]])
            step = lambda q: max((abs(float(n_ @ q) - d_) * k_ for n_, d_, k_ in lines[i]), default=0.0)   # the highest step left at this corner
            if wall:                                         # on the wall, as near the creases as that allows
                n_, d_ = wall
                t_ = np.array([n_[1], -n_[0]])
                p0 = n_ * d_
                new = p0 + np.linalg.lstsq((A @ t_)[:, None], b - A @ p0, rcond=None)[0][0] * t_
                new = np.where(np.abs(n_) > 1 - 1e-12, np.round(new, 4), new)   # (a wall along an axis keeps its one position)
            else:
                new = np.linalg.lstsq(A, b, rcond=None)[0]
            # (where the build has the corner nearer its creases than the answer for all of them and the wall at once, it stays)
            fin[i] = np.round(new if np.linalg.norm(new - v) < 0.05 and (step(new) <= 1e-8 or step(new) < step(v)) else v, 10)
    return [(verts[i], [float(q) for q in fin[i]]) for i in sorted(fin)]


def _lead_cuts(sides, lead_k):
    """What the other sides take away from a leading side, piece by piece as oak_levels._trimmed does it, each piece as
    a sketch and a depth: [{'o', 'x', 'y' (the sketch's plane, looking along the side that cuts), 'sketch' (commands),
    'len'}]. None when a piece is not one outline cut straight in (then the build is not written as features)."""
    import cadquery as cq
    import oak_levels as L
    bodies = []
    for sd in sides:
        b, why, _ = L.sew_layers(sd, lambda s: None) if 'layers' in sd else L.sew(dict(sd, whole=True), lambda s: None)
        if b is None:
            if sd.get('lead'):
                return None
            bodies.append(None)
            continue
        bodies.append(L._to_frame(b, sd['R']))
    body, th = bodies[lead_k], float(sides[lead_k]['lead'])
    out = []
    for k, b in enumerate(bodies):
        if k == lead_k or b is None:
            continue
        R = np.asarray(sides[k]['R'], float)
        u_, _, vt_ = np.linalg.svd(R)
        R = u_ @ vt_
        x, y, d = R.T @ np.array([1.0, 0.0, 0.0]), R.T @ np.array([0.0, 1.0, 0.0]), R.T @ np.array([0.0, 0.0, 1.0])
        for pc in sorted(body.cut(b).Solids(), key=lambda q: -q.Volume()):
            if 2 * pc.Volume() < th * pc.Area():
                continue
            try:
                nb = body.cut(pc)
                if not (nb.isValid() and nb.Volume() > 0.5 * body.Volume()):
                    continue
            except Exception:
                continue
            ts = [float(np.array(v.toTuple()) @ d) for v in pc.Vertices()]
            t0, t1 = min(ts), max(ts)
            caps = [f for f in pc.Faces() if f.geomType() == 'PLANE' and abs(abs(np.array(f.normalAt().toTuple()) @ d) - 1.0) < 1e-6 and abs(float(np.array(f.Center().toTuple()) @ d) - t0) < 1e-4]
            area = sum(f.Area() for f in caps)
            if not caps or t1 - t0 < 1e-3 or abs(area * (t1 - t0) - pc.Volume()) > 0.02 * pc.Volume():
                return None                                  # (not one outline cut straight in)
            sk = []
            P2 = lambda q: [round(float(np.array(q.toTuple()) @ x), 4), round(float(np.array(q.toTuple()) @ y), 4)]
            for f in caps:
                for e in f.Edges():
                    kind = e.geomType()
                    a_, b_ = e.startPoint(), e.endPoint()
                    if kind == 'LINE':
                        if P2(a_) == P2(b_):                 # (2.206: an edge of a hair's length: no line)
                            continue
                        sk.append({'command': 'sketch.line', 'params': {'points': [P2(a_), P2(b_)]}})
                    elif kind == 'CIRCLE' and (a_ - b_).Length < 1e-6:
                        sk.append({'command': 'sketch.circle.center', 'params': {'center': P2(e.arcCenter()), 'diameter': round(2 * e.radius(), 4)}})
                    elif kind == 'CIRCLE':
                        sk.append({'command': 'sketch.arc.three_point', 'params': {'start': P2(a_), 'through': P2(e.positionAt(0.5)), 'end': P2(b_)}})
                    else:
                        return None
            # where the piece starts or ends on the part's own skin, the cut runs 1 mm on out of the part
            c0 = np.array(caps[0].Center().toTuple())
            lo = 1.0 if not body.isInside(cq.Vector(*(c0 - 0.25 * d).tolist())) else 0.0
            hi = 1.0 if not body.isInside(cq.Vector(*(c0 + (t1 - t0 + 0.25) * d).tolist())) else 0.0
            out.append({'o': d * (t0 - lo), 'x': x, 'y': y, 'sketch': sk, 'len': t1 - t0 + lo + hi})
            body = nb
    return out


def _sides(g, sizes):
    """2.134: a part built from its sides. Each side is a body of its own, made as a levels part on a plane that looks
    along that side (SideX, SideY, SideZ), and the part is what all of them hold: Combine, intersect, two at a time.
    Holes along none of the sides are drilled last. Sides with hidden layers are written slab by slab. Not yet: a
    leading side (the other sides then only trim it in thick pieces), ribs, patches, rounds."""
    sides = g['SIDES']
    if any(sd.get(k) for sd in sides for k in ('extra', 'lpatch', 'round_any')) or any(g.get(k) for k in ('ROUNDS', 'HOLLOWS', 'PLANES')):
        return None, ['this kind of build is not written as features yet']
    # 2.147: a leading side is the part as it stands, and the other sides only take pieces away from it (thick ones:
    # oak_levels._trimmed). Written as the leading side's own features, then each piece as a sketch on the plane of
    # the side that takes it away, cut as deep as the piece is.
    lead_k = next((k for k, sd in enumerate(sides) if sd.get('lead')), None)
    trims = _lead_cuts(sides, lead_k) if lead_k is not None else []
    if trims is None:
        return None, ['this kind of build is not written as features yet']
    out, left, names, frames, used = [], [], [], [], set()
    order = []                                              # the sides' letters, in the order their sizes are written
    for n in sizes:
        if re.match(r'[xyz]_(top|bottom|level)_\d+$', n) and n[0] not in order:
            order.append(n[0])
    if len(order) != len(sides):
        return None, ['this kind of build is not written as features yet']
    for k, sd in enumerate(sides):
        R = np.asarray(sd['R'], float)
        u_, _, vt_ = np.linalg.svd(R)
        R = u_ @ vt_                                         # (written with 9 decimals: square again)
        ax = order[k]
        if 'layers' in sd:                                   # a side with material in several stretches of height: bits per region
            lv = [float(z) for z in sd['levels']]
            if lv != sorted(lv):
                return None, ['this kind of build is not written as features yet']
            gk = dict(g, TOP=lv, BOTTOM=lv, REGIONS=[[0, 0] for _ in sd['layers']], CHAINS=sd['chains'], BASE=lv[0], _LAYERS=[int(v) for v in sd['layers']])
        else:
            gk = dict(g, TOP=sd['top'], BOTTOM=sd['bot'], REGIONS=sd['regions'], CHAINS=sd['chains'], BASE=min(sd['bot']))
        for drop in ('STUDS', 'BORES', 'ROOFS', 'HOLES', 'CUTS', 'EXTRA', 'SLANT_HOLES'):
            gk.pop(drop, None)
        def snap(t, R=R, k=k):                              # the other sides' levels, as positions along this side's two plan axes
            out_ = {0: [], 1: []}
            for i_, d_ in enumerate((R.T @ np.array([math.cos(t), math.sin(t), 0.0]), R.T @ np.array([-math.sin(t), math.cos(t), 0.0]))):
                for j, sj in enumerate(sides):
                    if j == k:
                        continue
                    uj, _, vj = np.linalg.svd(np.asarray(sj['R'], float))
                    sg = float(d_ @ ((uj @ vj).T @ np.array([0.0, 0.0, 1.0])))
                    if abs(sg) > 0.999999:
                        out_[i_] += [(1 if sg > 0 else -1) * float(z) for z in (sj['levels'] if 'layers' in sj else list(sj['top']) + list(sj['bot']))]
            return out_
        gk['_SNAP'] = snap
        cmds, lf = _levels(gk, [n for n in sizes if n.startswith(ax + '_')], pfx=ax + '_', plain=True)
        if cmds is None:
            return None, lf
        t = gk['_t']
        tidy = lambda v: [0.0 if abs(q) < 1e-6 else (1.0 if abs(q - 1) < 1e-6 else (-1.0 if abs(q + 1) < 1e-6 else round(float(q), 9))) for q in v]
        plane = {'origin': [round(float(q), 6) for q in R.T @ np.array([0.0, 0.0, gk['BASE']])],
                 'x_dir': tidy(R.T @ np.array([math.cos(t), math.sin(t), 0.0])), 'y_dir': tidy(R.T @ np.array([-math.sin(t), math.cos(t), 0.0]))}
        AX, body = ax.upper(), 'Side' + ax.upper()
        for c in cmds:
            p_ = c['params']
            if c['command'] == 'sketch.create':
                p_['plane'] = plane
                p_['name'] = AX + p_['name']
            elif c['command'].startswith('solid.'):
                if c['command'] != 'solid.extrude':
                    return None, ['this kind of build is not written as features yet']
                p_['name'] = AX + p_['name']
                if p_.get('operation', 'new') == 'new':
                    p_['body_name'] = body
                else:
                    p_['targets'] = [body]
        if lead_k is not None and k != lead_k:              # (a side that only trims: its pieces are written below)
            continue
        names.append(AX)
        frames.append((ax, np.array(plane['x_dir']), np.array(plane['y_dir']), R.T @ np.array([0.0, 0.0, 1.0]), float(gk['BASE'])))
        out += cmds
        left += [x for x in lf if x not in left]
    count_ = lambda n: sum(1 for c in out if c['command'] == 'solid.extrude' and c['params']['name'].startswith(n))
    names.sort(key=count_)                                  # the simplest sides meet first
    for n in names[1:]:                                     # one side at a time (several tools in one Combine are joined first)
        out.append({'command': 'solid.combine', 'params': {'target': 'Side' + names[0], 'tools': ['Side' + n], 'operation': 'intersect', 'name': f'Keep{names[0]}And{n}' if n == names[1] else 'WhatAllSidesHold'}})
    # one face, one size: a wall drawn on one side that is a level of another side stands AT that level, by name (the
    # sides each measured it, a few hundredths apart; walls a hair beside each other are also what a kernel cannot cut)
    seen_ = []
    for c in out:
        m = c['command'] == 'parameters.add' and re.match(r'([xyz])_([xy])_\d+$', c['params']['name'])
        if not m:
            continue
        ax, d_ = next((f[0], f[1] if m.group(2) == 'x' else f[2]) for f in frames if f[0] == m.group(1))
        v = float(str(c['params']['expression']).split()[0])
        best = None
        for ax2, _, _, n2, base2 in frames:
            sg = float(d_ @ n2)
            if ax2 == ax or abs(sg) < 0.999999:
                continue
            for n in sizes:
                if re.match(ax2 + r'_(top|bottom|level)_\d+$', n):
                    off = abs(v - (1 if sg > 0 else -1) * (base2 + g[n]))
                    if off <= 0.03 and (best is None or off < best[0]):
                        best = (off, n, sg > 0, base2)
        if best:
            _, n, pos, base2 = best
            used.add(n)
            c['params']['expression'] = (f'{round(base2, 6)} mm' + (f' + {n}' if g[n] != 0 else '')) if pos else (f'{round(-base2, 6)} mm' + (f' - {n}' if g[n] != 0 else ''))
            continue
        for c2 in seen_:                                     # or the same wall as one already drawn on another side
            ax2, d2, v2, n2 = c2
            sg = float(d_ @ d2)
            if ax2 != ax and abs(sg) > 0.999999 and abs(v - (1 if sg > 0 else -1) * v2) <= 0.03:
                c['params']['expression'] = n2 if sg > 0 else f'-{n2}'
                break
        else:
            seen_.append((ax, d_, v, c['params']['name']))
    have = {c['params']['name'] for c in out if c['command'] == 'parameters.add'}
    out = [{'command': 'parameters.add', 'params': {'name': n, 'expression': f'{round(float(g[n]), 3)} mm'}} for n in sizes if n in used and n not in have] + out
    order_ = lambda c: 0 if c['params']['name'] in sizes else 1                   # sizes first: the walls' places are written with them
    whole = 'Side' + names[0]
    r6 = lambda v: [round(float(q), 6) for q in v]
    for k, t_ in enumerate(trims, 1):
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(t_['o']), 'x_dir': r6(t_['x']), 'y_dir': r6(t_['y'])}, 'name': f'Cut{k}Sketch', 'offset': 0}})
        out += t_['sketch']
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.extrude', 'params': {'distance': round(float(t_['len']), 4), 'direction': 'positive', 'operation': 'cut', 'targets': [whole], 'name': f'Cut{k}'}})
    # 2.137: sloping flat faces that the whole part lies under: a sketch on the face's own plane, and what lies beyond it cut away
    for k, h in enumerate([h_ for sd in sides for h_ in sd.get('hull') or []], 1):
        n_ = np.asarray(h['n'], float)
        n_ = n_ / np.linalg.norm(n_)
        x_ = np.cross(n_, [1.0, 0.0, 0.0] if abs(n_[0]) < 0.9 else [0.0, 1.0, 0.0])
        x_ /= np.linalg.norm(x_)
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(n_ * float(h['d'])), 'x_dir': r6(x_), 'y_dir': r6(np.cross(n_, x_))}, 'name': f'Slope{k}Sketch', 'offset': 0}})
        out.append({'command': 'sketch.line', 'params': {'points': [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]], 'closed': True}})
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.extrude', 'params': {'distance': 500, 'operation': 'cut', 'targets': [whole], 'name': f'Slope{k}'}})
    for k, h in enumerate(g.get('SLANT_HOLES') or [], 1):   # holes along none of the sides: drilled last, into the whole part
        p, a = np.asarray(h['p'], float), np.asarray(h['a'], float)
        a = a / np.linalg.norm(a)
        nm = next((n for n in sizes if re.match(r'slant_hole_\d+_d$', n) and abs(g[n] / 2 - h['r']) < 1e-9), None)
        if nm and not any(c['command'] == 'parameters.add' and c['params']['name'] == nm for c in out):
            out.append({'command': 'parameters.add', 'params': {'name': nm, 'expression': f'{round(float(g[nm]), 3)} mm'}})
        if h.get('plug'):                                    # an opening drawn with corners where the scan has a round hole: closed, then drilled
            x_ = np.cross(a, [1.0, 0.0, 0.0] if abs(a[0]) < 0.9 else [0.0, 1.0, 0.0])
            x_ /= np.linalg.norm(x_)
            out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(p), 'x_dir': r6(x_), 'y_dir': r6(np.cross(a, x_))}, 'name': f'Plug{k}Sketch', 'offset': 0}})
            out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(2 * float(h['plug']), 3)}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(float(h['len']), 3), 'operation': 'join', 'targets': [whole], 'name': f'Plug{k}'}})
        e1 = 0.5 if h.get('through') else 0.0
        out.append({'command': 'solid.hole', 'params': {'position': r6(p - 0.5 * a), 'direction': r6(a), 'diameter': nm or round(2 * float(h['r']), 3), 'from_position': True,
                                                        'depth': round(float(h['len']) + 0.5 + e1, 3), 'targets': [whole], 'name': f'TiltedHole{k}'}})
    sofar = None
    for k, q in enumerate(g.get('SLOPE_CUTS') or [], 1):
        if q.get('poly'):                                    # 2.154: a nut's seat: a round hole cut to its flat walls
            y = q['poly']
            if y.get('plug'):                                # (its ends, on the flat faces of the part as this list builds it)
                try:
                    import oak_levels as L_
                    sofar = sofar or replay(sorted((c for c in out if c['command'] == 'parameters.add'), key=order_) + [c for c in out if c['command'] != 'parameters.add'])
                    y = L_.seat_ends(sofar, y)
                except Exception:
                    pass
            a3, u3 = np.array(y['a'], float), np.array(y['u'], float)
            n_ = int(y['n'])
            rc = 0.5 * float(y['af']) / math.cos(math.pi / n_)
            cs = [[round(rc * math.cos(math.pi / n_ + 2 * math.pi * i / n_), 4), round(rc * math.sin(math.pi / n_ + 2 * math.pi * i / n_), 4)] for i in range(n_)]
            pl = {'x_dir': r6(u3), 'y_dir': r6(np.cross(a3, u3))}
            out.append({'command': 'sketch.create', 'params': {'plane': dict(pl, origin=r6(y['p'])), 'name': f'NutSeat{k}Sketch', 'offset': 0}})
            out.append({'command': 'sketch.line', 'params': {'points': cs, 'closed': True}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(float(y['len']), 4), 'operation': 'cut', 'targets': [whole], 'name': f'NutSeat{k}'}})
            if y.get('plug'):                                # (the round hole drawn there reaches past the flats: the ring between them and a round is filled)
                out.append({'command': 'sketch.create', 'params': {'plane': dict(pl, origin=r6(np.array(y['p'], float) + float(y['plug'][1]) * a3)), 'name': f'NutSeat{k}WallSketch', 'offset': 0}})
                out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(2 * float(y['plug'][0]), 3)}})
                out.append({'command': 'sketch.line', 'params': {'points': cs, 'closed': True}})
                out.append({'command': 'sketch.finish', 'params': {}})
                out.append({'command': 'solid.extrude', 'params': {'distance': round(float(y['plug'][2]), 4), 'operation': 'join', 'targets': [whole], 'name': f'NutSeat{k}Wall'}})
            continue
        if q.get('seat'):                                    # 2.168: a turned seat lying in the part: its outline turned about its axis
            y = q['seat']
            out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(y['o']), 'x_dir': r6(y['a']), 'y_dir': r6(y['u'])}, 'name': f'TurnedSeat{k}Sketch', 'offset': 0}})
            pp = [[float(t), float(r)] for t, r in y['pts']]
            out.append({'command': 'sketch.line', 'params': {'points': [[pp[0][0], 0.0]] + pp + [[pp[-1][0], 0.0]], 'closed': True}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.revolve', 'params': {'axis': {'origin': r6(y['o']), 'dir': r6(y['a'])}, 'operation': 'cut', 'targets': [whole], 'name': f'TurnedSeat{k}'}})
            continue
        if q.get('dome') or q.get('foot'):                   # 2.204: a round boss whose flank is part of a ball, or with a rounded foot
            y = q.get('dome') or q['foot']
            a3 = np.array(y['a'], float)
            u3 = np.cross(a3, [1.0, 0.0, 0.0] if abs(a3[0]) < 0.9 else [0.0, 1.0, 0.0])
            for c_ in (_dome if q.get('dome') else _foot)(y, k, r6(y['c']), r6(a3), r6(u3 / np.linalg.norm(u3))):
                if c_['command'] == 'solid.revolve':
                    c_['params']['targets'] = [whole]
                out.append(c_)
            continue
        if q.get('cyl'):                                     # 2.204: a round hole that is wider at an end
            y = q['cyl']
            nm_ = {'hole': 'SmallHole', 'depth': 'HoleDepth'}.get(q.get('made'), 'WideEnd')
            if y.get('plug'):                                # (2.210: a hole drawn to another depth: closed, then drilled again)
                a3 = np.array(y['a'], float)
                u3 = np.cross(a3, [1.0, 0.0, 0.0] if abs(a3[0]) < 0.9 else [0.0, 1.0, 0.0])
                u3 /= np.linalg.norm(u3)
                out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(np.array(y['p'], float) + float(y['plug'][1]) * a3), 'x_dir': r6(u3), 'y_dir': r6(np.cross(a3, u3))}, 'name': f'{nm_}{k}FillSketch', 'offset': 0}})
                out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(2 * float(y['plug'][0]), 3)}})
                out.append({'command': 'sketch.finish', 'params': {}})
                out.append({'command': 'solid.extrude', 'params': {'distance': round(float(y['plug'][2]), 4), 'operation': 'join', 'targets': [whole], 'name': f'{nm_}{k}Fill'}})
            out.append({'command': 'solid.hole', 'params': {'position': r6(y['p']), 'direction': r6(y['a']), 'diameter': round(2 * float(y['r']), 3), 'from_position': True,
                                                            'depth': round(float(y['len']), 3), 'targets': [whole], 'name': f'{nm_}{k}'}})
            continue
        if q.get('lo') is not None:                          # 2.204: the room under a lip: a plain box
            if q.get('fillets') and 'the roundings in a room under a lip' not in left:
                left.append('the roundings in a room under a lip')
            if q.get('ends') and "the rounding of a wall's end at a gap" not in left:    # (2.211)
                left.append("the rounding of a wall's end at a gap")
            if q.get('posts') and 'the round posts in a room under a lip' not in left:   # (2.206)
                left.append('the round posts in a room under a lip')
            lo_, hi_, t_ = [float(v) for v in q['lo']], [float(v) for v in q['hi']], math.radians(float(q.get('turn') or 0.0))
            out.append({'command': 'sketch.create', 'params': {'plane': {'origin': [0.0, 0.0, lo_[2]], 'x_dir': r6([math.cos(t_), math.sin(t_), 0.0]), 'y_dir': r6([-math.sin(t_), math.cos(t_), 0.0])},
                                                               'name': f'LipRoom{k}Sketch', 'offset': 0}})
            out.append({'command': 'sketch.line', 'params': {'points': [[lo_[0], lo_[1]], [hi_[0], lo_[1]], [hi_[0], hi_[1]], [lo_[0], hi_[1]]], 'closed': True}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(hi_[2] - lo_[2], 4), 'operation': 'cut', 'targets': [whole], 'name': f'LipRoom{k}'}})
            continue
        out += _slope_cut(q['slope'], k, left, whole)
    par = sorted((c for c in out if c['command'] == 'parameters.add'), key=order_)
    return par + [c for c in out if c['command'] != 'parameters.add'], left


def _dome(y, k, c3, a3, u3):
    """2.204: a round boss cut to a ball, as two turned outlines through its axis: the ring the ball has outside the
    boss is added, what the boss has outside the ball is cut."""
    R, t0, t1 = float(y['r']), float(y['t0']), float(y['t1'])
    ra, rb, tm = math.sqrt(max(R * R - t0 * t0, 0.0)), math.sqrt(max(R * R - t1 * t1, 0.0)), 0.5 * (t0 + t1)
    r4 = lambda v: [round(float(q), 4) for q in v]
    arc = {'command': 'sketch.arc.three_point', 'params': {'start': r4([t1, rb]), 'through': r4([tm, math.sqrt(R * R - tm * tm)]), 'end': r4([t0, ra])}}
    out = []
    for nm, pts, op in ((f'BallBoss{k}Ring', [[t0, ra], [t1, ra], [t1, rb]], 'join'), (f'BallBoss{k}', [[t0, ra], [t0, rb + 0.5], [t1, rb + 0.5], [t1, rb]], 'cut')):
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': c3, 'x_dir': a3, 'y_dir': u3}, 'name': nm + 'Sketch', 'offset': 0}})
        out.append({'command': 'sketch.line', 'params': {'points': [r4(q) for q in pts]}})
        out.append(arc)
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.revolve', 'params': {'axis': {'origin': c3, 'dir': a3}, 'operation': op, 'name': nm}})
    a_, u_ = np.asarray(a3, float), np.asarray(u3, float)
    for m, hl in enumerate(y.get('holes') or [], 1):         # holes that open in the face under the rounding stay open
        nm = f'RoundFoot{k}Hole{m}'
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': [round(float(q), 6) for q in np.asarray(hl[:3], float)], 'x_dir': u3, 'y_dir': [round(float(q), 6) for q in np.cross(a_, u_)]}, 'name': nm + 'Sketch', 'offset': 0}})
        out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(2 * float(hl[3]), 4)}})
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.extrude', 'params': {'distance': round(max(R, top if ext else R) + 0.2, 4), 'operation': 'cut', 'name': nm}})
    return out


def _foot(y, k, c3, a3, u3):
    """2.204: the rounded foot of a round boss, as two turned outlines through its axis (as oak_levels.foot_cut): the
    corner between boss and face is cleared, then filled up to the rounding."""
    rb, R = float(y['rb']), float(y['r'])
    was, off, top = float(y.get('was', rb)), float(y.get('off', 0.0)), float(y.get('top', R))
    ext = abs(was - rb) + off > 0.02 and top > R + 0.05
    inner, outer = min(float(y.get('was0', was)) - off, rb) - 0.2, max(was + off, rb) + 0.05
    r4 = lambda v: [round(float(q), 4) for q in v]
    h = R * math.sqrt(0.5)
    arc = {'command': 'sketch.arc.three_point', 'params': {'start': r4([0.0, rb + R]), 'through': r4([R - h, rb + R - h]), 'end': r4([R, rb])}}
    clear = [[0.0, inner], [0.0, rb + R], [R, rb + R]] + ([[R, outer], [top, outer], [top, inner]] if ext else [[R, inner]])
    fill = [[R, rb]] + ([[top, rb], [top, inner]] if ext else [[R, inner]]) + ([[-0.2, inner], [-0.2, rb - 0.05], [0.0, rb - 0.05], [0.0, rb + R]] if y.get('holes') else [[-0.2, inner], [-0.2, rb + R], [0.0, rb + R]])
    out = []
    for nm, pts, op in ((f'RoundFoot{k}Air', clear, 'cut'), (f'RoundFoot{k}', fill, 'join')):
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': c3, 'x_dir': a3, 'y_dir': u3}, 'name': nm + 'Sketch', 'offset': 0}})
        out.append({'command': 'sketch.line', 'params': dict(points=[r4(q) for q in pts], **({'closed': True} if op == 'cut' else {}))})
        if op == 'join':
            out.append(arc)
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.revolve', 'params': {'axis': {'origin': c3, 'dir': a3}, 'operation': op, 'name': nm}})
    a_, u_ = np.asarray(a3, float), np.asarray(u3, float)
    for m, hl in enumerate(y.get('holes') or [], 1):         # holes that open in the face under the rounding stay open
        nm = f'RoundFoot{k}Hole{m}'
        out.append({'command': 'sketch.create', 'params': {'plane': {'origin': [round(float(q), 6) for q in np.asarray(hl[:3], float)], 'x_dir': u3, 'y_dir': [round(float(q), 6) for q in np.cross(a_, u_)]}, 'name': nm + 'Sketch', 'offset': 0}})
        out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(2 * float(hl[3]), 4)}})
        out.append({'command': 'sketch.finish', 'params': {}})
        out.append({'command': 'solid.extrude', 'params': {'distance': round(max(R, top if ext else R) + 0.2, 4), 'operation': 'cut', 'name': nm}})
    return out


def _levels(g, sizes, pfx='', plain=False):
    if not all(k in g for k in ('TOP', 'BOTTOM', 'REGIONS', 'CHAINS')) or any(callable(c.get('pieces')) for c in g['CHAINS']):
        return None, ['this kind of build is not written as features yet']
    left = []
    # 2.157: a sloping flat face that stands on a level (oak_levels' 'hosted' patch with a drawn outline): its outline
    # is drawn on that level and raised up to the face's plane
    hosted_ = []
    if g.get('EXTRA') and g['EXTRA'].get('hosted') and not plain and g.get('_LAYERS') is None:
        v_ = lambda o: o['v'] if isinstance(o, dict) and '__def__' in o else o
        hs_ = [dict(h, surf=v_(h['surf'])) for h in g['EXTRA']['hosted']]
        if all(isinstance(h['surf'], dict) and h['surf'].get('kind') == 'plane' and '__ref__' not in h['surf'] and h['surf'].get('side') == 'top'
               and h.get('hi') is None and h.get('cap') is None and h['loops'] and not any(isinstance(l, dict) for l in h['loops'])
               and _hosted_way(h, g['TOP'][h['lo']]) for h in hs_):
            hosted_ = hs_
        if any(_hosted_way(h, g['TOP'][h['lo']]) < 0 and g['TOP'][h['lo']] < max(g['TOP']) - 1e-6 for h in hosted_):
            hosted_ = []                                     # (a sunk one under a higher level: its cut from above would pass through that level)
        if hosted_:
            g = dict(g, EXTRA={k: v for k, v in g['EXTRA'].items() if k != 'hosted'})
    planes_ = _plane_patches(g) if g.get('EXTRA') else []
    fct = _facets(g) if g.get('EXTRA') and planes_ is None and not plain and g.get('_LAYERS') is None else None
    if fct:
        planes_ = []
    if g.get('EXTRA') and planes_ is None:
        left.append('sloping, curved and free-form faces')
    if any(k in g for k in ('HOLLOWS', 'SLANT_HOLES')):
        left.append('hollows and tilted holes')
    top, bot = [z - g['BASE'] for z in g['TOP']], [z - g['BASE'] for z in g['BOTTOM']]
    regs, chains = g['REGIONS'], g['CHAINS']
    top_, bot_, regs_ = top, bot, regs                      # (as the build has them: its leaning walls are told by these)
    # 2.212: the list is drawn on the heights' named sizes (three decimals); what the script keeps beyond them made two
    # levels of one size stand a hair apart, and the list's slab between them had no shape
    top, bot = [round(z, 3) for z in top], [round(z, 3) for z in bot]
    if fct:
        # 2.148: the regions between faces of facets stand as ONE block, drawn past every facet (whole millimetres, a
        # millimetre clear), and each facet is then cut to its plane over the ground it covers
        ft = math.ceil(fct['hi'] - g['BASE'] + 1.0) if fct['hi'] is not None else None
        fb = math.floor(fct['lo'] - g['BASE'] - 1.0) if fct['lo'] is not None else None
        top, bot = top + [ft] * (ft is not None), bot + [fb] * (fb is not None)
        for i in fct['tops']:
            top[i] = ft
        for j in fct['bots']:
            bot[j] = fb
        regs = [[len(top) - 1 if a == -1 else a, len(bot) - 1 if b == -2 else b] for a, b in fct['regs']]
    # plan turned so that the longest straight wall lies along an axis
    best = max((p for c in chains for p in c['pieces'] if p[0] == 'line'), key=lambda p: math.dist(p[1], p[2]), default=None)
    t = 0.0
    if best:
        t = math.atan2(best[2][1] - best[1][1], best[2][0] - best[1][0])
        t = t - round(t / (math.pi / 2)) * math.pi / 2
    if plain and (abs(t) < math.radians(0.3) or g.get('_SNAP')):   # a side a hair askew to the other sides: square to them
        t = 0.0                                              # (2.149: and every side of a three-sides build: its walls are the other sides' levels)
    g['_t'] = t
    par_ = 5e-3 if plain else 2e-4
    ct, st = math.cos(-t), math.sin(-t)
    W_ = lambda q: (ct * q[0] - st * q[1], st * q[0] + ct * q[1])
    # (2.148: corners of facets are written where the facets' planes cross, to ten decimals: see _crease_points)
    crease = _crease_points([c for c in fct['cuts'] if not c.get('cone')], W_, ([z for z in top if z != ft], [z for z in bot if z != fb]), g['BASE'],
                            [W_(q) for c in chains for p in c['pieces'] if p[0] != 'circle' for q in (p[1], p[-1])]) if fct else []
    def P(q):
        x, y = W_(q)
        for v, new in crease:
            if abs(v[0] - x) < 2e-4 and abs(v[1] - y) < 2e-4:
                return list(new)
        return [round(x, 4), round(y, 4)]
    tn = [f'{pfx}top_{i + 1}' for i in range(len(top))]
    if len(tn) == 1 and tn[0] not in g and 'thickness' in g and abs(float(top[0]) - float(g['thickness'])) < 1e-3:   # (add-on 1.2: a plate's one height is its "thickness" in the script)
        tn = ['thickness']
    bn = [f'{pfx}bottom_{i + 1}' for i in range(len(bot))]
    if pfx == '' and any(n not in g for n in tn + bn):       # (add-on 1.3, 1.4: levels said from the face round a pocket or a block, and a thickness)
        lv_ = [['t', i, float(top[i])] for i in range(len(tn))] + [['b', j, float(bot[j])] for j in range(len(bn))]
        nm_ = lambda q: (tn if q[0] == 't' else bn)[q[1]]
        known_ = lambda q: nm_(q) in g or nm_(q).startswith('(') or nm_(q) in ('thickness', '0')
        said_ = lambda q: '0' if abs(q[2]) < 1e-9 and q[0] == 'b' else nm_(q)
        def put_(q, ex):
            (tn if q[0] == 't' else bn)[q[1]] = ex
        dn_ = sorted(k_ for k_ in g if re.match(r'(pocket|boss)_\d+_(depth|height)$', k_))
        for _ in range(4):
            for q in lv_:
                if known_(q):
                    continue
                for o in [o for o in lv_ if o[0] == 'b' and known_(o)] + [o for o in lv_ if o[0] == 't' and known_(o)]:
                    hit = None
                    if q[0] == 't' and o[0] == 'b' and 'thickness' in g and abs(o[2] + float(g['thickness']) - q[2]) < 1e-3:
                        hit = 'thickness' if said_(o) == '0' else f'({said_(o)} + thickness)'
                    for k_ in ([] if hit else dn_):
                        if o[0] != q[0]:
                            continue
                        for sg_ in ('+', '-'):
                            if abs(o[2] + (1 if sg_ == '+' else -1) * float(g[k_]) - q[2]) < 1e-3:
                                hit = k_ if said_(o) == '0' and sg_ == '+' else f'({said_(o)} {sg_} {k_})'
                                break
                        if hit:
                            break
                    if hit:
                        put_(q, hit)
                        break
    if fct:
        gone = {tn[i] for i in fct['tops']} | {bn[j] for j in fct['bots']}
        sizes = [n for n in sizes if n not in gone]
        tn = [f'{pfx}facets_top' if ft is not None and (i in fct['tops'] or i == len(top) - 1) else n for i, n in enumerate(tn)]
        bn = [f'{pfx}facets_bottom' if fb is not None and (j in fct['bots'] or j == len(bot) - 1) else n for j, n in enumerate(bn)]
    lay = g.get('_LAYERS')
    if lay is not None:
        tn = bn = [f'{pfx}level_{i + 1}' for i in range(len(top))]
    cmds = []
    add = lambda c, **p: cmds.append({'command': c, 'params': p})
    for n in sizes:
        if g[n] != 0 and not n.endswith('_deg'):
            add('parameters.add', name=n, expression=f'{round(float(g[n]), 3)} mm')
    if fct:
        for n, v in ((f'{pfx}facets_top', ft), (f'{pfx}facets_bottom', fb)):
            if v is not None:
                add('parameters.add', name=n, expression=f'{v} mm')
    dia = {}
    for ci, c in enumerate(chains):                         # the size name of a circle, found by its value
        if c['pieces'] and c['pieces'][0][0] == 'circle':
            r = c['pieces'][0][2]
            dia[ci] = min((n for n in sizes if n.endswith('_d') and abs(g[n] / 2 - r) < 6e-4), key=lambda n: abs(g[n] / 2 - r), default=None)   # (2.212: the script's radius keeps what it had beyond its size's three decimals)

    def poly(lp):                                           # a loop as points along it
        if lp[0][0] == 'circle':
            (cx, cy), r = lp[0][1], lp[0][2]
            return [(cx + r * math.cos(u), cy + r * math.sin(u)) for u in np.linspace(0, 2 * math.pi, 24, endpoint=False)]
        return [tuple(q) for p in lp for q in p[1:-1]]

    def inside(q, pg):
        n, x, y, hit = len(pg), q[0], q[1], False
        for i in range(n):
            (x0, y0), (x1, y1) = pg[i], pg[(i + 1) % n]
            if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
                hit = not hit
        return hit
    whole = loops(chains, set(range(len(regs))))
    through = set() if plain else {lp[0][3] for lp in whole if lp[0][0] == 'circle' and any(o is not lp and inside(lp[0][1], poly(o)) for o in whole)}

    # every upright wall along an axis has ONE named position (x_1.., y_1..): outlines drawn from those names are fully
    # defined, follow a changed size, and walls that line up on several levels stay lined up
    reg = {0: [], 1: []}
    def axis_of(p):
        if p[0] != 'line':
            return None
        a_, b_ = P(p[1]), P(p[2])
        L_ = math.dist(a_, b_)
        if L_ < 1e-6:
            return None
        if abs(a_[0] - b_[0]) < max(0.002, par_ * L_):
            return 0                                         # upright in the plan: one x
        if abs(a_[1] - b_[1]) < max(0.002, par_ * L_):
            return 1
        return None
    for c in chains:
        for p in c['pieces']:
            ax = axis_of(p)
            if ax is not None:
                reg[ax].append((P(p[1])[ax] + P(p[2])[ax]) / 2)
    wall = {0: [], 1: []}                                   # [value, name]
    for ax in (0, 1):
        for v in sorted(reg[ax]):
            if wall[ax] and v - wall[ax][-1][2] < 0.02:
                wall[ax][-1][0].append(v); wall[ax][-1][2] = v
            else:
                wall[ax].append([[v], None, v])
        for i, w in enumerate(wall[ax], 1):
            w[0], w[1] = round(float(np.mean(w[0])), 4), f"{pfx}{'xy'[ax]}_{i}"
    # 2.149: a side of a three-sides build knows where the other sides' levels stand in its own plan. A corner within
    # five thousandths of one is drawn ON it, by name, also where no wall along that axis ends there (a corner a hair
    # beside another side's level gives two faces a hair apart, which no kernel cuts: the rear bed mount)
    level_at = {}
    if g.get('_SNAP'):
        for ax, vs in g['_SNAP'](t).items():
            for v in vs:
                w = min(wall[ax], key=lambda w: abs(w[0] - v), default=None)
                if w is None or abs(w[0] - v) > 0.03:
                    w = [round(float(v), 4), f"{pfx}{'xy'[ax]}_{len(wall[ax]) + 1}", v]
                    wall[ax].append(w)
                level_at.setdefault(ax, []).append((float(v), w))
    used = set()
    def named(ax, v):
        w = min(wall[ax], key=lambda w: abs(w[0] - v), default=None)
        if fct or w is None or abs(w[0] - v) > 0.03:        # (with facets every outline stays where the build has it: a facet's cut must end ON the block's walls)
            return None
        used.add(w[1])
        return w
    cens = []                                               # round things on one centre share its named position
    def C(q):
        x, y = P(q)
        for c_ in cens:
            if math.hypot(c_[0] - x, c_[1] - y) < 0.15:   # round things that near one centre are drawn on it
                return [c_[2] + '_x', c_[2] + '_y']
        cens.append([x, y, f'{pfx}c{len(cens) + 1}'])
        return [cens[-1][2] + '_x', cens[-1][2] + '_y']
    # 2.149: a corner is written the same way in every outline it is part of: on a wall's named position wherever ANY
    # border ends there along that axis (an arc drawn on two levels, once ending on the name and once on the number
    # beside it, gave two walls a hair apart that no kernel joins: the fan mount bottom)
    vax = {}
    for c in chains:
        for p in c['pieces']:
            ax = axis_of(p)
            if ax is not None:
                for q in (P(p[1]), P(p[2])):
                    vax.setdefault((round(q[0], 3), round(q[1], 3)), set()).add(ax)
    corners = []                                            # (x, y, z0, z1, r): rounded corners, built as fillets after the shapes

    def draw(sk, S, zr=None):
        n = 0
        for lp in loops(chains, S):
            if lp[0][0] == 'circle':
                ci = lp[0][3]
                if ci in through:
                    continue
                add('sketch.circle.center', center=C(lp[0][1]), diameter=dia.get(ci) or round(2 * lp[0][2], 3))
                n += 1
                continue
            its = [[p[0], axis_of(p)] + [P(q) for q in p[1:]] for p in lp]
            k = 0
            while zr is not None and k < len(its) and len(its) >= 3:   # an arc that rounds a square corner: the corner is drawn sharp
                it, pv, nx = its[k], its[k - 1], its[(k + 1) % len(its)]
                if it[0] == 'arc' and pv[0] == 'line' and nx[0] == 'line' and pv[1] is not None and nx[1] is not None and pv[1] != nx[1]:
                    cx = pv[3][0] if pv[1] == 0 else nx[2][0]
                    cy = pv[3][1] if pv[1] == 1 else nx[2][1]
                    (ctr, r_) = circle3(it[2], it[3], it[4])
                    da, db = math.dist(it[2], (cx, cy)), math.dist(it[4], (cx, cy))
                    if abs(da - r_) < 0.08 and abs(db - r_) < 0.08 and abs(math.dist(ctr, (cx, cy)) - r_ * math.sqrt(2)) < 0.12:
                        pv[3], nx[2] = [cx, cy], [cx, cy]
                        corners.append((cx, cy, zr[0], zr[1], r_))
                        its.pop(k)
                        continue
                k += 1
            def E(i, end):                                   # a vertex as expressions: named where a wall along an axis ends there
                it = its[i]
                q = it[2] if end == 0 else it[-1]
                nb = its[i - 1] if end == 0 else its[(i + 1) % len(its)]
                out = []
                for ax in (0, 1):
                    w = None
                    if any(t[0] == 'line' and t[1] == ax for t in (it, nb)) or ax in vax.get((round(q[0], 3), round(q[1], 3)), ()):
                        w = named(ax, q[ax])
                    if w is None:
                        w = next((w_ for v_, w_ in level_at.get(ax, ()) if abs(v_ - q[ax]) <= 0.005), None)
                        if w:
                            used.add(w[1])
                    out.append(w[1] if w else str(q[ax]))
                return out
            run = []
            isname = lambda t: not (t[0].isdigit() or t[0] in '-.')
            def flush():
                k = 1
                while k < len(run):                         # 2.161: a piece that named walls shrank to one point is no line
                    if run[k] == run[k - 1]:
                        run.pop(k)
                    else:
                        k += 1
                if len(run) > 3 and run[0] == run[-1]:       # a closed outline that starts in the middle of a wall
                    for ax in (0, 1):
                        if run[-2][ax] == run[0][ax] == run[1][ax] and isname(run[0][ax]):
                            run.pop(0)
                            run[-1] = run[0]
                            break
                k = 1
                while k < len(run) - 1:                     # points along one straight line: only its ends
                    if (run[k - 1][0] == run[k][0] == run[k + 1][0] and isname(run[k][0])) or (run[k - 1][1] == run[k][1] == run[k + 1][1] and isname(run[k][1])):
                        run.pop(k)
                    else:
                        k += 1
                # (2.161: nor a piece that folds back onto its start; 2.165: nor a closed outline of two corners, a
                # region that named walls shrank to a line: nested in another outline it made the sketch's face not valid)
                if len(run) > 1 and not all(q == run[0] for q in run) and not (run[0] == run[-1] and len({tuple(q) for q in run}) < 3):
                    add('sketch.line', points=list(run))
                run.clear()
            for i, it in enumerate(its):
                if it[0] == 'line':
                    if not run:
                        run.append(E(i, 0))
                    run.append(E(i, 1))
                else:
                    flush()
                    add('sketch.arc.three_point', start=E(i, 0), through=it[3], end=E(i, 1))
            flush()
            n += 1
        return n

    # a region closed in by ONE other region is a pocket or a boss of it: built on its own, after the slabs
    regs0 = [list(r) for r in regs]
    regs = [list(r) for r in regs]
    inner = []
    for r in range(len(regs)):
        nb = {q for ci, c in enumerate(chains) if r in c['pair'] and ci not in through for q in c['pair'] if q != r}
        if len(nb) == 1 and -1 not in nb and lay is None:
            n = nb.pop()
            inner.append((r, n, tuple(regs[r]), tuple(regs[n])))
    for r, n, mine, host in inner:
        regs[r] = list(host)
    drawn = {q for c in chains for q in c['pair']}       # a region with no border of its own (a stud's cells) is not drawn
    hname = {}
    for i, z in enumerate(top):
        hname.setdefault(round(z, 6), tn[i])
    for j, z in enumerate(bot):
        hname[round(z, 6)] = '0' if abs(z) < 1e-9 else bn[j]
    hs = sorted(hname)
    slabs = []
    for z0, z1 in zip(hs[:-1], hs[1:]):
        S = frozenset(r for r, (a, b) in enumerate(regs) if r in drawn and bot[b] <= z0 + 1e-9 and top[a] >= z1 - 1e-9)
        if lay is not None:
            k_ = min(range(len(top)), key=lambda i: abs(top[i] - z0))
            S = frozenset(r for r in range(len(regs)) if r in drawn and lay[r] >> k_ & 1)
        if not S:
            continue
        if slabs and slabs[-1][2] == S and abs(slabs[-1][1] - z0) < 1e-9:
            slabs[-1][1] = z1
        else:
            slabs.append([z0, z1, S])
    def dist(z0, z1):
        a_, b_ = hname[round(z0, 6)], hname[round(z1, 6)]
        if a_ == '0':
            return b_
        m_ = re.match(r'\((.+) ([-+]) (\w+)\)$', a_)        # (add-on 1.3: from a pocket's floor up to the face round it: its depth)
        if m_ and m_.group(1) == b_ and m_.group(2) == '-':
            return m_.group(3)
        m_ = re.match(r'\((.+) ([-+]) (\w+)\)$', b_)
        if m_ and m_.group(1) == a_ and m_.group(2) == '+':
            return m_.group(3)
        return f'{b_} - {a_}'
    if plain:
        # a side's body must be ONE body from its first feature on (the later ones name it as their target): the slab
        # that is one piece comes first, the biggest of those
        def pieces_(S):
            pgs = [poly(lp) for lp in loops(chains, set(S))]
            return sum(1 for i, pg in enumerate(pgs) if sum(inside(pg[0], o) for j, o in enumerate(pgs) if j != i) % 2 == 0)
        def area_(S):
            return max((abs(sum(a_[0] * b_[1] - b_[0] * a_[1] for a_, b_ in zip(pg, pg[1:] + pg[:1])) / 2) for pg in (poly(lp) for lp in loops(chains, set(S)))), default=0.0)
        one = [sl for sl in slabs if pieces_(sl[2]) == 1]
        if not one:
            return None, ['this kind of build is not written as features yet']
        first = max(one, key=lambda sl: area_(sl[2]) * (sl[1] - sl[0]))
        slabs = [first] + [sl for sl in slabs if sl is not first]
    for k, (z0, z1, S) in enumerate(slabs, 1):
        add('sketch.create', plane='XY', name=f'Level{k}Sketch', offset=hname[round(z0, 6)])
        draw(f'Level{k}Sketch', set(S), None if plain or fct else (z0, z1))
        add('sketch.finish')
        add('solid.extrude', distance=dist(z0, z1), operation='new' if k == 1 else 'join', name=f'Level{k}')
    groups = {}                                            # studs and round pockets: one sketch per size and pair of levels
    for gk, sd in enumerate(g.get('STUDS') or []):
        nm = next((n for n in sizes if n.startswith('stud_') and abs(g[n] / 2 - sd['r']) < 1e-9), None)
        groups.setdefault((nm or round(2 * sd['r'], 3), sd['side'], sd['lo'], sd['hi']), []).append(sd)
    for k, ((d, side, lo, hi), sts) in enumerate(groups.items(), 1):
        zs, ns = (bot, bn) if side else (top, tn)
        grow = (zs[hi] > zs[lo]) != bool(side)
        nm_ = lambda i: '0' if abs(zs[i]) < 1e-9 else ns[i]
        z0, z1 = (lo, hi) if zs[lo] < zs[hi] else (hi, lo)
        add('sketch.create', plane='XY', name=('Studs' if grow else 'RoundPockets') + f'{k}Sketch', offset=nm_(z0))
        for sd in sts:
            add('sketch.circle.center', center=C(sd['c']), diameter=d)
        add('sketch.finish')
        add('solid.extrude', distance=nm_(z1) if nm_(z0) == '0' else f'{nm_(z1)} - {nm_(z0)}', operation='join' if grow else 'cut', name=('Studs' if grow else 'RoundPockets') + str(k))
    for k, (r, n, (ta, ba), (tn_, bn_)) in enumerate(inner, 1):
        for side, mine, host, up in (('bottom', bot[ba], bot[bn_], 1), ('top', top[ta], top[tn_], -1)):
            if abs(mine - host) < 1e-9:
                continue
            cut = (mine - host) * up > 0                     # the region's face lies inside the host's material
            add('sketch.create', plane='XY', name=(f'Pocket{k}' if cut else f'Boss{k}') + ('' if side == 'bottom' else 'Top') + 'Sketch', offset=hname[round(host, 6)])
            lo, hi = min(mine, host), max(mine, host)
            draw('', {r}, (lo, hi))
            add('sketch.finish')
            add('solid.extrude', distance=dist(lo, hi), direction='positive' if (mine > host) else 'negative', operation='cut' if cut else 'join', name=(f'Pocket{k}' if cut else f'Boss{k}') + ('' if side == 'bottom' else 'Top'))
    # 2.155: a gap hidden from the levels' side (between two ears on one axis): the regions' outline, cut between two heights
    for k, gp in enumerate(g.get('GAPS') or [], 1):
        add('sketch.create', plane='XY', name=f'Gap{k}Sketch', offset=round(float(gp['lo']) - g['BASE'], 4))
        draw('', set(gp['regions']))
        add('sketch.finish')
        add('solid.extrude', distance=round(float(gp['hi']) - float(gp['lo']), 4), direction='positive', operation='cut', name=f'Gap{k}')
    # gently sloping faces on top of a level (a shallow roof, a ramp): a construction plane through three points of each
    # and a cut from the level's face down to it
    for k, rf in enumerate(g.get('ROOFS') or [], 1):
        zs, side = (bot, 1) if rf['side'] else (top, 0)
        if not (rf.get('convex') or len(rf['planes']) == 1):
            left.append('a sloping face in a valley')
            continue
        S, zc = set(), None
        for q in rf['pts']:
            hit = [r for r in drawn if r >= 0 and sum(inside(q, poly(lp)) for lp in loops(chains, {r})) % 2 == 1]
            if hit:
                r = max(hit, key=lambda r: -bot[regs0[r][1]] if side else top[regs0[r][0]])
                zr = zs[regs0[r][side]]
                if zc is None or abs(zr - zc) < 1e-9:
                    S.add(r); zc = zr
        if not S:
            left.append('a gently sloping face')
            continue
        S = {r for r in drawn if r >= 0 and abs(zs[regs0[r][side]] - zc) < 1e-9 and (r in S or any(r in c['pair'] and (set(c['pair']) & S) for c in chains))}
        for j, (a, b, c0) in enumerate(rf['planes'], 1):
            x0, y0 = rf['pts'][min(j - 1, len(rf['pts']) - 1)]
            pts3 = [P(q) + [round(a * q[0] + b * q[1] + c0 - g['BASE'], 4)] for q in ((x0, y0), (x0 + 20.0, y0), (x0, y0 + 20.0))]
            nm = f'Slope{k}Plane{j}' if len(rf['planes']) > 1 else f'Slope{k}Plane'
            cmds.append({'command': 'construct.plane.three_points', 'params': {'a': {'point': pts3[0]}, 'b': {'point': pts3[1]}, 'c': {'point': pts3[2]}, 'name': nm}})
            # (the sketch lies clear of the plane all over the outline: beyond the level, the plane of a ridge runs on past it)
            box = [q for r in S for lp in loops(chains, {r}) for q in poly(lp)]
            hs = [a * x + b * y + c0 - g['BASE'] - zc for x in (min(q[0] for q in box), max(q[0] for q in box)) for y in (min(q[1] for q in box), max(q[1] for q in box))]
            clear = math.ceil(max(0.0, max(-h if side else h for h in hs)) + 1.0)
            h0 = hname[round(zc, 6)]
            add('sketch.create', plane='XY', name=nm.replace('Plane', 'Sketch'), offset=(f'-{clear}' if h0 == '0' else f'{h0} - {clear}') if side else f'{h0} + {clear}')
            draw('', set(S))
            add('sketch.finish')
            add('solid.extrude', direction='positive' if side else 'negative', to={'plane': nm}, operation='cut', name=nm.replace('Plane', 'Cut'))
    for k, c in enumerate(fct['cuts'] if fct else [], 1):
        side, nm = c['side'], f'Facet{k}'
        h0 = hname[round(fb if side else ft, 6)]
        # 2.156: a face under 0.05 mm wide is no face to cut (SolidCraft's kernel refuses the cut: the Prusa Y motor holder)
        c = dict(c, faces=[f for f in c['faces'] if 2 * f.Area() >= 0.05 * sum(e.Length() for e in f.Edges())])
        if not c['faces']:
            continue
        if c.get('cone'):                                    # the block under (over) the cone, turned about its axis and cut out
            cx, cy, z0, kk, r1, _ = c['cone']
            hb = float(fb if side else ft)
            if (z0 + kk * r1 - g['BASE'] - hb) * (-1 if side else 1) > 0:   # (the cone leaves the block before its rim: as far as that)
                r1 = (hb + g['BASE'] - z0) / kk
            o3 = [round(float(v), 6) for v in (*W_((cx, cy)), 0.0)]
            add('sketch.create', plane={'origin': o3, 'x_dir': [1.0, 0.0, 0.0], 'y_dir': [0.0, 0.0, 1.0]}, name=nm.replace('Facet', 'Cone') + 'Sketch', offset=0)
            add('sketch.line', points=[[0.0, hb], [round(r1, 4), hb], [round(r1, 4), round(z0 + kk * r1 - g['BASE'], 4)], [0.0, round(z0 - g['BASE'], 4)], [0.0, hb]])
            add('sketch.finish')
            add('solid.revolve', axis={'origin': o3, 'dir': [0.0, 0.0, 1.0]}, operation='cut', name=nm.replace('Facet', 'Cone'))
            continue
        if c['plane']:
            a, b, c0 = c['plane']
            v0 = c['faces'][0].Vertices()[0]
            # (the plane exactly as the corners were worked out from it)
            pts3 = [[round(float(u_), 12) for u_ in (*W_(q), a * q[0] + b * q[1] + c0 - g['BASE'])] for q in ((v0.X, v0.Y), (v0.X + 20.0, v0.Y), (v0.X, v0.Y + 20.0))]
            cmds.append({'command': 'construct.plane.three_points', 'params': {'a': {'point': pts3[0]}, 'b': {'point': pts3[1]}, 'c': {'point': pts3[2]}, 'name': nm + 'Plane'}})
        add('sketch.create', plane='XY', name=nm + 'Sketch', offset=h0)
        for f in c['faces']:
            for e in f.Edges():
                a_, b_ = e.startPoint(), e.endPoint()
                if e.geomType() == 'LINE':
                    add('sketch.line', points=[P((a_.x, a_.y)), P((b_.x, b_.y))])
                elif (a_ - b_).Length < 1e-6:
                    add('sketch.circle.center', center=P((e.arcCenter().x, e.arcCenter().y)), diameter=round(2 * e.radius(), 4))
                else:                                        # (an arc of the build's border: by the same three points as the block has it)
                    m_ = e.positionAt(0.5)
                    m_ = next((p[2] for c_ in chains for p in c_['pieces'] if p[0] == 'arc' and
                               min(math.dist(p[1], (a_.x, a_.y)) + math.dist(p[3], (b_.x, b_.y)), math.dist(p[3], (a_.x, a_.y)) + math.dist(p[1], (b_.x, b_.y))) < 2e-4), (m_.x, m_.y))
                    add('sketch.arc.three_point', start=P((a_.x, a_.y)), through=P(m_), end=P((b_.x, b_.y)))
        add('sketch.finish')
        if c['plane']:
            add('solid.extrude', direction='positive' if side else 'negative', to={'plane': nm + 'Plane'}, operation='cut', name=nm)
        else:
            zl = hname.get(round(c['z'] - g['BASE'], 6)) or hname[min(hname, key=lambda q: abs(q - (c['z'] - g['BASE'])))]
            add('solid.extrude', distance=(f'{zl} - {h0}' if zl != '0' else f'-{h0}').replace('- -', '+ ') if side else f'{h0} - {zl}', direction='positive' if side else 'negative', operation='cut', name=nm)
    trims_ = []                                            # (written last: a wall's draft is taken from the faces as the facets leave them)
    addt = lambda c, **p: trims_.append({'command': c, 'params': p})
    zl_ = (g.get('EXTRA') or {}).get('zlim') if fct else None
    if zl_ and 'zlim' not in os.environ.get('OAK_OFF', ''):   # 2.172: what a sloping face leaves beyond the scan's own lowest and highest height
        xs_ = [P(q) for c_ in chains for p_ in c_['pieces'] if p_[0] != 'circle' for q in (p_[1], p_[-1])]
        x0_, x1_, y0_, y1_ = min(q[0] for q in xs_) - 5, max(q[0] for q in xs_) + 5, min(q[1] for q in xs_) - 5, max(q[1] for q in xs_) + 5
        for side, lim_, blk_ in ((1, zl_[0] - g['BASE'], fb), (0, zl_[1] - g['BASE'], ft)):
            if blk_ is None or abs(blk_ - lim_) < 0.02:
                continue
            past_ = []                                       # how far each sloping or round face of this side runs on past that height
            for c in fct['cuts']:
                if c['side'] != side:
                    continue
                if c.get('cone'):
                    past_.append(c['cone'][2] + c['cone'][3] * c['cone'][4] - g['BASE'] - lim_)
                elif c['plane']:
                    past_ += [c['plane'][0] * v.X + c['plane'][1] * v.Y + c['plane'][2] - g['BASE'] - lim_ for f in c['faces'] for v in f.Vertices()]
            if not past_ or (min(past_) > -0.05 if side else max(past_) < 0.05):   # (none does: no cut, and no feature that only stands in the way of later ones)
                continue
            addt('sketch.create', plane='XY', name=f"Trim{'Bottom' if side else 'Top'}Sketch", offset=round(float(lim_), 4))
            addt('sketch.line', points=[[round(x0_, 3), round(y0_, 3)], [round(x1_, 3), round(y0_, 3)], [round(x1_, 3), round(y1_, 3)], [round(x0_, 3), round(y1_, 3)], [round(x0_, 3), round(y0_, 3)]])
            addt('sketch.finish')
            addt('solid.extrude', distance=round(abs(blk_ - lim_) + 1.0, 4), direction='negative' if side else 'positive', operation='cut', name=f"Trim{'Bottom' if side else 'Top'}")
    pre0, dgroups = [], {}                                 # leaning walls: real draft features, one per angle, height and way
    span = lambda r: None if r < 0 else ((bot_[regs_[r][1]], top_[regs_[r][0]]) if fct else (bot[regs0[r][1]], top[regs0[r][0]]))
    def walls_of(c, span=span):
        sa, sb = span(c['pair'][0]), span(c['pair'][1])
        if sa is None:
            return [sb]
        cuts = sorted({sa[0], sa[1], sb[0], sb[1]})
        return [(u, v) for u, v in zip(cuts[:-1], cuts[1:]) if (sa[0] <= u and v <= sa[1]) != (sb[0] <= u and v <= sb[1])]
    def span_at(q):                                          # with facets: how high a region stands at one point of its border
        ex_ = g['EXTRA']
        def h(key, i, z):
            l = ex_.get(key) or []
            sd = l[i] if i < len(l) else None
            sd = sd['v'] if isinstance(sd, dict) and '__def__' in sd else sd
            return z if not sd else sd['a'] * q[0] + sd['b'] * q[1] + sd['c'] - g['BASE']
        return lambda r: None if r < 0 else (h('bsurf', regs_[r][1], bot_[regs_[r][1]]), h('tsurf', regs_[r][0], top_[regs_[r][0]]))
    for c in chains:
        for wi, ((z0, z1), d) in enumerate(zip(walls_of(c), c.get('draft') or [])):
            if not d:
                continue
            nm = next((n for n in sizes if n.endswith('_deg') and abs(math.tan(math.radians(g[n])) - abs(d[0])) < 1e-6), None)
            zn = round(d[1] - g['BASE'], 4)
            zp = round(min(max(zn, z0 + 0.01), z1 - 0.01), 4)
            # which way the wall leans: does the material get smaller going up?
            mat = [r for r in c['pair'] if r >= 0 and span(r)[0] <= z0 + 1e-9 and span(r)[1] >= z1 - 1e-9]
            pg = [poly(lp) for lp in loops(chains, set(mat))] if mat else []
            for p in c['pieces']:
                if p[0] == 'circle':
                    q = (p[1][0] + p[2], p[1][1])
                    nrm = (-1.0, 0.0) if c.get('ccw', True) else (1.0, 0.0)   # where a positive lean moves it
                elif p[0] == 'line':
                    q = ((p[1][0] + p[2][0]) / 2, (p[1][1] + p[2][1]) / 2)
                    L_ = math.dist(p[1], p[2])
                    if L_ < 1e-6:
                        continue
                    nrm = (-(p[2][1] - p[1][1]) / L_, (p[2][0] - p[1][0]) / L_)
                else:
                    continue                                 # (an arc's lean is left to the walls beside it)
                step = 0.05 if d[0] > 0 else -0.05           # where the wall stands a little higher up
                q2 = (q[0] + nrm[0] * step, q[1] + nrm[1] * step)
                shrinks = sum(inside(q2, g_) for g_ in pg) % 2 == 1
                if fct:                                      # (the wall is picked where it stands once the facets are cut)
                    here = walls_of(c, span_at(q))
                    if len(here) != len(walls_of(c)) or here[wi][1] - here[wi][0] < 0.05:
                        continue
                    zp = round(min(max(zn, here[wi][0] + 0.01), here[wi][1] - 0.01), 4)
                dgroups.setdefault((nm or round(math.degrees(math.atan(abs(d[0]))), 3), zn, shrinks), []).append(P(q) + [zp])
    for k, ((nm, zn, shrinks), pts) in enumerate(dgroups.items(), 1):
        add('solid.draft', faces=pts, angle=nm if isinstance(nm, str) else f'{nm} deg', neutral={'origin': [0, 0, zn], 'normal': [0, 0, 1]}, pull=[0, 0, 1 if shrinks else -1], name=f'Draft{k}')
    pre0 = [{'command': 'parameters.add', 'params': {'name': n, 'expression': f'{round(float(g[n]), 3)} deg'}} for n in sizes if n.endswith('_deg')]
    xy_ = {(round(c[0], 2), round(c[1], 2)): (c[0], c[1]) for c in corners}
    cs = {}                                                # one edge per corner: the same corner on levels that touch is one edge
    for x, y, z0, z1, r in sorted(corners, key=lambda t: (round(t[0], 2), round(t[1], 2), t[2])):
        key = (round(x, 2), round(y, 2))
        if key in cs and abs(cs[key][-1][1] - z0) < 1e-6 and abs(cs[key][-1][2] - r) < 0.06:
            cs[key][-1][1] = z1
        elif key in cs and any(z0 < q[1] - 1e-6 and z1 > q[0] + 1e-6 for q in cs[key]):
            continue                                         # a pocket's corner drawn twice
        else:
            cs.setdefault(key, []).append([z0, z1, r])
    rs = []
    for (x, y), runs in cs.items():
        for z0, z1, r in runs:
            grp = next((q for q in rs if abs(q[0] - r) < max(0.06, 0.1 * q[0])), None)
            if grp is None:
                grp = [r, []]
                rs.append(grp)
            grp[1].append([xy_[(x, y)][0], xy_[(x, y)][1], round((z0 + z1) / 2, 4)])
    pre = []
    for k, (r, picks) in enumerate(sorted(rs, key=lambda q: -len(q[1])), 1):
        r_ = round(float(np.mean([c[4] for c in corners if abs(c[4] - r) < max(0.06, 0.1 * r)])), 2)
        pre.append({'command': 'parameters.add', 'params': {'name': f'corner_{k}_r', 'expression': f'{r_} mm'}})
        add('solid.fillet', edges=picks, radius=f'corner_{k}_r', name=f'Corners{k}')
    k = 0
    for ci, c in enumerate(chains):                         # round openings through the whole part: hole features
        if ci in through:
            k += 1
            x, y = C(c['pieces'][0][1])
            rr = max(c['pair'])                              # drilled from the face it opens in
            zt = top[regs0[rr][0]]
            add('solid.hole', position=[x, y, hname[round(zt, 6)]], direction=[0, 0, -1], diameter=dia.get(ci) or round(2 * c['pieces'][0][2], 3), name=f'Hole{k}')
    nh = k
    # rounds and chamfers after the openings through the part (their mouths are edges too), before the holes from the side
    for k, rd in enumerate(g.get('ROUNDS') or [], 1):
        at = [P(q[:2]) + [round(q[2] - g['BASE'], 4)] for q in rd['at']]
        if rd.get('chamfer'):
            add('solid.chamfer', edges=at, distance=f'chamfer_{k}', name=f'Chamfer{k}')
        else:
            add('solid.fillet', edges=at, radius=f'round_{k}_r', name=f'Round{k}')
    kb = nh
    for b in g.get('BORES') or []:                          # holes with a seat: one hole feature each, its counterbore or countersink in it
        kb += 1
        n = next((n_ for n_ in sizes if re.fullmatch(r'seat_hole_\d+_d', n_) and abs(g[n_] / 2 - b['r']) < 1e-9
                  and (b['through'] or abs(g.get(f'{n_[:-2]}_depth', -1) - b['depth']) < 1e-9)   # (a blind hole of the same width has its own names)
                  and all(abs(g.get(f"{n_[:-2]}_{'counterbore' if q['kind'] == 'cb' else 'countersink'}{sfx}_d", -1) / 2 - q['r']) < 1e-9
                          for q in b['seats'] for sfx in [('_top' if q['end'] == 1 else '_under') if len(b['seats']) > 1 else ''])), None)
        if n is None:
            left.append('a hole with a seat')
            continue
        x, y = P(b['c'])
        seat = {}
        for q in b['seats']:
            nm = f"{n[:-2]}_{'counterbore' if q['kind'] == 'cb' else 'countersink'}" + (('_top' if q['end'] == 1 else '_under') if len(b['seats']) > 1 else '')
            seat[q['end']] = ({'type': 'counterbore', 'cb_diameter': f'{nm}_d', 'cb_depth': f'{nm}_depth'} if q['kind'] == 'cb' else
                              {'type': 'countersink', 'cs_diameter': f'{nm}_d', 'cs_angle': round(2 * math.degrees(math.atan((q['r'] - b['r']) / q['depth'])), 1)})
        e = b['open'] if (not b['through'] or b['open'] in seat) else next(iter(seat))   # drilled from the side its seat is on
        prm = dict(position=[x, y, hname[round(top[b['top']] if e == 1 else bot[b['bot']], 6)]], direction=[0, 0, -e], diameter=n, name=f'Hole{kb}', **seat.get(e, {}))
        if not b['through']:
            prm['depth'] = f'{n[:-2]}_depth'
        elif -e in seat:
            prm['far'] = seat[-e]
        add('solid.hole', **prm)
    for k, tn_ in enumerate(g.get('TURNS') or [], 1):        # 2.167: a turned seat lying in the part: its outline in a sketch through its axis, turned and cut
        h_, z_ = float(tn_['c'][0]), float(tn_['c'][1])
        tidy_ = lambda v: [0.0 if abs(q) < 1e-9 else round(float(q), 9) for q in v]
        if 'dir' in tn_:
            ca_, sa_ = math.cos(math.radians(float(tn_['dir']))), math.sin(math.radians(float(tn_['dir'])))
            o3, a3 = list(W_([-h_ * sa_, h_ * ca_])) + [z_ - g['BASE']], list(W_([ca_, sa_])) + [0.0]
        else:
            ax_ = int(tn_['ax'])
            o3 = list(W_([0.0, h_] if ax_ == 0 else [h_, 0.0])) + [z_ - g['BASE']]
            a3 = list(W_([1.0, 0.0] if ax_ == 0 else [0.0, 1.0])) + [0.0]
        o3 = [round(float(v), 6) for v in o3]
        pp = [[round(float(t), 4), round(float(r), 4)] for t, r in tn_['pts']]
        add('sketch.create', plane={'origin': o3, 'x_dir': tidy_(a3), 'y_dir': [0.0, 0.0, 1.0]}, name=f'TurnedSeat{k}Sketch', offset=0)
        add('sketch.line', points=[[pp[0][0], 0.0]] + pp + [[pp[-1][0], 0.0], [pp[0][0], 0.0]])
        add('sketch.finish')
        add('solid.revolve', axis={'origin': o3, 'dir': tidy_(a3)}, operation='cut', name=f'TurnedSeat{k}')
    # 2.173: faces cut through the whole part along an axis that leans a few degrees: a round one is a circle on a plane
    # square to that axis, cut along it; a flat one the wedge beyond it, drawn from the side and cut along the wall
    zb_, zt_ = min(float(v) for v in g['BOTTOM']), max(float(v) for v in g['TOP'])
    tidy_ = lambda v: [0.0 if abs(q) < 1e-9 else round(float(q), 9) for q in v]
    nr_ = nw_ = nh_ = 0
    for ln_ in g.get('LEANS') or []:
        if 'n' in ln_:
            nw_ += 1
            n3 = np.array(ln_['n'], float); d_ = float(ln_['d'])
            h_ = math.hypot(n3[0], n3[1])
            us_, ut_ = np.array([n3[0], n3[1]]) / h_, np.array([-n3[1], n3[0]]) / h_
            zb2, zt2 = zb_ - 1.0, zt_ + 1.0
            o2 = float(ln_['t'][1]) * ut_
            o3 = [round(float(v), 6) for v in list(W_(o2)) + [-g['BASE']]]
            sz = lambda z_: round((d_ - n3[2] * z_) / h_, 4)
            pts = [[sz(zb2), round(zb2, 4)], [round(float(ln_['s1']), 4), round(zb2, 4)], [round(float(ln_['s1']), 4), round(zt2, 4)], [sz(zt2), round(zt2, 4)]]
            add('sketch.create', plane={'origin': o3, 'x_dir': tidy_(list(W_(us_)) + [0.0]), 'y_dir': [0.0, 0.0, 1.0]}, name=f'LeaningWall{nw_}Sketch', offset=0)
            add('sketch.line', points=pts + [pts[0]])
            add('sketch.finish')
            add('solid.extrude', distance=round(float(ln_['t'][1]) - float(ln_['t'][0]), 4), operation='cut', name=f'LeaningWall{nw_}')
        elif 'len' in ln_:                                   # 2.193: a wall hollowed to a round along a level axis
            nh_ += 1
            o_, a_, r_ = np.array(ln_['o'], float), np.array(ln_['a'], float), float(ln_['r'])
            a3 = np.array(list(W_(a_[:2])) + [a_[2]])
            o3 = [round(float(v), 6) for v in list(W_(o_[:2])) + [o_[2] - g['BASE']]]
            x3 = np.cross([0.0, 0.0, 1.0], a3); x3 /= np.linalg.norm(x3)
            add('sketch.create', plane={'origin': o3, 'x_dir': tidy_(x3), 'y_dir': tidy_(np.cross(a3, x3))}, name=f'HollowedWall{nh_}Sketch', offset=0)
            add('sketch.circle.center', center=[0, 0], diameter=round(2 * r_, 3))
            add('sketch.finish')
            add('solid.extrude', distance=round(float(ln_['len']), 4), operation='cut', name=f'HollowedWall{nh_}')
        else:
            nr_ += 1
            o_, a_, r_ = np.array(ln_['o'], float), np.array(ln_['a'], float), float(ln_['r'])
            p0 = o_ + a_ * ((zb_ - 2.0 - 2.0 * r_ - o_[2]) / a_[2])
            len_ = (zt_ - zb_ + 4.0 + 4.0 * r_) / a_[2]
            a3 = np.array(list(W_(a_[:2])) + [a_[2]])
            u3 = np.cross(a3, [0.0, 1.0, 0.0]); u3 /= np.linalg.norm(u3)
            o3 = [round(float(v), 6) for v in list(W_(p0[:2])) + [p0[2] - g['BASE']]]
            add('sketch.create', plane={'origin': o3, 'x_dir': tidy_(u3), 'y_dir': tidy_(np.cross(a3, u3))}, name=f'LeaningRound{nr_}Sketch', offset=0)
            add('sketch.circle.center', center=[0, 0], diameter=round(2 * r_, 3))
            add('sketch.finish')
            add('solid.extrude', distance=round(float(len_), 4), operation='cut', name=f'LeaningRound{nr_}')
    for k, h in enumerate(g.get('HOLES') or [], 1):
        p, a = h['p'], h['a']
        q = P(p[:2]) + [round(p[2] - g['BASE'], 4)]
        d = P(a[:2]) + [a[2]]
        d = [0.0 if abs(v) < 0.02 else v for v in d]           # within a degree of an axis: along it
        nrm = math.sqrt(sum(v * v for v in d))
        d = [round(v / nrm, 6) for v in d]
        d = [int(v) if abs(v) in (0.0, 1.0) else v for v in d]
        for ax in (0, 1):                                    # drilled square into a named wall: the start follows that wall
            if abs(d[ax]) == 1 and wall[ax]:
                w = min(wall[ax], key=lambda w: abs(w[0] - q[ax]))
                if abs(w[0] - q[ax]) <= 1.5:
                    used.add(w[1])
                    off = round(q[ax] - w[0], 4)
                    q[ax] = w[1] if off == 0 else f"{w[1]} {'+' if off > 0 else '-'} {abs(off)}"
        prm = dict(position=q, direction=d, diameter=f'side_hole_{k}_d', name=f'SideHole{k}')
        prm['measure_from'] = 'position'
        prm['depth'] = f'side_hole_{k}_depth' if not h['through'] else round(float(h['len']), 3)   # the start lies outside the part: the depth carries it through
        add('solid.hole', **prm)
    # 2.132: what was cut in from another side than the levels' (CUTS): a box is a rectangle drawn at its lower end and
    # cut upwards through it; the round roof of a closed slot is a hole between its two end walls
    # 2.146: a region whose top or bottom is one sloping plane (the underside of a clip that rises to its edge): its
    # level is drawn past the plane, and what lies beyond the plane is cut away over the region's own length
    for k, h in enumerate(hosted_, 1):
        sd, nm = h['surf'], f'Ramp{k}'
        o_ = h['loops'][0][0][0]
        pts3 = [[round(float(u_), 10) for u_ in (*W_(q), sd['a'] * q[0] + sd['b'] * q[1] + sd['c'] - g['BASE'])] for q in ((o_[0], o_[1]), (o_[0] + 20.0, o_[1]), (o_[0], o_[1] + 20.0))]
        cmds.append({'command': 'construct.plane.three_points', 'params': {'a': {'point': pts3[0]}, 'b': {'point': pts3[1]}, 'c': {'point': pts3[2]}, 'name': nm + 'Plane'}})
        up_ = _hosted_way(h, g['TOP'][h['lo']]) > 0          # (raised from the level up to the plane, or sunk into it down to the plane)
        # (SolidCraft does not take a plane that meets the sketch's own within the outline, not even along its edge:
        # the sketch stands a millimetre clear, in the air over the part's highest level or inside the part)
        h0_ = hname[round(top_[h['lo']], 6)]
        add('sketch.create', plane='XY', name=nm + 'Sketch', offset=f'{h0_} - 1' if up_ else f'{h0_} + 1')
        for lps_ in h['loops']:
            for l_ in lps_:                                  # (only where the plane lies on that side of the level: the outline ends on the line where they meet)
                l_ = _clip_half(l_, (sd['a'], sd['b'], sd['c'] - g['TOP'][h['lo']]), up_)
                if len(l_) >= 3:
                    add('sketch.line', points=[P(q) for q in l_], closed=True)
        add('sketch.finish')
        add('solid.extrude', direction='positive' if up_ else 'negative', to={'plane': nm + 'Plane'}, operation='join' if up_ else 'cut', name=nm)
    for k, c in enumerate(planes_ or [], 1):
        # 2.157: the cut ends ON the walls it runs between, by their names (an end a hair beside a named wall left a
        # sheet without thickness in SolidCraft: the Prusa belt idler); with the plan all but unturned its sketch
        # stands square to the list's axes
        sq_ = abs(t) < 2e-3
        got_ = _slope_cut(c, 100 + k, left, None, lambda q: np.array([ct * q[0] - st * q[1], st * q[0] + ct * q[1], q[2] - g['BASE']]),
                          (lambda q: np.asarray(q, float)) if sq_ else (lambda q: np.array([ct * q[0] - st * q[1], st * q[0] + ct * q[1], q[2]])))
        for cm_ in got_ if sq_ else []:
            if cm_['command'] == 'sketch.line':
                for pt_ in cm_['params']['points']:
                    w = min(wall[c['axis']], key=lambda w: abs(w[0] - pt_[0]), default=None)
                    if w is not None and abs(w[0] - pt_[0]) <= 0.03:
                        used.add(w[1])
                        pt_[0] = w[1]
        cmds.extend(got_)
    for k, c in enumerate(g.get('CUTS') or [], 1):
        if c.get('slope'):                                   # 2.145: a sloping flat face cut to its plane
            cmds.extend(_slope_cut(c['slope'], k, left, None, lambda q: np.array([ct * q[0] - st * q[1], st * q[0] + ct * q[1], q[2] - g['BASE']]), lambda q: np.array([ct * q[0] - st * q[1], st * q[0] + ct * q[1], q[2]])))
            continue
        if c.get('dome') or c.get('foot'):                   # 2.204: a round boss whose flank is part of a ball, or with a rounded foot
            y = c.get('dome') or c['foot']
            tidy_ = lambda v: [0.0 if abs(q) < 1e-9 else round(float(q), 9) for q in v]
            c3 = [round(float(v), 6) for v in list(P(y['c'][:2])) + [float(y['c'][2]) - g['BASE']]]
            a3 = np.array(list(P(y['a'][:2])) + [float(y['a'][2])])
            u3 = np.cross(a3, [1.0, 0.0, 0.0] if abs(a3[0]) < 0.9 else [0.0, 1.0, 0.0])
            cmds.extend((_dome if c.get('dome') else _foot)(y, k, c3, tidy_(a3 / np.linalg.norm(a3)), tidy_(u3 / np.linalg.norm(u3))))
            continue
        if c.get('cyl'):
            y = c['cyl']
            d = P(y['a'][:2]) + [y['a'][2]]
            d = [0.0 if abs(v) < 0.02 else v for v in d]
            nrm = math.sqrt(sum(v * v for v in d))
            d = [round(v / nrm, 6) for v in d]
            d = [int(v) if abs(v) in (0.0, 1.0) else v for v in d]
            nm_ = {'hole': 'SmallHole', 'depth': 'HoleDepth'}.get(c.get('made'), 'SideSlotEnd')
            if y.get('plug'):                                # (2.210: a hole drawn to another depth: closed, then drilled again)
                a3 = np.array(d, float)
                u3 = np.cross(a3, [1.0, 0.0, 0.0] if abs(a3[0]) < 0.9 else [0.0, 1.0, 0.0])
                u3 /= np.linalg.norm(u3)
                o3 = np.array(P(y['p'][:2]) + [y['p'][2] - g['BASE']], float) + float(y['plug'][1]) * a3
                add('sketch.create', plane={'origin': [round(float(v), 6) for v in o3], 'x_dir': [round(float(v), 9) for v in u3], 'y_dir': [round(float(v), 9) for v in np.cross(a3, u3)]}, name=f'{nm_}{k}FillSketch', offset=0)
                add('sketch.circle.center', center=[0, 0], diameter=round(2 * float(y['plug'][0]), 3))
                add('sketch.finish')
                add('solid.extrude', distance=round(float(y['plug'][2]), 4), operation='join', name=f'{nm_}{k}Fill')
            add('solid.hole', position=P(y['p'][:2]) + [round(y['p'][2] - g['BASE'], 4)], direction=d, diameter=round(2 * float(y['r']), 3), from_position=True, depth=round(float(y['len']), 3), name=f'{nm_}{k}')
            continue
        if c.get('poly'):                                    # 2.150: an opening of equal flat walls (a nut's hexagon): its outline, cut through its length
            y = c['poly']
            V3 = lambda v: P(v[:2]) + [float(v[2])]
            p3, a3, u3 = V3(y['p']), V3(y['a']), V3(y['u'])
            p3[2] = round(p3[2] - g['BASE'], 4)
            tidy = lambda v: [0.0 if abs(q) < 1e-6 else round(float(q), 9) for q in v]
            a3, u3 = np.array(a3) / np.linalg.norm(a3), np.array(u3) / np.linalg.norm(u3)
            n_ = int(y['n'])
            rc = 0.5 * float(y['af']) / math.cos(math.pi / n_)
            cs = [[round(rc * math.cos(math.pi / n_ + 2 * math.pi * q / n_), 4), round(rc * math.sin(math.pi / n_ + 2 * math.pi * q / n_), 4)] for q in range(n_)]
            add('sketch.create', plane={'origin': p3, 'x_dir': tidy(u3), 'y_dir': tidy(np.cross(a3, u3))}, name=f'SideOpening{k}Sketch', offset=0)
            add('sketch.line', points=cs + [cs[0]])
            add('sketch.finish')
            add('solid.extrude', distance=round(float(y['len']), 4), operation='cut', name=f"{'NutSeat' if y.get('plug') else 'SideOpening'}{k}")
            if y.get('plug'):                                # (2.154: a nut's seat where a round hole was drawn: the ring between its flats and a round is filled)
                o3 = [round(float(v), 6) for v in np.array(p3, float) + float(y['plug'][1]) * a3]
                add('sketch.create', plane={'origin': o3, 'x_dir': tidy(u3), 'y_dir': tidy(np.cross(a3, u3))}, name=f'NutSeat{k}WallSketch', offset=0)
                add('sketch.circle.center', center=[0, 0], diameter=round(2 * float(y['plug'][0]), 3))
                add('sketch.line', points=cs + [cs[0]])
                add('sketch.finish')
                add('solid.extrude', distance=round(float(y['plug'][2]), 4), operation='join', name=f'NutSeat{k}Wall')
            continue
        if c.get('round'):                                   # a body rounded about an axis along another side: what lies outside the round, cut away
            y = c['round']
            V3 = lambda v: P(v[:2]) + [float(v[2])]
            p3, a3, u3 = V3(y['p']), V3(y['a']), V3(y['u'])
            p3[2] = round(p3[2] - g['BASE'], 4)
            tidy = lambda v: [0.0 if abs(q) < 1e-6 else round(float(q), 9) for q in v]
            a3, u3 = np.array(a3) / np.linalg.norm(a3), np.array(u3) / np.linalg.norm(u3)
            r_, sw_ = round(float(y['r']), 3), math.radians(float(y['sweep']))
            n_ = max(2, int(math.ceil(sw_ / math.radians(30.0))))
            ro_ = round((r_ * 1.4143 + 0.5) / math.cos(0.5 * sw_ / n_), 3)
            pt = lambda rad, t: [round(rad * math.cos(t), 4), round(rad * math.sin(t), 4)]
            add('sketch.create', plane={'origin': p3, 'x_dir': tidy(u3), 'y_dir': tidy(np.cross(a3, u3))}, name=f'SideRound{k}Sketch', offset=0)
            add('sketch.arc.three_point', start=pt(r_, 0.0), through=pt(r_, sw_ / 2), end=pt(r_, sw_))
            add('sketch.line', points=[pt(r_, sw_)] + [pt(ro_, t) for t in np.linspace(sw_, 0.0, n_ + 1)] + [pt(r_, 0.0)])
            add('sketch.finish')
            add('solid.extrude', distance=round(float(y['len']), 4), operation='cut', name=f'SideRound{k}')
            continue
        (x0, y0, z0), (x1, y1, z1) = [float(v) for v in c['lo']], [float(v) for v in c['hi']]
        tr = math.radians(float(c.get('turn') or 0.0))
        cr, sr = math.cos(tr), math.sin(tr)
        fls = c.get('fillets') or []
        if fls and len({(int(fl['j']), int(fl['q'])) for fl in fls}) == 1:
            # 2.204: roundings left standing in the cut's corners (the room under a lip: at its floor, under the lip):
            # the cut's outline seen along the wall, with those corners rounded, cut over the wall's length
            lo_, hi_ = [x0, y0, z0], [x1, y1, z1]
            jx, qx = int(fls[0]['j']), int(fls[0]['q'])
            w = 3 - jx - qx
            e = [np.array([cr, sr, 0.0]), np.array([-sr, cr, 0.0]), np.array([0.0, 0.0, 1.0])]
            even = (jx, qx, w) in ((0, 1, 2), (1, 2, 0), (2, 0, 1))
            xa, ya = (jx, qx) if even else (qx, jx)
            pt = lambda vj, vq: [round(vj if even else vq, 4), round(vq if even else vj, 4)]
            rad = {(int(fl['at']), int(fl['end'])): float(fl['r']) for fl in fls}
            V3 = lambda v: P(v[:2]) + [float(v[2])]
            td_ = lambda v: [0.0 if abs(x_) < 1e-6 else round(float(x_), 9) for x_ in v]
            o3 = V3(lo_[w] * e[w])
            o3[2] = round(o3[2] - g['BASE'], 4)
            add('sketch.create', plane={'origin': o3, 'x_dir': td_(V3(e[xa])), 'y_dir': td_(V3(e[ya]))}, name=f'SideCut{k}Sketch', offset=0)
            run = []
            for at, end in ((0, 0), (1, 0), (1, 1), (0, 1)):                 # round the outline, corner by corner
                cj_, cq_ = (lo_[jx], hi_[jx])[at], (lo_[qx], hi_[qx])[end]
                r_ = rad.get((at, end))
                if not r_:
                    run.append(pt(cj_, cq_))
                    continue
                sj, sq = (1.0, -1.0)[at], (1.0, -1.0)[end]
                a_, b_ = (cj_, cq_ + sq * r_), (cj_ + sj * r_, cq_)             # (on the wall, on the floor)
                first, last = (a_, b_) if at == end else (b_, a_)               # (the way round: wall to floor at two corners, floor to wall at the others)
                h_ = r_ * (1.0 - math.sqrt(0.5))
                run.append(pt(*first))
                run = [q_ for i_, q_ in enumerate(run) if i_ == 0 or q_ != run[i_ - 1]]     # (2.206: a rounding as wide as the box is thick leaves no line there)
                if len(run) > 1:
                    add('sketch.line', points=run)
                add('sketch.arc.three_point', start=pt(*first), through=pt(cj_ + sj * h_, cq_ + sq * h_), end=pt(*last))
                run = [pt(*last)]
            head_ = next(c_ for c_ in cmds[::-1] if c_['command'] == 'sketch.create')
            k0 = len(cmds) - 1 - cmds[::-1].index(head_)
            start_ = next((c_['params'].get('points', [c_['params'].get('start')])[0] for c_ in cmds[k0 + 1:] if c_['command'] in ('sketch.line', 'sketch.arc.three_point')), None)
            if start_ is not None and run[-1] != start_:
                run.append(start_)
            run = [q_ for i_, q_ in enumerate(run) if i_ == 0 or q_ != run[i_ - 1]]
            if len(run) > 1:
                add('sketch.line', points=run)
            add('sketch.finish')
            add('solid.extrude', distance=round(hi_[w] - lo_[w], 4), operation='cut', name=f'SideCut{k}')
            continue
        if fls and 'the roundings in a room under a lip' not in left:
            left.append('the roundings in a room under a lip')
        if c.get('ends') and "the rounding of a wall's end at a gap" not in left:    # (2.211)
            left.append("the rounding of a wall's end at a gap")
        if c.get('posts') and 'the round posts in a room under a lip' not in left:   # (2.206)
            left.append('the round posts in a room under a lip')
        add('sketch.create', plane='XY', name=f'SideCut{k}Sketch', offset=round(z0 - g['BASE'], 4))
        add('sketch.line', points=[P([cr * x - sr * y_, sr * x + cr * y_]) for x, y_ in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))], closed=True)
        add('sketch.finish')
        add('solid.extrude', distance=round(z1 - z0, 4), operation='cut', name=f'SideCut{k}')
    pre = [{'command': 'parameters.add', 'params': {'name': w[1], 'expression': f'{w[0]} mm'}} for ax in (0, 1) for w in wall[ax] if w[1] in used] + [{'command': 'parameters.add', 'params': {'name': c_[2] + ('_x', '_y')[i], 'expression': f'{c_[i]} mm'}} for c_ in cens for i in (0, 1)] + pre0 + pre
    npar = sum(1 for c in cmds if c['command'] == 'parameters.add')
    out = cmds[:npar] + pre + cmds[npar:] + trims_
    text = json.dumps([c for c in out if c['command'] != 'parameters.add'])
    words = set(re.findall(r'[A-Za-z_][A-Za-z_0-9]*', text))
    return [c for c in out if c['command'] != 'parameters.add' or c['params']['name'] in words], left   # only sizes the design uses


def _clean(body):
    """The body with faces in one surface merged. Where the kernel cannot (shallow arcs that end in a tangent: 'Courbes
    non jointives', the fan mount bottom) the body as it is. Tried on a copy: a merge that fails leaves the shape it
    worked on not valid."""
    try:
        new = body.copy().clean()
        return new if new.isValid() or not body.isValid() else body
    except Exception:
        return body


def replay(cmds):
    """The list built with CadQuery (drafts are left upright): the solid, to compare with the STEP."""
    import cadquery as cq
    par, body, sk, planes, named_ = {}, None, None, {}, {}
    def val(v):
        if isinstance(v, (int, float)):
            return float(v)
        s = re.sub(r'\s*(mm|deg)\b', '', str(v))
        return float(eval(s, {'__builtins__': {}}, dict(par, sin=math.sin, cos=math.cos)))
    V = cq.Vector
    for c in cmds:
        k, p = c['command'], c.get('params') or {}
        if k == 'parameters.add':
            par[p['name']] = val(p['expression'])
        elif k == 'construct.plane.three_points':
            a3, b3, c3 = (V(*p[q]['point']) for q in 'abc')
            planes[p['name']] = (a3, (b3 - a3).cross(c3 - a3).normalized())
        elif k == 'sketch.create':
            sk = {'z': val(p.get('offset', 0)), 'edges': [], 'name': p.get('name')}
            if isinstance(p['plane'], dict):                 # an explicit plane: drawn flat here, the solid is moved onto it
                x_, y_ = V(*p['plane']['x_dir']), V(*p['plane']['y_dir'])
                sk['M'] = cq.Plane(V(*p['plane'].get('origin', [0, 0, 0])), x_, x_.cross(y_)).rG
                sk['O'] = V(*p['plane'].get('origin', [0, 0, 0]))
            else:
                assert p['plane'] == 'XY'
        elif k == 'sketch.line':
            pts = [V(val(a), val(b), sk['z']) for a, b in p['points']]
            if p.get('closed'):
                pts.append(pts[0])
            sk['edges'] += [cq.Edge.makeLine(a, b) for a, b in zip(pts[:-1], pts[1:])]
        elif k == 'sketch.arc.three_point':
            q = lambda n: V(val(p[n][0]), val(p[n][1]), sk['z'])
            sk['edges'].append(cq.Edge.makeThreePointArc(q('start'), q('through'), q('end')))
        elif k == 'sketch.circle.center':
            r = val(p['diameter']) / 2 if 'diameter' in p else val(p['radius'])
            sk['edges'].append(cq.Edge.makeCircle(r, V(val(p['center'][0]), val(p['center'][1]), sk['z'])))
        elif k == 'sketch.finish':
            pass
        elif k == 'solid.extrude':
            ws = [w for w in cq.Wire.combine(sk['edges'], tol=1e-3)]
            assert all(w.IsClosed() for w in ws), f"{sk['name']}: open outline"
            fs = sorted(((abs(cq.Face.makeFromWires(w).Area()), w) for w in ws), key=lambda t: -t[0])
            prisms = [cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), V(0, 0, 1)) for _, w in fs]
            pt = lambda w: (lambda e: e.positionAt(0.5))(w.Edges()[0])
            depth, parent = [], []
            for i, (a_, w) in enumerate(fs):                 # nesting: loops at even depth are outlines, the next ones in are holes
                q = pt(w)
                ins = [j for j in range(i) if prisms[j].isInside(V(q.x, q.y, q.z + 0.5), 1e-6)]
                depth.append(len(ins))
                parent.append(max(ins, key=lambda j: depth[j]) if ins else None)
            outer = [(w, [fs[j][1] for j in range(len(fs)) if parent[j] == i]) for i, (a_, w) in enumerate(fs) if depth[i] % 2 == 0]
            sgn = -1 if p.get('direction') == 'negative' else 1
            d = sgn * (1e3 if p.get('to') else val(p['distance']))
            tool = None
            assert outer, f"{sk['name']}: nothing drawn"
            for w, inn in outer:
                s = cq.Solid.extrudeLinear(cq.Face.makeFromWires(w, inn), V(0, 0, d))
                tool = s if tool is None else tool.fuse(s)
            def to_plane(tool, back=None):                   # up to a sloping plane: what lies on the sketch's side of it
                o, n = planes[p['to']['plane']]
                if back is None:
                    n = n * (-sgn if n.z > 0 else sgn)       # pointing back to the sketch
                else:
                    n = n * (1 if (back - o).dot(n) > 0 else -1)
                u = (V(1, 0, 0) if abs(n.x) < 0.9 else V(0, 1, 0)).cross(n).normalized()
                w = cq.Wire.makePolygon([o + (u * a_ + n.cross(u) * b_) * 2e3 for a_, b_ in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))])
                return tool.intersect(cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), n * 2e3))
            if p.get('to') and sk.get('M') is None:
                tool = to_plane(tool)
            op = p.get('operation', 'new')
            if sk.get('M') is not None:
                tool = tool.transformShape(sk['M'])
                if p.get('to'):                              # (2.145: a sketch on a plane of its own, here clear of the part on its side of the plane)
                    tool = to_plane(tool, sk['O'])
            if p.get('targets'):
                body = named_[p['targets'][0]]
            was_ = body
            body = tool if op == 'new' or body is None else (body.cut(tool) if op == 'cut' else body.fuse(tool))
            if op == 'join' and was_ is not None and body.Solids() and was_.isValid() and not body.isValid():
                # 2.204: a plug joined into a hole left the body not valid, and the next cut in it turned it inside out
                for try_ in (lambda: body.copy().clean(), lambda: was_.fuse(tool).clean(), lambda: was_.fuse(tool, tol=1e-4), lambda: was_.copy().fuse(tool.fix(), tol=1e-5).clean()):
                    try:
                        b2_ = try_()
                    except Exception:
                        continue
                    if b2_.Solids() and b2_.isValid() and abs(b2_.Volume() - body.Volume()) < 0.01 * abs(body.Volume()):
                        body = b2_
                        break
            gone_ = op == 'cut' and was_ is not None and str(p.get('name', '')).startswith('Added') and (
                not body.isValid() or was_.Volume() - body.Volume() > tool.Volume() + 1e-3 * was_.Volume())
            # (2.205: or a cut added afterwards that took far more than itself, or left the body not valid)
            if op in ('cut', 'join') and was_ is not None and (not body.Solids() or gone_) and (op == 'join' or tool.Volume() < 0.999 * was_.Volume()):
                # 2.159: this kernel's cut or join can come back empty on a body that an intersection of sides left
                # (the Prusa belt holder's nut seat: the whole part gone, the list thrown away); on a copy or with a hair of tolerance it works
                for try_ in (lambda f: f(was_.copy(), tool), lambda f: f(was_, tool, tol=1e-6), lambda f: f(was_, tool.fix())):
                    try:
                        body = try_((lambda b_, t_, **k_: b_.cut(t_, **k_)) if op == 'cut' else (lambda b_, t_, **k_: b_.fuse(t_, **k_)))
                    except Exception:
                        continue
                    if body.Solids() and not (gone_ and (not body.isValid() or was_.Volume() - body.Volume() > tool.Volume() + 1e-3 * was_.Volume())):
                        break
            sol_ = body.Solids()
            if len(sol_) > 1 and any(q.Volume() < 1e-6 for q in sol_) and any(q.Volume() >= 1e-6 for q in sol_):
                # 2.160: a join can leave a second "solid" of two faces and no volume beside the body, and every
                # join after it then comes back empty (the Prusa X end idler: its list replayed to a crumb)
                sol_ = [q for q in sol_ if q.Volume() >= 1e-6]
                body = sol_[0] if len(sol_) == 1 else cq.Compound.makeCompound(sol_)
            body = _clean(body)
            if not body.isValid():                           # (a join this kernel leaves untidy: mended, or the next cut does nothing; 2.156: any join)
                try:
                    f_ = body.fix()
                    body = f_ if f_.isValid() and abs(f_.Volume() - body.Volume()) < 1e-3 * abs(body.Volume()) else body
                except Exception:
                    pass
            if op == 'new' and p.get('body_name'):
                named_[p['body_name']] = body
            elif p.get('targets'):
                named_[p['targets'][0]] = body
        elif k == 'solid.revolve':                           # (a full turn of one closed outline about an axis in its plane, cut out)
            assert p.get('operation') in ('cut', 'join') and sk.get('M') is not None and isinstance(p['axis'], dict)
            ws = [w for w in cq.Wire.combine(sk['edges'], tol=1e-3)]
            assert len(ws) == 1 and ws[0].IsClosed(), f"{sk['name']}: not one closed outline"
            o_, d_ = V(*p['axis']['origin']), V(*p['axis']['dir'])
            tool = cq.Solid.revolve(ws[0].transformShape(sk['M']), [], 360.0, o_, o_ + d_)
            if p.get('operation') == 'join':                 # (2.204: a ring turned onto the part)
                body = _clean(body.fuse(tool))
                continue
            nb = body.cut(tool)
            body = _clean(nb) if nb.Solids() else body.copy().cut(tool)
        elif k == 'solid.combine':
            assert p.get('operation') == 'intersect'
            body = named_[p['target']]
            import oak_levels                               # (its careful common volume: sides' faces all but coincide)
            for t_ in p['tools']:
                got = oak_levels._common(body, named_[t_]) or oak_levels._common(named_[t_], body)
                assert got is not None, 'the sides do not meet in one solid'
                body = got
            try:
                body = _clean(body)
            except Exception:
                pass
            named_[p['target']] = body
        elif k == 'solid.hole':
            pos = V(*[val(v) for v in p['position']])
            if p.get('depth') is None:
                pos = V(pos.x, pos.y, pos.z) + V(*p.get('direction', [0, 0, -1])).normalized() * -50
            dr = V(*p.get('direction', [0, 0, -1])).normalized()
            L = val(p['depth']) if p.get('depth') is not None else 1e4
            face = V(*[val(v) for v in p['position']])
            back = 0.0 if p.get('from_position') else 1.0    # (a slot's round roof starts at its end wall, inside the part)
            if p.get('targets'):
                body = named_[p['targets'][0]]
            tool = cq.Solid.makeCylinder(val(p['diameter']) / 2, L + back, pos - dr * back, dr)
            seats = [(p, face, dr)] if p.get('type') in ('counterbore', 'countersink') else []
            if p.get('far'):                                 # the seat where the hole comes out: found along the axis
                far = max((v for v in body.Vertices()), key=lambda v: (V(*v.toTuple()) - face).dot(dr))
                seats.append((p['far'], face + dr * (V(*far.toTuple()) - face).dot(dr), dr * -1))
            for q, at, d_ in seats:
                if q['type'] == 'counterbore':
                    tool = tool.fuse(cq.Solid.makeCylinder(val(q['cb_diameter']) / 2, val(q['cb_depth']) + 1.0, at - d_ * 1.0, d_))
                else:
                    R, r_ = val(q['cs_diameter']) / 2, val(p['diameter']) / 2
                    dp = (R - r_) / math.tan(math.radians(val(q.get('cs_angle', 90))) / 2)
                    tool = tool.fuse(cq.Solid.makeCone(R, r_, dp, at, d_)).fuse(cq.Solid.makeCylinder(R, 1.0, at - d_ * 1.0, d_))
            cut_ = _clean(body.cut(tool))
            most_ = math.pi * (val(p['diameter']) / 2 + 0.02) ** 2 * (L + 0.2) + 1e-3
            good_ = lambda c_: body.Volume() - most_ < c_.Volume() < body.Volume() - 1e-6
            if not seats and p.get('from_position') and not good_(cut_):
                # (this kernel now and then returns the body uncut where a cylinder's seam lies in a wall: a hair wider.
                # 2.204: or a body turned inside out, with far more gone than the hole holds)
                for dr_, sh_, dl_ in ((0.02, 0.0, 0.0), (0.0, 0.4, -0.3), (0.0, 0.17, 0.11)):
                    cut_ = _clean(body.cut(cq.Solid.makeCylinder(val(p['diameter']) / 2 + dr_, L + dl_, pos - dr * sh_, dr)))
                    if good_(cut_):
                        break
            body = cut_
            if p.get('targets'):
                named_[p['targets'][0]] = body
        elif k in ('solid.fillet', 'solid.chamfer'):
            r = val(p['radius'] if k == 'solid.fillet' else p['distance'])
            es = []
            for q in p['edges']:
                es.append(min(body.Edges(), key=lambda e: (e.positionAt(0.5) - V(*q)).Length))
            body = body.fillet(r, es) if k == 'solid.fillet' else body.chamfer(r, None, es)
        elif k == 'solid.draft':
            pass
        else:
            raise ValueError('unknown command ' + k)
    return body


def check(cmds, step):
    """How the replayed list compares with the build's STEP: {'faces', 'step_faces', 'volume', 'step_volume', 'same'}."""
    import cadquery as cq
    b = replay(cmds)
    ref = cq.importers.importStep(step).val()
    out = {'valid': bool(b.isValid()) and len(b.Solids()) == 1, 'faces': len(b.Faces()), 'step_faces': len(ref.Faces()),
           'volume': round(b.Volume(), 1), 'step_volume': round(ref.Volume(), 1)}
    # (CadQuery's kernel can call its own chamfered body not valid where the program the list is for builds it soundly:
    # one solid with the STEP's volume to a five hundredth is the same part)
    close = abs(out['volume'] - out['step_volume']) / max(1e-9, out['step_volume'])
    out['same'] = bool(len(b.Solids()) == 1 and (close <= 0.015 if out['valid'] else close <= 0.002))
    return out


def _orders(cmds):
    """A sides list with its bodies met in other orders: the sides with the fewest features first (the kernel's answer
    for two bodies whose faces all but coincide depends on which two meet first)."""
    import itertools
    ic = [i for i, c in enumerate(cmds) if c['command'] == 'solid.combine']
    bodies = [cmds[ic[0]]['params']['target']] + [c['params']['tools'][0] for c in (cmds[i] for i in ic)]
    if len(bodies) != len(ic) + 1:
        return
    count = {b: sum(1 for c in cmds if c['command'] == 'solid.extrude' and (c['params'].get('body_name') == b or c['params'].get('targets') == [b])) for b in bodies}
    for o in sorted(itertools.permutations(bodies), key=lambda o: [count[b] for b in o]):
        if list(o) == bodies:
            continue
        d = json.loads(json.dumps(cmds))
        for j, i in enumerate(ic):
            d[i]['params'].update(target=o[0], tools=[o[j + 1]])
        for c in d[ic[-1] + 1:]:
            if c['params'].get('targets'):
                c['params']['targets'] = [o[0]]
        yield d


def _as_cuts(cmds, base=None, log=lambda s: None):
    """2.165: a three-sides list without bodies cut against each other (SolidCraft's kernel refuses that for some
    parts: 'the intersection loop is left open'): one side stays as written and is the body; of each other side, what
    lies outside it is cut away slab by slab along its own direction (a rectangle around the part with the side's
    outline at that height as its hole, cut over the slab). The other sides' sizes are plain numbers then. None when a
    side is not straight up within a slab (a slope, a round), or the list has no sides."""
    import cadquery as cq
    V = cq.Vector
    ic = [i for i, c in enumerate(cmds) if c['command'] == 'solid.combine']
    if not ic: return None
    news = [i for i, c in enumerate(cmds) if c['command'] == 'solid.extrude' and c['params'].get('operation') == 'new']
    starts = []
    for i in news:                                  # the sketch.create before each 'new' extrude
        j = i
        while cmds[j]['command'] != 'sketch.create': j -= 1
        starts.append(j)
    head = cmds[:starts[0]]
    segs = {}
    for a, b, i in zip(starts, starts[1:] + [ic[0]], news):
        segs[cmds[i]['params']['body_name']] = cmds[a:b]
    tail = cmds[ic[-1] + 1:]
    names = list(segs)
    base = base or names[0]
    bodies = {n: replay(head + segs[n]) for n in names}
    out = head + json.loads(json.dumps(segs[base]))
    B = bodies[base]
    bv = np.array([v.toTuple() for v in B.Vertices()])
    for n in names:
        if n == base: continue
        pl = next(c for c in segs[n] if c['command'] == 'sketch.create')['params']['plane']
        O, x, y = np.array(pl.get('origin', [0, 0, 0]), float), np.array(pl['x_dir'], float), np.array(pl['y_dir'], float)
        x /= np.linalg.norm(x); y -= (y @ x) * x; y /= np.linalg.norm(y); nrm = np.cross(x, y)
        K = bodies[n]
        kv = np.array([v.toTuple() for v in K.Vertices()])
        ts = np.unique(np.round((kv - O) @ nrm, 5))
        hs = [ts[0]] + [t for a, t in zip(ts, ts[1:]) if t - a > 1e-3]
        uv = np.c_[(bv - O) @ x, (bv - O) @ y]
        lo, hi = uv.min(0) - 5.0, uv.max(0) + 5.0
        bt = (bv - O) @ nrm
        rect = {'command': 'sketch.line', 'params': {'points': [[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]], [lo[0], lo[1]]]}}
        P2 = lambda q: [round(float((np.array(q.toTuple()) - O) @ x), 10), round(float((np.array(q.toTuple()) - O) @ y), 10)]
        slabs = [(bt.min() - 1.0, hs[0], None)] if bt.min() < hs[0] - 1e-4 else []
        slabs += [(a, b, 1) for a, b in zip(hs, hs[1:])]
        if bt.max() > hs[-1] + 1e-4: slabs.append((hs[-1], bt.max() + 1.0, None))
        k = 0
        for h0, h1, real in slabs:
            sk = [rect]
            if real:
                def cut_at(t):                               # the side's outline at this height: edges and enclosed area
                    from OCP.BRepAlgoAPI import BRepAlgoAPI_Section
                    from OCP.gp import gp_Pln, gp_Pnt, gp_Dir
                    sec = BRepAlgoAPI_Section(K.wrapped, gp_Pln(gp_Pnt(*(O + t * nrm)), gp_Dir(*nrm)))
                    sec.Build()
                    es = [e for e in cq.Shape.cast(sec.Shape()).Edges() if e.Length() > 1e-6]
                    ws = [w for w in cq.Wire.combine(es, tol=1e-4)] if es else []
                    if not all(w.IsClosed() for w in ws):
                        return None, None
                    ar = sorted((abs(cq.Face.makeFromWires(w).Area()), w) for w in ws)[::-1]
                    ws = [w for a, w in ar if a >= 0.01 * sum(e.Length() for e in w.Edges())]    # (under about 0.02 mm wide: a slit, not a region)
                    return [e for w in ws for e in w.Edges()], [round(a, 3) for a, w in ar if a >= 0.01 * sum(e.Length() for e in w.Edges())]
                e_m, a_m = cut_at(0.5 * (h0 + h1))
                e_0, a_0 = cut_at(h0 + min(0.02, 0.2 * (h1 - h0)))
                e_1, a_1 = cut_at(h1 - min(0.02, 0.2 * (h1 - h0)))
                if e_m is None or a_0 is None or a_1 is None or len(a_0) != len(a_m) or len(a_1) != len(a_m) or any(abs(p - q) > 0.01 + 0.002 * q for A_ in (a_0, a_1) for p, q in zip(A_, a_m)):
                    log(f'{n}: slab {h0:.3f}..{h1:.3f} is not one outline straight up ({a_0} {a_m} {a_1})'); return None
                for e in e_m:
                    kind, a_, b_ = e.geomType(), e.startPoint(), e.endPoint()
                    if kind == 'LINE':
                        if P2(a_) == P2(b_):                 # (2.206: an edge of a hair's length: no line)
                            continue
                        sk.append({'command': 'sketch.line', 'params': {'points': [P2(a_), P2(b_)]}})
                    elif kind == 'CIRCLE' and (a_ - b_).Length < 1e-7:
                        sk.append({'command': 'sketch.circle.center', 'params': {'center': P2(e.arcCenter()), 'diameter': round(2 * e.radius(), 10)}})
                    elif kind == 'CIRCLE':
                        sk.append({'command': 'sketch.arc.three_point', 'params': {'start': P2(a_), 'through': P2(e.positionAt(0.5)), 'end': P2(b_)}})
                    else:
                        log(f'{n}: an outline piece of kind {kind}'); return None
            k += 1
            nm = f"{n.replace('Side', 'Keep')}Slab{k}"
            out.append({'command': 'sketch.create', 'params': {'plane': pl, 'name': nm + 'Sketch', 'offset': round(float(h0), 10)}})
            out += sk + [{'command': 'sketch.finish', 'params': {}}]
            out.append({'command': 'solid.extrude', 'params': {'distance': round(float(h1 - h0), 10), 'operation': 'cut', 'name': nm, 'targets': [base]}})
    t2 = json.loads(json.dumps(tail))
    for c in t2:
        if c['params'].get('targets'):
            c['params']['targets'] = [base]
    out += t2
    text = json.dumps([c for c in out if c['command'] != 'parameters.add'])
    used = lambda nm: re.search(r'(?<![A-Za-z0-9_])' + re.escape(nm) + r'(?![A-Za-z0-9_])', text) is not None
    names_ = [c['params']['name'] for c in out if c['command'] == 'parameters.add']
    keep = {nm for nm in names_ if used(nm)}
    grew = True
    while grew:                                              # (a size another kept size is written with stays too)
        grew = False
        for c in out:
            if c['command'] == 'parameters.add' and c['params']['name'] in keep:
                for nm in names_:
                    if nm not in keep and re.search(r'(?<![A-Za-z0-9_])' + re.escape(nm) + r'(?![A-Za-z0-9_])', str(c['params']['expression'])):
                        keep.add(nm); grew = True
    return [c for c in out if c['command'] != 'parameters.add' or c['params']['name'] in keep]


def _first_meet(cmds):
    """How many faces of the body that the first two sides make have two of their edge loops meeting in one point (or two
    corners of one loop in one place): such a body is valid here, but a stricter kernel refuses it. None when it fails."""
    ic = [i for i, c in enumerate(cmds) if c['command'] == 'solid.combine']
    try:
        body = replay(cmds[:ic[0] + 1])
        bad = 0
        for f in body.Faces():
            seen, hit = {}, False
            for wi, w in enumerate([f.outerWire()] + list(f.innerWires())):
                pts = [tuple(round(float(q), 4) for q in v.toTuple()) for v in w.Vertices()]
                hit = hit or len(set(pts)) < len(pts) or any(seen.get(q, wi) != wi for q in pts)
                for q in pts:
                    seen.setdefault(q, wi)
            bad += hit
        return bad
    except Exception:
        return None


def _solidcraft(cmds, step_volume, exe, timeout=180):
    """The list run by SolidCraft's own command-line program: {'builds', 'volume' | 'error'}. None when the program
    could not be run at all (then nothing is known, and nothing changes)."""
    import os
    import shutil
    import subprocess
    import tempfile
    tmp = tempfile.mkdtemp(prefix='oak-sc-')
    try:
        src, out = os.path.join(tmp, 'list.json'), os.path.join(tmp, 'part.step')
        with open(src, 'w', encoding='utf-8') as f:
            json.dump(cmds, f)
        try:
            r = subprocess.run([exe, 'run', src, '--out', out, '--quiet'], capture_output=True, text=True, timeout=timeout,
                               stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        except subprocess.TimeoutExpired:
            return {'builds': False, 'error': 'no answer in time'}
        except Exception:
            return None
        if r.returncode != 0 or not os.path.isfile(out):
            return {'builds': False, 'error': ' '.join(((r.stderr or '') + (r.stdout or '')).split())[:160]}
        import cadquery as cq
        b = cq.importers.importStep(out).val()
        v = float(b.Volume())
        if len(b.Solids()) != 1 or abs(v - step_volume) > 0.015 * max(1e-9, step_volume):
            return {'builds': False, 'error': f'another part ({len(b.Solids())} solids, volume {round(v, 1)})'}
        return {'builds': True, 'volume': round(v, 1), 'faces': len(b.Faces())}
    except Exception as e:
        return {'builds': False, 'error': str(e)[:120]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


_SC_WORKS = {}


def _solidcraft_works(exe):
    """Whether this program runs a list at all (a plain block), asked once: a program that cannot do that says
    nothing about a part's list."""
    if exe not in _SC_WORKS:
        block = [{'command': 'sketch.create', 'params': {'plane': 'XY'}},
                 {'command': 'sketch.line', 'params': {'points': [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]}},
                 {'command': 'sketch.finish', 'params': {}},
                 {'command': 'solid.extrude', 'params': {'distance': 5, 'operation': 'new'}}]
        r = _solidcraft(block, 500.0, exe, 60)
        _SC_WORKS[exe] = bool(r and r.get('builds'))
    return _SC_WORKS[exe]


def by_solidcraft(cmds, info, step, exe, log, limit=300):
    """2.140: where SolidCraft is installed, the list is built by SolidCraft itself before it is handed out. A sides list
    it refuses is tried with its sides met in the other orders, a list with rounded and chamfered edges without them;
    one it builds in no way is not kept (info['check']['same'] False). Returns the list that stays."""
    import time
    t0, vol = time.time(), float(info['check'].get('step_volume') or 0)
    if vol <= 0 or not _solidcraft_works(exe):
        return cmds
    r = _solidcraft(cmds, vol, exe)
    if r is None:
        return cmds
    if r['builds']:
        info['solidcraft'] = 'builds'
        return cmds
    first = r.get('error')
    # 2.146: the one rounded or chamfered edge that SolidCraft names as not fitting is left out, and the rest stay (it
    # says which step failed; without this every edge went, and with them a list whose big chamfer is part of the shape)
    # 2.148: the same for a leaning wall (a draft feature) that it refuses: the wall stays upright
    some, gone, lean = list(cmds), 0, 0
    while gone < 6 and time.time() - t0 < limit / 2:
        m = re.search(r'step (\d+) \(solid\.(?:fillet|chamfer|draft)\)', str(r.get('error') or ''))
        i = int(m.group(1)) - 1 if m else -1
        if not (0 <= i < len(some)) or some[i]['command'] not in ('solid.fillet', 'solid.chamfer', 'solid.draft') or not re.match(r'(Round|Chamfer|Draft)\d', some[i]['params'].get('name', '')):
            break
        lean += some[i]['command'] == 'solid.draft'
        some, gone = some[:i] + some[i + 1:], gone + 1
        r = _solidcraft(some, vol, exe)
        if r is None:
            break
        if r['builds']:
            try:
                again = check(some, step)
            except Exception:
                break
            if again.get('same'):
                what = [f"{n_} {w_}{'s' if n_ > 1 else ''} that SolidCraft does not build" for n_, w_ in ((gone - lean, 'rounded or chamfered edge feature'), (lean, 'leaning wall feature')) if n_]
                log(f"feature list: SolidCraft builds it without {' and '.join(w_.split(' that ')[0] for w_ in what)} (as written: {first})")
                info['left_out'] = info['left_out'] + what
                info['features'] = sum(1 for c in some if c['command'].startswith('solid.'))
                info['check'], info['solidcraft'] = again, 'builds'
                return some
            break
    alts = list(_orders(cmds)) if any(c['command'] == 'solid.combine' for c in cmds) else []
    edge = [c for c in cmds if c['command'] in ('solid.fillet', 'solid.chamfer') and re.match(r'(Round|Chamfer)\d', c['params'].get('name', ''))]
    if edge:
        alts.append([c for c in cmds if c not in edge])
    def no_feet(c_):                                         # (2.145: without the plain cut beyond the foot of a sloping face)
        drop = {i + d for i, c in enumerate(c_) if c['command'] == 'sketch.create' and str(c['params'].get('name', '')).endswith('FootSketch') for d in range(4)}
        return [c for i, c in enumerate(c_) if i not in drop]
    if any(c['command'] == 'solid.extrude' and re.match(r'SlopeCut\d+Foot$', c['params'].get('name', '')) for c in cmds):
        alts += [no_feet(a_) for a_ in [cmds] + alts]
    for alt in alts:
        if time.time() - t0 > limit:
            break
        r = _solidcraft(alt, vol, exe)
        if not (r and r['builds']):
            continue
        try:
            again = check(alt, step)
        except Exception:
            continue
        if again.get('same'):
            plain = len(alt) < len(cmds)
            feet = plain and not any(str(c['params'].get('name', '')).endswith('Foot') for c in alt if c['command'] == 'solid.extrude') and any(c in alt for c in edge) == bool(edge)
            log('feature list: SolidCraft builds it ' + ('without the cut beyond the foot of a sloping face' if feet else 'without the rounded and chamfered edges' if plain else 'with the sides met in another order') + f' (as written: {first})')
            if plain:
                info['left_out'] = info['left_out'] + ['the small cut beyond the foot of a sloping face' if feet else 'the rounded and chamfered edges']
                info['features'] = sum(1 for c in alt if c['command'].startswith('solid.'))
            info['check'], info['solidcraft'] = again, 'builds'
            return alt
    import os
    if any(c['command'] == 'solid.combine' for c in cmds) and 'sidecuts' not in os.environ.get('OAK_OFF', ''):
        for b_ in [c['params']['body_name'] for c in cmds if c['command'] == 'solid.extrude' and c['params'].get('operation') == 'new']:
            if time.time() - t0 > limit:
                break
            try:
                alt = _as_cuts(cmds, b_)
                again = check(alt, step) if alt else None
            except Exception:
                continue
            if not (again and again.get('same')):
                continue
            r = _solidcraft(alt, vol, exe)
            if r and r['builds']:
                log(f'feature list: SolidCraft builds it with {b_} as the body and the other sides as cuts (as written: {first})')
                info['features'] = sum(1 for c in alt if c['command'].startswith('solid.'))
                if 'sizes' in info:
                    info['sizes'] = sum(1 for c in alt if c['command'] == 'parameters.add')
                info['left_out'] = info['left_out'] + ['named sizes for the other sides (they are written as cuts with plain numbers)']
                info['check'], info['solidcraft'] = again, 'builds'
                return alt
    info['check'] = dict(info['check'], same=False, error=f'SolidCraft does not build this list ({first})')
    info['solidcraft'] = 'refused'
    return cmds


THROUGH = 2000.0   # a cut right through, in a list (write() sets it to the part's own size)


def added(path):
    """2.205: the steps added to a part from a scan (ADDED at the end of its design script), as this list's commands:
    each cut or join with its own sketch. None when one of them cannot be written so (a curve, a rounded edge)."""
    import ast
    with open(path, encoding='utf-8') as f:
        src = f.read()
    mark = '# ---- added afterwards ----'
    m = re.search(r'^ADDED = \[\n(.*?)^\]\n', src.split(mark, 1)[1], re.S | re.M) if mark in src else None
    if not m:
        return []
    AX = {'XY': ([1, 0, 0], [0, 1, 0], [0, 0, 1]), 'XZ': ([1, 0, 0], [0, 0, -1], [0, 1, 0]), 'YZ': ([0, 1, 0], [0, 0, 1], [1, 0, 0])}
    r6 = lambda v: [round(float(q), 6) for q in v]
    sk, out, n = {}, [], 0
    for name, a, kw in (x[:3] for x in ast.literal_eval('[' + m.group(1) + ']')):
        if name == 'sketch':
            sk[a[0]] = {'plane': a[1] if len(a) > 1 else 'XY', 'offset': float(a[2]) if len(a) > 2 else 0.0, 'items': []}
        elif name == 'line':
            sk[a[0]]['items'].append({'command': 'sketch.line', 'params': {'points': [r6(q) for q in a[1]], 'closed': bool(a[2] if len(a) > 2 else kw.get('closed'))}})
        elif name == 'circle':
            sk[a[0]]['items'].append({'command': 'sketch.circle.center', 'params': {'center': r6(a[1]), 'diameter': round(float(a[2]), 6)}})
        elif name == 'rectangle':
            (cx, cy), (qx, qy) = a[1], a[2]
            hx, hy = abs(qx - cx), abs(qy - cy)
            sk[a[0]]['items'].append({'command': 'sketch.line', 'params': {'points': [r6(q) for q in ((cx - hx, cy - hy), (cx + hx, cy - hy), (cx + hx, cy + hy), (cx - hx, cy + hy))], 'closed': True}})
        elif name == 'extrude':
            s_, dist, op, direction, through = sk[a[0]], a[1], a[2], a[3], a[4]
            if op not in ('cut', 'join') or any(a[5 + i] is not None for i in (1, 2) if len(a) > 5 + i) or not s_['items']:
                return None
            n += 1
            dist = THROUGH if through or dist is None else float(dist)
            x_, y_, n_ = AX[s_['plane']]
            off = s_['offset'] - (dist / 2 if direction == 'symmetric' else 0.0)
            root = float(kw.get('root') or 0.0) if direction != 'symmetric' and dist > 0 else 0.0
            off, dist = off + (root if direction == 'negative' else -root), dist + root
            out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6([q * off for q in n_]), 'x_dir': x_, 'y_dir': y_}, 'name': f'Added{n}Sketch'}})
            out += s_['items']
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(dist, 6), 'operation': op, 'name': f'Added{n}', **({'direction': 'negative'} if direction == 'negative' else {})}})
        elif name == 'hole':
            if not kw.get('along'):
                return None
            n += 1
            w = np.asarray(kw['along'], float)
            u = np.cross(w, [0.0, 0.0, 1.0] if abs(w[2]) < 0.9 else [1.0, 0.0, 0.0])
            u /= np.linalg.norm(u)
            o = np.asarray(a[0], float) + 0.01 * w
            depth = a[2] if len(a) > 2 else None
            out.append({'command': 'sketch.create', 'params': {'plane': {'origin': r6(o), 'x_dir': r6(u), 'y_dir': r6(np.cross(w, u))}, 'name': f'Added{n}Sketch'}})
            out.append({'command': 'sketch.circle.center', 'params': {'center': [0, 0], 'diameter': round(float(a[1]), 6)}})
            out.append({'command': 'sketch.finish', 'params': {}})
            out.append({'command': 'solid.extrude', 'params': {'distance': round(float(depth) + 0.02 if depth else THROUGH, 6), 'operation': 'cut', 'direction': 'negative', 'name': f'Added{n}'}})
        else:
            return None
    return out


def write(design, path, step=None, log=lambda s: None):
    """<name>-features.json next to a design script. Returns {'file', 'features', 'left_out', 'check'} or None."""
    try:
        cmds, left = features(design)
    except Exception as e:
        log(f'features not written: {str(e)[:120]}')
        return None
    if not cmds:
        return None
    try:
        if step:
            import cadquery as cq
            bb_ = cq.importers.importStep(step).val().BoundingBox()
            globals()['THROUGH'] = round(float(bb_.DiagonalLength) + 2.0, 3)
        more = added(design)
    except Exception as e:
        log(f'features not written: the added steps cannot be read ({str(e)[:80]})')
        return None
    if more is None:                                         # (2.205: an added step this list cannot say: no list, and that is said)
        log('features not written: a step added to the part cannot be written as a feature')
        return None
    if more:
        # the added steps stand in the written file's frame; a levels list in the build's own axes (the file's are R's
        # transpose away, and the small turn left out moved the part about its middle: oak_levels.export)
        try:
            import oak_levels as L
            with open(design, encoding='utf-8') as f:
                src = f.read()
            R = np.eye(3) if FRAME.get('R') is None else np.asarray(FRAME['R'], float)
            u_, _, vt_ = np.linalg.svd(R)
            R = u_ @ vt_
            m = re.search(r'^TURN = (\[\[.*\]\])$', src, re.M)
            sh = np.zeros(3)
            if m and step:                                   # (the written part's own box: an added boss moves its middle by next to nothing)
                import cadquery as cq
                sh = L.mid_shift(cq.importers.importStep(step).val(), json.loads(m.group(1)))
            ct, st = math.cos(-FRAME.get('t', 0.0)), math.sin(-FRAME.get('t', 0.0))
            T = np.array([[ct, -st, 0.0], [st, ct, 0.0], [0.0, 0.0, 1.0]]) @ R
            r6 = lambda v: [0.0 if abs(float(q)) < 5e-10 else round(float(q), 6) for q in v]
            for c in more:
                pl = c['params'].get('plane') if c['command'] == 'sketch.create' else None
                if isinstance(pl, dict):
                    pl['origin'] = r6(T @ (np.asarray(pl['origin'], float) - sh) - np.array([0.0, 0.0, FRAME.get('base', 0.0)]))
                    pl['x_dir'], pl['y_dir'] = r6(T @ np.asarray(pl['x_dir'], float)), r6(T @ np.asarray(pl['y_dir'], float))
        except Exception as e:
            log(f'features not written: the added steps could not be placed ({str(e)[:80]})')
            return None
    whole = next((c['params'].get('target') for c in reversed(cmds) if c['command'] == 'solid.combine'), None)
    if whole:                                                # (three sides: on the body they were met into)
        for c in more:
            if c['command'] == 'solid.extrude':
                c['params']['targets'] = [whole]
    cmds = cmds + more
    info = {'file': path, 'features': sum(1 for c in cmds if c['command'].startswith('solid.')), 'sizes': sum(1 for c in cmds if c['command'] == 'parameters.add'), 'left_out': left}
    if step:
        def checked(c_):
            try:
                return check(c_, step)
            except Exception as e:
                return {'same': False, 'error': str(e)[:120]}
        import time
        t0 = time.time()
        info['check'] = checked(cmds)
        if not info['check'].get('same') and any(re.match(r'SlopeCut1\d\dPlane$', str(c['params'].get('name', ''))) for c in cmds):
            # (2.146: the sloping planes written as cuts do not give the part: as before, the list without them)
            keep_, skip = [], False
            for c in cmds:
                nm = str(c['params'].get('name', ''))
                skip = skip or bool(re.match(r'SlopeCut1\d\dPlane$', nm))
                if not skip:
                    keep_.append(c)
                if skip and c['command'] == 'solid.extrude' and re.match(r'SlopeCut1\d\d(Foot)?$', nm) and not nm.endswith('Foot'):
                    skip = False
            again = checked(keep_)
            if again.get('same'):
                cmds, info['check'] = keep_, again
                info['left_out'] = left = left + ['sloping, curved and free-form faces']
                info['features'] = sum(1 for c in cmds if c['command'].startswith('solid.'))
        late_ = re.compile(r'(WideEnd|SmallHole|HoleDepth|LipRoom|BallBoss|RoundFoot)\d+(Ring|Air|Fill|Hole\d+)?(FillSketch|Sketch)?$')
        if not info['check'].get('same') and any(late_.match(str(c['params'].get('name', ''))) for c in cmds):
            # (2.204: what was read on the finished part, a wider hole end, the room under a lip, a boss cut to a ball, does
            # not come out in this list's own build (a cut in a body of all but coinciding sides): the list without it, said so)
            keep_, skip = [], False
            for c in cmds:
                nm = str(c['params'].get('name', ''))
                skip = skip or bool(late_.match(nm))
                if not skip:
                    keep_.append(c)
                if skip and c['command'] in ('solid.hole', 'solid.extrude', 'solid.revolve'):
                    skip = False
            again = checked(keep_)
            if again.get('same'):
                cmds, info['check'] = keep_, again
                info['left_out'] = left = left + ['wider hole ends, rooms under a lip and ball-shaped bosses']
                info['features'] = sum(1 for c in cmds if c['command'].startswith('solid.'))
        if not info['check'].get('same') and any(c['command'] == 'solid.combine' for c in cmds):
            for alt in _orders(cmds):                        # sides: another order of cutting them against each other
                if time.time() - t0 > 60:                    # (2.134.1: within a minute, or no list)
                    break
                again = checked(alt)
                if again.get('same'):
                    cmds, info['check'] = alt, again
                    break
        # 2.137: three sides whose first two meet in a body with faces pinched in a point (SolidCraft's kernel refuses
        # that body, and with it the list): the two sides that meet cleanest go first, when that is clearly cleaner
        if info['check'].get('same') and sum(1 for c in cmds if c['command'] == 'solid.combine') == 2 and time.time() - t0 < 40:
            def first(c_):                                   # the two sides that meet first
                p_ = next(c['params'] for c in c_ if c['command'] == 'solid.combine')
                return frozenset([p_['target'], p_['tools'][0]])
            s0, seen, alts = _first_meet(cmds), {}, []
            if s0:
                for alt in _orders(cmds):
                    if time.time() - t0 > 50:
                        break
                    if first(alt) == first(cmds):
                        continue
                    if first(alt) not in seen:
                        seen[first(alt)] = _first_meet(alt)
                    if seen[first(alt)] is not None and seen[first(alt)] <= 0.5 * s0:
                        alts.append((seen[first(alt)], len(alts), alt))
                for s1, _, alt in sorted(alts, key=lambda a_: a_[:2]):
                    if time.time() - t0 > 60:
                        break
                    again = checked(alt)
                    if again.get('same'):
                        log(f'feature list: the sides meet in another order ({s0} pinched faces in between, now {s1})')
                        cmds, info['check'] = alt, again
                        break
        edge = [c for c in cmds if c['command'] in ('solid.fillet', 'solid.chamfer') and re.match(r'(Round|Chamfer)\d', c['params'].get('name', ''))]
        if not info['check'].get('same') and edge and time.time() - t0 < 60:
            # 2.146: one edge's round or chamfer that does not build takes only itself out of the list, not every edge's
            # (the Voron panel clip: one chamfer of five edges failed in one corner, and the part got no list at all)
            some, gone, t1 = list(cmds), 0, time.time()
            for c in edge:
                if time.time() - t1 > 40:
                    break
                i = some.index(c)
                try:
                    replay(some[:i + 1])
                    continue
                except Exception:
                    pass
                keep_ = []
                for q in c['params']['edges'] if len(c['params']['edges']) > 1 else []:
                    try:
                        replay(some[:i] + [dict(c, params=dict(c['params'], edges=keep_ + [q]))])
                        keep_.append(q)
                    except Exception:
                        pass
                    if time.time() - t1 > 40:
                        break
                gone += len(c['params']['edges']) - len(keep_)
                some[i:i + 1] = [dict(c, params=dict(c['params'], edges=keep_))] if keep_ else []
            again = checked(some) if gone else {'same': False}
            if again.get('same'):
                cmds, info['check'] = some, again
                info['left_out'] = left + [f"{gone} rounded or chamfered edge{'s' if gone > 1 else ''}"]
                info['features'] = sum(1 for c in cmds if c['command'].startswith('solid.'))
                edge = [c for c in cmds if c['command'] in ('solid.fillet', 'solid.chamfer') and re.match(r'(Round|Chamfer)\d', c['params'].get('name', ''))]
        if not info['check'].get('same') and edge:           # the edges' rounds and chamfers do not build: the part without them
            plain = [c for c in cmds if c not in edge]
            again = checked(plain)
            if again.get('same'):
                cmds, info['check'] = plain, again
                info['left_out'] = left + ['the rounded and chamfered edges']
                info['features'] = sum(1 for c in cmds if c['command'].startswith('solid.'))
        import os
        exe = os.environ.get('OAK_SOLIDCRAFT')
        if exe and info['check'].get('same') and 'solidcraft' not in os.environ.get('OAK_OFF', ''):
            cmds = by_solidcraft(cmds, info, step, exe, log)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'commands': cmds}, f)
    return info


if __name__ == '__main__':
    print(json.dumps(write(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None, print)))
