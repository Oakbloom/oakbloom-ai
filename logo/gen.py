import math
GREEN = '#7cc4a0'
def petals(n=5, r=19, d=24, core=24):
    out = [f'<circle cx="50" cy="50" r="{core}"/>']
    for k in range(n):
        a = math.radians(-90 + k * 360 / n)
        out.append(f'<circle cx="{50 + d * math.cos(a):.2f}" cy="{50 + d * math.sin(a):.2f}" r="{r}"/>')
    return ''.join(out)
CAP = 'M-12 -3 C-12 -10 -7 -14 0 -14 C7 -14 12 -10 12 -3 C8 -0.6 -8 -0.6 -12 -3 Z'
CAP_JOINED = 'M-12 -3 C-12 -10 -7 -14 0 -14 C7 -14 12 -10 12 -3 L9.5 1 L-9.5 1 Z'
STEM = 'M-1.4 -13.5 L-1.4 -17.5 Q0 -19.6 1.4 -17.5 L1.4 -13.5 Z'
NUT = 'M-9.5 0.6 C-3 1.8 3 1.8 9.5 0.6 C9.5 9.6 5 15.6 0 18.6 C-5 15.6 -9.5 9.6 -9.5 0.6 Z'
def acorn(scale, rot=0, joined=False, lines=False, dy=1):
    cap = CAP_JOINED if joined else CAP
    g = f'<g transform="translate(50 {50 + dy}) rotate({rot}) scale({scale})" fill="#000">'
    g += f'<path d="{cap}"/><path d="{STEM}"/><path d="{NUT}"/></g>'
    if lines:   # cap texture: two petal-coloured lines across the cap
        g += (f'<g transform="translate(50 {50 + dy}) rotate({rot}) scale({scale})" stroke="#fff" stroke-width="1.3" fill="none" stroke-linecap="round">'
              '<path d="M-10.5 -7 C-4 -9.4 4 -9.4 10.5 -7"/><path d="M-11.6 -3.8 C-4 -5.8 4 -5.8 11.6 -3.8" opacity="0"/></g>')
    return g
def logo(uid, color, n=5, void=None, size=160):
    mask = f'<mask id="m{uid}"><rect width="100" height="100" fill="#000"/><g fill="#fff">{petals(n)}</g>{void}</mask>'
    return (f'<svg viewBox="0 0 100 100" width="{size}" height="{size}" aria-hidden="true"><defs>{mask}</defs>'
            f'<rect width="100" height="100" fill="{color}" mask="url(#m{uid})"/></svg>')
VARIANTS = [
    ('original', 'Today', 'The round centre, for comparison.', 5, '<circle cx="50" cy="50" r="9" fill="#000"/>'),
    ('a', 'A · Small acorn', 'Same blossom; the centre becomes a small acorn with a thin line between cap and nut.', 5, acorn(0.62)),
    ('b', 'B · Bold acorn', 'A bigger acorn in one piece, easier to read at 16 px.', 5, acorn(0.86, joined=True)),
    ('c', 'C · Tilted acorn', 'The acorn leans a little, as if it just fell; more alive, less symmetric.', 5, acorn(0.8, rot=-22)),
    ('d', 'D · Six petals', 'Six petals give the acorn more room at the sides.', 6, acorn(0.84)),
    ('e', 'E · Textured cap', 'Bold acorn with a petal-coloured line across the cap, like its scales.', 5, acorn(0.9, lines=True)),
]
if __name__ == '__main__':
    html = '<html><body style="background:#1b1a18;display:flex;flex-wrap:wrap;gap:30px;padding:30px">'
    for v in VARIANTS:
        html += f'<div>{logo(v[0], GREEN, v[3], v[4], 200)}<br>{logo(v[0]+"s", GREEN, v[3], v[4], 32)} {logo(v[0]+"t", GREEN, v[3], v[4], 16)}</div>'
    open('preview.html', 'w').write(html + '</body></html>')
