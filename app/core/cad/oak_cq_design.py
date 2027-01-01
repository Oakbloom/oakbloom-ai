# Oakbloom's CadQuery design (2.74): the steps Oakbloom and the model use with SolidCraft (sketch on XY/XZ/YZ at an
# offset, lines, circles, curves, extrude new/join/cut, a cut repeated around an axis, rounds and chamfers picked by a
# point, lofts), built with CadQuery on the OpenCascade kernel. Plain numbers are millimetres.
# This file is also copied into every design script Oakbloom saves, so a saved script runs on its own with CadQuery.
import math
import os
import sys

import cadquery as cq

PLANES = {  # sketch plane -> (sketch x axis, extrude direction); XZ: sketch y points down (y = -Z), like SolidCraft
    'XY': ((1, 0, 0), (0, 0, 1)),
    'XZ': ((1, 0, 0), (0, 1, 0)),
    'YZ': ((0, 1, 0), (1, 0, 0)),
}


class CadError(Exception):
    pass


def _inside(poly, p):
    """Point p inside the closed polygon poly (lists of [x, y])."""
    x, y = p
    n, c = len(poly), False
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def _area(poly):
    return 0.5 * sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))


def _flat(pts):
    """Do the points all lie on one line (or in one place)? Then they enclose nothing."""
    a = pts[0]
    b = max(pts, key=lambda p: math.dist(a, p))
    d = math.dist(a, b)
    return d < 1e-6 or max(abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) for p in pts) / d < 1e-6


class Design:
    def __init__(self):
        self.sketches = {}   # name -> {plane, offset, items: [(kind, data)]}
        self.bodies = []     # cq.Shape solids
        self.features = {}   # name -> {tools: [shapes], op}
        # 2.200: a step that does nothing is an error when a model draws (strict), and only noted (missed) when Oakbloom builds or a
        # saved script runs; notes: what a step did only in part.
        self.strict, self.missed, self.notes = False, False, []
        self.weld = False    # 2.205: see apply

    # ---- sketches -------------------------------------------------------------------------------------------------
    def sketch(self, name, plane='XY', offset=0.0):
        if plane not in PLANES:
            raise CadError(f'plane must be XY, XZ or YZ, not {plane!r}')
        self.sketches[name] = {'plane': plane, 'offset': float(offset), 'items': []}

    def _sk(self, name):
        if name not in self.sketches:
            raise CadError(f'no sketch named {name!r} (make it first with sketch.create)')
        return self.sketches[name]

    def line(self, sketch, points, closed=False):
        pts = [[float(p[0]), float(p[1])] for p in points]
        if len(pts) < 2:
            raise CadError('a line needs at least 2 points')
        if self.strict and closed and _flat(pts):
            raise CadError('this outline has no width: all its points lie on one line, so nothing was drawn')
        self._sk(sketch)['items'].append(('line', {'points': pts, 'closed': bool(closed)}))

    def circle(self, sketch, center, diameter):
        if diameter <= 0:
            raise CadError('the diameter must be more than 0')
        self._sk(sketch)['items'].append(('circle', {'center': [float(center[0]), float(center[1])], 'r': diameter / 2}))

    def rectangle(self, sketch, center, corner):
        cx, cy = center
        dx, dy = abs(corner[0] - cx), abs(corner[1] - cy)
        if self.strict and min(dx, dy) < 1e-6:
            raise CadError(f'this rectangle would be {_n(2 * dx)} x {_n(2 * dy)} mm, so it was not drawn. corner is the place of one corner, not a size: '
                           f'for width w and height h around this center it is [{_n(cx)} + w/2, {_n(cy)} + h/2]')
        self.line(sketch, [[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy]], closed=True)

    def spline(self, sketch, points, tolerance=0.05):
        pts = [[float(p[0]), float(p[1])] for p in points]
        if len(pts) < 2:
            raise CadError('a curve needs at least 2 points')
        self._sk(sketch)['items'].append(('spline', {'points': pts, 'tol': float(tolerance)}))

    def plane_of(self, s, offset=None):
        xd, nd = PLANES[s['plane']]
        n = cq.Vector(*nd)
        return cq.Plane(origin=n * (s['offset'] if offset is None else offset), xDir=cq.Vector(*xd), normal=n)

    def _loops(self, s):
        """The sketch's closed loops: [(polygon 2D for containment, wire)]."""
        pl = self.plane_of(s)
        to3 = lambda p: pl.toWorldCoords((p[0], p[1]))
        loops, open_ = [], []
        for kind, d in s['items']:
            if kind == 'circle':
                c, r = d['center'], d['r']
                poly = [[c[0] + r * math.cos(2 * math.pi * i / 64), c[1] + r * math.sin(2 * math.pi * i / 64)] for i in range(64)]
                loops.append((poly, cq.Wire.assembleEdges([cq.Edge.makeCircle(r, to3(c), pl.zDir)])))
            elif kind == 'line' and d['closed']:
                pts = d['points']
                if math.dist(pts[0], pts[-1]) < 1e-6:
                    pts = pts[:-1]
                if len(pts) < 3:
                    raise CadError('a closed line needs at least 3 points')
                loops.append((pts, cq.Wire.makePolygon([to3(p) for p in pts], close=True)))
            elif kind == 'line':
                pts = d['points']
                open_.append({'pts': pts, 'edges': [cq.Edge.makeLine(to3(a), to3(b)) for a, b in zip(pts, pts[1:]) if math.dist(a, b) > 1e-9]})
            else:
                pts = d['points']
                open_.append({'pts': pts, 'edges': [cq.Edge.makeSplineApprox([to3(p) for p in pts], tol=max(1e-4, d['tol']))]})
        # open pieces (straight runs and curves) join end to end into loops
        tol = 1e-3
        while open_:
            chain = [open_.pop(0)]
            pts = list(chain[0]['pts'])
            grown = True
            while grown and math.dist(pts[0], pts[-1]) > tol:
                grown = False
                for i, o in enumerate(open_):
                    if math.dist(o['pts'][0], pts[-1]) <= tol:
                        pts += o['pts'][1:]; chain.append(open_.pop(i)); grown = True; break
                    if math.dist(o['pts'][-1], pts[-1]) <= tol:   # drawn the other way round
                        pts += o['pts'][::-1][1:]
                        chain.append({'pts': o['pts'][::-1], 'edges': [e.reversed() if hasattr(e, 'reversed') else e for e in o['edges'][::-1]]})
                        open_.pop(i); grown = True; break
            if math.dist(pts[0], pts[-1]) > tol:
                raise CadError(f'the lines and curves of sketch do not close: a gap from {fmt(pts[-1])} to {fmt(pts[0])}')
            edges = [e for o in chain for e in o['edges']]
            try:
                w = cq.Wire.assembleEdges(edges)
            except Exception as e:
                raise CadError(f'the outline could not be joined into one loop ({e})')
            loops.append((pts[:-1], w))
        if not loops:
            raise CadError('the sketch is empty')
        return loops

    def faces(self, s):
        """Faces of the sketch: each loop with the loops directly inside it as holes (a loop inside a hole is a face
        again). Loops that cross each other are separate faces, joined when extruded."""
        loops = self._loops(s)
        n = len(loops)
        area = [abs(_area(p)) for p, _ in loops]
        parent = [None] * n
        for i in range(n):
            best = None
            for j in range(n):
                if i != j and area[j] > area[i] and all(_inside(loops[j][0], q) for q in loops[i][0][:: max(1, len(loops[i][0]) // 24)]):
                    if best is None or area[j] < area[best]:
                        best = j
            parent[i] = best
        depth = []
        for i in range(n):
            d, k = 0, parent[i]
            while k is not None:
                d, k = d + 1, parent[k]
            depth.append(d)
        out = []
        for i in range(n):
            if depth[i] % 2 == 0:
                holes = [loops[j][1] for j in range(n) if parent[j] == i]
                out.append(cq.Face.makeFromWires(loops[i][1], holes))
        return out

    # ---- solids ---------------------------------------------------------------------------------------------------
    def _size(self):
        if not self.bodies:
            return 1000.0
        bb = cq.Compound.makeCompound(self.bodies).BoundingBox()
        return 4 * (bb.DiagonalLength + abs(bb.center.Length)) + 10

    def extrude(self, sketch, distance=None, operation='new', direction='positive', through_all=False, name=None, within=None, ends=None, root=0.0):
        s = self._sk(sketch)
        n = self.plane_of(s).zDir
        if through_all:
            distance, direction = self._size(), direction if direction in ('negative', 'symmetric') else 'positive'
        if distance is None:
            raise CadError('give distance (or through_all: true)')
        distance = float(distance)
        if abs(distance) < 1e-6:
            raise CadError('the distance must not be 0')
        tools = []
        for f in self.faces(s):
            if direction == 'symmetric':
                f = f.translate(n * (-distance / 2))
            elif direction == 'negative':
                f = f.translate(n * (-distance))
            if root and direction != 'symmetric' and distance > 0:   # 2.205: begins a hair before its sketch (see rooted)
                f = f.translate(n * (-root)) if direction != 'negative' else f
                tools.append(cq.Solid.extrudeLinear(f, n * (distance + root)))
                continue
            tools.append(cq.Solid.extrudeLinear(f, n * distance))
        tool = tools[0] if len(tools) == 1 else tools[0].fuse(*tools[1:]).clean()
        if abs(tool.Volume()) <= 1e-6:
            self.missed = True
            if self.strict:
                raise CadError(f'sketch {sketch!r} encloses no area, so there is nothing to extrude')
        if ends:   # 2.77: the piece's start/end face edges rounded on the piece alone, before it is joined
            o = self.plane_of(s).origin
            if direction == 'symmetric':
                o = o - n * (distance / 2)
            elif direction == 'negative':
                o = o - n * distance
            planes = {'start': o.dot(n), 'end': (o + n * distance).dot(n)}
            for key, rad in ends.items():
                es = [e for e in tool.Edges() if abs(e.startPoint().dot(n) - planes[key]) < 1e-4 and abs(e.endPoint().dot(n) - planes[key]) < 1e-4 and abs(e.Center().dot(n) - planes[key]) < 1e-4]
                for r in (rad, rad * 0.75, rad * 0.5):
                    try:
                        cp = tool.copy()
                        t2 = cp.fillet(r, [x for x in cp.Edges() if any(x.Center().sub(y.Center()).Length < 1e-6 for y in es)])
                        if t2.isValid():
                            tool = _solid(t2)
                            break
                    except Exception:
                        pass
        if within:   # kept only inside the other sketch's extrusion (a ramp: plan within side view)
            ws = self._sk(within[0])
            wn = self.plane_of(ws).zDir
            other = [cq.Solid.extrudeLinear(f, wn * float(within[1])) for f in self.faces(ws)]
            other = other[0] if len(other) == 1 else other[0].fuse(*other[1:]).clean()
            tool = _valid(lambda tol: tool.intersect(other, tol=tol), 'ramp')
            if tool.Volume() <= 1e-6:
                raise CadError(f'nothing of sketch {sketch!r} lies within sketch {within[0]!r}')
        hint = " (on XZ the sketch's y points down: y = 5 is at z = -5; a point as [x, y, z] is its place in the part)" if s['plane'] == 'XZ' else ''
        if self.strict and operation == 'cut' and self.bodies:
            self._partly(tools, tool, n * (distance if direction == 'negative' else -distance) if through_all and direction != 'symmetric' else None, hint)
            self._edge(s, n, hint)
            if not through_all:
                self._blind(tool, n, abs(distance))
        self.apply(tool, operation, hint)
        self.features[name or sketch] = {'tools': [tool], 'op': operation}

    def rooted(self, sketch, operation, direction, distance=None, r=0.05):
        """2.205, for a step added to a part from a scan: how far before its sketch the piece may begin. A boss drawn on
        a face, or a pocket cut from one, stands exactly on that face; built again after a size change the face lies a
        few ten-thousandths off, and the boss is a loose piece, the pocket keeps a skin. So a join begins r inside the
        material when there is material behind the sketch, a cut r outside when there is none."""
        if direction == 'symmetric' or operation not in ('join', 'cut') or not self.bodies or (distance is not None and float(distance) < 0):
            return 0.0
        try:
            s = self._sk(sketch)
            n = self.plane_of(s).zDir * (-0.5 * r if direction != 'negative' else 0.5 * r)
            pts = []                                         # points over the sketch, half of r behind it
            for f in self.faces(s):                          # (the kernel's own cut of so thin a slab came back empty)
                bb = f.BoundingBox()
                lo, hi = cq.Vector(bb.xmin, bb.ymin, bb.zmin), cq.Vector(bb.xmax, bb.ymax, bb.zmax)
                for u in (0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92):
                    for v in (0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92):
                        w = {'XY': (u, v, 0.5), 'XZ': (u, 0.5, v), 'YZ': (0.5, u, v)}[s['plane']]
                        q = cq.Vector(lo.x + w[0] * (hi.x - lo.x), lo.y + w[1] * (hi.y - lo.y), lo.z + w[2] * (hi.z - lo.z))
                        if cq.Vertex.makeVertex(q.x, q.y, q.z).distance(f) < 1e-7:
                            pts.append(q + n)
            inside = sum(1 for q in pts if any(b.isInside(q, 1e-7) for b in self.bodies))
        except Exception:
            return 0.0
        if len(pts) < 8:
            return 0.0
        return r if (inside >= 0.9 * len(pts) if operation == 'join' else inside <= 0.1 * len(pts)) else 0.0   # (a face a hair askew: nearly all, nearly none)

    def _edge(self, s, n, hint):
        """2.204: a round hole that hangs over the side of the part is an open groove (seen: two holes drawn on the bottom edge)."""
        rounds = [d for k, d in s['items'] if k == 'circle']
        if not rounds or len(rounds) > 24 or len(rounds) != len(s['items']):
            return
        b, pl, over = self.shape().BoundingBox(), self.plane_of(s), []
        lo, hi = (b.xmin, b.ymin, b.zmin), (b.xmax, b.ymax, b.zmax)
        for d in rounds:
            c = pl.toWorldCoords(tuple(d['center'])).toTuple()
            for i, a in enumerate((n.x, n.y, n.z)):
                r = d['r'] * max(0.0, 1 - a * a) ** 0.5
                if r > 1e-6 and (c[i] - r < lo[i] - 1e-6 < c[i] + r or c[i] - r < hi[i] + 1e-6 < c[i] + r):
                    over.append(f'{"xyz"[i]} {_n(c[i] - r)} to {_n(c[i] + r)}')
        if over:
            self.notes.append('this round cut hangs over the side of the part, so it is an open groove and not a hole: it is at ' + '; '.join(over[:4]) + f'. The part is {_where(self.shape())}{hint}')

    def _blind(self, tool, n, distance):
        """2.204: a cut that ends inside the part says how deep it is (seen: 20 mm "symmetric" from the bottom of a 20 mm
        part goes 10 mm in, and the answer said "a hole right through")."""
        gone = [v.toTuple() for b in self.bodies for v in b.intersect(tool).Vertices()]
        if not gone:
            return
        at = [x * n.x + y * n.y + z * n.z for x, y, z in gone]
        long = [v.X * n.x + v.Y * n.y + v.Z * n.z for v in tool.Vertices()]   # (2.205: longer than asked when it begins outside the face: a hole through a 6 mm wall was called blind)
        distance = max(distance, max(long) - min(long)) if long else distance
        if any(sum(b.intersect(tool.translate(n * (s * distance))).Volume() for b in self.bodies) > 1e-3 for s in (1, -1)):
            self.notes.append(f'this cut is {round(max(at) - min(at), 3):g} mm deep and does not go through the part (through_all: true does)')

    def _partly(self, tools, tool, behind, hint):
        """2.200: notes for a cut of which only some outlines meet the part, or that goes one way only and leaves the other side."""
        if 1 < len(tools) <= 24:
            off = [t for t in tools if all(t.distance(b) > 1e-6 for b in self.bodies)]
            if off and len(off) < len(tools):
                self.notes.append(f'{len(off)} of the {len(tools)} outlines of this cut miss the part: ' + '; '.join(_where(t) for t in off[:4]) + f'. The part is {_where(self.shape())}{hint}')
        if behind is not None:
            back = tool.translate(behind)
            left = sum(b.intersect(back).Volume() for b in self.bodies)
            if left > 1e-3:
                self.notes.append('this cut goes one way only, from the sketch plane; the part goes on behind the plane and is not cut there. For a hole right through use direction "symmetric"')

    def apply(self, tool, operation, hint=''):
        before = sum(b.Volume() for b in self.bodies)
        if operation == 'new' or not self.bodies:
            if operation == 'cut':
                raise CadError('nothing to cut yet: make a body first (operation "new")')
            self.bodies.append(tool)
        elif operation == 'join':
            k = min(range(len(self.bodies)), key=lambda i: self.bodies[i].distance(tool)) if len(self.bodies) > 1 else 0
            r = _valid(lambda tol: self.bodies[k].fuse(tool, tol=tol), 'join')
            if self.weld and len(r.Solids()) > len(self.bodies[k].Solids()):
                # 2.205 (a piece added to a part from a scan, built again): it stood on a face that now lies a few
                # ten-thousandths off, and would be a loose piece. Joined with the kernel's tolerance, as one solid.
                for tol in (1e-3, 1e-2):
                    try:
                        r2 = self.bodies[k].fuse(tool, tol=tol)
                        r2 = next((x for x in (r2.clean(), r2) if x.isValid() and len(x.Solids()) == len(self.bodies[k].Solids())), None)
                    except Exception:
                        r2 = None
                    if r2 is not None:
                        r = _solid(r2)
                        break
            # 2.81: a join can neither shrink the part nor grow it by more than the piece (the cast cover: a piece
            # with many holes came out as a broken solid, and the "joined" part lost 70 % of its volume)
            va, vb, vr = self.bodies[k].Volume(), tool.Volume(), r.Volume()
            if vr < max(va, vb) - 1e-3 * max(1.0, va) or vr > va + vb + 1e-3 * max(1.0, va + vb):
                raise CadError('the join did not give a valid solid, so it was left out')
            if self.strict and vr > va + vb - 1e-6 * max(1.0, vb) and len(r.Solids()) > len(self.bodies[k].Solids()):
                self.notes.append(f'the new piece does not touch the part, so there are now separate bodies: the piece is {_where(tool)}, the part {_where(self.bodies[k])}{hint}')
            elif vr <= va + 1e-4:
                self._nothing('adds nothing: it lies inside the part already', tool, hint)
            self.bodies[k] = r
        elif operation == 'cut':
            out = []
            for b in self.bodies:
                r = _valid(lambda tol: b.cut(tool, tol=tol), 'cut')
                if r.Volume() > 1e-6:
                    out.append(r)
            if not out:
                raise CadError(f'the cut removed the whole part, so it was not done. It is {_where(tool)}; the part is {_where(self.shape())}{hint}')
            if before - sum(b.Volume() for b in out) <= 1e-4:
                self._nothing('removes nothing: it misses the part', tool, hint)
            had, has = (sum(len(b.Solids()) for b in x) for x in (self.bodies, out))
            if self.strict and has > had:
                self.notes.append(f'this cut parts the part into {has} separate pieces')
            self.bodies = out
        else:
            raise CadError(f'operation must be new, join or cut, not {operation!r}')

    def _nothing(self, what, tool, hint):
        self.missed = True
        if self.strict:
            raise CadError(f'this step {what}, so it was not done. It is {_where(tool)}; the part is {_where(self.shape())}{hint}')

    def zone(self, plan, plan_distance, side, side_distance, box):
        """2.77: what the part has inside the box is replaced by sketch plan's extrusion kept within sketch side's."""
        ps, ss = self._sk(plan), self._sk(side)
        def prism(s, dist):
            n = self.plane_of(s).zDir
            ts = [cq.Solid.extrudeLinear(f, n * float(dist)) for f in self.faces(s)]
            return ts[0] if len(ts) == 1 else ts[0].fuse(*ts[1:]).clean()
        a = prism(ps, plan_distance)
        b = prism(ss, side_distance)
        tool = _valid(lambda tol: a.intersect(b, tol=tol), 'zone')
        lo, hi = cq.Vector(*box[0]), cq.Vector(*box[1])
        cutter = cq.Solid.makeBox(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z, lo)
        tool = _valid(lambda tol: tool.intersect(cutter, tol=tol), 'zone')
        if not self.bodies:
            raise CadError('nothing to rebuild yet')
        rest = []
        for bd in self.bodies:
            r = _valid(lambda tol: bd.cut(cutter, tol=tol), 'zone cut')
            rest.extend(x for x in r.Solids() if x.Volume() > 1e-6)
        allp = [tool] + rest
        u = _valid(lambda tol: allp[0].fuse(*allp[1:], tol=tol) if len(allp) > 1 else allp[0], 'zone join')
        self.bodies = [x for x in u.Solids() if x.Volume() > 1e-6] or [u]

    def pattern(self, features, origin, direction, count):
        count = int(round(count))
        if count < 2:
            raise CadError('count must be 2 or more (it includes the first)')
        for f in features:
            if f not in self.features:
                raise CadError(f'no feature named {f!r} (give the cut a name, e.g. solid.extrude {{..., name: "{f}"}})')
            ft = self.features[f]
            tools = [t.rotate(cq.Vector(*origin), cq.Vector(*origin) + cq.Vector(*direction), 360.0 * i / count) for t in ft['tools'] for i in range(1, count)]
            # 2.221: one shape, as extrude makes it. Copies that lie on each other (a centre hole repeated round its own middle
            # together with the bolt holes) in one compound left solids of no volume in the part and its STEP file.
            tool = tools[0] if len(tools) == 1 else tools[0].fuse(*tools[1:]).clean()
            self.apply(tool, ft['op'])

    def hole(self, position, diameter, depth=None, along=None):
        p = cq.Vector(*position)
        if along is not None:                                # 2.205 (a hole added to a part from a scan): out of the face it was drilled in, kept with it
            nrm = cq.Vector(*along).normalized()
        else:
            face, body = self._nearest(p, 'Faces')
            nrm = face.normalAt(p)
        d = float(depth) if depth else self._size()
        tool = cq.Solid.makeCylinder(diameter / 2, d + 0.02, p + nrm * 0.01, -nrm)
        self.apply(tool, 'cut')

    def _nearest(self, p, kind, within=1.0):
        best = None
        v = cq.Vertex.makeVertex(p.x, p.y, p.z)
        for bi, b in enumerate(self.bodies):
            for e in getattr(b, kind)():
                dd = e.distance(v)
                if best is None or dd < best[0]:
                    best = (dd, e, bi)
        if best is None or best[0] > within:
            what = 'edge' if kind == 'Edges' else 'face'
            raise CadError(f'no {what} at {fmt([p.x, p.y, p.z])}' + (f' (the nearest is {best[0]:.2f} mm away)' if best else ''))
        return best[1], best[2]

    def _rounded_at(self, p, size):
        """Is the sharp edge that was measured at p gone, with a round of about this size in its place?"""
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        v = cq.Vertex.makeVertex(p.x, p.y, p.z)
        for b in self.bodies:
            if min((e.distance(v) for e in b.Edges()), default=9e9) <= 1.0:
                return False                                  # an edge is still there
            f = min(b.Faces(), key=lambda x: x.distance(v), default=None)
            if f is None or f.distance(v) > 0.6 * size + 0.2 or b.isInside(p, 1e-4):
                continue
            kind = f.geomType()
            a = BRepAdaptor_Surface(f.wrapped)
            rad = a.Cylinder().Radius() if kind == 'CYLINDER' else a.Torus().MinorRadius() if kind == 'TORUS' else None
            if (rad is not None and 0.4 * size <= rad <= 1.8 * size) or (rad is None and kind != 'PLANE' and f.distance(v) > 0.2 * size):
                return True
        return False

    def _picked(self, edges=None, faces=None):
        """{body index: [('Edges' | 'Faces', point)]} for the points given (each must be on an edge or face)."""
        by = {}
        for kind, pts in (('Edges', edges), ('Faces', faces)):
            for q in pts or []:
                _, bi = self._nearest(cq.Vector(*q), kind)
                by.setdefault(bi, []).append((kind, cq.Vector(*q)))
        if not by:
            raise CadError('give edges or faces: points on them, e.g. edges: [[x, y, z]]')
        return by

    def fillet(self, radius, edges=None, faces=None):
        self._edge_op('round', radius, edges, faces)

    def chamfer(self, distance, edges=None, faces=None):
        self._edge_op('chamfer', distance, edges, faces)

    def _edge_op(self, kind, size, edges, faces):
        if size <= 0:
            raise CadError(f'the {"radius" if kind == "round" else "distance"} must be more than 0')
        done = {}
        if kind == 'round' and edges:   # 2.86: an edge that an earlier step has rounded already (a plate rounded on its own) is done
            edges = [q for q in edges if not self._rounded_at(cq.Vector(*q), size)]
            if not edges and not faces:
                return
        for bi, es in self._picked(edges, faces).items():
            r = _edge_try(self.bodies[bi], kind, size, es)
            if r is None and 'hand' not in os.environ.get('OAK_OFF', '').split(','):
                r = _hand_edges(self.bodies[bi], kind, size, es)
            if r is None:
                # a smaller size that builds, named for the caller to try (it is not built here)
                hand = 'hand' not in os.environ.get('OAK_OFF', '').split(',')
                fits = next((x for x in (round(size * 0.85, 2), round(size * 0.75, 2), round(size * 0.5, 2))
                             if x > 0 and (_edge_try(self.bodies[bi], kind, x, es) is not None or (hand and x == round(size * 0.85, 2) and _hand_edges(self.bodies[bi], kind, x, es) is not None))), None)
                raise CadError(f'the {kind} of {size:g} mm could not be built; it is larger than the faces beside its edges allow'
                               + (f'. It builds at a radius of {fits:g} mm' if fits and kind == 'round' else f'. It builds at {fits:g} mm' if fits else ''))
            done[bi] = r
        for bi, r in done.items():
            self.bodies[bi] = r

    def loft(self, sections, operation='join'):
        wires = []
        for name in sections:
            loops = self._loops(self._sk(name))
            if len(loops) != 1:
                raise CadError(f'a loft section is one closed outline; sketch {name!r} has {len(loops)}')
            wires.append(loops[0][1])
        if len(wires) < 2:
            raise CadError('a loft needs 2 or more sections')
        try:
            tool = cq.Solid.makeLoft(wires, True)
            if not tool.isValid() or tool.Volume() <= 0:
                raise ValueError('not a valid solid')
        except Exception as e:
            raise CadError(f'the loft could not be built ({str(e) or type(e).__name__})')
        self.apply(tool, operation)

    # ---- results --------------------------------------------------------------------------------------------------
    def shape(self):
        if not self.bodies:
            raise CadError('the design has no body yet')
        return self.bodies[0] if len(self.bodies) == 1 else cq.Compound.makeCompound(self.bodies)

    def export(self, path):
        sh = self.shape()
        if path.lower().endswith('.stl'):
            sh.exportStl(path, tolerance=0.01, angularTolerance=0.1)
        elif path.lower().endswith(('.step', '.stp')):
            cq.exporters.export(sh, path)
        else:
            raise CadError('export to a .step or .stl file')

    def measure(self):
        out = []
        for i, b in enumerate(s for b in self.bodies for s in (b.Solids() or [b])):   # 2.221: the pieces there are, also when one cut made them
            bb = b.BoundingBox()
            out.append({'name': f'Body{i + 1}', 'volume_mm3': round(b.Volume(), 3), 'area_mm2': round(b.Area(), 3), 'closed': bool(b.isValid()),
                        'bbox_mm': [[round(bb.xmin, 3), round(bb.ymin, 3), round(bb.zmin, 3)], [round(bb.xmax, 3), round(bb.ymax, 3), round(bb.zmax, 3)]]})
        return {'body_count': len(out), 'bodies': out, 'total': {'volume_mm3': round(sum(b['volume_mm3'] for b in out), 3)}}


def _n(v):
    return f'{round(v, 2) + 0.0:.10g}'


def _where(shape):
    b = shape.BoundingBox()
    return ', '.join(f'{a} {_n(lo)} to {_n(hi)}' for a, lo, hi in (('x', b.xmin, b.xmax), ('y', b.ymin, b.ymax), ('z', b.zmin, b.zmax)))


def _sized(shape):
    """The size and place of a shape, as a model reads it best: "10 x 90 x 10 mm: x 0 to 10, y -40 to 50, z 0 to 10"."""
    b = shape.BoundingBox()
    return f'{_n(b.xlen)} x {_n(b.ylen)} x {_n(b.zlen)} mm: {_where(shape)}'


def _edge_try(body, kind, size, picks):
    """The body with the round or chamfer, or None. Built on a copy: the kernel can change the tolerances of the shape
    it works on even when it fails (seen: the part no longer valid after a refused round)."""
    try:
        b = body.copy()
        es = []
        for what, p in picks:
            v = cq.Vertex.makeVertex(p.x, p.y, p.z)
            near = min(getattr(b, what)(), key=lambda x: x.distance(v))
            es.extend([near] if what == 'Edges' else near.Edges())
        r = b.fillet(size, es) if kind == 'round' else b.chamfer(size, None, es)
        return _solid(r) if r.isValid() else None
    except Exception:
        return None


def _hand_edges(body, kind, size, picks):
    """2.77: when the kernel refuses a round or chamfer, build it by hand, one edge at a time: the kernel's own
    round on that edge alone, else the cross-section (a quarter circle, or a triangle for a chamfer) swept along the
    edge, cut away on an outside edge and added on an inside one. None when an edge gets neither."""
    es = []
    for what, p in picks:
        v = cq.Vertex.makeVertex(p.x, p.y, p.z)
        near = min(getattr(body, what)(), key=lambda x: x.distance(v))
        es.extend([(near.Center(), near)] if what == 'Edges' else [(x.Center(), x) for x in near.Edges()])
    b = body
    for mid, e0 in es:
        v = cq.Vertex.makeVertex(mid.x, mid.y, mid.z)
        e = min(b.Edges(), key=lambda x: x.distance(v))   # the same edge in the body as it is now
        r = _edge_try(b, kind, size, [('Edges', mid)])
        if r is None:
            r = _swept(b, kind, size, e)
        if r is None:
            r = _block_round(b, kind, size, e)
        if r is None:
            return None
        b = r
    return b


def _block_round(body, kind, size, e):
    """2.86: the round or chamfer of an edge where a flat face meets a wall square to it, taken from a helper block.
    The kernel refuses such an edge in the part when its curve was traced from a scan and the edges before and
    after it are not rounded too, or when something stands on the flat face close to the edge, but it rounds the
    same edge on a plain block that has it as one side. That block is built, rounded, and the difference is cut from
    the part (an outside edge) or added to it (an inside edge, where a wall rises from the face). Material standing
    on the flat face keeps what is under it. None when the block cannot be built or the round would not end on the
    part's faces."""
    try:
        fs = [f for f in body.Faces() if any(e.isSame(x) for x in f.Edges())]
        if len(fs) != 2:
            return None
        mid = e.positionAt(0.5)
        P0, P1 = e.startPoint(), e.endPoint()
        if (P1 - P0).Length < max(0.5, 0.2 * e.Length()):      # closed, or bent most of the way round
            return None
        for flat, wall in ((fs[0], fs[1]), (fs[1], fs[0])):
            if flat.geomType() != 'PLANE':
                continue
            n, nw = flat.normalAt(mid), wall.normalAt(mid)   # both point out of the material
            if abs(n.dot(nw)) > 0.06:
                continue
            t = (P1 - P0).normalized()
            back = n.cross(t)                                # in the flat face, across the edge: behind the wall
            if back.dot(nw) > 0:
                back = back * -1
            pts = [e.positionAt(u) for u in (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)]
            if any(abs((q - P0).dot(n)) > 1e-3 for q in pts):
                continue                                     # the edge does not lie in the flat face's plane
            sag = [(q - P0).dot(back) for q in pts]
            D = size + 1.0
            wb, wf = max(0.0, max(sag)) + D, max(0.0, -min(sag)) + D

            def side(direction, width):                      # the flat region between the edge and a line `width` away
                return cq.Face.makeFromWires(cq.Wire.assembleEdges([e, cq.Edge.makeLine(P1, P1 + direction * width), cq.Edge.makeLine(P1 + direction * width, P0 + direction * width), cq.Edge.makeLine(P0 + direction * width, P0)]))
            inside = body.isInside(mid + n * 0.05 - nw * 0.05, 1e-4)   # above the face, behind the wall: material -> an inside edge
            behind = side(back, wb)
            if not inside:
                block = cq.Solid.extrudeLinear(behind, n * -D)
            else:
                block = _solid(cq.Solid.extrudeLinear(behind, n * -D).fuse(cq.Solid.extrudeLinear(behind, n * D), cq.Solid.extrudeLinear(side(back * -1, wf), n * -D)).clean())
            if not block.isValid() or block.Volume() <= 1e-6:
                continue
            done = _edge_try(block, kind, size, [('Edges', mid)])
            if done is None:
                continue
            tool = block.cut(done) if not inside else done.cut(block)
            if tool.Volume() <= 1e-6:
                continue
            # the round must end on the part's own faces: the wall all along the edge, the flat face along most of it
            # (a plate's top may narrow to less than the round beside an opening: the round is cut there as far as it goes)
            ok, wide, us = True, 0, (0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92)
            for u in us:
                q = e.positionAt(u)
                nq = wall.normalAt(q)
                if not inside:
                    low = q - n * (0.95 * size)
                    ok = ok and not body.isInside(low + nq * 0.03, 1e-4) and body.isInside(low - nq * 0.03, 1e-4) and body.isInside(q - n * (size + 0.02) - nq * 0.03, 1e-4)
                    wide += body.isInside(q - nq * (size + 0.02) - n * 0.03, 1e-4)
                else:
                    ok = ok and body.isInside(q + n * (size + 0.02) - nq * 0.03, 1e-4)
                    wide += body.isInside(q + nq * (size + 0.02) - n * 0.03, 1e-4)
            ok = ok and wide >= 5
            if not ok:
                continue
            if not inside:                                   # what stands on the flat face keeps the material under it
                above = body.intersect(cq.Solid.extrudeLinear(behind, n * 0.05))
                for f in above.Faces():
                    c = f.Center()
                    if f.geomType() == 'PLANE' and abs((c - mid).dot(n)) < 1e-6:
                        tool = tool.cut(cq.Solid.extrudeLinear(f, n * -D))
                if tool.Volume() <= 1e-6:
                    continue
            before = body.Volume()
            r = _valid(lambda tol: body.cut(tool, tol=tol) if not inside else body.fuse(tool, tol=tol), 'hand-built round')
            dv = abs(r.Volume() - before)
            if len(r.Solids()) != 1 or dv > tool.Volume() * 1.02 + 1e-3 or dv < 1e-6:
                if os.environ.get('OAK_ROUND_LOG'):
                    sys.stderr.write(f'[block round] not kept: {len(r.Solids())} solids, volume change {dv:.3f} of {tool.Volume():.3f}\n')
                continue
            return r
        return None
    except Exception:
        return None


def _swept(body, kind, size, e):
    try:
        fs = [f for f in body.Faces() if any(e.isSame(x) for x in f.Edges())]
        if len(fs) != 2:
            return None
        path = cq.Wire.assembleEdges([e])   # the cross-section is drawn where the path starts
        P = path.startPoint()
        T = path.tangentAt(0).normalized()
        ds, ns = [], []
        for f in fs:
            n = f.normalAt(P)
            n = (n - T * n.dot(T)).normalized()
            d = T.cross(n).normalized()
            # the side of the edge the face lies on
            if f.distance(cq.Vertex.makeVertex(*(P + d * 0.05).toTuple())) > f.distance(cq.Vertex.makeVertex(*(P - d * 0.05).toTuple())):
                d = d * -1
            ns.append(n); ds.append(d)
        c0 = ns[0].dot(ns[1])
        if abs(c0) > 0.985:   # faces that meet (almost) flat: nothing to round
            return None
        q = P + (ds[0] + ds[1]) * 0.05
        outside = body.isInside(q, 1e-4)   # material between the faces: an outside edge, cut away
        sg = -1 if outside else 1
        if kind == 'round':
            c = P + (ns[0] + ns[1]) * (sg * size / (1 + c0))
            t1, t2 = c - ns[0] * (sg * size), c - ns[1] * (sg * size)
            bis = (ns[0] + ns[1]).normalized()
            m = c - bis * (sg * size)
            wire = cq.Wire.assembleEdges([cq.Edge.makeLine(P, t1), cq.Edge.makeThreePointArc(t1, m, t2), cq.Edge.makeLine(t2, P)])
        else:
            t1, t2 = P + ds[0] * size, P + ds[1] * size
            wire = cq.Wire.makePolygon([P, t1, t2], close=True)
        # the round must end on its two faces (one too big for them would cut a shape that is no round)
        far = path.endPoint() - P if e.geomType() == 'LINE' else cq.Vector(0, 0, 0)
        for f, t in ((fs[0], t1), (fs[1], t2)):
            for at in (t, t + far):
                if f.distance(cq.Vertex.makeVertex(at.x, at.y, at.z)) > 0.05:
                    return None
        if e.geomType() == 'LINE':
            tool = cq.Solid.extrudeLinear(cq.Face.makeFromWires(wire), path.endPoint() - P)
        else:
            tool = cq.Solid.sweep(wire, [], path, True, True)
        if not tool.isValid() or tool.Volume() <= 1e-6:
            return None
        before = body.Volume()
        r = _valid(lambda tol: body.cut(tool, tol=tol) if outside else body.fuse(tool, tol=tol), 'hand-built round')
        dv = abs(r.Volume() - before)
        if len(r.Solids()) != 1 or dv > tool.Volume() * 1.5 + 1e-3 or dv < 1e-6:
            return None
        return r
    except Exception:
        return None


def _valid(op, what):
    """A join or cut that leaves a valid solid: as it is, then with the kernel's fuzzy tolerance of 0.001 and 0.01 mm
    (touching faces of neighbouring lofts were not always taken as one), merged faces kept only while valid."""
    for tol in (None, 1e-3, 1e-2):
        try:
            r = op(tol)
        except Exception:
            continue
        for x in (r.clean(), r):
            try:
                if x.isValid():
                    return _solid(x)
            except Exception:
                pass
    raise CadError(f'the {what} did not give a valid solid, so it was left out')


def _solid(shape):
    """One solid when the result is one, so later steps (rounds, measuring) see a plain body."""
    try:
        sols = shape.Solids()
        full = [s for s in sols if abs(s.Volume()) > 1e-6]   # 2.221: a cut can leave solids of no volume beside the part
        if len(full) == 1:
            return full[0]
        if full and len(full) < len(sols):
            return cq.Compound.makeCompound(full)
    except Exception:
        pass
    return shape


# ---- 2.205: steps added to a part Oakbloom built from a scan -------------------------------------------------------
# The scan's shape comes out of its own design script; what the user asks for afterwards (a hole, a cut, a boss) is kept
# in that script as ADDED, a list of [step, values, named values], and built on the finished solid each time the script runs.
ADDED_SOLID = ('extrude', 'hole', 'pattern', 'fillet', 'chamfer', 'loft')


# 2.206: a step added on a wall follows that wall when a size moves it. With the step is kept which wall it sits on:
# {'on': [k, m, t]}: of the m flat faces square to its direction that the line through it passes, number k, t mm from
# it. When the part is built again and that line still passes m such faces, the step moves by as much as face k did.
def added_walls(bodies, p, n):
    """Where the line through p along n passes flat faces square to n: their places along n, from p, in order."""
    out = []
    for b in bodies:
        for f in b.Faces():
            fn = f.normalAt()
            if f.geomType() != 'PLANE' or abs(abs(fn.dot(n)) - 1.0) > 1e-6:
                continue
            t = (f.Center() - p).dot(fn) / fn.dot(n)         # (where the line meets the face's plane: a build can stand a hundredth of a degree turned)
            q = p + n * t
            if f.distance(cq.Vertex.makeVertex(q.x, q.y, q.z)) < 1e-4:
                out.append(t)
    return sorted(out)


def added_at(d, name, args, kw):
    """(point, direction) a solid step's wall is looked for along: a hole's place and the way it is drilled, the middle
    of an extrude's sketch and its plane's direction. None for a step that has neither."""
    try:
        if name == 'hole':
            al = kw.get('along') if kw.get('along') is not None else args[3] if len(args) > 3 else None
            return None if al is None else (cq.Vector(*(args[0] if args else kw['position'])), cq.Vector(*al).normalized())
        if name == 'extrude':
            sk = d.sketches[args[0] if args else kw['sketch']]
            pts = [q for _, it in sk['items'] for q in (it.get('points') or ([it['center']] if it.get('center') is not None else []))]
            if pts:
                pl = d.plane_of(sk)
                return pl.toWorldCoords((sum(q[0] for q in pts) / len(pts), sum(q[1] for q in pts) / len(pts))), pl.zDir
    except Exception:
        pass
    return None


def added_on(d, name, args, kw):
    """What is kept with a new step so that it follows its wall, or None (a step that sits on no flat wall)."""
    at = added_at(d, name, args, kw)
    ts = added_walls(d.bodies, *at) if at else []
    near = [i for i, t in enumerate(ts) if abs(t) < 0.06]
    if not near:
        return None
    k = min(near, key=lambda i: abs(ts[i]))
    return {'on': [k, len(ts), round(ts[k], 6)]}


def added_moved(steps, moved):
    """The steps with what added_run moved (d.moved: [solid step, mm]) written into them: a hole's place, a sketch's offset."""
    out, n, by = [list(x) for x in steps], 0, dict((int(i), float(sh)) for i, sh in moved or [])
    for x in out:
        if x[0] not in ADDED_SOLID:
            continue
        n += 1
        sh = by.get(n)
        if not sh:
            continue
        name, args, kw = x[0], list(x[1]), dict(x[2])
        if name == 'hole':
            al = kw.get('along') if kw.get('along') is not None else args[3]
            m = math.sqrt(sum(float(q) ** 2 for q in al)) or 1.0
            pos = [round(float(a) + sh * float(b) / m, 6) for a, b in zip(args[0] if args else kw['position'], al)]
            if args:
                args[0] = pos
            else:
                kw['position'] = pos
        elif name == 'extrude':
            sk = args[0] if args else kw['sketch']
            for y in out:
                if y[0] == 'sketch' and (y[1][0] if y[1] else y[2].get('name')) == sk:
                    a2, k2 = list(y[1]), dict(y[2])
                    if len(a2) > 2:
                        a2[2] = round(float(a2[2]) + sh, 6)
                    else:
                        k2['offset'] = round(float(k2.get('offset', 0.0)) + sh, 6)
                    y[1], y[2] = a2, k2
        x[1], x[2] = args, kw
    return out


def added_run(d, steps):
    """The steps on the design d, in order. Returns the numbers (from 1) of the solid steps that changed nothing.
    d.moved: [solid step, mm] for each step that moved with its wall."""
    missed, n, d.moved = [], 0, []
    follow = 'addfollow' not in os.environ.get('OAK_OFF', '')
    for st in steps:
        name, args, kw = st[0], st[1], st[2]
        on = st[3].get('on') if len(st) > 3 and isinstance(st[3], dict) else None
        if name not in ('sketch', 'line', 'circle', 'rectangle', 'spline') + ADDED_SOLID:
            raise CadError(f'{name!r} is no step')
        solid = name in ADDED_SOLID
        n += solid
        back = None
        if solid and on and follow:
            at = added_at(d, name, args, kw)
            ts = added_walls(d.bodies, *at) if at else []
            sh = ts[on[0]] - on[2] if len(ts) == on[1] else 0.0
            if abs(sh) > 0.005:                              # (less is the build's own hair: the step is rooted against that)
                if name == 'hole':
                    p_ = at[0] + at[1] * sh
                    args, kw = ([[p_.x, p_.y, p_.z]] + list(args[1:]), kw) if args else (args, dict(kw, position=[p_.x, p_.y, p_.z]))
                else:
                    back = d.sketches[args[0] if args else kw['sketch']]
                    back['offset'] += sh
                d.moved.append([n, round(sh, 6)])
        v0, d.missed = (sum(b.Volume() for b in d.bodies), False)
        try:
            getattr(d, name)(*args, **kw)
        finally:
            if back is not None:
                back['offset'] -= d.moved[-1][1]
        if solid and (d.missed or abs(sum(b.Volume() for b in d.bodies) - v0) < 1e-3 and name in ('extrude', 'hole', 'pattern', 'loft')):
            missed.append(n)
    return missed


def added_whole(d):
    """The part with its added steps: one valid solid, or an error that says what it is."""
    w = d.shape()
    n = len(w.Solids())
    if len(d.bodies) != 1 or n != 1:
        raise CadError(f'the part would be {max(n, len(d.bodies))} separate pieces')
    if not w.isValid():
        raise CadError('the part would not be a valid solid')
    return _solid(w)


def added_write(w, stem):
    """<stem>.step and <stem>.stl again, the STL with the note Oakbloom keeps in its first 80 bytes."""
    import struct
    w.exportStep(stem + '.step')
    head = b''
    try:
        with open(stem + '.stl', 'rb') as f:
            head = f.read(80)
    except OSError:
        pass
    v, t = w.tessellate(0.03, 0.2)
    out = [head.ljust(80, b' ')[:80], struct.pack('<I', len(t))]
    for a, b, c in t:
        a, b, c = v[a], v[b], v[c]
        n = (b - a).cross(c - a)
        m = n.Length or 1.0
        out.append(struct.pack('<12fH', n.x / m, n.y / m, n.z / m, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, 0))
    with open(stem + '.stl', 'wb') as f:
        f.write(b''.join(out))


def added_onto(stem, steps):
    """A design script's last step: the steps in ADDED on the part it has just written, and its files written again."""
    d = Design()
    d.weld = True
    d.bodies = [_solid(cq.importers.importStep(stem + '.step').val())]
    missed = added_run(d, steps)
    w = added_whole(d)
    added_write(w, stem)
    if d.moved:                                              # (2.206: Oakbloom reads this line and writes the new places into ADDED)
        print('added steps moved with their walls: ' + repr(d.moved))
    return w, missed


def fmt(p):
    return '[' + ', '.join(f'{v:.2f}' for v in p) + ']'
