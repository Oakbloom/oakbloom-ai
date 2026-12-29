"""A turned part from its scan (2.143): a part that is round about one axis (a knob, a bush, a wheel, a cap) is no set
of levels and outlines seen from three sides: its design is ONE half section spun about the axis, and then cuts along
the axis that often repeat around it (grip cuts, flats, a hexagon pocket).

How: the axis is the main axis that most of the surface is round about. The scan is cut by half planes through the
axis all the way round (a stack of half sections). A cell of the half section that is material at most angles is the
spun body; outside the last such cell the body runs out to where any material is (grip cuts are cut INTO the full
round, as one would draw it). What the spun body has and the scan has not, standing along the axis, is a cut: its
wall points in the scan give a round cut (one circle), a flat (one line) or a pocket of straight walls; equal cuts
evenly spaced about the axis are made exactly equal and exactly evenly spaced.
Needs numpy and CadQuery only."""
import math
import os
import time

import numpy as np

SHARE = 0.55                                                 # this much of the surface must be round about the axis
K_ANG = 360                                                  # half planes round the axis
RES = 0.05                                                   # mm per cell of a half section


def _off(k):
    return k in os.environ.get('OAK_OFF', '').split(',')


def axis_fit(C, N, A):
    """(share of the surface round about z, the axis' place in xy): the lines along the side faces' normals pass
    through the axis."""
    nxy = np.hypot(N[:, 0], N[:, 1])
    side = nxy > 0.2
    if side.sum() < 20:
        return 0.0, np.zeros(2)
    t = np.c_[-N[side, 1], N[side, 0]] / nxy[side, None]
    w = A[side] * nxy[side]
    P = C[side, :2]
    c = np.zeros(2)
    for i in range(4):                                       # (what does not point at the axis is dropped)
        res = ((P - c) * t).sum(1)
        keep = np.abs(res) < max(0.3, 2.5 * np.median(np.abs(res))) if i else np.ones(len(res), bool)
        M = (t[keep] * w[keep, None]).T @ t[keep]
        b = (t[keep] * w[keep, None]).T @ (t[keep] * P[keep]).sum(1)
        try:
            c = np.linalg.solve(M, b)
        except Exception:
            return 0.0, np.zeros(2)
    res = np.abs(((P - c) * t).sum(1))
    return float(((A[side] * (res < 0.25)).sum() + A[np.abs(N[:, 2]) > 0.98].sum()) / A.sum()), c


def centre_fix(xy, c):
    """The axis' place from where the surface LIES, not from which way its triangles look (a rough scan's triangles look
    every way): the circle through the points of the round wall that holds most of them."""
    for _ in range(3):
        r = np.hypot(*(xy - c).T)
        e = np.arange(0.0, r.max() + 0.2, 0.1)
        h, _e = np.histogram(r, bins=e)
        h = h / np.maximum(e[:-1] + 0.05, 0.5)               # (per mm of circumference: a wall, not a flat face's ring)
        r0 = e[int(np.argmax(np.convolve(h, np.ones(3), 'same')))] + 0.05
        on = np.abs(r - r0) < 0.4
        if on.sum() < 50 or r0 < 0.5:
            return c
        A = np.c_[2 * xy[on], np.ones(on.sum())]
        sol = np.linalg.lstsq(A, (xy[on] ** 2).sum(1), rcond=None)[0]
        if math.hypot(*(sol[:2] - c)) > 1.0:
            return c
        c = sol[:2]
    return c


def round_share(V, c):
    """How much of the part's material is the same all round the axis (z, through c): of the half section's cells that
    hold material at some angle, the share (by the volume they sweep) that hold it at nine angles in ten."""
    V = V.copy()
    V[:, :, :2] -= c
    occ, _ = polar(V, 72, 0.2)
    o = occ.mean(0)
    r = (np.arange(o.shape[1]) + 0.5)[None]
    return float((r * (o >= 0.9)).sum() / max((r * (o >= 0.1)).sum(), 1e-9))


def polar(V, K=K_ANG, res=RES):
    """The mesh (triangles, axis along z through the origin) as material yes/no in [half plane, height, radius]."""
    rmax = np.hypot(V[..., 0], V[..., 1]).max() + 0.5
    z0, z1 = V[..., 2].min() - 0.5, V[..., 2].max() + 0.5
    W, H = int(math.ceil(rmax / res)), int(math.ceil((z1 - z0) / res))
    occ = np.zeros((K, H, W), bool)
    for k in range(K // 2):
        th = 2 * math.pi * k / K
        cs, sn = math.cos(th), math.sin(th)
        x = V[..., 0] * cs + V[..., 1] * sn
        y = -V[..., 0] * sn + V[..., 1] * cs
        s = y > 0
        cr = s.any(1) & ~s.all(1)
        xs, ys, zs = x[cr], y[cr], V[..., 2][cr]
        segs = []
        for i in range(3):
            j = (i + 1) % 3
            m = (ys[:, i] > 0) != (ys[:, j] > 0)
            tt = np.where(m, ys[:, i] / np.where(m, ys[:, i] - ys[:, j], 1.0), np.nan)
            segs.append(np.stack([xs[:, i] + tt * (xs[:, j] - xs[:, i]), zs[:, i] + tt * (zs[:, j] - zs[:, i])], 1))
        segs = np.stack(segs, 1)                             # per triangle three places, two of them real
        idx = np.argsort(np.isnan(segs[..., 0]), axis=1)[:, :2]
        pq = np.take_along_axis(segs, idx[:, :, None], 1)
        za, zb = pq[:, 0, 1], pq[:, 1, 1]
        i0 = np.ceil((np.minimum(za, zb) - z0) / res - 0.5).astype(int)
        i1 = np.floor((np.maximum(za, zb) - z0) / res - 0.5).astype(int)
        cnt = np.maximum(i1 - i0 + 1, 0)
        if not cnt.sum():
            continue
        rep = np.repeat(np.arange(len(cnt)), cnt)
        rows = np.arange(cnt.sum()) - np.repeat(np.cumsum(cnt) - cnt, cnt) + np.repeat(i0, cnt)
        zz = z0 + (rows + 0.5) * res
        tq = (zz - za[rep]) / np.where(zb[rep] != za[rep], zb[rep] - za[rep], 1.0)
        xx = pq[rep, 0, 0] + tq * (pq[rep, 1, 0] - pq[rep, 0, 0])
        okr = (rows >= 0) & (rows < H)
        rows, xx = rows[okr], xx[okr]
        for half, sg in ((k, 1.0), (k + K // 2, -1.0)):
            sel = sg * xx > 0
            col = np.clip(np.round(sg * xx[sel] / res).astype(int), 0, W)
            tog = np.zeros((H, W + 1), np.int32)
            np.add.at(tog, (rows[sel], col), 1)              # (a cell is material when an odd number of walls lie beyond it)
            occ[half] = (np.cumsum(tog[:, ::-1], axis=1)[:, ::-1] % 2)[:, 1:].astype(bool)
    v = occ.view(np.int8)                                    # (a half plane that slips through a gap in the mesh is outvoted by
    occ = (v + np.roll(v, 1, 0) + np.roll(v, -1, 0)) >= 2    # its two neighbours)
    return occ, z0


def _peaks(v, w, step=0.02, minw=1.0, gap=0.3):
    if not len(v):
        return []
    e = np.arange(v.min() - step, v.max() + 2 * step, step)
    h, _ = np.histogram(v, bins=e, weights=w)
    h = np.convolve(h, np.ones(5), 'same')
    out = []
    for i in np.argsort(-h):
        if h[i] < minw:
            break
        zc = e[i] + step / 2
        if all(abs(zc - q) > gap for q in out):
            sel = np.abs(v - zc) < 0.08
            out.append(float((v[sel] * w[sel]).sum() / w[sel].sum()))
    return sorted(out)


def _dp(pts, tol):
    pts = np.asarray(pts, float)
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    d = b - a
    L = math.hypot(*d)
    dist = np.abs((pts[:, 0] - a[0]) * d[1] - (pts[:, 1] - a[1]) * d[0]) / L if L > 1e-9 else np.hypot(*(pts - a).T)
    i = int(dist.argmax())
    if dist[i] <= tol:
        return np.array([a, b])
    return np.r_[_dp(pts[:i + 1], tol)[:-1], _dp(pts[i:], tol)]


def profile(o, LZ, LR):
    """One outline of the half section (r, z) as corners and pieces: 'H' a flat face at a height the scan's own flat
    faces give, 'V' a round wall at a radius its round faces give, 'S' a cone, 'A' a round."""
    o = np.asarray(o, float)
    if math.hypot(*(o[0] - o[-1])) < 1e-9:
        o = o[:-1]
    o = np.roll(o, -int(np.argmax(o[:, 0] + o[:, 1])), 0)    # (begins at a corner)
    half = len(o) // 2
    q = np.r_[_dp(o[:half + 1], 0.12)[:-1], _dp(np.r_[o[half:], o[:1]], 0.12)[:-1]]
    edges = []
    for i in range(len(q)):
        a, b = q[i], q[(i + 1) % len(q)]
        d = b - a
        L = float(math.hypot(*d))
        if L < 1e-6:
            continue
        ang = abs(math.degrees(math.atan2(d[1], d[0]))) % 180
        mid = (a + b) / 2
        if min(ang, 180 - ang) < 8:
            zs = [z for z in LZ if abs(z - mid[1]) < 0.3]
            edges.append(['H', min(zs, key=lambda z: abs(z - mid[1])) if zs else float(mid[1]), L, a, b])
        elif abs(ang - 90) < 8:
            rs = [r for r in LR + [0.0] if abs(r - mid[0]) < 0.3]
            edges.append(['V', min(rs, key=lambda r: abs(r - mid[0])) if rs else float(mid[0]), L, a, b])
        else:
            edges.append(['S', None, L, a, b])
    j = 0
    while len(edges) > 1 and j < len(edges):                 # runs of one line are one piece
        e, f = edges[j], edges[(j + 1) % len(edges)]
        if e[0] == f[0] and e[0] in 'HV' and abs(e[1] - f[1]) < 1e-9:
            e[2] += f[2]
            e[4] = f[4]
            edges.pop((j + 1) % len(edges))
        else:
            j += 1
    n = len(edges)
    if not any(e[0] != 'S' for e in edges):
        raise ValueError('a half section without a flat face or a round wall')
    start = next(k for k in range(n) if edges[k][0] != 'S')
    order = [(start + k) % n for k in range(n)]
    line0 = lambda e: (np.array([0.0, e[1]]), np.array([1.0, 0.0])) if e[0] == 'H' else (np.array([e[1], 0.0]), np.array([0.0, 1.0]))
    dist = lambda p, q_, d: abs((p[0] - q_[0]) * d[1] - (p[1] - q_[1]) * d[0])
    out, k = [], 0
    while k < n:                                             # slanted runs between straight pieces: the blur of a sharp
        e = edges[order[k]]                                  # corner, a cone, or a round
        if e[0] != 'S':
            out.append(e)
            k += 1
            continue
        run = []
        while k < n and edges[order[k]][0] == 'S':
            run.append(edges[order[k]])
            k += 1
        (p1, d1), (p2, d2) = line0(out[-1]), line0(edges[order[k % n]])
        den = d1[0] * d2[1] - d1[1] * d2[0]
        vs = np.array([r[3] for r in run[1:]] + [(r[3] + r[4]) / 2 for r in run])
        off = max(min(dist(v, p1, d1), dist(v, p2, d2)) for v in vs) if abs(den) > 1e-6 else 9.0
        if off <= 0.35:
            continue
        a, b = run[0][3], run[-1][4]
        def meet(e_s, pd):                                   # where a slanted piece's line meets a straight piece's
            d_ = e_s[4] - e_s[3]
            den_ = d_[0] * pd[1][1] - d_[1] * pd[1][0]
            return None if abs(den_) < 1e-6 else e_s[3] + ((pd[0][0] - e_s[3][0]) * pd[1][1] - (pd[0][1] - e_s[3][1]) * pd[1][0]) / den_ * d_
        ia, ib = int(np.argmin(np.hypot(*(o - a).T))), int(np.argmin(np.hypot(*(o - b).T)))
        pts = o[ia:ib + 1] if ib > ia else np.r_[o[ia:], o[:ib + 1]]      # the outline's own cells along the run
        if len(pts) >= 8 and len(pts) < len(o) // 2:
            sol = np.linalg.lstsq(np.c_[2 * pts, np.ones(len(pts))], (pts ** 2).sum(1), rcond=None)[0]
            cc = sol[:2]
            rr = math.sqrt(max(1e-9, sol[2] + cc @ cc))
            chord = np.abs((pts[:, 0] - a[0]) * (b - a)[1] - (pts[:, 1] - a[1]) * (b - a)[0]) / max(math.hypot(*(b - a)), 1e-9)
            if np.abs(np.hypot(*(pts - cc).T) - rr).max() < 0.09 and rr < 40 and chord.max() > 0.15:     # a round, not a cone or a V
                mid = pts[len(pts) // 2]
                out.append(['A', None, 0.0, a, b, cc + (mid - cc) / math.hypot(*(mid - cc)) * rr])
                continue
        if len(run) >= 2 and run[-1][2] < 1.2:               # a short last piece before a straight one: the blur of the corner
            q_ = meet(run[-2], (p2, d2))                     # where the piece before it meets that straight piece
            if q_ is not None and math.hypot(*(q_ - run[-1][3])) < 0.8 and math.hypot(*(q_ - run[-1][4])) < 0.8:
                run.pop()
        if len(run) >= 2 and run[0][2] < 1.2:
            q_ = meet(run[1], (p1, d1))
            if q_ is not None and math.hypot(*(q_ - run[0][3])) < 0.8 and math.hypot(*(q_ - run[0][4])) < 0.8:
                run.pop(0)
        out.extend(run)
    edges = out
    n = len(edges)

    def line_of(e):
        if e[0] in 'HV':
            return line0(e)
        d = e[4] - e[3]
        return e[3], d / math.hypot(*d)
    pts = []
    for j in range(n):                                       # the corner before each piece
        e0, e1 = edges[j - 1], edges[j]
        if e0[0] == 'A' and e1[0] == 'A':
            pts.append(e1[3])
            continue
        if e0[0] == 'A' or e1[0] == 'A':
            arc, oth = (e0, e1) if e0[0] == 'A' else (e1, e0)
            q_ = arc[4] if arc is e0 else arc[3]
            p_, d_ = line_of(oth)
            pts.append(p_ + d_ * float((q_ - p_) @ d_))
            continue
        (p1, d1), (p2, d2) = line_of(e0), line_of(e1)
        den = d1[0] * d2[1] - d1[1] * d2[0]
        if abs(den) < 1e-6:
            pts.append(e1[3])
            continue
        t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den
        pts.append(p1 + t * d1)
    return np.array(pts), edges


def spin(cq, pts, edges):
    pts = pts.copy()
    pts[:, 0] = np.maximum(pts[:, 0], 0.0)
    w = cq.Workplane('XZ').moveTo(float(pts[0][0]), float(pts[0][1]))
    cur = pts[0]
    for j, e in enumerate(edges):
        q = pts[(j + 1) % len(pts)]
        if math.hypot(*(q - cur)) < 1e-4:
            continue
        w = w.threePointArc((float(e[5][0]), float(e[5][1])), (float(q[0]), float(q[1]))) if e[0] == 'A' else w.lineTo(float(q[0]), float(q[1]))
        cur = q
    return w.close().revolve(360, (0, 0, 0), (0, 1, 0)).val()


def section(occ, filled=None):
    """The half section that is spun: material at most angles, and see the lines below. filled gets (first row, row after the
    last, radius in cells) of each hole on the axis that was filled for a cut of its own shape."""
    K, H, W = occ.shape
    o = occ.mean(0)
    maj = o >= 0.5
    last = np.where(maj.any(1), W - 1 - np.argmax(maj[:, ::-1], axis=1), -1)
    shell = (np.arange(W)[None] > last[:, None]) & (o >= 0.1)            # outside the last such cell: out to where material
    full = (o * shell).sum(1) >= 0.25 * np.maximum(shell.sum(1), 1)      # is, when a quarter of that ring is material (grip
    sec = maj | (shell & full[:, None])                                  # cuts in a full round; a few ribs are added instead)
    if not _off('turnbore'):                                 # a hole on the axis whose wall is not round (a hexagon, a D):
        mix = (o >= 0.15) & (o <= 0.7)                       # the spun body is solid there, and the hole is a cut of its own shape
        rows_, rad_, clr_ = [], [], []
        for h in range(H):
            w = 0
            while w < W and o[h, w] < 0.15:
                w += 1
            w1 = w
            while w1 < W and mix[h, w1]:
                w1 += 1
            rows_.append(w1 if w1 - w >= 3 and w1 < W and maj[h, w1] else 0)
            clr_.append(w)
            rad_.append(w1 if w1 > w and o[h, w:w1].mean() < 0.5 else w)     # (a few lugs in a round hole: its wall; else what is clear)
        rows_ = np.array(rows_)
        h = 0
        while h < H:
            if not rows_[h]:
                h += 1
                continue
            h1 = h
            while h1 < H and rows_[h1]:
                h1 += 1
            if h1 - h >= 10:
                for q in range(h, h1):
                    sec[q, :rows_[q]] = True
                if filled is not None:
                    # (as wide all along it: a hole ACROSS the axis is clear there too, over a circle)
                    filled.append((h, h1, float(np.median(rad_[h:h1])), float(np.percentile(clr_[h:h1], 10)) >= 0.85 * float(np.median(clr_[h:h1]))))
            h = h1
    return sec


def _wrap_components(L, mask):
    """Numbered pieces of a [angle, radius] picture, the first and the last angle being neighbours."""
    lab, n = L.components(np.where(mask, 0, -1))
    par = list(range(n))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for w in np.flatnonzero(mask[0] & mask[-1]):
        a, b = find(int(lab[0, w])), find(int(lab[-1, w]))
        if a != b:
            par[max(a, b)] = min(a, b)
    root = np.array([find(i) for i in range(n)] + [-1])
    return np.where(lab >= 0, root[lab], -1)


def _line_fit(xy, wt):
    mu = (xy * wt[:, None]).sum(0) / wt.sum()
    ev, evec = np.linalg.eigh(((xy - mu) * wt[:, None]).T @ (xy - mu) / wt.sum())
    return mu, evec[:, 1], evec[:, 0], math.sqrt(max(ev[0], 0.0)), math.sqrt(max(ev[1], 0.0))


def _corner(a, b):
    """Where piece a ends and piece b begins (lines and arcs of an outline, each with its raw ends v0, v1)."""
    raw = (np.asarray(a['v1'], float) + np.asarray(b['v0'], float)) / 2
    la, lb = a['kind'] == 'line', b['kind'] == 'line'
    if la and lb:
        (p1, d1), (p2, d2) = (np.asarray(a['p'], float), np.asarray(a['d'], float)), (np.asarray(b['p'], float), np.asarray(b['d'], float))
        den = d1[0] * d2[1] - d1[1] * d2[0]
        if abs(den) < 0.05:
            return raw
        return p1 + ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den * d1
    if la or lb:
        ln, ar = (a, b) if la else (b, a)
        p, d, c = np.asarray(ln['p'], float), np.asarray(ln['d'], float), np.asarray(ar['c'], float)
        t0 = float((c - p) @ d)
        h2 = ar['r'] ** 2 - float(((p + t0 * d) - c) @ ((p + t0 * d) - c))
        if h2 < 0:
            return p + t0 * d
        return min((p + (t0 + sg * math.sqrt(h2)) * d for sg in (1, -1)), key=lambda q: math.hypot(*(q - raw)))
    c1, c2 = np.asarray(a['c'], float), np.asarray(b['c'], float)
    dd = math.hypot(*(c2 - c1))
    if dd < 1e-6 or dd > a['r'] + b['r'] or dd < abs(a['r'] - b['r']):
        return raw
    x = (dd ** 2 + a['r'] ** 2 - b['r'] ** 2) / (2 * dd)
    h = math.sqrt(max(a['r'] ** 2 - x ** 2, 0.0))
    u = (c2 - c1) / dd
    return min((c1 + x * u + sg * h * np.array([-u[1], u[0]]) for sg in (1, -1)), key=lambda q: math.hypot(*(q - raw)))


def outline(prims):
    """A closed outline's pieces as what a sketch needs: {'circle': (c, r)} or {'pts': corners, 'mid': per piece the
    point an arc passes through (None for a line)}. None when the pieces do not close."""
    if len(prims) == 1 and prims[0]['kind'] == 'circle':
        return {'circle': (np.asarray(prims[0]['c'], float), float(prims[0]['r']))}
    if len(prims) < 2 or any(q['kind'] not in ('line', 'arc') for q in prims):
        return None
    n = len(prims)
    pts = [_corner(prims[i - 1], prims[i]) for i in range(n)]
    mid = []
    for i, q in enumerate(prims):
        a, b = pts[i], pts[(i + 1) % n]
        if math.hypot(*(b - a)) < 0.02:
            return None
        if q['kind'] == 'line':
            mid.append(None)
            continue
        c = np.asarray(q['c'], float)
        raw = np.asarray(q['pts'], float) if 'pts' in q and len(q['pts']) else np.array([q['v0'], q['v1']], float)
        m = raw[len(raw) // 2] if len(raw) > 2 else (a + b) / 2 + 1e-3
        v = m - c
        mid.append(c + v / max(math.hypot(*v), 1e-9) * q['r'])
    return {'pts': np.array(pts), 'mid': mid}


def feats_of(S, L, occ, sec, z0, P, N, A, LZ, LR, add=False, log=lambda s: None):
    """Cuts (add=False): what the spun section has and the scan has not, standing along the axis. Adds (add=True):
    material the scan has where the spun section has none (ribs, spokes, the flat of a D hole). Each {'kind': 'cyl' c r |
    'flat' p n | 'shape' out (an outline, see outline()), lo, hi, and for a shape ra, rb: the radii it lies between}.
    Returns (them, how many were seen and not read)."""
    K, H, W = occ.shape
    res = RES
    gone = (~S.dilate(sec, 2))[None] & occ if add else S.erode(sec, 2)[None] & ~occ
    mask = gone.sum(1) * res >= 0.5
    lab = _wrap_components(L, mask)
    rr = (np.arange(W) + 0.5) * res
    cell = rr * (2 * math.pi / K) * res                      # mm2 of a plan cell at each radius
    th = np.arange(K) * 2 * math.pi / K
    r_p = np.hypot(P[:, 0], P[:, 1])
    k_p = np.round(np.arctan2(P[:, 1], P[:, 0]) / (2 * math.pi / K)).astype(int) % K
    w_p = np.clip((r_p / res).astype(int), 0, W - 1)
    h_p = np.clip(((P[:, 2] - z0) / res).astype(int), 0, H - 1)
    here = ~S.dilate(sec, 1)[h_p, w_p] if add else S.erode(sec, 1)[h_p, w_p]
    wall, slant = here & (np.abs(N[:, 2]) < 0.3), here & (np.abs(N[:, 2]) >= 0.3) & (np.abs(N[:, 2]) <= 0.95)
    out, lost = [], 0
    zrow = z0 + (np.arange(H) + 0.5) * res
    sig = 0.0                                                # how rough the scan is: how far its round walls lie from their radius
    if LR:
        dr = np.abs(r_p[:, None] - np.array(LR)[None]).min(1)
        if (dr < 0.15).sum() > 200:
            sig = 1.48 * float(np.median(dr[dr < 0.15]))
    t_line, t_rms, t_max = max(0.04, 2.0 * sig), max(0.06, 2.0 * sig), max(0.25, 6.0 * sig)
    snap = lambda z, to, tol=0.25: min(to, key=lambda q: abs(q - z)) if to and min(abs(q - z) for q in to) < tol else float(z)
    for c in np.unique(lab[lab >= 0]):
        m = lab == c
        area = float((m * cell[None]).sum())
        if area < (0.3 if add else 1.0):
            continue
        v = gone & m[:, None, :]
        cnt = v.sum((0, 2))
        rows = np.flatnonzero(cnt)
        rows = rows[cnt[rows] >= 0.3 * np.median(cnt[rows])]
        lo, hi = zrow[rows.min()] - res / 2, zrow[rows.max()] + res / 2
        # a cut's end is open when no material stands beyond it where the cut is (it runs out of the part, through a chamfer too)
        open_lo = not add and ((occ[:, :rows.min()].sum(1) * res)[m] >= 0.3).mean() < 0.2
        open_hi = not add and ((occ[:, rows.max() + 1:].sum(1) * res)[m] >= 0.3).mean() < 0.2
        lo, hi = (z0 if open_lo else snap(lo, LZ)), (z0 + H * res if open_hi else snap(hi, LZ))
        if hi - lo < 0.3:
            continue
        ccnt = v.sum((0, 1))
        cols = np.flatnonzero(ccnt)
        cols = cols[ccnt[cols] >= 0.3 * np.median(ccnt[cols])]
        mid = rows[len(rows) // 4:max(len(rows) // 4 + 1, 3 * len(rows) // 4)]
        full = lambda w: bool(0 <= w < W and sec[mid, w].mean() > 0.5)       # (material of the spun body at this radius)
        ra, rb = cols.min() * res, (cols.max() + 1) * res
        ra0, rb0 = ra, rb
        in_a, in_b = full(cols.min() - 4), full(cols.max() + 4)
        if add:                                              # an add runs a little into the material it stands on
            ra, rb = (ra - 0.35 if in_a else snap(ra, LR, 0.2)), (rb + 0.35 if in_b else snap(rb, LR, 0.2))
        else:                                                # a cut runs out into the open
            ra, rb = (snap(ra, LR, 0.2) if in_a else ra - 1.0), (snap(rb, LR, 0.2) if in_b else rb + 1.0)
        ra = max(ra, 0.0)
        if add:                                              # (and into what it stands on along the axis)
            if rows.min() >= 4 and sec[rows.min() - 4, cols].mean() > 0.5:
                lo -= 0.2
            if rows.max() + 4 < H and sec[rows.max() + 4, cols].mean() > 0.5:
                hi += 0.2
        md = m.copy()
        for s in range(1, 4):                                # the piece grown by three cells: its walls lie at its border
            md |= np.roll(m, s, 0) | np.roll(m, -s, 0)
        md = md | np.c_[md[:, 3:], np.zeros((K, 3), bool)] | np.c_[np.zeros((K, 3), bool), md[:, :-3]]
        inz = md[k_p, w_p] & (P[:, 2] > lo - 0.1) & (P[:, 2] < hi + 0.1)
        sel = wall & inz
        if A[sel].sum() < 0.6 * (A[sel].sum() + A[slant & inz].sum()):
            lost += 1                                        # its walls do not stand along the axis: no cut along it
            continue
        kk, ww = np.nonzero(m)
        vxy = np.c_[rr[ww] * np.cos(th[kk]), rr[ww] * np.sin(th[kk])]     # its cells, in plan
        f = {'lo': float(lo), 'hi': float(hi), 'area': area, 'add': add, 'vol': float((v.sum(1) * cell[None]).sum() * res)}
        xy, wt = P[sel, :2], A[sel]
        got = None
        if sel.sum() >= 12 and not add:
            mu, d1, nrm, s0, s1 = _line_fit(xy, wt)
            if s0 < t_line and s1 > 0.5 and not (in_a and in_b):
                got = {'kind': 'flat', 'p': mu, 'n': nrm if float(np.median((vxy - mu) @ nrm)) > 0 else -nrm}
            else:
                cc, r, rms, mx = S.fit_circle(xy)
                if rms < t_rms and mx < t_max and r < 300 and (np.hypot(*(vxy - cc).T) < r).mean() > 0.9:
                    got = {'kind': 'cyl', 'c': cc, 'r': float(r)}
        if got is None:                                      # its own outline, drawn on out past the radii it lies between
            ext, exy = m, vxy
            lo2 = exy.min(0) - 0.5
            n2 = np.ceil((exy.max(0) + 0.5 - lo2) / res).astype(int)
            pr = None
            if n2.max() < 4000:
                gy, gx = np.mgrid[0:n2[1], 0:n2[0]]
                X, Y = lo2[0] + (gx + 0.5) * res, lo2[1] + (gy + 0.5) * res
                kq = np.round(np.arctan2(Y, X) / (2 * math.pi / K)).astype(int) % K
                wq = (np.hypot(X, Y) / res).astype(int)
                polys = S.polys_of((wq < W) & ext[kq, np.minimum(wq, W - 1)], lo2, res, min_area=0.2)
                pr = L.fit_chain(np.asarray(polys[0][0], float), True, res) if polys else None
            for q in pr or []:                               # each straight wall on the scan's own points beside it
                if q['kind'] != 'line' or not len(xy):
                    continue
                p0, d0 = np.asarray(q['p'], float), np.asarray(q['d'], float)
                near = (np.abs((xy - p0) @ np.array([-d0[1], d0[0]])) < 0.3) & (np.abs((xy - p0) @ d0) < 0.5 * q['len'] + 0.2)
                if near.sum() >= 6:
                    mu, d1, _, s0, _ = _line_fit(xy[near], wt[near])
                    if abs(d1 @ d0) > 0.985 and s0 < 0.08:
                        q['p'], q['d'] = mu, (d1 if d1 @ d0 > 0 else -d1)
            for q in pr or []:                               # the ends towards and away from the axis are not walls: they are
                if q['kind'] == 'arc' and math.hypot(*np.asarray(q['c'], float)) < 0.3 + 0.1 * q['r']:   # the radii it lies
                    out_ = abs(q['r'] - rb0) < abs(q['r'] - ra0)                                          # between; drawn on past
                    q['c'], q['r'] = np.zeros(2), (q['r'] + 1.2 if out_ else max(q['r'] - 1.2, 0.3 * q['r']))
                    if 'pts' in q and len(q['pts']):
                        pp = np.asarray(q['pts'], float)
                        q['pts'] = pp / np.maximum(np.hypot(*pp.T), 1e-9)[:, None] * q['r']
                elif q['kind'] == 'line':
                    p0, d0 = np.asarray(q['p'], float), np.asarray(q['d'], float)
                    mid_ = (np.asarray(q['v0'], float) + np.asarray(q['v1'], float)) / 2
                    rm = math.hypot(*mid_)
                    if rm > 1e-6 and abs(d0 @ (mid_ / rm)) < 0.5 and min(abs(rm - ra0), abs(rm - rb0)) < 0.2 and q['len'] < 0.8 * rm:
                        out_ = abs(rm - rb0) < abs(rm - ra0)
                        sh = mid_ / rm * (1.2 if out_ else -min(1.2, 0.7 * rm))
                        q['p'], q['v0'], q['v1'] = p0 + sh, np.asarray(q['v0'], float) + sh, np.asarray(q['v1'], float) + sh
            o = outline(pr) if pr else None
            if o is not None:
                got = {'kind': 'shape', 'out': o, 'ra': float(ra), 'rb': float(rb)}
        if got is None:
            lost += 1
            continue
        out.append(dict(f, **got))
    return out, lost


def even(cuts, log=lambda s: None):
    """Equal cuts evenly spaced about the axis are exactly equal and exactly evenly spaced (their 'ring' tells how
    many); a pocket of n equal straight walls about the axis is a regular one."""
    for c in cuts:
        o = c.get('out')
        if c['kind'] == 'shape' and 'pts' in o and all(q is None for q in o['mid']) and not c['add']:
            p = o['pts']
            n = len(p)
            mids = (p + np.roll(p, -1, 0)) / 2
            d = np.hypot(*mids.T)
            a = np.sort(np.arctan2(mids[:, 1], mids[:, 0]))
            gaps = np.diff(np.r_[a, a[0] + 2 * math.pi])
            if n >= 3 and np.ptp(d) < 0.2 and np.abs(gaps - 2 * math.pi / n).max() < math.radians(4) and math.hypot(*p.mean(0)) < 0.2:
                a0 = math.atan2(np.sin(n * a).mean(), np.cos(n * a).mean()) / n       # (the mean turn of the pattern)
                R = float(d.mean()) / math.cos(math.pi / n)
                o['pts'] = np.array([[R * math.cos(a0 + (i + 0.5) * 2 * math.pi / n), R * math.sin(a0 + (i + 0.5) * 2 * math.pi / n)] for i in range(n)])
                c['regular'] = {'n': n, 'across': round(2 * float(d.mean()), 3)}
                c['ra'], c['rb'] = 0.0, R + 1.0
    shapes = [c for c in cuts if c['kind'] == 'shape' and 'regular' not in c]
    place = lambda c: (c['out']['circle'][0] if 'circle' in c['out'] else c['out']['pts'].mean(0))
    while shapes:                                            # equal shapes evenly spaced: the first one, turned
        c0 = shapes[0]
        k0 = (c0['add'], c0['ra'], c0['rb'], c0['lo'], c0['hi'], math.sqrt(c0['area']), math.hypot(*place(c0)))
        grp = [c for c in shapes if c['add'] == k0[0] and all(abs(a_ - b_) < 0.25 for a_, b_ in zip((c['ra'], c['rb'], c['lo'], c['hi'], math.sqrt(c['area']), math.hypot(*place(c))), k0[1:]))]
        shapes = [c for c in shapes if not any(c is g for g in grp)]
        n = len(grp)
        if n < 2:
            continue
        grp.sort(key=lambda c: math.atan2(*place(c)[::-1]))
        a = np.array([math.atan2(*place(c)[::-1]) for c in grp])
        gaps = np.diff(np.r_[a, a[0] + 2 * math.pi])
        if np.abs(gaps - 2 * math.pi / n).max() > math.radians(3):
            continue
        for i, c in enumerate(grp):
            c['ring'], c['turn'], c['of'] = n, i * 2 * math.pi / n, grp[0]
    todo = [c for c in cuts if c['kind'] in ('cyl', 'flat')]
    key = lambda c: (c['kind'], math.hypot(*c['c']) if c['kind'] == 'cyl' else abs(float(c['p'] @ c['n'])), c.get('r', 0.0), c['lo'], c['hi'])
    ang = lambda c: math.atan2(*(c['c'][::-1] if c['kind'] == 'cyl' else (-c['n'])[::-1]))
    while todo:
        k0 = key(todo[0])
        grp = [c for c in todo if key(c)[0] == k0[0] and all(abs(a - b) < 0.2 + 0.03 * c.get('r', 0.0) for a, b in zip(key(c)[1:], k0[1:]))]
        todo = [c for c in todo if not any(c is g for g in grp)]
        n = len(grp)
        if n < 2:
            continue
        grp.sort(key=ang)
        a = np.array([ang(c) for c in grp])
        gaps = np.diff(np.r_[a, a[0] + 2 * math.pi])
        if np.abs(gaps - 2 * math.pi / n).max() > math.radians(3):
            continue
        a0 = math.atan2(np.sin(n * a).mean(), np.cos(n * a).mean()) / n
        a0 += round((a[0] - a0) / (2 * math.pi / n)) * 2 * math.pi / n
        ks = np.array([key(c)[1:] for c in grp]).mean(0)
        for i, c in enumerate(grp):
            t = a0 + i * 2 * math.pi / n
            u = np.array([math.cos(t), math.sin(t)])
            if c['kind'] == 'cyl':
                c['c'], c['r'] = u * ks[0], float(ks[1])
            else:
                c['n'], c['p'] = -u, u * ks[0]
            c['lo'], c['hi'], c['ring'], c['grp'] = float(ks[2]), float(ks[3]), n, id(grp[0])
    return cuts


def tool(cq, c, far):
    """The body a cut takes away or an add brings."""
    h = c['hi'] - c['lo']
    wp = cq.Workplane('XY').workplane(offset=c['lo'])
    if c['kind'] == 'cyl':
        return wp.center(float(c['c'][0]), float(c['c'][1])).circle(c['r']).extrude(h).val()
    if c['kind'] == 'flat':
        p, n = c['p'], c['n']
        d = np.array([-n[1], n[0]])
        return wp.polyline([(float(q[0]), float(q[1])) for q in (p - far * d, p + far * d, p + far * d + far * n, p - far * d + far * n)]).close().extrude(h).val()
    o = c.get('of', c)['out']
    if 'circle' in o:
        b = wp.center(float(o['circle'][0][0]), float(o['circle'][0][1])).circle(o['circle'][1]).extrude(h).val()
    else:
        pts, w = o['pts'], wp.moveTo(float(o['pts'][0][0]), float(o['pts'][0][1]))
        for i, mid in enumerate(o['mid']):
            q = pts[(i + 1) % len(pts)]
            w = w.lineTo(float(q[0]), float(q[1])) if mid is None else w.threePointArc((float(mid[0]), float(mid[1])), (float(q[0]), float(q[1])))
        b = w.close().extrude(h).val()
    if c.get('turn'):
        b = b.rotate((0, 0, 0), (0, 0, 1), math.degrees(c['turn']))
    ring = wp.circle(c['rb'])
    ring = (ring.circle(c['ra']) if c['ra'] > 1e-6 else ring).extrude(h).val()      # between the radii it lies between
    return b.intersect(ring)


def _segs(pts, edges):
    """A half section's outline as the pieces spin() draws: [(from, to, through | None)]."""
    pts = pts.copy()
    pts[:, 0] = np.maximum(pts[:, 0], 0.0)
    out, cur = [], pts[0]
    for j, e in enumerate(edges):
        q = pts[(j + 1) % len(pts)]
        if math.hypot(*(q - cur)) < 1e-4:
            continue
        out.append((cur, q, e[5] if e[0] == 'A' else None))
        cur = q
    if math.hypot(*(cur - pts[0])) > 1e-4:
        out.append((cur, pts[0], None))
    return out


def commands(loops, made, Mw, c, rings=1):
    """The turned part as a CAD program's own features (the commands SolidCraft and Oakbloom's CadQuery share): the half
    section sketched and revolved, each cut a sketch pushed along the axis, equal cuts evenly spaced as ONE cut and a
    circular pattern of it. Returns (commands, named sizes)."""
    R6 = lambda v: [round(float(x), 6) for x in v]
    at = lambda q: R6(Mw @ (np.asarray(q, float) + np.array([c[0], c[1], 0.0])))
    way = lambda v: [round(float(x), 9) for x in Mw @ np.asarray(v, float)]
    axis = {'origin': at((0, 0, 0)), 'dir': way((0, 0, 1))}
    out, sizes = [], 0
    add = lambda cmd, **kw: out.append({'command': cmd, 'params': kw})

    def draw(name, segs=None, circle=None):
        for a, b, mid in segs or []:
            if mid is None:
                add('sketch.line', sketch=name, points=[R6(a), R6(b)])
            else:
                add('sketch.arc.three_point', sketch=name, start=R6(a), end=R6(b), through=R6(mid))
        if circle:
            add('sketch.circle.center', sketch=name, center=R6(circle[0]), diameter=circle[1])
    add('sketch.create', name='HalfSection', plane={'origin': at((0, 0, 0)), 'x_dir': way((1, 0, 0)), 'y_dir': way((0, 0, 1))})
    for pts, edges in loops:
        draw('HalfSection', _segs(pts, edges))
    add('sketch.finish')
    more = [f'Part{i}' for i in range(2, rings + 1)]          # (rings of the half section that do not touch: bodies of their own
    add('solid.revolve', sketch='HalfSection', axis=axis, operation='new', body_name='Part', name='Turned', **({'body_names': more} if more else {}))
    if more:                                                 # until the spokes join them: those first, then the cuts)
        made = sorted(made, key=lambda f: not f['add'])
    n_add = sum(1 for f in made if f['add'])
    plan = lambda z: {'origin': at((0, 0, z)), 'x_dir': way((1, 0, 0)), 'y_dir': way((0, 1, 0))}
    done, k = set(), 0
    for f in made:
        if f.get('grp') in done:
            continue
        k += 1
        h = round(f['hi'] - f['lo'], 4)
        op = 'join' if f['add'] else 'cut'
        ring = f.get('ring', 1) if f['kind'] in ('cyl', 'flat') and sum(1 for g in made if g.get('grp') == f.get('grp')) == f.get('ring', 1) else 1
        nm = ('Rib' if f['add'] else 'Cut') + str(k)
        add('sketch.create', name=nm + 'Sketch', plane=plan(f['lo']))
        if f['kind'] == 'cyl':
            add('parameters.add', name=f'{nm.lower()}_d', expression=f"{round(2 * f['r'], 3)} mm")
            sizes += 1
            draw(nm + 'Sketch', circle=(f['c'], f'{nm.lower()}_d'))
        elif f['kind'] == 'flat':
            far = 4 * (abs(float(f['p'] @ f['n'])) + 5.0)
            d = np.array([-f['n'][1], f['n'][0]])
            q = [f['p'] - far * d, f['p'] + far * d, f['p'] + far * d + far * f['n'], f['p'] - far * d + far * f['n']]
            draw(nm + 'Sketch', [(q[i], q[(i + 1) % 4], None) for i in range(4)])
        else:
            o = f.get('of', f)['out']
            t = f.get('turn', 0.0)
            T2 = np.array([[math.cos(t), -math.sin(t)], [math.sin(t), math.cos(t)]])
            if 'circle' in o:
                draw(nm + 'Sketch', circle=(T2 @ o['circle'][0], round(2 * o['circle'][1], 4)))
            else:
                n = len(o['pts'])
                draw(nm + 'Sketch', [(T2 @ o['pts'][i], T2 @ o['pts'][(i + 1) % n], None if o['mid'][i] is None else T2 @ o['mid'][i]) for i in range(n)])
        add('sketch.finish')
        if f['kind'] != 'shape':
            add('solid.extrude', sketch=nm + 'Sketch', distance=h, operation=op, targets=['Part'], name=nm)
            if ring > 1:
                done.add(f['grp'])
                add('solid.pattern.circular', features=[nm], axis=axis, count=ring, name=nm + 'Pattern')
            continue
        add('solid.extrude', sketch=nm + 'Sketch', distance=h, operation='new', body_name=nm + 'Shape', name=nm + 'Shape')
        add('sketch.create', name=nm + 'Between', plane=plan(f['lo']))          # the two radii it lies between
        draw(nm + 'Between', circle=((0.0, 0.0), round(2 * f['rb'], 4)))
        if f['ra'] > 1e-6:
            draw(nm + 'Between', circle=((0.0, 0.0), round(2 * f['ra'], 4)))
        add('sketch.finish')
        add('solid.extrude', sketch=nm + 'Between', distance=h, operation='new', body_name=nm + 'Ring', name=nm + 'Ring')
        add('solid.combine', target=nm + 'Shape', tools=[nm + 'Ring'], operation='intersect', name=nm + 'Trim')
        if more and f['add']:
            n_add -= 1
            more.append(nm + 'Shape')
            if not n_add:
                add('solid.combine', target='Part', tools=list(more), operation='join', touching='one_body', name='Joined')
            continue
        add('solid.combine', target='Part', tools=[nm + 'Shape'], operation=op, name=nm)
    par = [q for q in out if q['command'] == 'parameters.add']
    return par + [q for q in out if q['command'] != 'parameters.add'], sizes


def replay(cmds, every=False):
    """Those commands built with CadQuery: the solid, to hold against the part that was written."""
    import cadquery as cq
    V = cq.Vector
    par, bodies, sk, feats = {}, {}, {}, {}
    val = lambda v: float(v) if isinstance(v, (int, float)) else (par[v] if v in par else float(str(v).replace('mm', '').strip()))

    def face(s):
        ws = cq.Wire.combine(s['edges'], tol=1e-4) if s['edges'] else []
        fs = sorted([w for w in ws] + s['circles'], key=lambda w: -abs(cq.Face.makeFromWires(w).Area()))
        assert fs and all(w.IsClosed() for w in fs), s['name'] + ': not a closed outline'
        z = s['pl'].zDir
        slab = [cq.Solid.extrudeLinear(cq.Face.makeFromWires(w), z) for w in fs]
        at = lambda w: (lambda v: V(v.X, v.Y, v.Z) + z * 0.5)(w.Vertices()[0])
        depth = [sum(1 for j in range(i) if slab[j].isInside(at(w), 1e-6)) for i, w in enumerate(fs)]
        out = []                                             # loops at even depth are outlines, the next ones in their holes
        for i, w in enumerate(fs):
            if depth[i] % 2 == 0:
                out.append(cq.Face.makeFromWires(w, [h for j, h in enumerate(fs) if j > i and depth[j] == depth[i] + 1 and slab[i].isInside(at(h), 1e-6)]))
        return out
    def right(b):                                            # (a face spun or pushed against its own normal gives a solid
        from OCP.BRepClass3d import BRepClass3d_SolidClassifier   # turned inside out: the next cut would take the wrong side)
        from OCP.TopAbs import TopAbs_IN
        from OCP.gp import gp_Pnt
        x = b.BoundingBox()
        far = gp_Pnt(x.xmax + 50.0, x.ymax + 60.0, x.zmax + 70.0)
        return cq.Shape.cast(b.wrapped.Reversed()) if BRepClass3d_SolidClassifier(b.wrapped, far, 1e-6).State() == TopAbs_IN else b
    for q in cmds:
        k, p = q['command'], q['params']
        if k == 'parameters.add':
            par[p['name']] = val(p['expression'])
        elif k == 'sketch.create':
            x_, y_ = V(*p['plane']['x_dir']), V(*p['plane']['y_dir'])
            sk[p['name']] = {'name': p['name'], 'pl': cq.Plane(V(*p['plane']['origin']), x_, x_.cross(y_)), 'edges': [], 'circles': []}
        elif k == 'sketch.line':
            s = sk[p['sketch']]
            a, b = (s['pl'].toWorldCoords((val(x), val(y))) for x, y in p['points'])
            s['edges'].append(cq.Edge.makeLine(a, b))
        elif k == 'sketch.arc.three_point':
            s = sk[p['sketch']]
            a, b, m = (s['pl'].toWorldCoords(tuple(p[n])) for n in ('start', 'end', 'through'))
            s['edges'].append(cq.Edge.makeThreePointArc(a, m, b))
        elif k == 'sketch.circle.center':
            s = sk[p['sketch']]
            s['circles'].append(cq.Wire.assembleEdges([cq.Edge.makeCircle(val(p['diameter']) / 2, s['pl'].toWorldCoords(tuple(p['center'])), s['pl'].zDir)]))
        elif k == 'solid.revolve':
            o, d = V(*p['axis']['origin']), V(*p['axis']['dir'])
            b = None
            for f in face(sk[p['sketch']]):
                r = right(cq.Solid.revolve(f.rotate(o, o + d, 17.0), 360.0, o, o + d))   # (the seam away from where cuts and ribs like to lie)
                b = r if b is None else b.fuse(r)
            bodies[p['body_name']] = b
        elif k == 'solid.extrude':
            s = sk[p['sketch']]
            t = None
            for f in face(s):
                e = right(cq.Solid.extrudeLinear(f, s['pl'].zDir * val(p['distance'])))
                t = e if t is None else t.fuse(e)
            if p['operation'] == 'new':
                bodies[p['body_name']] = t
            else:
                feats[p['name']] = (t, p['operation'], p['targets'][0])
                b = bodies[p['targets'][0]]
                bodies[p['targets'][0]] = b.cut(t) if p['operation'] == 'cut' else b.fuse(t)
        elif k == 'solid.pattern.circular':
            o, d = V(*p['axis']['origin']), V(*p['axis']['dir'])
            for n in p['features']:
                t, op, tg = feats[n]
                for i in range(1, int(p['count'])):
                    ti = t.rotate(o, o + d, 360.0 * i / int(p['count']))
                    bodies[tg] = bodies[tg].cut(ti) if op == 'cut' else bodies[tg].fuse(ti)
        elif k == 'solid.combine':
            for tn in p['tools']:
                if tn in bodies:                             # (a ring of the half section is in 'Part' here from the start)
                    a, t = bodies[p['target']], bodies[tn]
                    bodies[p['target']] = a.intersect(t) if p['operation'] == 'intersect' else (a.cut(t) if p['operation'] == 'cut' else a.fuse(t))
    return bodies if every else bodies['Part']


def write_features(path, loops, made, Mw, c, own, world, step, log=lambda s: None, rings=1):
    """<name>-features.json for a turned part, kept only when the list builds the part that was written: replayed in
    the part's own axes (where the axis is z) it gives the same volume in the same place as the body there (own), and
    the corners of that body, moved as the list's sketches are moved, lie on the part in its file (world). With
    SolidCraft's own program at hand, the list is then built by it too."""
    import json
    import cadquery as cq
    cmds, sizes = commands(loops, made, Mw, c, rings)
    try:
        b = replay(commands(loops, made, np.eye(3), np.zeros(2), rings)[0])
        try:
            b = b.clean()
        except Exception:
            pass
        v0, v1 = float(own.Volume()), float(b.Volume())
        bb = lambda q: (lambda x: np.array([x.xmin, x.ymin, x.zmin, x.xmax, x.ymax, x.zmax]))(q.BoundingBox())
        cm = lambda q: (lambda x: np.array([x.x, x.y, x.z]))(cq.Shape.centerOfMass(q))
        # the same volume in the same place (two equal solids cut against each other is what a kernel does worst)
        same = len(b.Solids()) == 1 and abs(v1 - v0) < 0.015 * v0 and np.abs(bb(b) - bb(own)).max() < 0.1 and np.abs(cm(b) - cm(own)).max() < 0.05
        vs = [np.array([v.X, v.Y, v.Z]) for v in own.Vertices()][:40]
        moved = [cq.Vertex.makeVertex(*(Mw @ (v + np.array([c[0], c[1], 0.0])))) for v in vs]
        same = same and all(world.distance(v) < 1e-3 for v in moved)
    except Exception as e:
        log('turned: feature list not written (' + str(e)[:100] + ')')
        return None
    if not same:
        log('turned: feature list not written (it does not build this part)')
        return None
    info = {'file': path, 'features': sum(1 for q in cmds if q['command'].startswith('solid.')), 'sizes': sizes, 'left_out': [], 'check': {'same': True, 'volume': round(v1, 1)}}
    exe = os.environ.get('OAK_SOLIDCRAFT')
    if exe and 'solidcraft' not in os.environ.get('OAK_OFF', ''):
        try:
            import oak_features
            cmds = oak_features.by_solidcraft(cmds, info, step, exe, log)
            if not info['check'].get('same'):
                return None
        except Exception as e:
            log('turned: SolidCraft did not check the list (' + str(e)[:80] + ')')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'commands': cmds}, f)
    return info


def build(scan, step, stl, frame=None, log=lambda s: None, design=None):
    """The scan as a turned part. Returns what was built, shaped like oak_levels.build_sides' answer, or {'err': why};
    nothing is written then."""
    import cadquery as cq
    import oak_levels as L
    import oak_skin as S
    t0 = time.time()
    bad = lambda why: {'err': 'turned: ' + why, 'seconds': round(time.time() - t0, 1)}
    try:
        m = S.maps(scan, frame, square=True)
    except Exception as e:
        return bad(str(e)[:150])
    T = np.asarray(m['T'], float)
    Nn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    A = 0.5 * np.linalg.norm(Nn, axis=1)
    ok = A > 1e-10
    T, Nn, A = T[ok], Nn[ok] / (2 * A[ok])[:, None], A[ok]
    Pall, Nall = S.sample(T, Nn, A, 40000, seed=5)
    best = None
    for k in range(3):
        p = [(k + 1) % 3, (k + 2) % 3, k]
        _, c = axis_fit(T.mean(1)[:, p], Nn[:, p], A)
        sh = round_share(T[:, :, p], c)
        c2 = centre_fix(Pall[:, p[:2]][np.abs(Nall[:, p[2]]) < 0.5], c)
        if math.hypot(*(c2 - c)) > 0.03:                     # (kept when the half section is the sharper for it)
            sh2 = round_share(T[:, :, p], c2)
            if sh2 > sh + 0.02:
                sh, c = sh2, c2
        if best is None or sh > best[0]:
            best = (sh, c, p)
    share, c, p = best
    if share < SHARE:
        return bad(f'not round about an axis ({100 * share:.0f} % of its material is)')
    Rk = np.eye(3)[p]
    V = T[:, :, p].copy()
    V[:, :, :2] -= c
    P, N = V.mean(1), Nn[:, p]
    occ, z0 = polar(V)
    K, H, W = occ.shape
    filled = []
    sec = section(occ, filled)
    r_ = np.hypot(P[:, 0], P[:, 1])
    nr = (N[:, 0] * P[:, 0] + N[:, 1] * P[:, 1]) / np.maximum(r_, 1e-9)
    flat, cyl = np.abs(N[:, 2]) > 0.985, np.abs(nr) > 0.985
    LZ, LR = _peaks(P[flat, 2], A[flat]), _peaks(r_[cyl], A[cyl])
    loops = []
    try:
        body = None
        for outer, holes in S.polys_of(sec, np.array([0.0, z0]), RES, min_area=1.0):
            pe = profile(outer, LZ, LR)
            loops.append(pe)
            b = spin(cq, *pe)
            for h in holes:
                pe = profile(h, LZ, LR)
                loops.append(pe)
                b = b.cut(spin(cq, *pe))
            body = b if body is None else body.fuse(b)
        if body is None:
            return bad('no half section')
        try:
            body = body.clean()
        except Exception:
            pass
    except Exception as e:
        return bad('the half section could not be spun: ' + str(e)[:100])
    if not body.isValid():
        return bad('the spun half section is not a sound solid')
    rings = len(body.Solids())
    log(f"turned: {100 * share:.0f} % of the material is the same all round one axis; its half section spun: {len(body.Faces())} faces, volume {body.Volume():.0f}")
    Ps, Ns = S.sample(V, N, A, 40000, seed=11)               # (a drawn part's flat wall is two big triangles: points all over it)
    feats, lost = [], 0
    if not _off('turncuts'):
        for add in (False, True):
            f_, l_ = feats_of(S, L, occ, sec, z0, Ps, Ns, np.full(len(Ps), float(A.sum()) / len(Ps)), LZ, LR, add, log)
            feats += f_
            lost += l_
    feats = even(feats, log)
    far = 3 * W * RES
    made = []
    for f in sorted(feats, key=lambda q: (q['add'], -q['area'])):
        try:
            t_ = tool(cq, f, far)
            b2 = body.fuse(t_) if f['add'] else body.cut(t_)
            try:
                b2 = b2.clean()
            except Exception:
                pass
            dv = b2.Volume() - body.Volume()
            if b2.isValid() and len(b2.Solids()) <= len(body.Solids()) and 0.4 * f['vol'] < (dv if f['add'] else -dv) < 2.0 * f['vol'] + 2.0:   # (what it changes is what was seen)
                body = b2
                made.append(f)
                continue
        except Exception:
            pass
        lost += 1
    bored = 0
    for h, h1, rw, even_ in filled:                                 # a hole on the axis that was filled for a cut of its own shape, and no
        if _off('turnbore2') or rw < 2 or not even_:                      # such cut was read: a hole all the same, round, as wide as was seen
            continue
        bb = body.BoundingBox()
        za, zb = max(z0 + (h - 2) * RES, bb.zmin), min(z0 + (h1 + 2) * RES, bb.zmax)
        try:
            if zb - za < 0.2 or not body.isInside((0.0, 0.0, 0.5 * (za + zb))):
                continue
            f = {'kind': 'cyl', 'add': False, 'c': np.zeros(2), 'r': rw * RES, 'lo': float(za), 'hi': float(zb),
                 'area': math.pi * (rw * RES) ** 2, 'vol': math.pi * (rw * RES) ** 2 * (zb - za)}
            b2 = body.cut(tool(cq, f, far))
            if b2.isValid() and len(b2.Solids()) == 1 and b2.Volume() < body.Volume():
                body, bored = b2, bored + 1
                made.append(f)
                lost = max(lost - 1, 0)
        except Exception:
            pass
    if bored:
        log(f'turned: {bored} hole(s) on the axis whose own shape was not read: drawn round')
    cuts = [f for f in made if not f['add']]
    names = {'cyl': 'round cut', 'flat': 'flat', 'shape': 'pocket'}
    tell = {}
    for f in made:
        k = ('rib or spoke' if f['add'] else names[f['kind']], f.get('ring', 1))
        tell[k] = tell.get(k, 0) + 1
    if made or lost:
        log('turned: along the axis: ' + ', '.join(f"{n} {k}{'s' if n > 1 else ''}" + (' evenly spaced' if r > 1 else '') for (k, r), n in tell.items()) + (f'; {lost} not read' if lost else ''))
    if len(body.Solids()) != 1:
        return bad('rings round the axis that nothing read joins')
    crossed = 0
    if lost and not _off('turncross'):                       # what stands across the axis (a cross hole): as oak_levels reads it
        try:
            b2, hs_, bx_ = L.cross_cuts(body, dict(m, T=V, N=N, A=A), log)
            if (hs_ or bx_) and b2.isValid() and len(b2.Solids()) == 1:
                body, crossed = b2, len(hs_) + len(bx_)
                lost = max(lost - crossed, 0)
                log(f'turned: {crossed} hole(s) or pocket(s) across the axis')
        except Exception as e:
            log('turned: nothing read across the axis (' + str(e)[:80] + ')')
    own = body
    body = body.translate((float(c[0]), float(c[1]), 0.0))
    body = L._to_frame(body, Rk)
    rng = np.random.default_rng(7)
    pick = rng.choice(len(m['T']), size=min(1500, len(m['T'])), p=m['A'] / m['A'].sum())
    near = float(L.near_share(body, np.asarray(m['T'])[pick].mean(1)))
    Rf, Dturn = L._file_axes(m['R'])
    world = L.export(body, Rf, step, stl, Dturn)
    left = ['rounded edges are drawn sharp unless they are part of the half section']
    if lost:
        left.append(f'{lost} cuts, pockets or ribs along the axis could not be read and are missing')
    if bored:
        left.append(f'{bored} hole(s) on the axis drawn round: lugs or flats in them are not drawn')
    info = {'axis': 'xyz'[p[2]], 'sides': 1, 'turned': 1, 'cell': RES, 'on_level': 1.0, 'levels': [len(LZ), 0], 'regions': 1 + len(made),
            'layers': '', 'layer_planes': 0, 'surface_bodies': 0, 'bodies_left_out': lost, 'round_share': round(share, 3),
            'cuts': [{'kind': q['kind'], 'add': q['add'], 'ring': q.get('ring', 1), **({'d': round(2 * q['r'], 3)} if q['kind'] == 'cyl' else {}), **({'regular': q['regular']} if 'regular' in q else {})} for q in made],
            'valid': bool(L.sound(world, step)) and len(world.Solids()) == 1, 'volume': round(float(world.Volume()), 1), 'round_holes': [],
            'side_holes': [], 'rounds': [], 'rounds_seen': [], 'drafts': [], 'warp': 0.0, 'drawn_as_cells': 0, 'regions_merged': 0,
            'near03': round(near, 4), 'left_out': left, **L.structure(world)}
    if design and not crossed and not _off('turnlist'):
        u_, _s, vt_ = np.linalg.svd(np.asarray(Rf, float))
        ft = write_features(design[:-3] + '-features.json', loops, made, (u_ @ vt_).T @ Rk.T, c, own, world, step, log, rings)
        if ft:
            info['features'] = ft
            log(f"turned: as features: the half section revolved, {ft['features'] - 1} more features")
    elif design and crossed:
        left.append('no feature list: the hole across the axis is not in it yet')
    if not np.allclose(Dturn, np.eye(3), atol=1e-12):
        info['file_turn'] = Dturn.tolist()
        info['file_shift'] = L.mid_shift(world, Dturn).tolist()
    info['seconds'] = round(time.time() - t0, 1)
    log(f"turned: {info['faces']} faces, volume {info['volume']:.0f}, {100 * near:.1f} % of the scan within 0.3 mm, {info['seconds']} s")
    return info


if __name__ == '__main__':
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    print(build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None, log=print, design=sys.argv[2][:-5] + '.py'))
