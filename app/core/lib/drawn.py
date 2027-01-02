# Oakbloom Core - the texts of a picture that a program draws with matplotlib or Pillow (2.224). Run by light-runner.mjs before the program.
# matplotlib: a text that lies across lines or the edge of a shape gets a thin rim in the colour behind it and is drawn last, so it can be
# read (seen: the words on three of four drawings in a presentation). Texts over each other, and texts cut off at the edge, cannot be moved
# without knowing the drawing: the program's output says which ones. Nothing is said when all is well, and a fault in here is never the program's.
def __oak_drawn():
    import sys
    said = set()
    def short(s):
        s = ' '.join(str(s).split()); return '"' + (s[:40] + '…' if len(s) > 40 else s) + '"'
    def tell(name, over, cut):
        if not over and not cut: return
        name = str(name).replace('\\', '/').split('/')[-1]
        parts = []
        if over: parts.append('texts lie over each other: ' + '; '.join(f'{short(a)} and {short(b)}' for a, b in over[:4]))
        if cut: parts.append('cut off at the edge: ' + ', '.join(short(t) for t in cut[:4]))
        line = f'[Oakbloom: in {name}, {"; ".join(parts)}. Move them and save the picture again.]'
        if line not in said: said.add(line); print(line, file=sys.stderr)
    def both(a, b):       # how much of the smaller box lies in the other
        w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
        small = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
        return w * h / small if w > 0 and h > 0 and small > 0 else 0

    def figure(fig, name, tight):
        import numpy as np
        from matplotlib.text import Text
        from matplotlib.legend import Legend
        from matplotlib.axis import Axis
        import matplotlib.patheffects as pe
        fig.canvas.draw()
        if not hasattr(fig.canvas, 'buffer_rgba'): return
        r = fig.canvas.get_renderer()
        inside = {id(t) for l in fig.findobj(Legend) for t in l.findobj(Text)}
        ticks = {id(t) for a in fig.findobj(Axis) for t in a.findobj(Text)}
        hidden = {id(t) for a in fig.findobj(Axis) if not (a.get_visible() and a.axes.axison and a.axes.get_visible()) for t in a.findobj(Text)}   # axis('off'); these texts do not say which axes they belong to
        W, H = fig.canvas.get_width_height()
        unseen = set()      # matplotlib keeps the label of a tick beyond the end of the axis and never draws it
        for axis in fig.findobj(Axis):
            lo, hi = sorted(axis.get_view_interval()); near = (hi - lo) * 1e-6
            for k in axis.get_major_ticks() + axis.get_minor_ticks():
                if not lo - near <= k.get_loc() <= hi + near: unseen.update((id(k.label1), id(k.label2)))
        seen, boxes = set(), []
        def drawn(t):       # a text of a hidden axes is not in the picture
            ax = getattr(t, 'axes', None)
            return t.get_visible() and t.get_text().strip() and (ax is None or (ax.get_visible() and (ax.axison or id(t) not in ticks))) and (t.get_alpha() is None or t.get_alpha() > 0.35)
        for t in fig.findobj(Text):
            if id(t) in seen or id(t) in unseen or id(t) in hidden or not drawn(t): continue
            seen.add(id(t)); b = t.get_window_extent(r)
            if b.width < 2 or b.height < 2 or not np.isfinite([b.x0, b.y0, b.x1, b.y1]).all(): continue
            if id(t) in ticks and (b.x1 < 0 or b.y1 < 0 or b.x0 > W or b.y0 > H): continue
            if t.get_clip_on() and t.axes is not None and not t.axes.bbox.overlaps(b): continue
            boxes.append((t, (b.x0, b.y0, b.x1, b.y1), t.get_rotation() % 90 == 0))
        boxes = boxes[:300]
        over, cut = [], []
        for i, (t, a, square) in enumerate(boxes):
            if not tight and id(t) not in inside and (a[0] < -3 or a[1] < -3 or a[2] > W + 3 or a[3] > H + 3): cut.append(t.get_text())
            if not square: continue
            for u, b, sq in boxes[i + 1:]:
                if sq and both(a, b) > 0.15 and t.get_text() != u.get_text(): over.append((t.get_text(), u.get_text()))
        # what lies behind the texts
        mine = [(t, b) for t, b, _ in boxes if id(t) not in inside and id(t) not in ticks and not t.get_path_effects()]
        if mine:
            frame = [x for a in fig.axes for x in a.spines.values() if x.get_visible()] if fig.axes else []
            for t in [b[0] for b in boxes] + frame: t.set_visible(False)
            try:
                fig.canvas.draw(); px = np.asarray(fig.canvas.buffer_rgba())[:, :, :3].astype(int); k = px.shape[0] / H
            finally:
                for t in [b[0] for b in boxes] + frame: t.set_visible(True)
            tops = {}
            for t, (x0, y0, x1, y1) in mine:
                c = px[max(0, int((H - y1) * k)):max(0, int((H - y0) * k) + 1), max(0, int(x0 * k)):max(0, int(x1 * k) + 1)].reshape(-1, 3)
                if not len(c): continue
                ax = t.axes
                if ax is not None:
                    top = tops.setdefault(id(ax), max([a.get_zorder() for a in ax.get_children() if not isinstance(a, Text)] or [0]))
                    if t.get_bbox_patch() is not None or t.get_zorder() <= top: raise_to = top + 1
                    else: raise_to = None
                else: raise_to = None
                if t.get_bbox_patch() is not None:
                    if raise_to is not None: t.set_zorder(raise_to)
                    continue
                v, n = np.unique(c // 16, axis=0, return_counts=True)
                behind = c[(c // 16 == v[n.argmax()]).all(axis=1)].mean(axis=0)
                if (np.abs(c - behind).max(axis=1) > 60).mean() < 0.04: continue
                from matplotlib.colors import to_rgb
                if np.abs(np.array(to_rgb(t.get_color())) * 255 - behind).max() < 60: continue      # the rim would hide the text
                t.set_path_effects([pe.withStroke(linewidth=max(2, t.get_fontsize() * 0.28), foreground=tuple(behind / 255))])
                if raise_to is not None: t.set_zorder(raise_to)
        fig.stale = True
        tell(name, over, cut)

    def plots():
        from matplotlib.figure import Figure
        was = Figure.savefig
        def savefig(self, fname, *a, **k):
            import warnings
            try:
                import matplotlib as mpl
                box = k.get('bbox_inches', mpl.rcParams.get('savefig.bbox'))
                if not getattr(self, '_oak_busy', False) and len(self.axes) <= 30:
                    self._oak_busy = True
                    try:
                        with warnings.catch_warnings(): warnings.simplefilter('ignore'); figure(self, fname, box is not None)
                    finally: self._oak_busy = False
            except Exception: pass
            with warnings.catch_warnings():       # they would name a line of this file
                warnings.simplefilter('ignore', DeprecationWarning); return was(self, fname, *a, **k)
        Figure.savefig = savefig

    def pictures():
        from PIL import Image, ImageDraw
        D = ImageDraw.ImageDraw; was, save = D.text, Image.Image.save
        def look(im, b): return im.crop(tuple(int(v) for v in b)).tobytes()
        def text(self, xy, text, *a, **k):
            im = getattr(self, '_image', None)
            if im is None or getattr(im, '_oak_in', False): return was(self, xy, text, *a, **k)
            im._oak_in = True
            try:
                b = None; over = []
                try:
                    if str(text).strip():
                        keep = {n: k[n] for n in ('font', 'anchor', 'spacing', 'align', 'direction', 'features', 'language', 'stroke_width', 'embedded_color', 'font_size') if n in k}
                        if len(a) > 1: keep['font'] = a[1]
                        b = self.textbbox(xy, text, **keep); mine = getattr(im, '_oak_texts', None)
                        if mine is None: mine = im._oak_texts = []
                        if len(mine) < 400: over = [m for m in mine if m[0] != text and both(m[1], b) > 0.15 and look(im, m[1]) == m[2]]
                        else: b = None
                except Exception: b = None
                out = was(self, xy, text, *a, **k)
                try:
                    if b is not None: mine.append((text, b, look(im, b), [m[0] for m in over]))
                except Exception: pass
                return out
            finally: im._oak_in = False
        def saved(self, fp, *a, **k):
            try:
                mine = [m for m in getattr(self, '_oak_texts', []) if look(self, m[1]) == m[2] or m[3]]
                w, h = self.size
                tell(getattr(fp, 'name', fp), [(o, m[0]) for m in mine if look(self, m[1]) == m[2] for o in m[3]], [m[0] for m in mine if m[1][0] < -2 or m[1][1] < -2 - (m[1][3] - m[1][1]) * 0.2 or m[1][2] > w + 2 or m[1][3] > h + 2])
            except Exception: pass
            return save(self, fp, *a, **k)
        D.text = text; Image.Image.save = saved
    return plots, pictures
