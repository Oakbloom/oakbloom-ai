# Oakbloom's CadQuery connector (2.74): an MCP server (stdio, one JSON message per line) that takes the same commands
# as SolidCraft's call_command and batch (sketch.create, sketch.line, solid.extrude, solid.fillet, ...), builds them with
# CadQuery (OpenCascade), and saves the design as a CadQuery script with the named sizes at its top.
#   python oak_cq.py --allow-path <folder> [--allow-path <folder> ...]
# Only files inside the allowed folders are written. Nothing is read from or sent to the network.
import json
import math
import os
import re
import sys
import time
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from oak_cq_design import ADDED_SOLID, CadError, Design, _n, _sized, _solid, added_moved, added_on, added_run, added_whole, added_write  # noqa: E402

VERSION = '1.0.0'
ALLOWED = []
NAME = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
SAFE = re.compile(r'^[\sA-Za-z0-9_.+\-*/()]*$')
MATH = {k: getattr(math, k) for k in ('pi', 'sqrt', 'sin', 'cos', 'tan', 'atan2', 'radians', 'degrees')}



def scan_dir():
    """The Python of the add-on Scan to CAD (2.214): the app says where it is; in a checkout of the repository, addons/scan-to-cad."""
    d = os.environ.get('OAK_SCAN_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'addons', 'scan-to-cad', 'cad')
    if not os.path.isfile(os.path.join(d, 'oak_scan.py')):
        raise CadError('Scan to CAD is not added to Oakbloom on this computer')
    return os.path.abspath(d)


def scan_addon():
    d = scan_dir()
    if d not in sys.path:
        sys.path.append(d)
    import oak_scan
    return oak_scan


def strip_units(expr):
    s = str(expr).strip()
    s = re.sub(r'(?<=[\d\s)])\s*(mm|deg)\b', '', s)
    if not SAFE.match(s):
        raise CadError(f'the expression {expr!r} has characters a size cannot have')
    return s.strip()


def cq_vec(p):
    import cadquery as cq
    return cq.Vector(*p)


class _Kept(Design):
    """2.205: a design that keeps each step it made, as [step, values, named values], for the part's script."""
    def __init__(self):
        super().__init__()
        self.kept, self.deep, self.weld = [], 0, True


def _keeping(name):
    def step(self, *a, **k):
        if name == 'hole' and not self.deep and k.get('along') is None:      # the face it is drilled in may move with a size: its direction is kept
            n = self._nearest(cq_vec(a[0]), 'Faces')[0].normalAt(cq_vec(a[0]))
            k = dict(k, along=[round(n.x, 9), round(n.y, 9), round(n.z, 9)])
        if name == 'extrude' and not self.deep and not k.get('root'):
            root = self.rooted(a[0], a[2] if len(a) > 2 else k.get('operation', 'new'), a[3] if len(a) > 3 else k.get('direction', 'positive'), a[1] if len(a) > 1 else k.get('distance'))
            if root:
                k = dict(k, root=root)
        on = None
        if name in ('extrude', 'hole') and not self.deep and 'addfollow' not in os.environ.get('OAK_OFF', ''):
            on = added_on(self, name, a, k)                   # 2.206: the wall it sits on, so that it follows it
        self.deep += 1
        try:
            r = getattr(Design, name)(self, *a, **k)
        finally:
            self.deep -= 1
        if not self.deep:
            plain = lambda v: [plain(x) for x in v] if isinstance(v, (list, tuple)) else {q: plain(x) for q, x in v.items()} if isinstance(v, dict) else float(v) if isinstance(v, float) else v
            self.kept.append([name, plain(a), plain(k)] + ([on] if on else []))
        return r
    return step


for _name in ('sketch', 'line', 'circle', 'rectangle', 'spline') + ADDED_SOLID:
    setattr(_Kept, _name, _keeping(_name))


def _stl_box(data):
    """Lowest and highest corner of a binary STL's points (None when it is not one)."""
    import struct
    import numpy as np
    if not data or len(data) < 84:
        return None
    n = struct.unpack('<I', data[80:84])[0]
    if n < 1 or len(data) < 84 + 50 * n:
        return None
    v = np.frombuffer(data, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n, offset=84)['v'].reshape(-1, 3)
    return v.min(0), v.max(0)


def _mid_moved(before, path):
    """'the part now lies at x -60 to 70, middle 5 (was 0)' when a rebuild moved the middle of the part's box by more than 0.05 mm."""
    try:
        with open(path, 'rb') as f:
            b1 = _stl_box(f.read())
        b0 = _stl_box(before)
        if b0 is None or b1 is None:
            return ''
        m0, m1 = (b0[0] + b0[1]) / 2, (b1[0] + b1[1]) / 2
        # (from and to as well: "x 0 -> 5" alone was read as "the part now goes from x 5 to 135")
        r = lambda v: _n(round(float(v), 2))
        out = [f"{'xyz'[i]} {r(b1[0][i])} to {r(b1[1][i])}, middle {r(m1[i])} (was {r(m0[i])})" for i in range(3) if abs(float(m1[i] - m0[i])) > 0.05]
        return 'the part now lies at ' + '; '.join(out) if out else ''
    except Exception:
        return ''


class Session:
    def __init__(self):
        self.left = []      # 2.215: parts drawn here that file.new left before they were saved, latest last (see leave)
        self.own = False    # a step of Oakbloom's own build
        self.carry = {}     # 2.205: the steps added to a part whose scan is being built again (design path -> steps)
        self.new()

    def new(self):
        self.d = Design()
        self.params = {}    # name -> expression (units taken off)
        self.steps = []     # [(command, params)] that worked, to build again after a change and to write the script
        self.missed = set() # which of them did nothing when they were made (Oakbloom's own builds)
        self.name = None    # what file.new called it
        self.kept = None    # 2.215: how it stood when it was last saved
        self.asked_new = False
        self.clean = None   # 2.93: the script of a part Oakbloom built itself (levels, sides, skin), when that is the part in work
        self.add = None     # 2.205: that part as it stands, for holes, cuts and shapes added to it
        self.adding = False
        self.seen = []      # 2.215: the built parts this chat has had open here, latest last

    # 2.215: "draw a box with a lid": the box was drawn, the lid begun with file.new before the box was saved, and the box was gone.
    # A drawn part that was not saved is put aside: the answer to file.new names it, and file.open with its name brings it back.
    def stands(self):
        return (len(self.steps), dict(self.params))

    def leave(self):
        if self.clean or self.own or not self.d.bodies or self.kept == self.stands():
            return None
        name = self.name or f'part {len(self.left) + 1}'
        self.left = [x for x in self.left if x['name'].lower() != name.lower()][-4:] + [{'name': name, 'told': False, **{k: getattr(self, k) for k in ('d', 'params', 'steps', 'missed', 'kept')}}]
        return name

    def back(self, path):
        name = os.path.splitext(os.path.basename(path))[0].lower() if isinstance(path, str) else None
        x = next((x for x in self.left if name and x['name'].lower() in (name, path.lower())), None)
        if x is None:
            return None
        self.left.remove(x)
        gone = self.leave()
        self.new()
        self.name = x['name']
        for k in ('d', 'params', 'steps', 'missed', 'kept'):
            setattr(self, k, x[k])
        return {'part': x['name'], **({'note': self.aside(gone)} if gone else {})}

    @staticmethod
    def aside(*names):
        many = len(names) > 1
        return (", ".join(f'"{n}"' for n in names) + (' were not saved to a file and are' if many else ' was not saved to a file and is')
                + f' put aside: file.open with params {{path: "{names[0]}"}} brings {"the first" if many else "it"} back, to save it with file.export_step or file.export_stl')

    def saved(self, r):
        self.kept = self.stands()
        self.left = [x for x in self.left if x['name'].lower() != (self.name or '').lower()]   # (this one, begun anew)
        rest = [x for x in self.left if not x['told']]       # said once more when another part is saved
        for x in rest:
            x['told'] = True
        return {**r, **({'part': self.name} if self.name else {}), **({'note': self.aside(*[x['name'] for x in rest])} if rest else {})}

    def value(self, v, what='value'):
        if isinstance(v, bool):
            raise CadError(f'{what} must be a number')
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, str):
            env = dict(MATH)
            for k in self.params:
                env[k] = self.num_param(k)
            try:
                return float(eval(compile(strip_units(v), '<size>', 'eval'), {'__builtins__': {}}, env))
            except CadError:
                raise
            except NameError as e:
                raise CadError(f'{what}: {e} (add it with parameters.add first)')
            except Exception as e:
                raise CadError(f'{what}: {v!r} is not a size ({e})')
        raise CadError(f'{what} must be a number or an expression')

    def num_param(self, name, seen=()):
        if name in seen:
            raise CadError(f'the named value {name} refers to itself')
        env = dict(MATH)
        for k in self.params:
            if k != name and re.search(rf'\b{k}\b', self.params[name]):
                env[k] = self.num_param(k, seen + (name,))
        return float(eval(compile(self.params[name], '<size>', 'eval'), {'__builtins__': {}}, env))

    def within(self, p):
        # 2.77 (Oakbloom's own ramps): keep the extrusion only inside another sketch's extrusion
        w = p.get('within')
        if w is None:
            return None
        if not isinstance(w, dict) or not w.get('sketch') or w.get('distance') is None:
            raise CadError('within: {sketch, distance}')
        return (w['sketch'], self.value(w['distance'], 'distance'))

    def ends(self, p):
        # 2.77 (Oakbloom's own build): round the piece's start and/or end face edges before it is joined
        r = p.get('round')
        if r is None:
            return None
        if not isinstance(r, dict):
            raise CadError('round: {start?, end?}')
        return {k: self.value(v, k) for k, v in r.items() if k in ('start', 'end') and v}

    def pt(self, p, n, what):
        if not isinstance(p, (list, tuple)) or len(p) != n:
            raise CadError(f'{what} must be a point of {n} numbers, e.g. {[0] * n}')
        return [self.value(v, what) for v in p]

    def flat(self, cmd, p):
        """2.203: a sketch point given as its place in the part, [x, y, z], as the sketch's own [x, y]: on XZ the sketch's y points
        down, and a hole at z 25 took several tries. Kept as [x, y], so saved scripts are the same as before."""
        s = self.d.sketches.get(p.get('sketch') or p.get('name')) if cmd.startswith('sketch.') and isinstance(p.get('sketch') or p.get('name'), str) else None
        if not s:
            return p
        down = lambda v: -v if isinstance(v, (int, float)) else f'-({v})'
        two = {'XY': lambda q: [q[0], q[1]], 'XZ': lambda q: [q[0], down(q[2])], 'YZ': lambda q: [q[1], q[2]]}[s['plane']]
        one = lambda q: two(q) if isinstance(q, (list, tuple)) and len(q) == 3 else q
        return {k: one(v) if k in ('center', 'corner') else [one(q) for q in v] if k == 'points' and isinstance(v, (list, tuple)) else v for k, v in p.items()}

    def path(self, p):
        if not isinstance(p, str) or not p:
            raise CadError('give path: a full file path')
        full = os.path.abspath(p)
        if ALLOWED and not any(os.path.normcase(full).startswith(os.path.normcase(os.path.join(a, ''))) for a in ALLOWED):
            raise CadError(f'{p} is outside the folders this program may write to ({", ".join(ALLOWED)})')
        os.makedirs(os.path.dirname(full), exist_ok=True)
        return full

    # ---- one command ----------------------------------------------------------------------------------------------
    def run(self, cmd, p, record=True):
        p = p or {}
        if not isinstance(p, dict):
            raise CadError('params must be an object')
        p = self.flat(str(cmd), p)
        d = self.d
        sk = lambda: p.get('sketch') or p.get('name')
        if cmd == 'design.use':   # 2.93, Oakbloom only (not offered to the model): which design the size commands work on
            path = p.get('design')
            self.clean = self.path(path) if isinstance(path, str) and path.lower().endswith('.py') and os.path.isfile(path) else None
            self.asked_new, self.add = False, None
            for f in p.get('earlier') or []:                 # 2.215: the chat's built parts, after a restart
                if isinstance(f, str) and f.lower().endswith('.py') and os.path.isfile(f):
                    f = self.path(f)
                    self.seen = [x for x in self.seen if x != f] + [f]
            self.was_open()
            return {'design': self.clean, **(self.added_again() if self.clean else {})}
        if cmd == 'file.open':    # 2.215: a part Oakbloom built earlier, after another one was started (seen: it was drawn anew by hand)
            path = p.get('path')
            if not isinstance(path, str) or not path:
                raise CadError('give path: the .step or .py file of a part Oakbloom built from a scan')
            again = self.back(path)
            if again:
                return again
            py = os.path.splitext(path if os.path.isabs(path) or not ALLOWED else os.path.join(ALLOWED[0], path))[0] + '.py'
            if not os.path.isfile(py) or self.sizes_of(py, strict=False) is None:
                raise CadError(f'{os.path.basename(path)} is not a part Oakbloom built from a scan: only those can be opened here')
            self.clean, self.asked_new, self.add = self.path(py), False, None
            self.was_open()
            return {'design': os.path.basename(self.clean), 'parameters': {k: v[1] for k, v in self.sizes_of(self.clean)[1].items()}, **self.added_again()}
        if self.clean and cmd == 'file.new' and not self.asked_new:   # said once: this part is changed by its sizes, not drawn again
            self.asked_new = True
            raise CadError(f"the part Oakbloom built from the scan ({os.path.basename(self.clean)}) is open. To change it, use id \"parameters.list\" and "
                           'id "parameters.change" with params {changes: {name: "12 mm"}}; it is built again from its sizes. '
                           + (f'The other parts built in this chat, {", ".join(os.path.basename(f) for f in self.others())}, open with id "file.open" and params {{path}}. ' if self.others() else '')
                           + 'Only if the user asked for another, new part: call file.new again')
        if self.clean and cmd != 'file.new' and not cmd.startswith('scan.') and not self.adding:
            return self.run_clean(cmd, p)
        if cmd in ('file.export_step', 'file.export_stl', 'file.save_as', 'file.save') and isinstance(p.get('path'), str):
            own = os.path.splitext(os.path.abspath(p['path']))[0] + '.py'   # never over a part Oakbloom built itself
            if os.path.isfile(own) and self.sizes_of(own, strict=False) is not None:
                raise CadError(f"{os.path.basename(p['path'])} belongs to the part Oakbloom built itself ({os.path.basename(own)}); save under another name")
        if cmd == 'file.new':
            gone = self.leave()
            self.new()
            self.name = str(p['name'])[:60] if p.get('name') else None
            if gone and self.name and self.name.lower() == gone.lower():   # the same part, begun anew
                gone = None
            return {'name': self.name or 'Untitled', **({'note': self.aside(gone)} if gone else {})}
        if cmd in ('file.export_step', 'file.export_stl'):
            path = self.path(p.get('path'))
            if cmd == 'file.export_step' and not path.lower().endswith(('.step', '.stp')):
                raise CadError('a STEP file ends in .step')
            if cmd == 'file.export_stl' and not path.lower().endswith('.stl'):
                raise CadError('an STL file ends in .stl')
            d.export(path); return self.saved({'path': path, 'bytes': os.path.getsize(path)})
        if cmd in ('file.save_as', 'file.save'):
            path = self.path(p.get('path'))
            if not path.lower().endswith('.py'):
                path = os.path.splitext(path)[0] + '.py'
            with open(path, 'w', encoding='utf-8') as f:
                f.write(self.script(os.path.basename(path)))
            return self.saved({'path': path})
        if cmd == 'inspect.measure':
            return d.measure()
        if cmd.startswith('scan.'):   # Oakbloom's own build of a scan (not offered to the model, not a design step): the add-on Scan to CAD (2.214)
            return scan_addon().run(self, cmd, p)
        if cmd == 'parameters.add':
            ch = p.get('changes', p.get('parameters'))
            if p.get('name') is None and isinstance(ch, dict) and ch:      # 2.204: several at once, in the shape of parameters.change
                old, n = dict(self.params), len(self.steps)
                try:
                    return {'added': [self.run(cmd, {'name': k, 'expression': v}, record) for k, v in ch.items()]}
                except CadError:
                    self.params = old; del self.steps[n:]; raise
            name = p.get('name')
            if not isinstance(name, str) or not NAME.match(name) or name in self.params or name in MATH:
                raise CadError(f'a new name of letters, digits and _ is needed (not {name!r}): {{name: "width", expression: "12 mm"}}')
            expr = strip_units(p.get('expression', p.get('value', '')))
            old = dict(self.params); self.params[name] = expr
            try:
                self.num_param(name)
            except Exception as e:
                self.params = old; raise CadError(f'{name}: {e}')
            if record:
                self.steps.append((cmd, p))
            return {'name': name, 'value': self.num_param(name)}
        if cmd == 'parameters.list':
            return {'parameters': [{'name': k, 'expression': v, 'value': self.num_param(k)} for k, v in self.params.items()]}
        if cmd == 'parameters.change':
            ch = p.get('changes')
            if not isinstance(ch, dict) or not ch:
                raise CadError('give changes: {name: "12 mm"}')
            for k in ch:
                if k not in self.params:
                    raise CadError(f'no named value {k}' + self.other_part(k))
            return self.change(ch)
        # modelling commands
        d.missed = False
        if cmd == 'sketch.create':
            name = p.get('name')
            if not isinstance(name, str) or not name:
                raise CadError('give the sketch a name')
            d.sketch(name, p.get('plane', 'XY'), self.value(p.get('offset', 0), 'offset'))
        elif cmd == 'sketch.line':
            pts = p.get('points')
            if not isinstance(pts, list):
                raise CadError('points: [[x, y], ...]')
            d.line(sk(), [self.pt(q, 2, 'a point') for q in pts], bool(p.get('closed')))
        elif cmd == 'sketch.circle.center':
            dia = p.get('diameter')
            dia = self.value(dia, 'diameter') if dia is not None else 2 * self.value(p.get('radius'), 'radius')
            d.circle(sk(), self.pt(p.get('center', [0, 0]), 2, 'center'), dia)
        elif cmd == 'sketch.rectangle.center':
            if p.get('size') is not None:   # 2.203: the full width and height (a corner was taken for the size: a plate twice as big)
                c, w = p.get('center') or [0, 0], p['size']
                self.pt(c, 2, 'center'); self.pt(w, 2, 'size')
                half = lambda a, b: a + b / 2 if not isinstance(a, str) and not isinstance(b, str) else f'({b}) / 2' if a == 0 else f'({a}) + ({b}) / 2'
                p = {k: v for k, v in p.items() if k != 'size'} | {'corner': [half(a, b) for a, b in zip(c, w)]}
            d.rectangle(sk(), self.pt(p.get('center', [0, 0]), 2, 'center'), self.pt(p.get('corner'), 2, 'corner'))
        elif cmd in ('sketch.spline.fit_tolerance', 'sketch.spline.fit_point', 'sketch.spline'):
            pts = p.get('points')
            if not isinstance(pts, list):
                raise CadError('points: [[x, y], ...]')
            d.spline(sk(), [self.pt(q, 2, 'a point') for q in pts], self.value(p.get('tolerance', 0.01), 'tolerance'))
        elif cmd == 'solid.extrude':
            d.extrude(sk(), None if p.get('distance') is None else self.value(p['distance'], 'distance'), p.get('operation', 'new'),
                      p.get('direction', 'positive'), bool(p.get('through_all')), p.get('name'), self.within(p), self.ends(p))
        elif cmd == 'solid.pattern.circular':
            ax = p.get('axis', 'Z')
            if isinstance(ax, str):
                if ax.upper() not in ('X', 'Y', 'Z'):
                    raise CadError('axis: "X", "Y", "Z" or {origin: [x, y, z], dir: [x, y, z]}')
                o, dr = [0, 0, 0], [1 if ax.upper() == 'X' else 0, 1 if ax.upper() == 'Y' else 0, 1 if ax.upper() == 'Z' else 0]
            else:
                o, dr = self.pt(ax.get('origin', [0, 0, 0]), 3, 'axis origin'), self.pt(ax.get('dir', [0, 0, 1]), 3, 'axis dir')
            f = p.get('features')
            d.pattern(f if isinstance(f, list) else [f], o, dr, self.value(p.get('count'), 'count'))
        elif cmd == 'solid.hole':
            d.hole(self.pt(p.get('position'), 3, 'position'), self.value(p.get('diameter'), 'diameter'),
                   self.value(p['depth'], 'depth') if p.get('depth') is not None else None)
        elif cmd in ('solid.fillet', 'solid.chamfer'):
            e = [self.pt(q, 3, 'an edge point') for q in p.get('edges') or []]
            fc = [self.pt(q, 3, 'a face point') for q in p.get('faces') or []]
            if cmd == 'solid.fillet':
                d.fillet(self.value(p.get('radius'), 'radius'), e, fc)
            else:
                d.chamfer(self.value(p.get('distance'), 'distance'), e, fc)
        elif cmd == 'solid.zone':   # 2.77, Oakbloom's own build only (not offered to the model): a box rebuilt as a ramp
            b = p.get('box')
            if not (isinstance(b, list) and len(b) == 2):
                raise CadError('box: [[x0, y0, z0], [x1, y1, z1]]')
            d.zone(p.get('plan'), self.value(p.get('plan_distance'), 'plan_distance'), p.get('side'), self.value(p.get('side_distance'), 'side_distance'),
                   [self.pt(b[0], 3, 'box'), self.pt(b[1], 3, 'box')])
        elif cmd == 'solid.loft':
            secs = p.get('sections') or []
            d.loft([s.get('sketch') if isinstance(s, dict) else s for s in secs], p.get('operation', 'join'))
        else:
            raise CadError(f'unknown command {cmd!r}. Commands: ' + ', '.join(COMMANDS))
        if record:
            if d.missed:
                self.missed.add(len(self.steps))
            self.steps.append((cmd, p))
        notes, d.notes = d.notes, []
        return {'ok': True, 'bodies': len(d.bodies), **({'note': '; '.join(notes)} if notes else {})}

    # ---- 2.93: a part Oakbloom built itself (a script with named sizes on top): its sizes through the same commands ----
    # 2.215: a cast part's script too: "the cast part Oakbloom built from the scan", "# ---- sizes: the heights of ..." (seen: "not a
    # design of Oakbloom" for every size of it, and the part was drawn anew by hand)
    MARK, BUILT = '# ---- sizes', 'part Oakbloom built from the scan'

    def was_open(self):
        if self.clean:
            self.seen = [f for f in self.seen if f != self.clean] + [self.clean]

    def others(self):
        """The built parts this chat had open before the one that is open now."""
        return [f for f in self.seen if f != self.clean and os.path.isfile(f)]

    def other_part(self, name):
        for f in reversed(self.others()):
            got = self.sizes_of(f, strict=False)
            if got and name in got[1]:
                return f'. {os.path.basename(f)} has {name}: file.open with params {{path: {json.dumps(f)}}} opens that part'
        return ''

    def sizes_of(self, script, strict=True):
        """(text, {name: (line number, value)}) of a design script of Oakbloom's own builds; None when it is not one."""
        try:
            with open(script, encoding='utf-8') as f:
                text = f.read()
        except OSError:
            text = ''
        if self.MARK not in text or self.BUILT not in text.split(self.MARK)[0]:
            if strict:
                raise CadError(f'{os.path.basename(script)} is not there any more or not a design of Oakbloom')
            return None
        lines, out, on = text.split('\n'), {}, False
        for i, ln in enumerate(lines):
            if ln.startswith(self.MARK):
                on = True
            elif on and ln.startswith('# ----'):
                break
            elif on:
                m = re.match(r'^([A-Za-z_]\w*) = (-?\d+(?:\.\d+)?)\s*(#.*)?$', ln)
                if m:
                    out[m.group(1)] = (i, float(m.group(2)), (m.group(3) or '').lstrip('# ').strip())
        return text, out

    # 2.132.1: a size that is changed keeps what it was in the scan in its note, and the answer says how far it is from
    # that: the model had guessed it (the test PC: "0.15 mm larger than the scan" for 0.5). Only in designs with this line,
    # written when the part is built: an older design may have been changed already.
    AS_BUILT = '# a changed size says what it was in the scan'

    def as_built(self, info):
        f = info.get('design') if isinstance(info, dict) else None
        got = self.sizes_of(f, strict=False) if isinstance(f, str) and f.lower().endswith('.py') and os.path.isfile(f) else None
        if got and self.AS_BUILT not in got[0]:
            head, rest = got[0].split(self.MARK, 1)
            line, rest = rest.split('\n', 1)
            with open(f, 'w', encoding='utf-8', newline='\n') as out:
                out.write(f'{head}{self.MARK}{line}\n{self.AS_BUILT}\n{rest}')
        return info

    def build_clean(self, script):
        import subprocess
        # 2.202: the script's own Python asks Windows for full speed too (the setting is not handed down to it), then
        # runs the script as before
        first = ('import os, runpy, sys\n'
                 'sys.path.insert(0, sys.argv[1])\n'
                 'try:\n    import oak_speed; oak_speed.full_speed()\nexcept Exception:\n    pass\n'
                 'try:\n    import oak_limit; oak_limit.limit()\nexcept Exception:\n    pass\n'    # (2.212: and keeps to its share of the memory, oak_limit.py)
                 'sys.path.pop(0); sys.modules.pop("oak_speed", None); sys.modules.pop("oak_limit", None)\n'
                 'sys.argv = sys.argv[2:]; sys.path.insert(0, os.path.dirname(os.path.abspath(sys.argv[0])))\n'
                 'runpy.run_path(sys.argv[0], run_name="__main__")\n')
        r = subprocess.run([sys.executable, '-c', first, os.path.dirname(os.path.abspath(__file__)), script], cwd=os.path.dirname(script), capture_output=True, text=True, timeout=900)
        said = (r.stdout or '').strip().splitlines()[-1:] or ['']
        ok = r.returncode == 0 and 'valid True' in said[0]
        self.moved = []                                      # 2.206: added steps that moved with their walls in this build
        for line in (r.stdout or '').splitlines() if ok else []:
            if line.startswith('added steps moved with their walls: '):
                try:
                    import ast
                    self.moved = ast.literal_eval(line.split(': ', 1)[1])
                except Exception:
                    pass
        return ok, said[0] if r.returncode == 0 else (r.stderr or '').strip().splitlines()[-1:][0] if (r.stderr or '').strip() else 'it did not run'

    # 2.215: the sizes' names follow the drawing's axes, not the file's: what each stands for and what a change did (oak_moved.py)
    def stands_for(self, script, text, sizes, most):
        if 'sizemoved' in os.environ.get('OAK_OFF', ''):
            return {}
        try:
            import cadquery as cq
            import oak_moved
            return oak_moved.stands_for(cq.importers.importStep(os.path.splitext(script)[0] + '.step').val(), text, sizes, most)
        except Exception as e:
            sys.stderr.write(f'[oak_cq] what the sizes stand for: {str(e)[:120]}\n')
            return {}

    def what_moved(self, before, step):
        if 'sizemoved' in os.environ.get('OAK_OFF', '') or not before:
            return []
        import tempfile
        try:
            import cadquery as cq
            import oak_moved
            with tempfile.TemporaryDirectory() as t:
                f = os.path.join(t, 'before.step')
                with open(f, 'wb') as o:
                    o.write(before)
                return oak_moved.what_moved(cq.importers.importStep(f).val(), cq.importers.importStep(step).val())
        except Exception as e:
            sys.stderr.write(f'[oak_cq] what moved: {str(e)[:120]}\n')
            return []

    def list_again(self, script, stem, why='still had the old sizes'):
        # 2.204: the same part as features for a CAD program (<name>-features.json) kept the old sizes after a change, and
        # whoever opened it there got the old part. Written again from the script, checked against the new STEP; a list
        # that cannot follow is taken away, and that is said.
        path = stem + '-features.json'
        if not os.path.isfile(path):
            return ''
        import subprocess
        fresh = path + '.new'
        try:
            r = subprocess.run([sys.executable, os.path.join(scan_dir(), 'oak_features.py'), script, fresh, stem + '.step'],
                               cwd=os.path.dirname(script), capture_output=True, text=True, timeout=90)
            info = json.loads((r.stdout or '').strip().splitlines()[-1])
            if info and (info.get('check') or {}).get('same') and os.path.isfile(fresh):
                os.replace(fresh, path)
                return ''
        except Exception as e:
            sys.stderr.write(f'[oak_cq] feature list: {str(e)[:120]}\n')
        for f in (fresh, path):
            try:
                os.remove(f)
            except OSError:
                pass
        return f'. {os.path.basename(path)} {why} and could not be made again, so it was removed: tell the user'

    def run_clean(self, cmd, p):
        script, stem = self.clean, os.path.splitext(self.clean)[0]
        text, sizes = self.sizes_of(script)
        if cmd == 'parameters.list':
            is_ = self.stands_for(script, text, sizes, 16)
            return {'design': os.path.basename(script), 'parameters': [{'name': k, 'expression': str(v[1]), 'value': v[1], **({'note': v[2]} if v[2] else {}), **({'in_the_file': is_[k]} if k in is_ else {})} for k, v in sizes.items()]}
        if cmd == 'parameters.change':
            ch = p.get('changes')
            if not isinstance(ch, dict) or not ch:
                raise CadError('give changes: {name: "12 mm"}')
            lines, said = text.split('\n'), []
            for k, v in ch.items():
                if k not in sizes:
                    raise CadError(f'no named value {k}. Named values: ' + ', '.join(sizes) + self.other_part(k))
                new, was, note = round(float(self.value(v, k)), 4), sizes[k][1], sizes[k][2]
                m = re.search(r'(-?\d+(?:\.\d+)?) in the scan$', note)
                if m:
                    was = float(m.group(1)); note = note[:m.start()].rstrip('; ')
                scan = ''
                if self.AS_BUILT in text:
                    by = round(new - was, 4)
                    scan = f' ({was:g} in the scan, now {abs(by):g} {"more" if by > 0 else "less"})' if by else ' (as in the scan)'
                    note = '; '.join(x for x in (note, f'{was:g} in the scan' if by else '') if x)
                lines[sizes[k][0]] = f'{k} = {new!r}' + (f'   # {note}' if note else '')
                said.append(f'{k}: {sizes[k][1]} -> {new}{scan}')
            keep = {x: open(stem + x, 'rb').read() for x in ('.step', '.stl') if os.path.isfile(stem + x)}
            with open(script, 'w', encoding='utf-8', newline='\n') as f:
                f.write('\n'.join(lines))
            try:
                ok, how = self.build_clean(script)
            except Exception as e:
                ok, how = False, str(e)[:120]
            if not ok:                                       # as it was: the script and its files
                with open(script, 'w', encoding='utf-8', newline='\n') as f:
                    f.write(text)
                for x, data in keep.items():
                    with open(stem + x, 'wb') as f:
                        f.write(data)
                raise CadError('the part cannot be built with ' + ', '.join(said) + f' ({how[:160]}); nothing was changed')
            self.add = None
            moved = ''
            if getattr(self, 'moved', None):                 # 2.206: the new places are written into the script's ADDED
                try:
                    with open(script, encoding='utf-8') as f:
                        now = f.read()
                    with open(script, 'w', encoding='utf-8', newline='\n') as f:
                        f.write(self.added_text(now, added_moved(self.added_steps(now), self.moved)))
                    moved = '; ' + ', '.join(f'added step {i} moved {round(abs(sh), 2):g} mm with its wall' for i, sh in self.moved)
                except Exception as e:
                    sys.stderr.write(f'[oak_cq] added steps: new places not written ({str(e)[:120]})\n')
            # 2.215: a size that moves one wall only moves the part's middle. "A hole in the middle of the bottom" was then
            # cut at the old middle (5 mm off) and the user was told nothing: the answer names the new middle in words.
            mid = _mid_moved(keep.get('.stl'), stem + '.stl') if 'midsaid' not in os.environ.get('OAK_OFF', '') else ''
            did = self.what_moved(keep.get('.step'), stem + '.step')
            # 2.218: a height moves a pocket's floor along. "2 mm thicker but the pocket as deep" was then changed twice by
            # the model, which read the moved floor as a changed depth: say the depths that stayed.
            # (add-on 1.4: a block or pocket in the underside may stand where it stood: "moved along" only where its face did)
            still = []
            if any(re.match(r'(thickness|top_\d+|bottom_\d+)$', k) for k in ch):
                try:
                    import oak_moved
                    now_ = self.sizes_of(script)[1]
                    was_, is_ = oak_moved.places(text, sizes), oak_moved.places('\n'.join(lines), now_)
                except Exception:
                    was_, is_ = {}, {}
                for k, v in sizes.items():
                    if k not in ch and re.match(r'(pocket|boss)_\d+_(depth|height)$', k):
                        a_, b_ = was_.get(k), is_.get(k)
                        went = True if not a_ or not b_ else abs(a_[0][1] - b_[0][1]) > 1e-6
                        if went or any(re.match(r'(thickness|top_\d+)$', q) for q in ch):
                            still.append(f'{k} is still {v[1]:g} mm' + (f', {"its floor" if k.endswith("depth") else "its top" if not re.search("on the underside", v[2] or "") else "its face"} moved along' if went else ', and it stands where it stood'))
            return {'changed': said, **({'unchanged': still[:6]} if still else {}), **({'moved': did, 'check': 'is this what was asked for? If not, set the size back and take the right one'} if did else {}), 'rebuilt': how + moved, **({'middle': mid} if mid else {}), 'step': stem + '.step', 'stl': stem + '.stl',
                    'note': "the part's own files were built again in place (the earlier version is replaced); file.export_step {path} saves a copy under another name" + self.list_again(script, stem)}
        if cmd in ('file.export_step', 'file.export_stl'):
            ext = '.step' if cmd == 'file.export_step' else '.stl'
            path = self.path(p.get('path'))
            if not path.lower().endswith(ext) and not (ext == '.step' and path.lower().endswith('.stp')):
                raise CadError(f'the file ends in {ext}')
            if not os.path.isfile(stem + ext):
                raise CadError(f'{os.path.basename(stem + ext)} is not there')
            if os.path.normcase(path) != os.path.normcase(stem + ext):
                import shutil
                shutil.copyfile(stem + ext, path)
                return {'path': path, 'bytes': os.path.getsize(path)}
            return {'path': path, 'bytes': os.path.getsize(path), 'note': "this is the part's own file, already up to date; no copy was made"}
        if cmd in ('file.save_as', 'file.save'):
            return {'path': script}
        on = 'addsteps' not in os.environ.get('OAK_OFF', '')
        if on and cmd == 'inspect.measure':
            return self.added()['d'].measure()
        if on and cmd == 'added.remove':
            return self.added_remove(p, script, stem, text)
        if on and (cmd.startswith('sketch.') or cmd in self.ADDS):
            return self.added_step(cmd, p, script, stem, text)
        if cmd not in COMMANDS:
            raise CadError(f'{cmd!r} is not a command. This part\'s sizes: id "parameters.list" shows them, id "parameters.change" with params {{changes: {{name: "12 mm"}}}} changes them.')
        raise CadError(f"this part is the one Oakbloom built from the scan ({os.path.basename(script)}): its sizes are named values. "
                       'parameters.list shows them, parameters.change changes them and builds the part again. '
                       + ('Holes, cuts and shapes are added with the sketch.* commands, solid.extrude and solid.hole. ' if on else
                          'A cut or a new shape cannot be added to this part here, nor by building the scan again: say so to the user (it is done in a CAD program, on the STEP file) and offer no new version. ')
                       + 'file.new only if the user asked for another, new part.')

    # ---- 2.205: holes, cuts and shapes added to the part from the scan ---------------------------------------------
    # "Add a 5 mm hole in the upright wall" was refused (2.204 said so plainly; before that the model drew the whole part
    # again). Now the step is made on the finished solid, checked (one valid solid, a volume that changed), and kept in
    # the part's own design script as ADDED, under the scan's shape: the script builds it again after a size change.
    ADDS = ('solid.extrude', 'solid.hole', 'solid.pattern.circular', 'solid.fillet', 'solid.chamfer', 'solid.loft')
    ADD_MARK = '# ---- added afterwards ----'

    def inspect_added(self):
        if 'addsteps' in os.environ.get('OAK_OFF', ''):
            return {'cannot': 'new holes, cuts and shapes: not here, nor by building the scan again. Tell the user; it is done in a CAD program, on the STEP file'}
        try:
            a = self.added()
            n = sum(1 for x in a['steps'] if x[0] in ADDED_SOLID)
            return {'part': _sized(a['d'].shape()),
                    'add': 'holes, cuts and shapes: the sketch.* commands, solid.extrude {operation: "cut" | "join"} and solid.hole add them to this part '
                           'and keep them when a size changes' + (f'; {n} added so far, added.remove {{step}} takes one away' if n else '')}
        except Exception:
            return {}

    def added_again(self):
        """The scan was built again over a part that had added steps: the new script knows nothing of them. They are put
        on the new build (the same check: one valid solid), or left off when they no longer fit, and that is said."""
        script, stem = self.clean, os.path.splitext(self.clean)[0]
        steps = self.carry.pop(script, None)
        if not steps:
            return {}
        try:
            with open(script, encoding='utf-8') as f:
                text = f.read()
            if self.ADD_MARK in text or self.MARK not in text:
                return {}
            import cadquery as cq
            d = Design()
            d.weld = True
            d.bodies = [_solid(cq.importers.importStep(stem + '.step').val())]
            missed = added_run(d, steps)
            w = added_whole(d)
            steps = added_moved(steps, d.moved)
            with open(script, 'w', encoding='utf-8', newline='\n') as f:
                f.write(self.added_text(text, steps))
            added_write(w, stem)
            n = sum(1 for x in steps if x[0] in ADDED_SOLID)
            sys.stderr.write(f'[oak_cq] {n} added steps put on the new build of {os.path.basename(script)}\n')
            return {'added': f'{n} step{"s" if n != 1 else ""} added earlier {"are" if n != 1 else "is"} on the new build too' + (f' (step {", ".join(map(str, missed))} changes nothing now)' if missed else '')
                             + self.list_again(script, stem, 'did not have the added steps')}
        except Exception as e:
            sys.stderr.write(f'[oak_cq] added steps not put on the new build: {str(e)[:160]}\n')
            return {'added_lost': f'the steps added earlier do not fit the new build ({str(e)[:120]}), so it is without them'}

    def added_steps(self, text):
        m = re.search(r'^ADDED = \[\n(.*?)^\]\n', text.split(self.ADD_MARK, 1)[1], re.S | re.M) if self.ADD_MARK in text else None
        if not m:
            return []
        import ast
        try:
            return [list(x) for x in ast.literal_eval('[' + m.group(1) + ']')]
        except Exception:
            raise CadError('the added steps in the design script cannot be read (ADDED)')

    def added(self):
        script, stem = self.clean, os.path.splitext(self.clean)[0]
        if not self.add or self.add['script'] != script:
            import cadquery as cq
            if not os.path.isfile(stem + '.step'):
                raise CadError(f'{os.path.basename(stem)}.step is not there')
            d = _Kept()
            d.bodies = [_solid(cq.importers.importStep(stem + '.step').val())]
            with open(script, encoding='utf-8') as f:
                self.add = {'script': script, 'd': d, 'steps': self.added_steps(f.read())}
        return self.add

    def added_text(self, text, steps):
        """The design script with these added steps under the scan's shape (none: as Oakbloom wrote it)."""
        base = text.split(self.ADD_MARK, 1)[0].rstrip('\n') + '\n'
        if not steps:
            return base
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'oak_cq_design.py'), encoding='utf-8') as f:
            lib = f.read()
        name = os.path.basename(os.path.splitext(self.clean)[0])
        return (base + '\n\n' + self.ADD_MARK + '\n'
                '# Holes, cuts and shapes added to the finished part, in order: [step, values, named values]. Take a line away to\n'
                '# take that step away, and run this file again.\n'
                'ADDED = [\n' + ''.join(f'    {x!r},\n' for x in steps) + ']\n\n\n'
                "# ---- how each added step is built (Oakbloom's oak_cq_design.py) ----\n" + lib + '\n\n'
                "if __name__ == '__main__':\n"
                '    import os\n'
                '    _stem = os.path.splitext(os.path.abspath(__file__))[0]\n'
                '    _w, _missed = added_onto(_stem, ADDED)\n'
                f"    print(f'{name}.step written with its added steps: one solid, valid {{_w.isValid()}}, {{len(_w.Faces())}} faces, volume {{_w.Volume():.0f}} mm3'\n"
                "          + (f'; added step {\", \".join(str(i) for i in _missed)} changes nothing now' if _missed else ''))\n")

    def round_there(self, body, p):
        """2.215: "make the corners 6 mm" on corners that are round already: the step said only that nothing changed, and small
        cuts and bevels were tried. The rounding that stands at the asked place, and the named size that sets it, or ''."""
        try:
            import cadquery as cq
            best = None
            for q in (p.get('edges') or []):
                v = cq.Vertex.makeVertex(*self.pt(q, 3, 'an edge point'))
                for f in body.Faces():
                    if f.geomType() != 'CYLINDER':
                        continue
                    r = f._geomAdaptor().Cylinder().Radius()
                    # (a rounding, not a hole: the way from the face's middle to its axis goes through the part)
                    c, ax = f.Center(), f._geomAdaptor().Cylinder().Axis().Location()
                    try:
                        n = f.normalAt(c)
                    except Exception:                        # a whole hole: its middle is on the axis
                        continue
                    out = cq.Vector(c.x - ax.X(), c.y - ax.Y(), c.z - ax.Z())
                    if out.dot(n) <= 0:
                        continue
                    far = v.distance(f)
                    if far <= 0.45 * r + 0.3 and (best is None or far < best[0]):   # (a sharp corner's place is 0.41 of the radius off the rounding)
                        best = (far, r)
            if best is None:
                return ''
            r = best[1]
            named = [k for k, v in self.sizes_of(self.clean)[1].items() for w in (v[1],) if isinstance(w, (int, float)) and (abs(w - r) < 0.02 or (k.endswith('_d') and abs(w / 2 - r) < 0.02)
                                                                                                                      or (re.match(r'corner_\d+_r$', k) and abs(w - r) < 0.2))]   # (add-on 1.2: equal corners share one size, drawn up to 0.15 apart)
            return (f'. The edge there is round already, radius {_n(r)} mm'
                    + (f': change it with parameters.change, size {" or ".join(named[:3])}' if named else
                       ", and that radius is not one of this part's named sizes, so it cannot be changed here. Tell the user that, and try no other way (cuts, bevels or a new build would not change it either)"))
        except CadError:
            raise
        except Exception:
            return ''

    def added_step(self, cmd, p, script, stem, text):
        a = self.added()
        d = a['d']
        was = (list(d.bodies), dict(d.features), {k: dict(v, items=list(v['items'])) for k, v in d.sketches.items()}, len(d.kept))
        v0 = sum(b.Volume() for b in d.bodies)

        def back():
            d.bodies, d.features, d.sketches = was[0], was[1], was[2]
            del d.kept[was[3]:]
        mine, self.d, self.adding, d.strict, d.notes = self.d, d, True, True, []
        try:
            r = self.run(cmd, p, record=False)
        except Exception as e:
            back()
            there = self.round_there(was[0][0], p) if isinstance(e, CadError) and cmd in ('solid.fillet', 'solid.chamfer') else ''
            if there:
                raise CadError(f'{e}{there}')
            raise
        finally:
            self.d, self.adding = mine, False
        if cmd not in self.ADDS:
            return r
        try:
            if p.get('operation', 'new') == 'new' and cmd in ('solid.extrude', 'solid.loft') and len(d.bodies) > 1:
                raise CadError('operation "new" would make a second part: give operation "join" or "cut"')
            w = added_whole(d)
            v1 = w.Volume()
            if abs(v1 - v0) < 1e-3:
                raise CadError('it changes nothing on the part')
        except CadError as e:
            back()
            there = self.round_there(was[0][0], p) if cmd in ('solid.fillet', 'solid.chamfer') else ''
            raise CadError(f'{e}, so it was not added{there}. The part is {_sized(was[0][0])}')
        steps = a['steps'] + d.kept
        with open(script, 'w', encoding='utf-8', newline='\n') as f:
            f.write(self.added_text(text, steps))
        a['steps'], d.kept = steps, []
        added_write(w, stem)
        n = sum(1 for x in steps if x[0] in ADDED_SOLID)
        return {**r, 'added': f'step {n}, kept in {os.path.basename(script)} (it stays when a size is changed; added.remove {{"step": {n}}} takes it away again); {os.path.basename(stem)}.step and .stl are written again' + self.list_again(script, stem, 'did not have this step'),
                'volume': f'{_n(v0)} -> {_n(v1)} mm3', 'part': _sized(w)}

    def added_remove(self, p, script, stem, text):
        steps = self.added_steps(text)
        at = [i for i, x in enumerate(steps) if x[0] in ADDED_SOLID]
        n = p.get('step')
        if not isinstance(n, int) or not 1 <= n <= len(at):
            raise CadError(f'give step: 1 to {len(at)}' if at else 'nothing has been added to this part')
        keep = {x: open(stem + x, 'rb').read() for x in ('.step', '.stl') if os.path.isfile(stem + x)}
        with open(script, 'w', encoding='utf-8', newline='\n') as f:
            f.write(self.added_text(text, steps[:at[n - 1]] + steps[at[n - 1] + 1:]))
        self.add = None
        try:
            ok, how = self.build_clean(script)
        except Exception as e:
            ok, how = False, str(e)[:120]
        if not ok:
            with open(script, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
            for x, data in keep.items():
                with open(stem + x, 'wb') as f:
                    f.write(data)
            raise CadError(f'the part cannot be built without added step {n} ({how[:160]}); nothing was changed')
        return {'removed': f'added step {n}', 'rebuilt': how, 'step': stem + '.step', 'stl': stem + '.stl', 'note': self.list_again(script, stem, 'still had this step').lstrip('. ')}

    def change(self, ch):
        old = dict(self.params)
        for k, v in ch.items():
            self.params[k] = strip_units(v)
        errors = []
        try:
            for k in self.params:
                self.num_param(k)
        except Exception as e:
            self.params = old; raise CadError(str(e))
        steps, params, missed = self.steps, dict(self.params), self.missed
        self.d, self.params, self.steps, self.missed = Design(), {}, [], set()
        for i, (c, p) in enumerate(steps):
            if c == 'parameters.add':
                self.params[p['name']] = params[p['name']]; self.steps.append((c, p)); continue
            try:
                self.d.missed = False
                self.run(c, p)
                if self.d.missed:                            # 2.200: a hole that a changed size leaves outside the part
                    self.missed.add(i)
                    if i not in missed:
                        errors.append(f'{c} {p.get("name") or p.get("sketch") or ""}: with these sizes this step does nothing: it has no size or misses the part')
            except Exception as e:
                errors.append(f'{c}: {e}')
        first = {p['name']: strip_units(p.get('expression', p.get('value', ''))) for c, p in steps if c == 'parameters.add'}
        said = [f'{k}: {old[k]} -> {params[k]}' + (f' (first {first[k]})' if first.get(k) not in (None, old[k], params[k]) else '') for k in ch]
        return {'changed': said, 'errors': errors, 'bodies': len(self.d.bodies),
                'note': 'changed in the open design only: files saved before still have the old sizes (file.save_as {path} writes the design, file.export_step the part)'}

    # ---- the design as a CadQuery script -------------------------------------------------------------------------
    def script(self, fname):
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, 'oak_cq_design.py'), encoding='utf-8') as f:
            lib = f.read()
        e = lambda v: (repr(float(v)) if isinstance(v, (int, float)) else f'({strip_units(v)})')
        pt = lambda q: '[' + ', '.join(e(v) for v in q) + ']'
        pts = lambda qs: '[' + ', '.join(pt(q) for q in qs) + ']'
        L = []
        for c, p in self.steps:
            s = repr(p.get('sketch') or p.get('name'))
            if c == 'parameters.add':
                continue
            if c == 'sketch.create':
                L.append(f"d.sketch({repr(p['name'])}, {repr(p.get('plane', 'XY'))}, {e(p.get('offset', 0))})")
            elif c == 'sketch.line':
                L.append(f"d.line({s}, {pts(p['points'])}, closed={bool(p.get('closed'))})")
            elif c == 'sketch.circle.center':
                dia = e(p['diameter']) if p.get('diameter') is not None else f"2 * {e(p['radius'])}"
                L.append(f"d.circle({s}, {pt(p.get('center', [0, 0]))}, {dia})")
            elif c == 'sketch.rectangle.center':
                L.append(f"d.rectangle({s}, {pt(p.get('center', [0, 0]))}, {pt(p['corner'])})")
            elif c.startswith('sketch.spline'):
                L.append(f"d.spline({s}, {pts(p['points'])}, {e(p.get('tolerance', 0.01))})")
            elif c == 'solid.extrude':
                dist = 'None' if p.get('distance') is None else e(p['distance'])
                w = p.get('within')
                rd = p.get('round')
                L.append(f"d.extrude({s}, {dist}, {repr(p.get('operation', 'new'))}, {repr(p.get('direction', 'positive'))}, through_all={bool(p.get('through_all'))}, name={repr(p.get('name'))}"
                         + (f", within=({repr(w.get('sketch'))}, {e(w.get('distance'))})" if isinstance(w, dict) else '')
                         + (', ends={' + ', '.join(f'{repr(k)}: {e(v)}' for k, v in rd.items() if k in ('start', 'end') and v) + '}' if isinstance(rd, dict) else '') + ')')
            elif c == 'solid.pattern.circular':
                ax = p.get('axis', 'Z')
                if isinstance(ax, str):
                    o, dr = [0, 0, 0], [1 if ax.upper() == 'X' else 0, 1 if ax.upper() == 'Y' else 0, 1 if ax.upper() == 'Z' else 0]
                else:
                    o, dr = ax.get('origin', [0, 0, 0]), ax.get('dir', [0, 0, 1])
                f = p.get('features')
                L.append(f"d.pattern({repr(f if isinstance(f, list) else [f])}, {pt(o)}, {pt(dr)}, {e(p['count'])})")
            elif c == 'solid.hole':
                L.append(f"d.hole({pt(p['position'])}, {e(p['diameter'])}, {e(p['depth']) if p.get('depth') is not None else 'None'})")
            elif c in ('solid.fillet', 'solid.chamfer'):
                size = e(p['radius'] if c == 'solid.fillet' else p['distance'])
                L.append(f"d.{'fillet' if c == 'solid.fillet' else 'chamfer'}({size}, edges={pts(p.get('edges') or [])}, faces={pts(p.get('faces') or [])})")
            elif c == 'solid.zone':
                L.append(f"d.zone({repr(p.get('plan'))}, {e(p.get('plan_distance'))}, {repr(p.get('side'))}, {e(p.get('side_distance'))}, [{pt(p['box'][0])}, {pt(p['box'][1])}])")
            elif c == 'solid.loft':
                L.append(f"d.loft({repr([q.get('sketch') if isinstance(q, dict) else q for q in p.get('sections') or []])}, {repr(p.get('operation', 'join'))})")
        names = '\n'.join(f'{k} = {v}' for k, v in self.params.items())
        base = os.path.splitext(fname)[0]
        return (f'# {fname}: a CadQuery design saved by Oakbloom. Change a named size below and run this file again\n'
                f'# (python {fname}, with CadQuery installed) to write {base}.step and {base}.stl next to it.\n\n'
                f'# ---- named sizes (mm) ----\n{names or "# (none)"}\n\n\n'
                '# ---- the part, step by step ----\ndef build():\n    d = Design()\n' + ''.join(f'    {x}\n' for x in L) + '    return d\n\n\n'
                f'# ---- how each step is built (Oakbloom\'s oak_cq_design.py) ----\n{lib}\n\n'
                "if __name__ == '__main__':\n"
                "    import os\n    here = os.path.dirname(os.path.abspath(__file__))\n    d = build()\n"
                f"    d.export(os.path.join(here, '{base}.step'))\n    d.export(os.path.join(here, '{base}.stl'))\n"
                f"    print('wrote {base}.step and {base}.stl')\n")


COMMANDS = {
    'sketch.create': '{name, plane: "XY"|"XZ"|"YZ", offset?}',
    'sketch.line': '{sketch, points: [[x,y],...], closed?: true}',
    'sketch.circle.center': '{sketch, center: [x,y], diameter}',
    'sketch.rectangle.center': '{sketch, center: [x,y], size: [width, height]}',
    'sketch.spline.fit_tolerance': '{sketch, points: [[x,y],...], tolerance?}',
    'solid.extrude': '{sketch, distance, operation: "new"|"join"|"cut", direction?: "negative"|"symmetric", through_all?: true, name?}',
    'solid.pattern.circular': '{features: [name], axis: "Z" | {origin: [x,y,z], dir: [x,y,z]}, count}',
    'solid.hole': '{position: [x,y,z], diameter, depth?}',
    'solid.fillet': '{edges: [[x,y,z]] | faces: [[x,y,z]], radius}',
    'solid.chamfer': '{edges: [[x,y,z]] | faces: [[x,y,z]], distance}',
    'solid.loft': '{sections: [{sketch}, {sketch}], operation?: "join"}',
    'parameters.add': '{name, expression: "40 mm"}',
    'parameters.change': '{changes: {name: "41 mm"}}',
    'parameters.list': '{}',
    'inspect.measure': '{}',
    'file.new': '{name}',
    'file.open': '{path} (a part Oakbloom built from a scan, or the name of a drawn part that was put aside unsaved)',
    'file.export_step': '{path}',
    'file.export_stl': '{path}',
    'file.save_as': '{path} (a .py CadQuery script)',
}

TOOLS = [
    {'name': 'call_command', 'description': 'Run one CAD command: {id: command, params}. find_commands lists the commands with their params.',
     'inputSchema': {'type': 'object', 'properties': {'id': {'type': 'string'}, 'params': {'type': 'object'}}, 'required': ['id']}},
    {'name': 'batch', 'description': 'Run several commands in order: {commands: [{command, params}]}. Stops at the first error.',
     'inputSchema': {'type': 'object', 'properties': {'commands': {'type': 'array', 'items': {'type': 'object'}}}, 'required': ['commands']}},
    {'name': 'find_commands', 'description': 'List the commands and their params, optionally only those containing query.',
     'inputSchema': {'type': 'object', 'properties': {'query': {'type': 'string'}}}, 'annotations': {'readOnlyHint': True}},
    {'name': 'inspect_design', 'description': 'The bodies (volume, size), sketches, features and named values of the open design.',
     'inputSchema': {'type': 'object', 'properties': {}}, 'annotations': {'readOnlyHint': True}},
]

S = Session()


def made(cmds):
    """2.201: what the steps came to: the part's size and place now, or that of the rectangle just drawn. A wrong size is seen at
    once, and not steps later. Only for a model's steps: Oakbloom's own builds do not read it."""
    if S.clean or not S.d.bodies and not S.d.sketches:
        return {}
    if S.d.bodies and any(c.startswith('solid.') or c == 'parameters.change' for c in cmds):
        whole = S.d.shape()
        return {'part': _sized(whole), 'volume': f'{_n(whole.Volume())} mm3'}
    c, p = S.steps[-1] if S.steps else ('', {})
    if cmds and cmds[-1] == c == 'sketch.rectangle.center':
        pts = S.d.sketches[p.get('sketch') or p.get('name')]['items'][-1][1]['points']
        (x0, y0), (x1, y1) = pts[0], pts[2]
        return {'drawn': f'{_n(x1 - x0)} x {_n(y1 - y0)} mm: x {_n(x0)} to {_n(x1)}, y {_n(y0)} to {_n(y1)}'}
    return {}


def call_tool(name, a):
    a = a or {}
    S.own = bool(a.get('own'))
    S.d.strict = not a.get('own')          # 2.200, own: a step of Oakbloom's own build, where a cut may well find nothing left to cut
    if name == 'call_command':
        cmd, prm = a.get('id') or a.get('command'), a.get('params') or {}
        if cmd not in COMMANDS and isinstance(prm, dict) and prm.get('command') in COMMANDS:   # {id: anything, params: {command, params}}: meant as that command
            cmd, prm = prm['command'], prm.get('params') or {k: v for k, v in prm.items() if k != 'command'}
        r = S.run(cmd, prm)
        return r if a.get('own') else {**r, **made([str(cmd)])}
    if name == 'batch':
        out = []
        for i, c in enumerate(a.get('commands') or []):
            S.d.strict = True              # a file.new in the batch makes another design
            try:
                out.append({'command': c.get('command') or c.get('id'), 'result': S.run(c.get('command') or c.get('id'), c.get('params') or {})})
            except CadError as e:
                raise CadError(f'step {i + 1} ({c.get("command")}) failed: {e}. Steps before it were done.')
        notes = [f'step {i + 1} ({r["command"]}): {r["result"]["note"]}' for i, r in enumerate(out) if isinstance(r['result'], dict) and r['result'].get('note') and str(r['command']).startswith(('solid.', 'file.'))]
        return {'done': len(out), 'results': out} if S.clean else {'done': len(out), **made([str(r['command']) for r in out]), **({'notes': notes} if notes else {})}   # the built part's sizes can be read in a batch too
    if name == 'find_commands':
        q = str(a.get('query') or '').lower()
        found = {k: v for k, v in COMMANDS.items() if q in k.lower() or not q}
        # 2.209: what was added to the built part can be taken away again. (Seen: "take the new hole away again", a search for "remove"
        # answered {}, and the model began to plug the hole.)
        steps = [x[0] for x in S.added()['steps'] if x[0] in ADDED_SOLID] if S.clean and 'addsteps' not in os.environ.get('OAK_OFF', '') else []
        if steps and (not q or any(w in q or q in w for w in ('added.remove', 'remove', 'delete', 'undo', 'take away', 'hole', 'solid'))):
            found = {'added.remove': '{step} takes an added hole, cut or shape away again; added so far: ' + ', '.join(f'{i + 1} {n}' for i, n in enumerate(steps)), **found}
        return found or {'none': f'no command has "{q}" in its name', 'commands': list(COMMANDS)}
    if name == 'inspect_design':
        if S.clean:                                          # the part Oakbloom built from the scan is what is open: its file and sizes
            stem, got = os.path.splitext(S.clean)[0], S.sizes_of(S.clean)
            is_ = S.stands_for(S.clean, *got, 8)
            return {'design': os.path.basename(S.clean), 'built_by': 'Oakbloom, from the scan', 'step': stem + '.step',
                    'parameters': {k: v[1] for k, v in got[1].items()}, **({'in_the_file': is_} if is_ else {}),
                    'change': 'call_command {id: "parameters.change", params: {changes: {name: "12 mm"}}} changes sizes and builds the part again; '
                              'file.export_step {path} saves a copy; parameters.list shows what each size is',
                    **({'other_parts': {'files': S.others(), 'open': 'file.open {path}'}} if S.others() else {}),
                    **S.inspect_added()}
        return {**S.d.measure(), 'sketches': list(S.d.sketches), 'features': list(S.d.features), 'parameters': {k: S.num_param(k) for k in S.params}}
    raise CadError(f'unknown tool {name}')


def main():
    args = sys.argv[1:]
    try:                                                    # 2.202: on Windows, not on the slow cores (oak_speed.py)
        import oak_speed
        if oak_speed.full_speed() is False:
            sys.stderr.write('[oak_cq] Windows did not take the ask for full speed\n')
    except Exception:
        pass
    try:                                                    # 2.212: a share of the computer's memory that the CAD work cannot pass (oak_limit.py)
        import oak_limit
        got = oak_limit.limit()
        if got is False:
            sys.stderr.write('[oak_cq] the system did not take the memory limit\n')
        elif got:
            sys.stderr.write(f'[oak_cq] memory limit {got / (1 << 30):.1f} GB\n')
    except Exception:
        pass
    for i, x in enumerate(args):
        if x == '--allow-path' and i + 1 < len(args):
            ALLOWED.append(os.path.abspath(args[i + 1]))
    tell = None                                             # 2.212: the watcher that ends a step that stands still (oak_watch.py)
    send = lambda m: (sys.stdout.write(json.dumps(m) + '\n'), sys.stdout.flush())
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            m = json.loads(line)
        except Exception:
            continue
        mid, method = m.get('id'), m.get('method')
        if method == 'initialize':
            send({'jsonrpc': '2.0', 'id': mid, 'result': {'protocolVersion': (m.get('params') or {}).get('protocolVersion', '2025-06-18'), 'capabilities': {'tools': {}},
                                                           'serverInfo': {'name': 'oakbloom-cadquery', 'version': VERSION}}})
        elif method == 'tools/list':
            send({'jsonrpc': '2.0', 'id': mid, 'result': {'tools': TOOLS}})
        elif method == 'tools/call':
            prm = m.get('params') or {}
            t0 = time.time()
            if tell is None:
                try:
                    import oak_watch
                    tell = oak_watch.start()
                except Exception:
                    tell = lambda busy: None
            tell(True)
            try:
                r = call_tool(prm.get('name'), prm.get('arguments'))
                send({'jsonrpc': '2.0', 'id': mid, 'result': {'content': [{'type': 'text', 'text': json.dumps(r)}]}})
            except CadError as e:
                send({'jsonrpc': '2.0', 'id': mid, 'result': {'isError': True, 'content': [{'type': 'text', 'text': f'Error: {e}'}]}})
            except MemoryError:                             # (2.212: the share of oak_limit.py is used up)
                import gc
                gc.collect()
                send({'jsonrpc': '2.0', 'id': mid, 'result': {'isError': True, 'content': [{'type': 'text', 'text': 'Error: this step needed more memory than Oakbloom lets its CAD work take (so that the computer stays usable), and was stopped before it was done. The same step will most likely stop again; it can work when other programs are closed first, or with a simpler part.'}]}})
            except Exception as e:
                traceback.print_exc(file=sys.stderr)
                send({'jsonrpc': '2.0', 'id': mid, 'result': {'isError': True, 'content': [{'type': 'text', 'text': f'Error: {type(e).__name__}: {e}'}]}})
            tell(False)
            sys.stderr.write(f'[oak_cq] {(prm.get("arguments") or {}).get("id") or prm.get("name")} {time.time() - t0:.2f} s\n'); sys.stderr.flush()
        elif mid is not None and method:
            send({'jsonrpc': '2.0', 'id': mid, 'result': {}} if method == 'ping' else {'jsonrpc': '2.0', 'id': mid, 'error': {'code': -32601, 'message': f'no method {method}'}})


if __name__ == '__main__':
    main()
