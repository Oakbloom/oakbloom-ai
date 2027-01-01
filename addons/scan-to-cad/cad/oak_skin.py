# Oakbloom 2.84: the "skin" way of turning a scan into a solid, for parts today's slices do badly (castings with
# draft, pressed sheet, smooth organic shapes). Runs inside the CadQuery Python (numpy and OCP only).
#
# The part is taken as the material between two height maps along one axis: what you see from above and what you see
# from below. Each map becomes ONE smooth spline surface whose parameters are simply x and y, the outline and the
# through holes are drawn on both surfaces as circles, lines and splines, and the walls between them close the solid.
# Nothing is joined or cut afterwards, so the result is always one solid and takes seconds.
#   pick(scan, frame)              -> which way to try first ('skin' or 'slices'), from how much of the scan's surface
#                                     one top and one bottom map can see, plus the round holes found in the rest
#   build(scan, step, stl, frame)  -> writes the STEP and an STL of the same shape (and the design, when asked)
# 2.86: round holes the two maps cannot see (drilled from the side at any angle, or deep and narrow) are found in the
# scan and cut; a map that is one level plane becomes a real plane; the STEP is written with 6 decimals; and the
# design can be saved as a script with the holes' sizes as named values.
# frame = {'axes': [[..],[..],[..]], 'centre': [..]} is Oakbloom's own part frame (parts3d.partAxes); the files are
# written in that frame, like the pieces built from the sketches.
import math
import os
import struct
import time

import numpy as np


# ---- small image tools in plain numpy (the app's CadQuery Python has no SciPy) -----------------------------------
def _shift(a, dy, dx, fill):
    out = np.full_like(a, fill)
    H, W = a.shape
    out[max(dy, 0):H + min(dy, 0), max(dx, 0):W + min(dx, 0)] = a[max(-dy, 0):H + min(-dy, 0), max(-dx, 0):W + min(-dx, 0)]
    return out


CROSS = [(0, 1), (0, -1), (1, 0), (-1, 0)]
RING = CROSS + [(1, 1), (1, -1), (-1, 1), (-1, -1)]


def dilate(m, n=1, nb=CROSS):
    for _ in range(n):
        o = m.copy()
        for dy, dx in nb:
            o |= _shift(m, dy, dx, False)
        m = o
    return m


def erode(m, n=1, nb=CROSS):
    return ~dilate(~m, n, nb)


def fill_holes(m):
    """m plus every empty cell that cannot be reached from the border."""
    out = np.zeros_like(m)
    out[0, :] = out[-1, :] = out[:, 0] = out[:, -1] = True
    out &= ~m
    free = ~m
    while True:
        # sweeps along rows and columns reach far in one go; repeated until nothing changes
        n0 = int(out.sum())
        for ax in (1, 0):
            for rev in (False, True):
                o, fr = (out[::-1, ::-1], free[::-1, ::-1]) if rev else (out, free)
                # a free cell is reached when the nearest reached cell before it comes after the nearest wall
                idx = np.arange(o.shape[ax]).reshape((1, -1) if ax == 1 else (-1, 1))
                seen = np.maximum.accumulate(np.where(o, idx, -1), axis=ax)
                wall = np.maximum.accumulate(np.where(~fr, idx, -1), axis=ax)
                o |= fr & (seen > wall)
        if int(out.sum()) == n0:
            return ~out


def median3(a):
    p = np.pad(a, 1, mode='reflect' if min(a.shape) > 1 else 'edge')
    H, W = a.shape
    return np.median(np.stack([p[i:i + H, j:j + W] for i in range(3) for j in range(3)]), axis=0)


def smooth141(a):
    for ax in (0, 1):
        p = np.pad(a, [(1, 1) if i == ax else (0, 0) for i in range(2)], mode='edge')
        sl = lambda o: tuple(slice(o, o + a.shape[i]) if i == ax else slice(None) for i in range(2))
        a = (p[sl(0)] + 4 * p[sl(1)] + p[sl(2)]) / 6.0
    return a


def bilinear(field, Y, X):
    H, W = field.shape
    Y = np.clip(Y, 0, H - 1)
    X = np.clip(X, 0, W - 1)
    i = np.minimum(Y.astype(np.int64), H - 2)
    j = np.minimum(X.astype(np.int64), W - 2)
    fy, fx = Y - i, X - j
    return (field[i, j] * (1 - fy) * (1 - fx) + field[i, j + 1] * (1 - fy) * fx + field[i + 1, j] * fy * (1 - fx) + field[i + 1, j + 1] * fy * fx)


# ---- reading the scan -------------------------------------------------------------------------------------------
def read_mesh(path, whole=False):
    """Triangles as an (n, 3, 3) array from a binary or text STL, or an OBJ. 2.161: without the closed shells that
    lie inside the part (inner_shells), unless whole."""
    T = _read_mesh(path)
    if whole or 'innershells' in os.environ.get('OAK_OFF', ''):
        return T
    try:
        st = os.stat(path)
        key = (os.path.abspath(path), st.st_size, st.st_mtime_ns)
    except OSError:
        return T
    if _INNER.get('key') != key:
        _INNER.clear()
        _INNER.update(key=key, drop=inner_shells(T))
    return T[~_INNER['drop']] if _INNER['drop'] is not None and _INNER['drop'].any() else T


_INNER = {}


def inner_left_out(path):
    """How many triangles read_mesh leaves out of this file, of how many shells, and their volume."""
    read_mesh(path)
    d = _INNER.get('drop')
    return (int(d.sum()), int(_INNER.get('shells') or 0), float(_INNER.get('mm3') or 0)) if d is not None else (0, 0, 0.0)


def inner_shells(T):
    """2.161: which triangles belong to closed shells that lie INSIDE the biggest shell: hollows sealed inside the
    part (a file made for printing holds thin ones to make the slicer print more walls there: on four Prusa parts
    they were up to 31 % of all the surface, read as pocket floors, and pulled every closeness number down). No scan
    sees them and no build makes them. None when the file is one shell, or too many to tell (a scan's loose specks)."""
    try:
        if len(T) < 8 or len(T) > 400000:
            return None
        V, inv = np.unique(np.round(T.reshape(-1, 3), 4), axis=0, return_inverse=True)
        F = inv.reshape(-1, 3)
        lab = np.arange(len(V))
        for _ in range(400):
            m = lab[F].min(1)
            new = lab.copy()
            for c in range(3):
                np.minimum.at(new, F[:, c], m)
            new = new[new]
            if np.array_equal(new, lab):
                break
            lab = new
        tl = lab[F[:, 0]]
        ids = np.unique(tl)
        if len(ids) < 2 or len(ids) > 500:
            return None
        vol6 = np.einsum('ij,ij->i', T[:, 0], np.cross(T[:, 1], T[:, 2]))
        vols = {int(i): float(vol6[tl == i].sum()) for i in ids}
        big = max(vols, key=lambda i: abs(vols[i]))
        B = T[tl == big]
        lo0, hi0 = B.reshape(-1, 3).min(0), B.reshape(-1, 3).max(0)
        # (the biggest must be closed for "inside" to mean anything: every edge twice)
        Fb = F[tl == big]
        e = np.sort(np.concatenate([Fb[:, [0, 1]], Fb[:, [1, 2]], Fb[:, [2, 0]]]), axis=1)
        _, cnt = np.unique(e, axis=0, return_counts=True)
        if (cnt != 2).mean() > 0.002:
            return None
        ax, ay, bx, by, cx, cy = B[:, 0, 0], B[:, 0, 1], B[:, 1, 0], B[:, 1, 1], B[:, 2, 0], B[:, 2, 1]
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        ok = np.abs(den) > 1e-12

        def inside(p):                                       # a ray up from p: an odd count of the biggest's triangles above it
            x, y = p[0] + 1.37e-5, p[1] + 2.11e-5
            with np.errstate(divide='ignore', invalid='ignore'):
                u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den
                v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den
                w = 1.0 - u - v
            hit = ok & (u >= 0) & (v >= 0) & (w >= 0)
            z = u[hit] * B[hit, 0, 2] + v[hit] * B[hit, 1, 2] + w[hit] * B[hit, 2, 2]
            return int((z > p[2]).sum()) % 2 == 1
        drop, n = np.zeros(len(T), bool), 0
        other, boxes = np.zeros(len(T), bool), []
        for i in ids:
            if i == big:
                continue
            k = tl == i
            q = T[k].reshape(-1, 3)
            # 2.164: a second part in the file (as apart() counts them) is not this part's surface either: the build
            # is of the biggest, and measured against both it read 50 % at best (and a worse build of both could win)
            if (abs(vols[int(i)]) >= 0.15 * abs(vols[big]) and not ((q.min(0) >= lo0 - 0.5).all() and (q.max(0) <= hi0 + 0.5).all())
                    and 'otherparts' not in os.environ.get('OAK_OFF', '')):
                drop |= k
                other |= k
                boxes.append((q.min(0), q.max(0)))
                continue
            if not ((q.min(0) >= lo0 - 1e-6).all() and (q.max(0) <= hi0 + 1e-6).all()):
                continue
            c = T[k].mean(1)                                 # (triangle centres: a slab's corners can lie ON the part's faces)
            if all(inside(c[j]) for j in np.linspace(0, len(c) - 1, 5).astype(int)):
                drop |= k
                n += 1
        for i in ids:                                        # (and what lies within such a second part goes with it)
            k = tl == i
            if i != big and boxes and not drop[k].any():
                q = T[k].reshape(-1, 3)
                if any((q.min(0) >= lo_ - 1e-6).all() and (q.max(0) <= hi_ + 1e-6).all() for lo_, hi_ in boxes):
                    drop |= k
                    other |= k
        _INNER['shells'] = n
        _INNER['mm3'] = float(sum(abs(vols[int(i)]) for i in ids if (drop & ~other)[tl == i].all()) / 6.0)
        return drop if drop.any() else None
    except Exception:
        return None


def _read_mesh(path):
    """Triangles as an (n, 3, 3) array from a binary or text STL, or an OBJ."""
    with open(path, 'rb') as f:
        raw = f.read()
    if path.lower().endswith('.obj'):
        vs, fs = [], []
        for ln in raw.decode('utf-8', 'ignore').splitlines():
            p = ln.split()
            if not p:
                continue
            if p[0] == 'v':
                vs.append([float(x) for x in p[1:4]])
            elif p[0] == 'f':
                ix = [int(q.split('/')[0]) for q in p[1:]]
                ix = [i - 1 if i > 0 else len(vs) + i for i in ix]
                for k in range(1, len(ix) - 1):
                    fs.append([ix[0], ix[k], ix[k + 1]])
        return np.asarray(vs, float)[np.asarray(fs, int)]
    if len(raw) >= 84:
        n = struct.unpack('<I', raw[80:84])[0]
        if len(raw) == 84 + 50 * n:
            a = np.frombuffer(raw, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n, offset=84)
            return a['v'].astype(float)
    nums = []
    for ln in raw.decode('utf-8', 'ignore').splitlines():
        p = ln.split()
        if len(p) == 4 and p[0] == 'vertex':
            nums.append([float(p[1]), float(p[2]), float(p[3])])
    return np.asarray(nums, float).reshape(-1, 3, 3)


def to_frame(T, frame):
    if not frame:
        return T
    A = np.asarray(frame['axes'], float)
    return (T - np.asarray(frame['centre'], float)) @ A.T


def normals_areas(T):
    c = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    l = np.linalg.norm(c, axis=1)
    ok = l > 0
    n = np.zeros_like(c)
    n[ok] = c[ok] / l[ok][:, None]
    return n, l / 2


def sample(T, N, A, n, seed=1):
    """n points spread evenly over the surface, with the normal of their triangle."""
    rng = np.random.default_rng(seed)
    i = rng.choice(len(T), n, p=A / A.sum())
    r1, r2 = np.sqrt(rng.random(n)), rng.random(n)
    P = T[i, 0] * (1 - r1)[:, None] + T[i, 1] * (r1 * (1 - r2))[:, None] + T[i, 2] * (r1 * r2)[:, None]
    return P, N[i]


# ---- which way first --------------------------------------------------------------------------------------------
def relief_share(P, N, diag):
    """Per axis: the share of the surface that a top and a bottom height map along it can hold."""
    out = []
    res = max(0.4, diag / 500)
    for ax in (0, 1, 2):
        a, b = [(1, 2), (2, 0), (0, 1)][ax]
        Q = P[:, [a, b]]
        z, nz = P[:, ax], N[:, ax]
        lo = Q.min(0) - res
        ij = ((Q - lo) / res).astype(int)
        W, H = ij.max(0) + 2
        f = ij[:, 1] * W + ij[:, 0]
        top = np.full(W * H, -np.inf)
        bot = np.full(W * H, np.inf)
        np.maximum.at(top, f, z)
        np.minimum.at(bot, f, z)
        tol = 0.5 + 2.5 * res * np.sqrt(np.maximum(0, 1 - nz ** 2)) / np.maximum(np.abs(nz), 0.2)
        # a wall counts only where it stands on a step of a map (open air above or below, just outside it)
        nh = N[:, [a, b]]
        nh = nh / np.maximum(np.linalg.norm(nh, axis=1), 1e-9)[:, None]
        io = np.clip(((Q + 2.5 * res * nh - lo) / res).astype(int), 0, [W - 1, H - 1])
        fo = io[:, 1] * W + io[:, 0]
        wall_ok = (top[fo] < z + 0.5) | (bot[fo] > z - 0.5)
        seen = ((nz > 0.15) & (top[f] - z < tol)) | ((nz < -0.15) & (z - bot[f] < tol)) | ((np.abs(nz) <= 0.15) & wall_ok)
        out.append(float(seen.mean()))
    return out


def _flattest(N, A, z):
    """z, or the direction that far more of the surface faces squarely. The start above is the surface's widest spread
    of directions: on a plate with a sloping side and a rounded boss that lies between the faces, 15 degrees off the
    plate, and the steps after it then settle on a piece of the round instead (2.116)."""
    if 'mainface' in os.environ.get('OAK_OFF', ''):
        return z
    tot = float(A.sum())
    own = float(A[np.abs(N @ z) > 0.996].sum())
    F = N * np.where(N[:, np.argmax(np.abs(N).sum(0))] < 0, -1.0, 1.0)[:, None]      # n and -n are one direction
    key = np.round(F * 10).astype(np.int64)
    key = (key[:, 0] + 16) * 1089 + (key[:, 1] + 16) * 33 + key[:, 2] + 16
    w = np.bincount(key, weights=A)
    best = (own, z)
    for b in np.argsort(-w)[:6]:
        d = F[key == b]
        d = (d * A[key == b][:, None]).sum(0)
        d /= np.linalg.norm(d)
        for lim in (0.99, 0.996, 0.996, 0.9995, 0.9995):     # (the last two: the flat faces alone, when there are enough)
            q = N @ d
            k = np.abs(q) > lim
            if lim > 0.999 and A[k].sum() < 0.03 * tot:
                break
            s = (N[k] * (np.sign(q[k]) * A[k])[:, None]).sum(0)
            d = s / np.linalg.norm(s)
        got = float(A[np.abs(N @ d) > 0.996].sum())
        if got > best[0]:
            best = (got, d)
    return best[1] if best[0] > 1.5 * own + 0.03 * tot else z


def _exact_face(N, A, z):
    """z, or the one direction that most of the nearly-level surface faces exactly. On a part with a flat back and a big
    facet 5 degrees off it, the steps above settle between the two, and then neither is level: the back comes out as
    levels 'bent' by a millimetre (2.141)."""
    if 'exactface' in os.environ.get('OAK_OFF', ''):
        return z
    tot = float(A.sum())
    q = N @ z
    near = np.abs(q) > 0.97                                  # within 14 degrees
    if A[near].sum() < 0.1 * tot:
        return z
    F, W = N[near] * np.sign(q[near])[:, None], A[near]
    tight = lambda d: float(W[(F @ d) > 0.99995].sum())      # within 0.6 degrees
    a_ = np.array([1.0, 0, 0]) if abs(z[0]) < 0.9 else np.array([0, 1.0, 0])
    u = np.cross(z, a_)
    u /= np.linalg.norm(u)
    v = np.cross(z, u)
    key = np.round(F @ u * 100).astype(np.int64) * 1000 + np.round(F @ v * 100).astype(np.int64)   # bins of about half a degree
    ids, inv = np.unique(key, return_inverse=True)
    w = np.bincount(inv, weights=W)
    best = (tight(z), z)
    for b in np.argsort(-w)[:5]:
        k = inv == b
        d = (F[k] * W[k][:, None]).sum(0)
        d /= np.linalg.norm(d)
        for _ in range(3):
            k2 = (F @ d) > 0.99995
            if W[k2].sum() <= 0:
                break
            d = (F[k2] * W[k2][:, None]).sum(0)
            d /= np.linalg.norm(d)
        got = tight(d)
        if got > best[0]:
            best = (got, d)
    return best[1] if best[0] > 1.3 * tight(z) + 0.02 * tot and float(best[1] @ z) < 0.99999 else z


def own_axes(N, A):
    """Rows = axes that stand straight on the part: z the way most of its surface faces, x along its walls."""
    M = (N * A[:, None]).T @ N
    z = np.linalg.eigh(M)[1][:, 2]
    for _ in range(3):
        q = N @ z
        k = np.abs(q) > 0.99
        if A[k].sum() < 0.03 * A.sum():
            break
        s = (N[k] * (np.sign(q[k]) * A[k])[:, None]).sum(0)
        z = s / np.linalg.norm(s)
    z = _exact_face(N, A, _flattest(N, A, z))
    if abs(z[2]) > 0.9995 or max(abs(z[0]), abs(z[1])) > 0.9995:
        return np.eye(3)                                   # already straight in its file
    a = np.array([1.0, 0, 0]) if abs(z[0]) < 0.9 else np.array([0, 1.0, 0])
    x0 = np.cross(z, a)
    x0 /= np.linalg.norm(x0)
    y0 = np.cross(z, x0)
    wall = np.abs(N @ z) < 0.2
    th = 0.0
    if A[wall].sum() > 0.02 * A.sum():
        ang = np.arctan2(N[wall] @ y0, N[wall] @ x0)
        c4 = (np.exp(4j * ang) * A[wall]).sum() / A[wall].sum()
        if abs(c4) > 0.15:
            th = float(np.angle(c4)) / 4
    x = math.cos(th) * x0 + math.sin(th) * y0
    return np.stack([x, np.cross(z, x), z])


def pick(scan, frame=None):
    m = maps(scan, frame)
    sh, axis = m['shares'], m['axis']
    holes = side_holes(m)
    seen = sh[axis] + sum(h['area'] * h['hidden'] for h in holes) / float(m['A'].sum())    # a hole that will be cut counts as seen
    return {'share': [round(x, 3) for x in sh], 'axis': axis, 'side_holes': len(holes), 'with_holes': round(min(seen, 1.0), 3),
            'first': 'skin' if seen > 0.93 else 'slices'}


# ---- height maps ------------------------------------------------------------------------------------------------
def fill_nan(a):
    """Empty cells take the height of a filled cell near them (next to the part: the nearest one)."""
    a = a.copy()
    for _ in range(8):                                       # the cells right around the part, ring by ring
        bad = np.isnan(a)
        if not bad.any():
            return a
        new = a.copy()
        for dy, dx in RING[::-1]:                            # the four straight neighbours are written last, so they win
            s = _shift(a, dy, dx, np.nan)
            ok = bad & ~np.isnan(s)
            new[ok] = s[ok]
        a = new
    for ax in (1, 0):                                        # far from the part: the nearest along the row, then the column
        bad = np.isnan(a)
        if not bad.any():
            break
        idx = np.arange(a.shape[ax]).reshape((1, -1) if ax == 1 else (-1, 1))
        big = a.shape[ax] * 4
        before = np.maximum.accumulate(np.where(bad, -big, idx), axis=ax)
        after = np.flip(np.minimum.accumulate(np.flip(np.where(bad, big, idx), ax), axis=ax), ax)
        use = np.where(idx - before <= after - idx, before, after)
        okk = (use >= 0) & (use < a.shape[ax])
        a = np.where(bad & okk, np.take_along_axis(a, np.clip(use, 0, a.shape[ax] - 1), axis=ax), a)
    return np.nan_to_num(a, nan=float(np.nanmean(a)) if np.isfinite(a).any() else 0.0)


def fields(T, N, A, res):
    n = int(A.sum() / res ** 2 * 8)
    P, Np = sample(T, N, A, n, seed=5)
    P = np.vstack([P, T.reshape(-1, 3)])
    nz = np.r_[Np[:, 2], np.repeat(N[:, 2], 3)]
    lo = P[:, :2].min(0) - 3 * res
    ij = np.floor((P[:, :2] - lo) / res).astype(np.int64)
    W, H = ij.max(0) + 4
    flat = ij[:, 1] * W + ij[:, 0]
    top = np.full(W * H, -np.inf)
    bot = np.full(W * H, np.inf)
    np.maximum.at(top, flat, P[:, 2])
    np.minimum.at(bot, flat, P[:, 2])
    have = np.isfinite(top).reshape(H, W)
    # is there any skin facing down / up over a cell? (a scan made lying on a table has no underside)
    dn = np.zeros(W * H, bool)
    up = np.zeros(W * H, bool)
    dn[flat[nz < -0.3]] = True
    up[flat[nz > 0.3]] = True
    # (2.173: on a rim of empty cells. A wall that lies exactly on a cell border can fall one cell out, two cells from
    # the edge of the maps, and closing the gaps then ran on to that edge: a wall 0.3 mm too far out over its length)
    hv = np.pad(have, 3) if 'silpad' not in os.environ.get('OAK_OFF', '') else have
    sil = erode(dilate(hv, 2, RING), 2, RING) & fill_holes(dilate(hv, 3))
    sil = dilate(erode(sil, 1, RING), 1, RING)
    if hv is not have:
        sil = sil[3:-3, 3:-3]
    top = np.where(have, top.reshape(H, W), np.nan)
    bot = np.where(have, bot.reshape(H, W), np.nan)
    return top, bot, sil, lo, dn.reshape(H, W), up.reshape(H, W)


def level(T, N, A):
    """A small turn that puts the flat faces across z exactly level (identity when there are hardly any)."""
    d = np.array([0.0, 0.0, 1.0])
    w = 0.0
    for _ in range(3):
        q = N @ d
        k = np.abs(q) > 0.9925
        w = float(A[k].sum())
        if w < 0.05 * A.sum():
            return np.eye(3)
        s = (N[k] * (np.sign(q[k]) * A[k])[:, None]).sum(0)
        d = s / np.linalg.norm(s)
    ax = np.cross(d, [0, 0, 1])
    s = float(np.linalg.norm(ax))
    if s < 1e-5:
        return np.eye(3)
    ax /= s
    c = float(d[2])
    K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
    return np.eye(3) + s * K + (1 - c) * (K @ K)


# ---- outlines ---------------------------------------------------------------------------------------------------
def loops_of(mask, lo, res):
    """Closed loops (mm) around a mask, through the middle of every edge between an inside and an outside cell."""
    M = np.pad(mask, 1)
    nxt = {}
    # directed boundary edges between cell corners, inside on the left
    ys, xs = np.nonzero(M)
    for y, x in zip(ys.tolist(), xs.tolist()):
        if not M[y - 1, x]:
            nxt.setdefault((x, y), []).append((x + 1, y))
        if not M[y, x + 1]:
            nxt.setdefault((x + 1, y), []).append((x + 1, y + 1))
        if not M[y + 1, x]:
            nxt.setdefault((x + 1, y + 1), []).append((x, y + 1))
        if not M[y, x - 1]:
            nxt.setdefault((x, y + 1), []).append((x, y))
    loops = []
    while nxt:
        start = next(iter(nxt))
        cur, prev, pts = start, None, []
        while True:
            outs = nxt.get(cur)
            if not outs:
                break
            if len(outs) == 1 or prev is None:
                b = outs.pop(0)
            else:                                   # two ways on at a corner where cells touch: turn left, keeping the loops apart
                dx, dy = cur[0] - prev[0], cur[1] - prev[1]
                left = (cur[0] - dy, cur[1] + dx)
                b = outs.pop(outs.index(left)) if left in outs else outs.pop(0)
            if not outs:
                del nxt[cur]
            pts.append(((cur[0] + b[0]) / 2, (cur[1] + b[1]) / 2))
            prev, cur = cur, b
            if cur == start:
                break
        if len(pts) >= 8:
            p = np.asarray(pts, float)
            loops.append(np.c_[(p[:, 0] - 1) * res + lo[0], (p[:, 1] - 1) * res + lo[1]])
    return loops


def area2(l):
    x, y = l[:, 0], l[:, 1]
    return float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def inside(l, p):
    x, y = l[:, 0], l[:, 1]
    xj, yj = np.roll(x, 1), np.roll(y, 1)
    c = ((y > p[1]) != (yj > p[1])) & (p[0] < (xj - x) * (p[1] - y) / np.where(yj == y, 1e-30, yj - y) + x)
    return bool(c.sum() % 2)


def polys_of(mask, lo, res, min_area=0.5):
    """[(outer loop, [hole loops])]: outer loops counter-clockwise, holes clockwise."""
    L = [l for l in loops_of(mask, lo, res) if abs(area2(l)) / 2 > min_area]
    L.sort(key=lambda l: -abs(area2(l)))
    depth = [sum(1 for j in range(i) if inside(L[j], L[i][0])) for i in range(len(L))]
    turn = lambda l, ccw: l if (area2(l) > 0) == ccw else l[::-1]
    out = []
    for i, l in enumerate(L):
        if depth[i] % 2:
            continue
        holes = [turn(L[j], False) for j in range(i + 1, len(L)) if depth[j] == depth[i] + 1 and inside(l, L[j][0])]
        out.append((turn(l, True), holes))
    return out


def smooth_closed(xy, k):
    w = np.ones(2 * k + 1) / (2 * k + 1)
    ext = np.vstack([xy[-k:], xy, xy[:k]])
    return np.c_[np.convolve(ext[:, 0], w, 'valid'), np.convolve(ext[:, 1], w, 'valid')]


def fit_circle(xy):
    A = np.c_[2 * xy, np.ones(len(xy))]
    s = np.linalg.lstsq(A, (xy ** 2).sum(1), rcond=None)[0]
    c = s[:2]
    r = math.sqrt(max(s[2] + c @ c, 1e-9))
    d = np.hypot(*(xy - c).T) - r
    return c, r, float(np.sqrt((d ** 2).mean())), float(np.abs(d).max())


def simplify_closed(p, tol):
    """Indices of the points a closed loop keeps (Douglas-Peucker from its two farthest-apart points)."""
    n = len(p)
    i0 = 0
    i1 = int(np.argmax(np.hypot(*(p - p[0]).T)))
    keep = np.zeros(n, bool)
    keep[[i0, i1]] = True

    def run(a, b):
        stack = [(a, b)]
        while stack:
            a, b = stack.pop()
            idx = np.arange(a + 1, b) % n
            if not len(idx):
                continue
            A, B = p[a % n], p[b % n]
            d = B - A
            L = math.hypot(*d)
            q = p[idx] - A
            dist = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / L if L > 1e-12 else np.hypot(*q.T)
            k = int(np.argmax(dist))
            if dist[k] > tol:
                keep[idx[k]] = True
                stack.append((a, a + 1 + k))
                stack.append((a + 1 + k, b))
    run(i0, i1)
    run(i1, n)
    return np.nonzero(keep)[0]


def loop_prims(xy, res):
    """A closed loop as 2D pieces in order: ('circle', c, r) | ('line', p0, p1) | ('spline', pts) | ('closed_spline', pts)."""
    tolc = max(0.12, 0.45 * res)
    c, r, rms, mx = fit_circle(xy)
    if rms < tolc and mx < 3 * tolc + 0.02 * r and r < 400:
        return [('circle', c, r)]
    s = smooth_closed(xy, 2)
    ki = simplify_closed(s, max(0.15, 0.5 * res))
    if len(ki) < 3:
        return None
    v = s[ki]
    n = len(v)
    a = v - np.roll(v, 1, 0)
    b = np.roll(v, -1, 0) - v
    lb = np.hypot(*b.T)
    turn = np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1)))
    straight = lb > max(4.0, 12 * res)                       # v[i] -> v[i+1] is a straight run
    corner = (turn > math.radians(28)) | straight | np.roll(straight, 1)
    idx = np.nonzero(corner)[0]
    if len(idx) < 2:
        per = float(np.hypot(*(s - np.roll(s, 1, 0)).T).sum())
        step = max(1, len(s) // max(12, int(per / 2.0)))
        return [('closed_spline', s[::step])]
    prims = []
    for k in range(len(idx)):
        i0, i1 = idx[k], idx[(k + 1) % len(idx)]
        p0, p1 = v[i0], v[i1]
        if math.hypot(*(p1 - p0)) < 1e-6:
            continue
        if (i1 - i0) % n == 1 and straight[i0]:
            prims.append(('line', p0, p1))
            continue
        a0, a1 = ki[i0], ki[i1]
        seg = s[a0:a1 + 1] if a1 > a0 else np.vstack([s[a0:], s[:a1 + 1]])
        L = float(np.hypot(*np.diff(seg, axis=0).T).sum())
        m = max(1, len(seg) // max(3, int(L / 1.5)))
        mid = seg[m:-m:m] if len(seg) > 2 * m else seg[:0]
        prims.append(('line', p0, p1) if len(mid) == 0 else ('spline', np.vstack([p0, mid, p1])))
    return prims or None


# ---- the solid ----------------------------------------------------------------------------------------------------
def smooth_surface(x0, x1, y0, y1, h, sampler):
    """Cubic spline surface S(u, v) = (u, v, height) whose control heights are the measured heights themselves,
    so it cannot overshoot next to a step."""
    from OCP.Geom import Geom_BSplineSurface
    from OCP.TColgp import TColgp_Array2OfPnt
    from OCP.TColStd import TColStd_Array1OfReal, TColStd_Array1OfInteger
    from OCP.gp import gp_Pnt

    def knots(a, b):
        n = max(4, int(math.ceil((b - a) / h)))
        return np.r_[[a] * 3, np.linspace(a, b, n + 1), [b] * 3]

    def occ(t):
        u, m = np.unique(np.round(t, 9), return_counts=True)
        ku = TColStd_Array1OfReal(1, len(u))
        km = TColStd_Array1OfInteger(1, len(u))
        for i, (a, b) in enumerate(zip(u, m)):
            ku.SetValue(i + 1, float(a))
            km.SetValue(i + 1, int(b))
        return ku, km
    tx, ty = knots(x0, x1), knots(y0, y1)
    gx = (tx[1:-3] + tx[2:-2] + tx[3:-1]) / 3
    gy = (ty[1:-3] + ty[2:-2] + ty[3:-1]) / 3
    Z = sampler(gx, gy)
    poles = TColgp_Array2OfPnt(1, len(gx), 1, len(gy))
    for j in range(len(gy)):
        for i in range(len(gx)):
            poles.SetValue(i + 1, j + 1, gp_Pnt(float(gx[i]), float(gy[j]), float(Z[j, i])))
    ku, mu = occ(tx)
    kv, mv = occ(ty)
    return Geom_BSplineSurface(poles, ku, kv, mu, mv, 3, 3)


def column(loops, top, bot):
    """The solid between two surfaces inside the loops (first = outline, the rest = holes)."""
    import cadquery as cq
    from OCP.Geom2d import Geom2d_Circle
    from OCP.GCE2d import GCE2d_MakeSegment
    from OCP.Geom2dAPI import Geom2dAPI_Interpolate
    from OCP.TColgp import TColgp_HArray1OfPnt2d
    from OCP.gp import gp_Pnt2d, gp_Ax2d, gp_Dir2d
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeWire, BRepBuilderAPI_MakeFace, BRepBuilderAPI_Sewing
    from OCP.BRepLib import BRepLib
    from OCP.BRepFill import BRepFill
    from OCP.ShapeFix import ShapeFix_Face, ShapeFix_Solid
    from OCP.TopoDS import TopoDS
    from OCP.TopAbs import TopAbs_SHELL
    from OCP.TopExp import TopExp_Explorer

    def curve(p):
        if p[0] == 'circle':
            return Geom2d_Circle(gp_Ax2d(gp_Pnt2d(float(p[1][0]), float(p[1][1])), gp_Dir2d(1, 0)), float(p[2]))
        if p[0] == 'line':
            return GCE2d_MakeSegment(gp_Pnt2d(float(p[1][0]), float(p[1][1])), gp_Pnt2d(float(p[2][0]), float(p[2][1]))).Value()
        arr = TColgp_HArray1OfPnt2d(1, len(p[1]))
        for i, (x, y) in enumerate(p[1]):
            arr.SetValue(i + 1, gp_Pnt2d(float(x), float(y)))
        api = Geom2dAPI_Interpolate(arr, p[0] == 'closed_spline', 1e-6)
        api.Perform()
        return api.Curve()

    def edges(surf, prims):
        out = []
        for p in prims:
            e = BRepBuilderAPI_MakeEdge(curve(p), surf).Edge()
            BRepLib.BuildCurve3d_s(e, 1e-5)
            out.append(e)
        return out

    def wire(es):
        mw = BRepBuilderAPI_MakeWire()
        for e in es:
            mw.Add(e)
        if not mw.IsDone():
            raise RuntimeError('an outline did not close')
        return mw.Wire()

    def face(surf, les):
        mf = BRepBuilderAPI_MakeFace(surf, wire(les[0]), True)
        for le in les[1:]:
            mf.Add(wire(le))
        fx = ShapeFix_Face(mf.Face())
        fx.FixOrientation()
        fx.Perform()
        return fx.Face()
    et = [edges(top, l) for l in loops]
    eb = [edges(bot, l) for l in loops]
    sew = BRepBuilderAPI_Sewing(1e-3)
    sew.Add(face(top, et))
    sew.Add(face(bot, eb))
    for lt, lb in zip(et, eb):
        for a, b in zip(lt, lb):
            sew.Add(BRepFill.Face_s(a, b))
    sew.Perform()
    ex = TopExp_Explorer(sew.SewedShape(), TopAbs_SHELL)
    if not ex.More():
        raise RuntimeError('the faces did not close into a shell')
    solid = ShapeFix_Solid().SolidFromShell(TopoDS.Shell_s(ex.Current()))
    s = cq.Shape.cast(solid)
    if s.Volume() < 0:
        s = cq.Shape.cast(solid.Reversed())
    return s


def field_mesh(top, bot, sil, lo, res, flat=(False, False)):
    """Triangles of the same skin, straight from the maps (meshing the big spline faces in the kernel takes minutes)."""
    sm = smooth141
    Tt, Bb = (top if flat[0] else sm(top)), (bot if flat[1] else sm(bot))
    H, W = sil.shape
    idx = np.arange(H * W).reshape(H, W)
    XX, YY = np.meshgrid(lo[0] + (np.arange(W) + 0.5) * res, lo[1] + (np.arange(H) + 0.5) * res)
    q = sil[:-1, :-1] & sil[1:, :-1] & sil[:-1, 1:] & sil[1:, 1:]
    a, b, c, d = idx[:-1, :-1][q], idx[:-1, 1:][q], idx[1:, 1:][q], idx[1:, :-1][q]
    f = np.r_[np.c_[a, b, c], np.c_[a, c, d]]
    n = H * W
    e = np.r_[np.c_[a, b], np.c_[b, c], np.c_[c, d], np.c_[d, a]]
    _, inv, cnt = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True)
    be = e[cnt[inv.ravel()] == 1]                            # edges of one quad only: the outline and the holes
    wf = np.r_[np.c_[be[:, 1], be[:, 0], be[:, 0] + n], np.c_[be[:, 1], be[:, 0] + n, be[:, 1] + n]]
    V = np.r_[np.c_[XX.ravel(), YY.ravel(), Tt.ravel()], np.c_[XX.ravel(), YY.ravel(), Bb.ravel()]]
    return V[np.r_[f, f[:, ::-1] + n, wf]]


def write_stl(path, tri):
    n, _ = normals_areas(tri)
    rec = np.zeros(len(tri), dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]))
    rec['n'] = n
    rec['v'] = tri
    with open(path, 'wb') as f:
        f.write(b'Oakbloom skin'.ljust(80, b' '))
        f.write(struct.pack('<I', len(tri)))
        f.write(rec.tobytes())


def volume_of(body):
    # the kernel's quick volume is 10-20 % off on faces this large (cover: 105,519 against 132,703); ask for 0.1 %
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps
    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(body.wrapped, g, 1e-3, True)
    return float(g.Mass())


_last = {}


def apart(scan):
    """How many separate parts the scan holds (2.151: a file with a left and a right part is built as its biggest one,
    and has to say so): closed shells that share no corner, each at least 15 % of the biggest in volume and not lying
    inside the biggest's box (lettering, a core). 1 when it cannot be told."""
    try:
        T = read_mesh(scan, whole=True)
        if len(T) < 8 or len(T) > 400000:
            return 1
        V, inv = np.unique(np.round(T.reshape(-1, 3), 4), axis=0, return_inverse=True)
        F = inv.reshape(-1, 3)
        lab = np.arange(len(V))
        for _ in range(400):
            m = lab[F].min(1)
            new = lab.copy()
            for c in range(3):
                np.minimum.at(new, F[:, c], m)
            new = new[new]
            if np.array_equal(new, lab):
                break
            lab = new
        tl = lab[F[:, 0]]
        ids = np.unique(tl)
        if len(ids) < 2 or len(ids) > 500:
            return 1
        vol6 = np.einsum('ij,ij->i', T[:, 0], np.cross(T[:, 1], T[:, 2]))
        got = []
        for i in ids:
            k = tl == i
            q = T[k].reshape(-1, 3)
            got.append((abs(float(vol6[k].sum())) / 6.0, q.min(0), q.max(0)))
        got.sort(key=lambda g: -g[0])
        v0, lo0, hi0 = got[0]
        return 1 + sum(1 for v, lo, hi in got[1:] if v >= 0.15 * v0 and not ((lo >= lo0 - 0.5).all() and (hi <= hi0 + 0.5).all()))
    except Exception:
        return 1


def maps(scan, frame=None, res=None, axis=None, square=False, axes=None, fixed=False):
    """The scan in the build's own axes and its two height maps: everything build() measures before it draws.
    The last answers are kept, so pick() and build() of the same scan measure once. axis (0, 1, 2) names the direction
    of the maps instead of the one a top and a bottom view see most along, and square turns the part about that
    direction until its upright walls run along the grid (2.87: the levels build asks for both). axes: the part's
    axes to start from instead of the scan's own (2.89: a part drawn from three sides uses one set for all three)."""
    import json
    key = (scan, os.path.getmtime(scan), json.dumps(frame, sort_keys=True), res, axis, square, None if axes is None else json.dumps(np.round(np.asarray(axes, float), 9).tolist()), fixed)
    if key not in _last:
        if len(_last) > 1 or any(k[:2] != key[:2] for k in _last):
            _last.clear()
        _last[key] = _maps(scan, frame, res, axis, square, axes, fixed)
    return _last[key]


def _maps(scan, frame, res, want=None, square=False, axes=None, fixed=False):
    T = to_frame(read_mesh(scan), frame)
    if len(T) < 20:
        raise ValueError('the scan has no surface')
    N, A = normals_areas(T)
    R0 = own_axes(N, A) if axes is None else np.asarray(axes, float)
    T = T @ R0.T
    N = N @ R0.T
    P, Np = sample(T, N, A, 200000)
    ext = T.reshape(-1, 3).max(0) - T.reshape(-1, 3).min(0)
    sh = relief_share(P, Np, float(np.linalg.norm(ext)))
    axis = 2 if sh[2] >= max(sh) - 0.02 else int(np.argmax(sh))
    # 2.87: how much of the surface is level or upright along each axis (a part of flat levels: nearly all of it)
    prism = [float(A[(np.abs(N[:, k]) > 0.985) | (np.abs(N[:, k]) < 0.12)].sum() / A.sum()) for k in range(3)]
    if want in (0, 1, 2):
        axis = want
    # R: the frame -> the build's own axes (the chosen direction as z, then level)
    R = np.eye(3) if axis == 2 else np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]] if axis == 0 else [[0, 0, 1], [1, 0, 0], [0, 1, 0]], float)
    T = T @ R.T
    N = N @ R.T
    Lv = np.eye(3) if fixed else level(T, N, A)             # fixed (2.99): the axes as given, so three sides stay square to each other
    T = T @ Lv.T
    N = N @ Lv.T
    R = Lv @ R @ R0
    if square and not fixed:
        k = np.abs(N[:, 2]) < 0.2
        if A[k].sum() > 0:
            t = float(np.angle((A[k] * np.exp(4j * np.arctan2(N[k, 1], N[k, 0]))).sum()) / 4)
            alt_turn = 0.0
            walls_true = False
            if 'squarewalls' not in os.environ.get('OAK_OFF', ''):
                # 2.131: that is the mean of the walls' ways, right when they are square to each other. A wedge's
                # sloping wall pulls it off its flat ones (a side profile then stands 2 to 5 degrees askew and
                # nothing cut into it from the other sides is square to it): the way most of the flat walls
                # stand, when that is a sharp peak, is a second way to square to. The levels build tries it
                # (square='walls') when the mean's way does not give the part.
                ang = (np.degrees(np.arctan2(N[k, 1], N[k, 0]) - t) + 45.0) % 90.0 - 45.0
                hist = np.bincount(np.round((ang + 45.0) * 2).astype(int) % 180, weights=A[k], minlength=180)
                hist = hist + np.roll(hist, 1) + np.roll(hist, -1)
                q = int(hist.argmax())
                d_ = (ang - (0.5 * q - 45.0) + 45.0) % 90.0 - 45.0
                w_ = np.abs(d_) < 1.0
                if A[k][w_].sum() >= 0.2 * A[k].sum():
                    dt = float(0.5 * q - 45.0 + (A[k][w_] * d_[w_]).sum() / A[k][w_].sum())
                    at_mean = float(A[k][np.abs(ang) < 1.0].sum())    # (few walls stand the mean's way: it is a blend of two ways)
                    if 0.3 < abs(dt) < 45.0 and A[k][w_].sum() >= 2.0 * at_mean:
                        alt_turn = dt                        # (square='walls' asks for it; else it is told in info)
                        if square == 'walls':
                            t += math.radians(dt)
            # Add-on 1.5 ('wallpeak'): are the frame's axes the way the part's flat walls really stand? Yes when the walls
            # that stand one way to a tenth of a degree are a quarter of all upright surface and that way is the frame's
            # to 0.03 degrees. (Told in info; the outlines' main direction, a mean over traced lines that sloping sides
            # pull up to a degree off, is then set on the axes.) Turning the frame itself to that peak was tried and is
            # not done: seen from their sides a clip and a mount stood 0.3 and 0.4 degrees off it, and turned they were
            # other parts (85 -> 69 faces and 4 points less close; 17 -> 22 faces).
            if 'wallpeak' not in os.environ.get('OAK_OFF', ''):
                ang2 = (np.degrees(np.arctan2(N[k, 1], N[k, 0]) - t) + 45.0) % 90.0 - 45.0
                near = np.abs(ang2) < 2.5
                if A[k][near].sum() > 0:
                    h2 = np.bincount(np.round((ang2[near] + 2.5) * 20).astype(int), weights=A[k][near], minlength=101)
                    h2 = h2 + np.roll(h2, 1) + np.roll(h2, -1)
                    c2 = 0.05 * int(h2.argmax()) - 2.5
                    w2 = np.abs(ang2 - c2) < 0.1
                    if A[k][w2].sum() >= 0.25 * A[k].sum():
                        d2 = float((A[k][w2] * ang2[w2]).sum() / A[k][w2].sum())
                        if abs(d2) < 0.03:
                            walls_true = True                # (the frame's axes are the walls' own way: outlines traced clearly off it are squared to it)
            Rz = np.array([[math.cos(t), math.sin(t), 0], [-math.sin(t), math.cos(t), 0], [0, 0, 1.0]])
            T = T @ Rz.T
            N = N @ Rz.T
            R = Rz @ R
    ext = T.reshape(-1, 3).max(0) - T.reshape(-1, 3).min(0)
    if res is None:
        # a cell of 0.3 mm at least; a small part (under 32 mm across) gets finer cells, down to 0.1 mm, so that a
        # 1.2 mm wall or a 5 mm stud is still several cells wide (2.116: a 16 mm brick lost its walls at 0.3)
        short = float(min(ext[0], ext[1]))
        small = 0.3 if short >= 32.0 or 'smallcells' in os.environ.get('OAK_OFF', '') else max(0.1, short / 160.0)
        res = float(min(1.0, max(small, math.sqrt(ext[0] * ext[1] / 500000.0))))
    top, bot, sil, lo, dn, up = fields(T, N, A, res)
    H, W = sil.shape
    info_gap = 0
    if 'scangaps' not in os.environ.get('OAK_OFF', ''):
        # 2.116: a gap in the scan's skin. Where only one side of a wall was scanned, the lowest point over a cell is the
        # upper skin itself (or the highest one the lower skin) and the part gets a notch there that it does not have.
        # A film that the scanner's software put over one end of a hole looks the same from above; the walls beside
        # it tell the two apart: around a hole they face into the place, around a gap in a wall's skin away from it.
        # Cells of such a gap take the height of the cells around them.
        with np.errstate(invalid='ignore'):
            thin = sil & np.isfinite(top) & ((top - bot) < 0.5)
        both = (dn & sil).sum() >= 0.3 * sil.sum() and (up & sil).sum() >= 0.3 * sil.sum()
        if both and 0 < thin.sum() < 0.1 * sil.sum():
            import oak_levels as _L
            Pg, Ng = sample(T, N, A, int(min(600000, max(200000, A.sum() / res ** 2 * 2))), seed=11)
            wl = np.abs(Ng[:, 2]) < 0.35
            Pg, Ng = Pg[wl], Ng[wl]
            ijg = np.floor((Pg[:, :2] - lo) / res).astype(np.int64)
            okg = (ijg[:, 0] >= 0) & (ijg[:, 0] < W) & (ijg[:, 1] >= 0) & (ijg[:, 1] < H)
            Pg, Ng, ijg = Pg[okg], Ng[okg], ijg[okg]
            for g, miss in ((dilate(erode(thin & up & ~dn, 1), 2) & thin & ~dn, 'bot'), (dilate(erode(thin & dn & ~up, 1), 2) & thin & ~up, 'top')):
                if not g.any():
                    continue
                cl, n = _L.components(np.where(g, 0, -1))
                for ci in range(min(n, 40)):
                    c = cl == ci
                    if c.sum() * res * res < 1.0:
                        continue
                    f = c.astype(float)
                    for _ in range(3):
                        f = smooth141(f)
                    gy, gx = np.gradient(f)                  # points into the place
                    near = dilate(c, 3) & ~erode(c, 1)
                    k = near[ijg[:, 1], ijg[:, 0]]
                    zc = float(np.nanmedian(top[c]))
                    k &= np.abs(Pg[:, 2] - zc) < 4.0
                    if k.sum() < 20:
                        continue
                    gv = np.c_[gx[ijg[k, 1], ijg[k, 0]], gy[ijg[k, 1], ijg[k, 0]]]
                    ln = np.hypot(*gv.T)
                    okv = ln > 1e-3
                    if okv.sum() < 20:
                        continue
                    into = ((Ng[k][okv, :2] * gv[okv]).sum(1) / ln[okv])
                    if float(np.mean(into < -0.3)) > 0.7:    # the walls face away: material with its skin missing
                        if miss == 'bot':
                            bot = np.where(c, np.nan, bot)
                        else:
                            top = np.where(c, np.nan, top)
                        info_gap += int(c.sum())
    top = median3(fill_nan(top))
    bot = median3(fill_nan(bot))
    info = {'axis': 'xyz'[axis], 'grid': [int(W), int(H)], 'cell': round(res, 3), 'share': round(sh[axis], 3)}
    if square and not fixed and locals().get('alt_turn'):
        info['alt_turn'] = round(alt_turn, 2)
    if square and not fixed and locals().get('walls_true'):
        info['walls_true'] = True
    zs = T[:, :, 2].ravel()
    if (dn & sil).sum() < 0.3 * sil.sum():                   # no underside in the scan: a flat bottom where the walls end
        bot[:] = float(np.percentile(zs, 0.05))
        info['flat_side'] = 'bottom'
    elif (up & sil).sum() < 0.3 * sil.sum():
        top[:] = float(np.percentile(zs, 99.95))
        info['flat_side'] = 'top'
    top = np.maximum(top, bot + 0.05)
    if info_gap:
        info['scan_gap_mm2'] = round(info_gap * res * res, 1)
    return {'T': T, 'N': N, 'A': A, 'R': R, 'res': res, 'top': top, 'bot': bot, 'sil': sil, 'lo': lo, 'info': info, 'shares': sh, 'axis': axis, 'prism': prism}


def flat_z(field, sil):
    """The height of a map that is one level plane inside the outline, or None."""
    k = erode(sil, 2, RING)
    v = field[k if k.sum() > 50 else sil]
    z = float(np.median(v))
    d = np.abs(v - z)
    return round(z, 4) if d.max() < 0.15 and np.percentile(d, 99) < 0.06 else None


def flat_surface(z):
    from OCP.Geom import Geom_Plane
    from OCP.gp import gp_Ax3, gp_Pnt, gp_Dir
    return Geom_Plane(gp_Ax3(gp_Pnt(0, 0, float(z)), gp_Dir(0, 0, 1), gp_Dir(1, 0, 0)))      # its u and v are x and y


def recipe(m, holes=()):
    """What the solid is drawn from: the two maps, which of them is a plane, the outline with its holes as 2D pieces,
    and the holes to cut. Plain data, so the design script can hold it and build the same solid again."""
    res, top, bot, sil, lo = (m[k] for k in ('res', 'top', 'bot', 'sil', 'lo'))
    polys = polys_of(sil, lo, res, min_area=4.0)
    if not polys:
        raise ValueError('no outline found in the scan')
    polys.sort(key=lambda q: -abs(area2(q[0])))
    raw = [polys[0][0]] + list(polys[0][1])
    return {'res': res, 'lo': lo, 'top': top, 'bot': bot, 'sil': sil, 'flat': {'top': flat_z(top, sil), 'bot': flat_z(bot, sil)},
            'loops': [l for l in (loop_prims(q, res) for q in raw) if l], 'raw': raw, 'holes': [dict(h) for h in holes], 'bodies_found': len(polys)}


def solid_from(rec, log=lambda s: None):
    """The recipe as one solid, in the build's own axes."""
    res, lo = rec['res'], rec['lo']
    H, W = rec['top'].shape
    x0, y0, x1, y1 = lo[0], lo[1], lo[0] + W * res, lo[1] + H * res

    def surface(name):
        off = float(rec.get(name + '_offset', 0.0))
        if rec['flat'].get(name) is not None:
            return flat_surface(rec['flat'][name] + off)
        field = rec[name] + off

        def f(gx, gy):
            Y, X = np.meshgrid((gy - lo[1]) / res - 0.5, (gx - lo[0]) / res - 0.5, indexing='ij')
            return bilinear(field, Y, X)
        return smooth_surface(x0, x1, y0, y1, res, f)
    st, sb = surface('top'), surface('bot')
    try:
        body = column(rec['loops'], st, sb)
    except Exception as e:                                   # an outline the kernel will not take as drawn: plain splines
        if 'raw' not in rec:
            raise
        log(f'outline as drawn failed ({e}); closed splines')
        rec['loops'] = [[('closed_spline', smooth_closed(q, 2)[::max(1, int(1.0 / res))])] for q in rec['raw']]
        body = column(rec['loops'], st, sb)
    return cut_holes(body, rec['holes'], log)


# ---- holes the two maps cannot see (drilled from the side, or too deep and narrow to show their bottom) ----------
def groups(Q, cell=1.0):
    """A group number per point: points in touching cells of a grid belong together."""
    v = np.floor(Q / cell).astype(np.int64)
    v -= v.min(0)
    d = v.max(0) + 3
    key = (v[:, 0] + 1) * d[1] * d[2] + (v[:, 1] + 1) * d[2] + v[:, 2] + 1
    uk, inv = np.unique(key, return_inverse=True)
    ea, eb = [], []
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                if (dx, dy, dz) <= (0, 0, 0):
                    continue
                o = dx * d[1] * d[2] + dy * d[2] + dz
                j = np.minimum(np.searchsorted(uk, uk + o), len(uk) - 1)
                ok = uk[j] == uk + o
                ea.append(np.nonzero(ok)[0])
                eb.append(j[ok])
    ea, eb = np.concatenate(ea), np.concatenate(eb)
    lab = np.arange(len(uk))
    while True:
        new = lab.copy()
        np.minimum.at(new, ea, lab[eb])
        np.minimum.at(new, eb, lab[ea])
        new = new[new]
        if np.array_equal(new, lab):
            break
        lab = new
    return lab[inv.ravel()]


def unseen(m, n=400000, tol=0.6):
    """Points of the scan, their normals, and which of them lie under the top map and over the bottom map: surface
    that neither map holds. Outside the outline counts as open air, so the outline's own walls are not in it."""
    T, N, A, res, sil, lo = (m[k] for k in ('T', 'N', 'A', 'res', 'sil', 'lo'))
    P, Np = sample(T, N, A, n, seed=3)
    t = np.where(sil, m['top'], -1e9)
    b = np.where(sil, m['bot'], 1e9)
    tm, bm = t.copy(), b.copy()
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            tm = np.minimum(tm, _shift(t, dy, dx, -1e9))
            bm = np.maximum(bm, _shift(b, dy, dx, 1e9))
    i = np.clip(np.floor((P[:, 1] - lo[1]) / res).astype(int), 0, sil.shape[0] - 1)
    j = np.clip(np.floor((P[:, 0] - lo[0]) / res).astype(int), 0, sil.shape[1] - 1)
    return P, Np, (tm[i, j] - P[:, 2] > tol) & (P[:, 2] - bm[i, j] > tol)


def _basis(a):
    e1 = np.cross(a, [0, 0, 1.0] if abs(a[2]) < 0.9 else [1.0, 0, 0])
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(a, e1)


def _on_cyl(P, Np, a, c, r, tol):
    """Which points lie on the inside of the cylinder (axis a through c, radius r): on its wall, facing its axis."""
    d = P - c
    rad = d - np.outer(d @ a, a)
    rl = np.linalg.norm(rad, axis=1)
    return (np.abs(rl - r) < tol) & (np.abs(Np @ a) < 0.3) & ((Np * rad).sum(1) < -0.75 * rl)


def fit_cylinder(Q, Nq, rng, tol=0.25):
    """The round hole most of these points lie on: (axis, point on it, radius, which points), or None."""
    n = len(Q)
    sub = rng.choice(n, min(n, 1500), replace=False)
    Qs, Ns = Q[sub], Nq[sub]
    best = None
    for _ in range(80):
        i, j = rng.choice(len(Qs), 2, replace=False)
        a = np.cross(Ns[i], Ns[j])
        l = np.linalg.norm(a)
        if l < 0.3:
            continue
        a /= l
        e1, e2 = _basis(a)
        # across the axis the two normals meet at the centre
        p1, p2 = np.array([Qs[i] @ e1, Qs[i] @ e2]), np.array([Qs[j] @ e1, Qs[j] @ e2])
        n1, n2 = np.array([Ns[i] @ e1, Ns[i] @ e2]), np.array([Ns[j] @ e1, Ns[j] @ e2])
        M = np.c_[n1, -n2]
        if abs(np.linalg.det(M)) < 0.2:
            continue
        s = np.linalg.solve(M, p2 - p1)
        if s[0] < 0 or s[1] < 0:                            # a hole's wall faces its axis
            continue
        c2 = p1 + s[0] * n1
        r = (abs(s[0]) + abs(s[1])) / 2
        if not 0.5 < r < 80 or abs(abs(s[0]) - abs(s[1])) > 0.25 * r + 0.3:
            continue
        c = c2[0] * e1 + c2[1] * e2
        k = int(_on_cyl(Qs, Ns, a, c, r, 1.6 * tol).sum())
        if best is None or k > best[0]:
            best = (k, a, c, r)
    if best is None or best[0] < 12:
        return None
    _, a, c, r = best
    for it in range(4):
        k = _on_cyl(Q, Nq, a, c, r, (1.6 if it < 2 else 1.0) * tol)
        if k.sum() < 12:
            return None
        w, v = np.linalg.eigh(Nq[k].T @ Nq[k])
        a2 = v[:, 0]
        if abs(a2 @ a) > 0.95:                              # (a short or half-seen wall cannot turn the axis far)
            a = a2 * np.sign(a2 @ a)
        e1, e2 = _basis(a)
        c2, r, rms, _ = fit_circle(np.c_[Q[k] @ e1, Q[k] @ e2])
        c = c2[0] * e1 + c2[1] * e2
    k = _on_cyl(Q, Nq, a, c, r, tol)
    return (a, c, r, k) if k.sum() >= 12 else None


def in_skin(m, X):
    """Which points lie in the skin's material (between the two maps, inside the outline)."""
    res, top, bot, sil, lo = (m[k] for k in ('res', 'top', 'bot', 'sil', 'lo'))
    H, W = sil.shape
    i = np.floor((X[:, 1] - lo[1]) / res).astype(int)
    j = np.floor((X[:, 0] - lo[0]) / res).astype(int)
    ok = (i >= 0) & (i < H) & (j >= 0) & (j < W)
    i, j = np.clip(i, 0, H - 1), np.clip(j, 0, W - 1)
    return ok & sil[i, j] & (X[:, 2] < top[i, j]) & (X[:, 2] > bot[i, j])


def in_holes(holes, X, grow=0.0):
    """Which points lie inside one of the holes."""
    k = np.zeros(len(X), bool)
    for h in holes:
        p, a = np.asarray(h['p'], float), np.asarray(h['a'], float)
        d = X - p
        t = d @ a
        k |= (t > -grow) & (t < h['len'] + grow) & (np.linalg.norm(d - np.outer(t, a), axis=1) < h['r'] + grow)
    return k


def hole_mesh(m, holes):
    """Triangles of the holes' walls and flat ends, where they run through the skin's material."""
    out = []
    for n, h in enumerate(holes):
        h = dict(h, p=np.asarray(h['p'], float), a=np.asarray(h['a'], float))
        e1, e2 = _basis(h['a'])
        nu = max(24, int(2 * math.pi * h['r'] / 0.4))
        nt = max(2, int(h['len'] / 0.4))
        u = np.linspace(0, 2 * math.pi, nu + 1)
        t = np.linspace(0, h['len'], nt + 1)
        ring = h['r'] * (np.outer(np.cos(u), e1) + np.outer(np.sin(u), e2))
        V = h['p'] + ring[None] + (t[:, None] * h['a'])[:, None]                # (nt+1, nu+1, 3)
        a, b, c, d = V[:-1, :-1], V[:-1, 1:], V[1:, 1:], V[1:, :-1]
        tri = np.r_[np.stack([a, c, b], 2).reshape(-1, 3, 3), np.stack([a, d, c], 2).reshape(-1, 3, 3)]
        if not h['through']:
            end = h['p'] + h['len'] * h['a']
            rr = np.linspace(0, h['r'], max(2, int(h['r'] / 0.4)) + 1)
            D = end + rr[:, None, None] * (ring / h['r'])[None]
            a, b, c, d = D[:-1, :-1], D[:-1, 1:], D[1:, 1:], D[1:, :-1]
            tri = np.r_[tri, np.stack([a, b, c], 2).reshape(-1, 3, 3), np.stack([a, c, d], 2).reshape(-1, 3, 3)]
        cen = tri.mean(1)
        others = holes[:n] + holes[n + 1:]
        keep = in_skin(m, cen) & ~(in_holes(others, cen, -0.01) if others else False)
        out.append(tri[keep])
    return np.concatenate(out) if out else np.zeros((0, 3, 3))


# A hole's wall is seen most of the way round. A round between two faces fits a cylinder as well (its surface faces
# its axis too), but covers a quarter to a half turn: on the real race bracket three such rounds were taken as holes,
# and each cut that the kernel then refused cost 10-20 s (round 286).
TURN = 0.8


def _axis_holes(Q, Nq, per):
    """Round holes along x, y or z among these points, by where their walls' normals meet: a wall point at radius r
    looks at its axis, so point + r x normal piles up on the axis for the right r. [(axis, point on it, radius)],
    most certain first, for radii 0.5 to 4 mm."""
    out = []
    for ax in range(3):
        k = np.abs(Nq[:, ax]) < 0.15
        if k.sum() < 30:
            continue
        o = [i for i in range(3) if i != ax]
        X, N2 = Q[k][:, o], Nq[k][:, o]
        N2 = N2 / np.maximum(np.linalg.norm(N2, axis=1), 1e-9)[:, None]
        lo = X.min(0) - 5.0
        w = int(math.ceil((X[:, 0].max() + 5.0 - lo[0]) / 0.1)) + 1
        hgt = int(math.ceil((X[:, 1].max() + 5.0 - lo[1]) / 0.1)) + 1
        if w * hgt > 4000000:
            continue
        best = {}
        for r in np.arange(0.5, 4.01, 0.1):
            C = X + r * N2
            ij = np.floor((C - lo) / 0.1).astype(int)
            cnt = np.bincount(ij[:, 1] * w + ij[:, 0], minlength=w * hgt).reshape(hgt, w).astype(float)
            sm = cnt.copy()                                  # (a 3 x 3 sum: the pile may sit on a cell border)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy or dx:
                        sm += _shift(cnt, dy, dx, 0.0)
            need = 0.5 * 2 * math.pi * r * 0.8 / per         # half the wall of a hole 0.8 mm long
            for i, j in zip(*np.nonzero(sm >= need)):
                if sm[i, j] >= sm[max(i - 3, 0):i + 4, max(j - 3, 0):j + 4].max():
                    key = (i // 5, j // 5)
                    sc = sm[i, j] / r                         # (how much of a wall: the same pile at the wrong r is spread thinner)
                    if key not in best or sc > best[key][0]:
                        best[key] = (sc, i, j, float(r))
        for sc, i, j, r in sorted(best.values(), reverse=True)[:60]:
            c2 = lo + (np.array([j, i]) + 0.5) * 0.1
            near = np.linalg.norm(X + r * N2 - c2, axis=1) < 0.25
            if near.sum() < 10:
                continue
            c2 = (X[near] + r * N2[near]).mean(0)
            r = float(np.linalg.norm(X[near] - c2, axis=1).mean())
            a = np.zeros(3); a[ax] = 1.0
            c = np.zeros(3); c[o] = c2
            out.append((sc, a, c, r))
    got = []
    for sc, a, c, r in sorted(out, key=lambda q: -q[0]):     # (one pile can top two cells)
        if not any(a @ a2 > 0.9 and np.linalg.norm(c - c2) < 0.3 and abs(r - r2) < 0.3 for a2, c2, r2 in got):
            got.append((a, c, r))
    return got


def side_holes(m, log=lambda s: None):
    """Round holes in the scan that the skin has filled: each {'p': a point on the axis at the hole's start, 'a': the
    axis from there into the hole, 'r', 'len', 'through'} in the build's own axes."""
    if '_holes' not in m:
        m['_holes'] = _side_holes(m, log)
    return m['_holes']


def _side_holes(m, log):
    P, Np, hid = unseen(m)
    if hid.sum() < 30:
        return []
    per = float(m['A'].sum()) / len(P)                      # mm2 of scan per point
    Q, Nq = P[hid], Np[hid]
    lab = groups(Q)
    rng = np.random.default_rng(11)

    inside = lambda X: in_skin(m, X)
    out = []

    def take(a, c, r, ki, log=log):                         # ki: the hidden points on the wall, as places in Q
        # every point of the scan on this wall, seen by a map or not, says how far the hole runs
        d = P - c
        near = np.abs(np.linalg.norm(d - np.outer(d @ a, a), axis=1) - r) < 0.5
        kk = np.zeros(len(P), bool)
        kk[near] = _on_cyl(P[near], Np[near], a, c, r, 0.25)
        tq = np.sort((Q[ki] - c) @ a)
        t = (P[kk] - c) @ a
        t = t[(t > tq[0] - 0.5) & (t < tq[-1] + 0.5)] if len(t) else t
        if len(t) < 20:
            return
        # the wall's run along the axis: the longest stretch without a gap
        hist = np.bincount(np.floor((t - t.min()) / 0.5).astype(int))
        full = hist > 0.15 * np.median(hist[hist > 0])
        runs, s0 = [], None
        for i_, f_ in enumerate(np.r_[full, False]):
            if f_ and s0 is None:
                s0 = i_
            if not f_ and s0 is not None:
                runs.append((s0, i_)); s0 = None
        s0, s1 = max(runs, key=lambda q: q[1] - q[0])
        t0, t1 = t.min() + 0.5 * s0, t.min() + 0.5 * s1
        tt = (P[kk] - c) @ a
        sel = (tt >= t0) & (tt <= t1)
        area = float(sel.sum()) * per
        length = t1 - t0
        e1, e2 = _basis(a)
        ang = np.arctan2((P[kk][sel] - c) @ e2, (P[kk][sel] - c) @ e1)
        turn = len(np.unique(np.floor(ang / (2 * math.pi) * 24).astype(int))) / 24.0
        hidden_share = float(len(ki)) * per / max(area, 1e-9)
        mid = c + (t0 + t1) / 2 * a
        if any(abs(o['a'] @ a) > 0.97 and np.linalg.norm(np.cross(mid - o['p'], o['a'])) < 0.5 * o['r'] + 0.5 * r and -1 < (mid - o['p']) @ o['a'] < o['len'] + 1 for o in out):
            return                                     # the same hole again
        if hidden_share < 0.3:                           # mostly in the maps already: a boss's hollow, a fillet, not a filled hole
            log(f'round wall not taken as a hole: r {r:.2f}, only {hidden_share:.2f} of it unseen')
            return
        if length < 0.8 or turn < TURN or area < 0.3 * 2 * math.pi * r * length * turn or area < 10:
            log(f'side hole not taken: r {r:.2f}, length {length:.1f}, {turn:.2f} of the way round, {area:.0f} mm2')
            return
        # each end: does the hole come out of the part there (open), or stop inside it (a flat end)?
        ring = [c + r * 0.9 * (math.cos(u) * e1 + math.sin(u) * e2) for u in np.linspace(0, 2 * math.pi, 8, endpoint=False)] + [c]
        ends = []
        for te, sg in ((t0, -1.0), (t1, 1.0)):
            reach = 1.5 * r + 3.0
            steps = np.arange(0.0, reach + 2 * r + 3, 0.25)
            ins = np.stack([inside(np.asarray(ring) + (te + sg * s_) * a) for s_ in steps])     # (steps, 9)
            frac = ins.mean(1)
            out_at = np.nonzero(frac < 0.02)[0]
            first_open = np.nonzero(~ins[:, -1])[0]
            # 2.109.1: the scan's own points on the hole's floor (a flat or drill-point end) say it stops here,
            # however near the part's other side is (a slanted hole ending 7 mm above the bottom was cut through)
            dq = P - c
            tq_ = dq @ a
            at = (sg * (tq_ - te) > -0.3) & (sg * (tq_ - te) < 0.35 * r + 0.6)
            at[at] = np.linalg.norm(dq[at] - np.outer(tq_[at], a), axis=1) < 0.85 * r
            at[at] = np.abs(Np[at] @ a) > 0.8
            floor = float(at.sum()) * per >= 0.35 * math.pi * (0.85 * r) ** 2
            if not floor and len(first_open) and steps[first_open[0]] <= reach:
                e = steps[out_at[0]] + 0.5 if len(out_at) else steps[first_open[0]] + r + 0.5
                ends.append((te + sg * e, True))
            else:
                ends.append((te, False))
        if not (ends[0][1] or ends[1][1]):
            log(f'side hole not taken: r {r:.2f} at {np.round(c + (t0 + t1) / 2 * a, 1)} opens nowhere')
            return
        (ta, oa), (tb, ob) = ends
        if not oa:                                       # start at the open end
            a, ta, tb, oa, ob = -a, -tb, -ta, ob, oa
        out.append({'p': c + ta * a, 'a': a, 'r': float(r), 'len': float(tb - ta), 'through': bool(oa and ob), 'area': round(area, 1), 'turn': round(turn, 2), 'hidden': round(hidden_share, 2)})
    for g in np.argsort(-np.bincount(lab))[:40]:
        left = lab == g
        for _ in range(4):
            if left.sum() * per < 10:
                break
            f = fit_cylinder(Q[left], Nq[left], rng)
            if f is None:
                break
            a, c, r, k = f
            idx = np.nonzero(left)[0]
            d = Q[idx] - c
            left[idx[np.abs(np.linalg.norm(d - np.outer(d @ a, a), axis=1) - r) < 0.8]] = False     # the whole wall leaves the group, with its ragged edge
            take(a, c, r, idx[k])
    if 'holerows' not in os.environ.get('OAK_OFF', ''):
        # 2.164: small holes along the build's own axes that the fit above does not reach (all hidden points are often
        # ONE group, and a row of 2 mm holes 0.5 mm apart is a few points among many): found by their centres
        for a, c, r in _axis_holes(Q, Nq, per):
            if any(abs(o['a'] @ a) > 0.97 and abs(o['r'] - r) < 0.3 and np.linalg.norm(np.cross(c - o['p'], o['a'])) < 0.5 * r for o in out):
                continue                                     # on the line of a hole that is there already (also its other stretch, past a pocket)
            ki = np.nonzero(_on_cyl(Q, Nq, a, c, r, 0.25))[0]
            if len(ki) * per < 3:
                continue
            e1, e2 = _basis(a)                               # (a quick look before the full check: is the hidden wall there at least half way round?)
            ang = np.arctan2((Q[ki] - c) @ e2, (Q[ki] - c) @ e1)
            if len(np.unique(np.floor(ang / (2 * math.pi) * 24).astype(int))) / 24.0 >= 0.5:
                take(a, c, r, ki, lambda s_: None)
    return out


def thread_holes(m):
    """Tapped holes that the skin has filled. A thread's flanks do not face the hole's axis, so the wall fits no
    cylinder; but the normals of a thread still spread evenly about the axis and lean along it by one amount, so the
    axis is the direction the normals vary least in, and the wall is the band its points lie in. Same form as
    side_holes, with 'thread': True; 'r' is the middle of that band."""
    P, Np, hid = unseen(m)
    if hid.sum() < 30:
        return []
    per = float(m['A'].sum()) / len(P)
    Q, Nq = P[hid], Np[hid]
    lab = groups(Q)
    out = []
    for g in np.argsort(-np.bincount(lab))[:40]:
        k = lab == g
        if not 25.0 <= k.sum() * per <= 1500.0:
            continue
        X, N = Q[k], Nq[k]
        keep = np.ones(len(X), bool)
        r = None
        for _ in range(3):
            w, v = np.linalg.eigh(N[keep].T @ N[keep] / keep.sum())
            a = v[:, 0]
            e1, e2 = _basis(a)
            u, w_ = X @ e1, X @ e2
            sol = np.linalg.lstsq(np.c_[2 * u[keep], 2 * w_[keep], np.ones(int(keep.sum()))], (u * u + w_ * w_)[keep], rcond=None)[0]
            c = sol[0] * e1 + sol[1] * e2
            r = math.sqrt(max(sol[2] + sol[0] ** 2 + sol[1] ** 2, 1e-9))
            rho = np.linalg.norm(np.cross(X - c, a), axis=1)
            keep = np.abs(rho - r) < 0.25 * r + 0.3
            if keep.sum() < 30:
                break
        if keep.sum() < 30 or not 1.0 <= r <= 10.0 or not 0.04 < w[0] < 0.3 or float((rho[keep] - r).std()) > 0.25 * r:
            continue
        rad = X[keep] - c
        rad = rad - np.outer(rad @ a, a)
        if float(np.median(np.abs(np.einsum('ij,ij->i', N[keep], rad / (np.linalg.norm(rad, axis=1)[:, None] + 1e-9))))) > 0.97:
            continue                                         # a plain wall: side_holes measures it better
        t = (X[keep] - c) @ a
        ang = np.arctan2((X[keep] - c) @ e2, (X[keep] - c) @ e1)
        if len(np.unique(np.floor(ang / (2 * math.pi) * 24).astype(int))) < 22 or t.max() - t.min() < 1.5 * r:
            continue
        t0, t1 = float(t.min()), float(t.max())
        o0, o1 = (not bool(in_skin(m, (c + (t0 - r - 1.0) * a)[None])[0])), (not bool(in_skin(m, (c + (t1 + r + 1.0) * a)[None])[0]))
        if not (o0 or o1):
            continue
        if not o0:
            a, t0, t1, o0, o1 = -a, -t1, -t0, o1, o0
        out.append({'p': c + t0 * a, 'a': a, 'r': float(r), 'len': float(t1 - t0), 'through': bool(o0 and o1), 'thread': True})
    return out


CUT_S = 90.0                                               # seconds for trying failed hole cuts again, per part


def cut_holes(body, holes, log=lambda s: None):
    """The body with the holes cut: all in one cut (each cut meets the two big surfaces again, 10-20 s), and one
    by one when that does not give one valid solid. Marks each hole 'cut'.
    The kernel now and then fails on a cut for no reason that shows (a hole grazing a ramp of a surface, an end close
    to a wall), and takes the same hole when it starts or ends a few tenths of a millimetre elsewhere in the open
    air, or is 0.03 mm narrower or wider. So a hole that fails alone is tried again that way."""
    import cadquery as cq
    if not holes:
        return body

    def tool(h, e0=0.0, e1=0.0, dr=0.0):
        p, a = np.asarray(h['p'], float), np.asarray(h['a'], float)
        return cq.Solid.makeCylinder(float(h['r']) + dr, float(h['len']) + e0 + e1, cq.Vector(*(p - e0 * a).tolist()), cq.Vector(*a.tolist()))

    def cut(b, tools):
        try:
            new = b.cut(*tools)
            if new.isValid() and len(new.Solids()) == 1 and 0 < new.Volume() < b.Volume():
                return new.Solids()[0]
        except Exception:
            pass
        return None
    for h in holes:
        h['cut'] = False
    new = cut(body, [tool(h) for h in holes]) if len(holes) > 1 else None
    if new is not None:
        for h in holes:
            h['cut'] = True
        return new
    t0 = time.time()
    for h in holes:
        ways = [(0, 0, 0), (-0.4, 0, 0), (0.6, 0, 0), (0, 0, -0.03), (0, 0, 0.03)]
        if h['through']:
            ways[3:3] = [(0, -0.4, 0), (-0.3, -0.3, 0), (0.6, 0.6, 0)]
        for n, w in enumerate(ways):
            if n and time.time() - t0 > CUT_S:             # the first try of every hole is made; the tries after it share a time limit
                break
            new = cut(body, [tool(h, *w)])
            if new is not None:
                body, h['cut'] = new, True
                break
        if not h['cut']:
            log(f"side hole left out, its cut failed: d {2 * h['r']:.2f}, depth {h['len']:.1f}")
    return body


def shrink_step(path):
    """The STEP file again with its points written with 6 decimals (a millionth of a mm) instead of 12-15, each on
    one line: about a quarter smaller. The points of the two big surfaces are nearly all of the file."""
    import re
    with open(path, encoding='latin-1') as f:
        txt = f.read()

    def num(g):
        v = float(g.group(0))
        return '0.' if abs(v) < 5e-7 else ('%.6f' % v).rstrip('0')
    point = lambda g: g.group(1) + re.sub(r'-?\d+\.\d*(?:E[-+]?\d+)?', num, re.sub(r'\s+', '', g.group(2))) + '))'
    txt = re.sub(r"(CARTESIAN_POINT\('',\()([^)]*)\)\)", point, txt)
    with open(path, 'w', encoding='latin-1', newline='\n') as f:
        f.write(txt)


def mesh_of(rec):
    """Triangles of the recipe's shape, straight from the maps."""
    sil = rec['sil']
    f = lambda n: (np.full(sil.shape, rec['flat'][n]) if rec['flat'].get(n) is not None else rec[n]) + float(rec.get(n + '_offset', 0.0))
    tri = field_mesh(f('top'), f('bot'), sil, rec['lo'], rec['res'], flat=(rec['flat'].get('top') is not None, rec['flat'].get('bot') is not None))
    holes = [h for h in rec['holes'] if h.get('cut')]
    return np.r_[tri[~in_holes(holes, tri.mean(1))], hole_mesh(rec, holes)] if holes else tri


def export(body, rec, R, step, stl):
    """Back into the frame the caller gave, and onto disk."""
    import cadquery as cq
    from OCP.gp import gp_Trsf
    from OCP.TopLoc import TopLoc_Location
    Ri = np.asarray(R, float).T
    tr = gp_Trsf()
    tr.SetValues(*[float(v) for row in Ri for v in (*row, 0.0)])
    cq.Shape.cast(body.wrapped.Moved(TopLoc_Location(tr))).exportStep(step)
    shrink_step(step)
    if stl:
        write_stl(stl, mesh_of(rec) @ Ri.T)


def build(scan, step, stl, frame=None, res=None, log=lambda s: None, no_side=False, design=None):
    t0 = time.time()
    m = maps(scan, frame, res)
    info = dict(m['info'])
    rec = recipe(m, [] if no_side else side_holes(m, log))
    body = solid_from(rec, log)
    left = [{'d': round(2 * h['r'], 2), 'depth': round(h['len'], 1)} for h in rec['holes'] if not h.get('cut')]
    rec['holes'] = [h for h in rec['holes'] if h.get('cut')]
    circles = [l[0] for l in rec['loops'][1:] if l[0][0] == 'circle']
    info.update(bodies_found=rec['bodies_found'], holes=len(rec['loops']) - 1, round_holes=sorted(round(2 * float(c[2]), 2) for c in circles),
                valid=bool(body.isValid()), volume=round(volume_of(body), 1),
                side_holes=[{'d': round(2 * h['r'], 2), 'depth': round(h['len'], 1), 'through': h['through']} for h in rec['holes']],
                planes=[n for n in ('top', 'bot') if rec['flat'].get(n) is not None])
    if left:                                                 # found in the scan, but the kernel refused the cut
        info['side_holes_left_out'] = left
    export(body, rec, m['R'], step, stl)
    if design:
        try:
            info['names'] = write_design(design, rec, m['R'], scan)
            info['design'] = design
        except Exception as e:                               # the part is still built
            log(f'design not saved ({e})')
    info['seconds'] = round(time.time() - t0, 1)
    return info


# ---- the design as a script: the holes' sizes as named values ------------------------------------------------------
def write_design(path, rec, R, scan=''):
    """<name>.py with the sizes on top and this file's code copied in, and <name>.npz with the two measured surfaces.
    Running the script (CadQuery's Python) writes <name>.step and <name>.stl again. Returns the names."""
    import json
    stem = os.path.splitext(path)[0]
    name = os.path.basename(stem)
    sizes, names, loops, holes = [], [], [], []
    n = 0
    f = lambda v: repr(round(float(v), 3))
    for i, l in enumerate(rec['loops']):
        if i and l[0][0] == 'circle':
            n += 1
            sizes += [f'hole_{n}_d = {f(2 * l[0][2])}', f'hole_{n}_x = {f(l[0][1][0])}', f'hole_{n}_y = {f(l[0][1][1])}']
            names.append(f'hole_{n}_d')
            loops.append(f"[('circle', [hole_{n}_x, hole_{n}_y], hole_{n}_d / 2)]")
        else:
            loops.append('[' + ', '.join('(' + repr(q[0]) + ', ' + ', '.join(json.dumps(np.round(np.asarray(v, float), 4).tolist()) for v in q[1:]) + ')' for q in l) + ']')
    for k, h in enumerate(rec['holes'], 1):
        sizes.append(f'side_hole_{k}_d = {f(2 * h["r"])}')
        names.append(f'side_hole_{k}_d')
        ln = f(h['len'])
        if not h['through']:
            sizes.append(f'side_hole_{k}_depth = {ln}')
            names.append(f'side_hole_{k}_depth')
            ln = f'side_hole_{k}_depth'
        holes.append("{'p': %s, 'a': %s, 'r': side_hole_%d_d / 2, 'len': %s, 'through': %s}" % (json.dumps(np.round(h['p'], 4).tolist()), json.dumps(np.round(h['a'], 6).tolist()), k, ln, h['through']))
    sizes += ['top_offset = 0.0', 'bottom_offset = 0.0']
    names += ['top_offset', 'bottom_offset']
    # the outline's cells without the round holes: the script puts the holes back where its values say
    sil0 = rec['sil'].copy()
    H, W = sil0.shape
    yy, xx = np.mgrid[0:H, 0:W]
    cx, cy = rec['lo'][0] + (xx + 0.5) * rec['res'], rec['lo'][1] + (yy + 0.5) * rec['res']
    for i, l in enumerate(rec['loops']):
        if i and l[0][0] == 'circle':
            sil0 |= (cx - l[0][1][0]) ** 2 + (cy - l[0][1][1]) ** 2 < (l[0][2] + 2 * rec['res']) ** 2
    np.savez_compressed(stem + '.npz', top=rec['top'].astype(np.float32), bot=rec['bot'].astype(np.float32), sil0=np.packbits(sil0), shape=np.array(sil0.shape),
                        lo=np.asarray(rec['lo'], float), res=float(rec['res']), R=np.asarray(R, float))
    with open(os.path.abspath(__file__), encoding='utf-8') as fsrc:
        lib = fsrc.read()
    lib = lib[:lib.index("\nif __name__ == '__main__':")]
    out = [f'# {name}: the part Oakbloom built from the scan {os.path.basename(scan)} as a skin: one smooth surface over its top and',
           '# one over its bottom, closed by the outline, with the round holes cut. The sizes below can be changed; then run',
           f"# this file with CadQuery's Python and it writes {name}.step and {name}.stl again, next to itself. It needs",
           f'# {name}.npz (the two surfaces as measured) in the same folder. Lengths are in mm, in the part\'s own axes.',
           '', '# ---- sizes --------------------------------------------------------------------------------------------------------',
           *sizes, '',
           '# ---- the outline and the holes, drawn from the sizes ---------------------------------------------------------------',
           f"FLAT = {json.dumps(rec['flat'])}".replace('null', 'None'),
           'LOOPS = [', *[f'    {l},' for l in loops], ']',
           'HOLES = [', *[f'    {h},' for h in holes], ']', '',
           "# ---- Oakbloom's own code for the skin (app/core/cad/oak_skin.py), copied in so that this file runs alone ----------",
           lib.rstrip(), '', '',
           "if __name__ == '__main__':",
           '    import os',
           '    _stem = os.path.splitext(os.path.abspath(__file__))[0]',
           "    _D = np.load(_stem + '.npz')",
           "    _sil = np.unpackbits(_D['sil0'])[:int(_D['shape'][0]) * int(_D['shape'][1])].reshape(tuple(int(v) for v in _D['shape'])).astype(bool)",
           "    _rec = {'res': float(_D['res']), 'lo': _D['lo'], 'top': _D['top'].astype(float), 'bot': _D['bot'].astype(float), 'flat': FLAT,",
           "            'loops': LOOPS, 'holes': HOLES, 'top_offset': top_offset, 'bot_offset': bottom_offset}",
           "    _rec['sil'] = carve(_sil, _rec)",
           '    _body = solid_from(_rec)',
           "    export(_body, _rec, _D['R'], _stem + '.step', _stem + '.stl')",
           "    print(f'{os.path.basename(_stem)}.step written: one solid, valid {_body.isValid()}, volume {volume_of(_body):.0f} mm3')", '']
    with open(path, 'w', encoding='utf-8', newline='\n') as fo:
        fo.write('\n'.join(out))
    return names


def carve(sil0, rec):
    """The outline's cells with the round through holes taken out where the recipe has them now."""
    sil = sil0.copy()
    H, W = sil.shape
    yy, xx = np.mgrid[0:H, 0:W]
    cx, cy = rec['lo'][0] + (xx + 0.5) * rec['res'], rec['lo'][1] + (yy + 0.5) * rec['res']
    for i, l in enumerate(rec['loops']):
        if i and l[0][0] == 'circle':
            sil &= (cx - l[0][1][0]) ** 2 + (cy - l[0][1][1]) ** 2 >= float(l[0][2]) ** 2
    return sil


if __name__ == '__main__':
    import json
    import sys
    a = sys.argv[1:]
    fr = json.loads(a[4]) if len(a) > 4 else None
    print(json.dumps(pick(a[1], fr) if a[0] == 'pick' else build(a[1], a[2], a[3], fr, log=lambda s: sys.stderr.write(s + '\n'), design=a[5] if len(a) > 5 else None)))
