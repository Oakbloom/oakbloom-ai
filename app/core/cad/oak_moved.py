"""2.215: what a size of a part built from a scan stands for, and what a changed size did, told in the axes of the part's file.

The names of the sizes follow the axes the part was drawn in: x_in_1 can be the thickness of a foot that lies flat in the file, or the
way from the outside to a pocket. Seen: "make the foot 3 mm thicker" changed the upright wall, "make the pocket 4 mm longer" moved its
walls inwards and made it 8 mm shorter, and both answers said that it was done. The part itself tells: each flat face that a size
places, how thick the material behind it is and how wide the opening in front of it."""
import math
import re

AX = 'xyz'


def _num(v):
    v = round(float(v), 2)
    return f'{v + 0.0:g}'


def flats(shape):
    """The part's flat faces that are square to an axis: [axis, side, place, a point on it, area]."""
    import cadquery as cq
    out = []
    for f in shape.Faces():
        if f.geomType() != 'PLANE' or f.Area() < 0.5:
            continue
        n = f.normalAt().toTuple()
        a = max(range(3), key=lambda i: abs(n[i]))
        if abs(n[a]) < 0.9998:
            continue
        c = f.Center().toTuple()
        p, b = c, f.BoundingBox()
        on = lambda q: cq.Vertex.makeVertex(*q).distance(f) < 1e-4
        if not on(p):                                        # the middle lies in a hole or outside: another place on the face
            lo, hi = (b.xmin, b.ymin, b.zmin), (b.xmax, b.ymax, b.zmax)
            i, j = [k for k in range(3) if k != a]
            p = None
            for s in (0.25, 0.75, 0.1, 0.9, 0.5, 0.03, 0.97):
                for t in (0.25, 0.75, 0.1, 0.9, 0.5, 0.03, 0.97):
                    q = list(c)
                    q[i], q[j] = lo[i] + s * (hi[i] - lo[i]), lo[j] + t * (hi[j] - lo[j])
                    if p is None and on(q):
                        p = tuple(q)
            if p is None:
                continue
        out.append({'a': a, 's': 1 if n[a] > 0 else -1, 'at': c[a], 'p': p, 'area': f.Area(), 'c': c})
    return out


def gaps(shape, faces):
    """For each face: 'back', the material behind it, and 'front', the opening before it (None: open air)."""
    from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
    from OCP.gp import gp_Dir, gp_Lin, gp_Pnt
    it = IntCurvesFace_ShapeIntersector()
    it.Load(shape.wrapped, 1e-6)
    for f in faces:
        d = [0.0, 0.0, 0.0]
        d[f['a']] = float(f['s'])
        it.Perform(gp_Lin(gp_Pnt(*f['p']), gp_Dir(*d)), -1e5, 1e5)
        w = [it.WParameter(i) for i in range(1, it.NbPnt() + 1)] if it.IsDone() else []
        f['back'] = min((-x for x in w if x < -1e-3), default=None)
        f['front'] = min((x for x in w if x > 1e-3), default=None)
    return faces


def what_moved(before, after, most=6):
    """The flat faces that stand elsewhere now, in words, or []."""
    A, B = flats(before), flats(after)
    left = list(B)
    for f in list(A):                                        # what stands where it stood
        same = [g for g in left if g['a'] == f['a'] and g['s'] == f['s'] and abs(g['at'] - f['at']) < 0.004]
        if same:
            i, j = [k for k in range(3) if k != f['a']]
            g = min(same, key=lambda g: math.hypot(g['c'][i] - f['c'][i], g['c'][j] - f['c'][j]) + abs(g['area'] - f['area']) / (1 + f['area']))
            left.remove(g)
            A.remove(f)
    pairs = []
    for f in sorted(A, key=lambda f: -f['area']):
        i, j = [k for k in range(3) if k != f['a']]
        near = [g for g in left if g['a'] == f['a'] and g['s'] == f['s']]
        if near:
            g = min(near, key=lambda g: math.hypot(g['c'][i] - f['c'][i], g['c'][j] - f['c'][j]) + 0.3 * abs(g['at'] - f['at']))
            left.remove(g)
            pairs.append((f, g))
    gaps(before, [f for f, _ in pairs])
    gaps(after, [g for _, g in pairs])
    out = []
    for f, g in pairs:
        x = AX[f['a']]
        say = []
        for k, what in (('back', 'the material behind it'), ('front', 'the opening in front of it')):
            if f[k] is not None and g[k] is not None and abs(f[k] - g[k]) > 0.004:
                say.append(f'{what} went from {_num(f[k])} to {_num(g[k])} mm')
        t = f"the flat face at {x} {_num(f['at'])}, looking {'+' if f['s'] > 0 else '-'}{x}, is now at {x} {_num(g['at'])}" + (': ' + ', '.join(say) if say else '')
        if t not in out:
            out.append(t)
    return out[:most] + ([f'and {len(out) - most} more flat faces'] if len(out) > most else [])


LINE = re.compile(r'^([XYZ]\d+|BASE) = ([-+*/(). \w]+)$', re.M)


def places(text, sizes):
    """{size: [(axis in the drawing, side it is counted from or None, place)]} of the straight walls a size of the drawing places, and the levels."""
    head = text.split('\n# ----', 3)
    head = '\n'.join(head[:3])
    env = {k: v[1] for k, v in sizes.items()}
    says, out = {}, {}
    for name, ex in LINE.findall(head):
        try:
            env[name] = float(eval(compile(ex, '<place>', 'eval'), {'__builtins__': {}}, dict(env)))
        except Exception:
            continue
        says[name] = ex
    for name, ex in says.items():
        for k in re.findall(r'\b(?:[a-z]\w*_in_\d+|(?:pocket|opening|boss)_\d+_[xy])\b', ex):   # (add-on 1.2: a pocket's own sizes)
            if k in sizes and name[0] in 'XY':
                out.setdefault(k, []).append(('XY'.index(name[0]), env[name]))
    # (add-on 1.3: a pocket's floor, said from the face round it; add-on 1.4: also in the underside, where a block the part
    # stands on is said the other way round: the underside is "bottom_1 + boss_1_height", and the height's own face is bottom_1)
    own = {}
    for row in ('TOP', 'BOTTOM'):
        m = re.search(r'^%s = \[(.*)\]$' % row, head, re.M)
        for ex in (m.group(1).split(', ') if m else []):
            terms = re.findall(r'([-+]) ([a-z]\w*)', ex)
            if not terms:
                continue
            sg, k = terms[-1]
            try:
                at = float(eval(compile(ex, '<level>', 'eval'), {'__builtins__': {}}, dict(env)))
            except Exception:
                continue
            if k in sizes and re.match(r'(pocket|boss)_\d+_(depth|height)$', k):
                own.setdefault(k, (2, at - sizes[k][1] if row == 'BOTTOM' and sg == '+' and k.endswith('height') else at))
            elif k in sizes and re.match(r'^((top|bottom)_\d+|thickness)$', k):
                own.setdefault(k, (2, at))
    for k in sizes:
        if k in own:
            out.setdefault(k, []).append(own[k])
        elif re.match(r'^((top|bottom)_\d+|thickness)$', k):   # (add-on 1.2: a plate's one level)
            out.setdefault(k, []).append((2, env.get('BASE', 0.0) + sizes[k][1]))
    return out


def turned(text):
    """The script's R: its row i is the drawing's axis i in the file. None when it cannot be read or an axis is slanted."""
    m = re.search(r'^R = (\[\[[-+\d.e, \[\]]+\]\])$', text, re.M)
    if not m:
        return None
    import ast
    R = ast.literal_eval(m.group(1))
    out = []
    for row in R:
        a = max(range(3), key=lambda i: abs(row[i]))
        if abs(row[a]) < 0.9998:
            return None
        out.append((a, 1 if row[a] > 0 else -1))
    return out if sorted(a for a, _ in out) == [0, 1, 2] else None


def stands_for(shape, text, sizes, most=16):
    """{size: 'the flat face at z 4 (looking +z): 4 mm of material behind it'} for the sizes that place flat faces."""
    R = turned(text)
    if not R:
        return {}
    here = places(text, sizes)
    F = flats(shape)
    todo = []
    for k, ps in list(here.items())[:most]:
        for ax, at in ps:
            a, s = R[ax]
            hit = [f for f in F if f['a'] == a and abs(f['at'] - s * at) < 0.02]
            for sd in (1, -1):
                h = [f for f in hit if f['s'] == sd]
                if h:
                    todo.append((k, max(h, key=lambda f: f['area'])))
    gaps(shape, [f for _, f in todo])
    out = {}
    for k, f in todo:
        x = AX[f['a']]
        t = f"flat face at {x} {_num(f['at'])}, looking {'+' if f['s'] > 0 else '-'}{x}"
        deep = re.match(r'(pocket|boss)_\d+_(depth|height)$', k)
        if deep:                                              # 2.218: "6 mm of material behind it" beside pocket_1_depth was read as the depth
            up = deep.group(2) == 'height'
            d = sizes[k][1]
            # (add-on 1.4: a face that looks down, or sideways in the file, is not "up to its top")
            to_ = (('up' if f['s'] > 0 else 'down') if up else ('down' if f['s'] > 0 else 'up')) if f['a'] == 2 else ('out' if up else 'in')
            what_ = ("the block's top" if f['s'] > 0 and f['a'] == 2 else "the block's face") if up else "the pocket's floor"
            t = (f"from the face round it at {x} {_num(f['at'] - f['s'] * d)} {to_} to {what_} at {x} {_num(f['at'])}" if up else
                 f"from the face round it at {x} {_num(f['at'] + f['s'] * d)} {to_} to {what_} at {x} {_num(f['at'])}" + (f"; {_num(f['back'])} mm of material {'under' if f['s'] > 0 and f['a'] == 2 else 'behind'} the floor" if f['back'] is not None else ''))
            if t not in out.setdefault(k, []):
                out[k].append(t)
            continue
        if k == 'thickness' and f['back'] is not None and f['back'] - sizes[k][1] > 0.02:
            # 2.219: a plate lying on its block: "13 mm of material behind it" beside a thickness of 8 was read as another thickness
            t = f"the plate from {x} {_num(f['at'] - f['s'] * sizes[k][1])} to {x} {_num(f['at'])}, without the raised block under it"
            if t not in out.setdefault(k, []):
                out[k].append(t)
            continue
        t += f", {_num(f['back'])} mm of material behind it" if f['back'] is not None else ''
        t += f", an opening of {_num(f['front'])} mm in front of it" if f['front'] is not None else ''
        if t not in out.setdefault(k, []):
            out[k].append(t)
    for i, k in enumerate(('size_x', 'size_y')):              # (its own note says x or y, the drawing's)
        if k in sizes and R[i][0] != i:
            out[k] = [f'along {AX[R[i][0]]} in the file']
    return {k: '; '.join(v[:2]) + (f'; and {len(v) - 2} more' if len(v) > 2 else '') for k, v in out.items()}
