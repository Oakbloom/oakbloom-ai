import math
from gen import petals, acorn, CAP, STEM
def g(inner, scale=1, rot=0, dy=0):
    return f'<g transform="translate(50 {50 + dy}) rotate({rot}) scale({scale})">{inner}</g>'
LEAF = ('M0 -18 Q5 -17 4.5 -13 Q9 -13 7.5 -8 Q11 -6 9 -2 Q12 1 8.5 5 Q9 9 4 9.5 Q2 12 1.3 13 L1.3 19 L-1.3 19 L-1.3 13 '
        'Q-2 12 -4 9.5 Q-9 9 -8.5 5 Q-12 1 -9 -2 Q-11 -6 -7.5 -8 Q-9 -13 -4.5 -13 Q-5 -17 0 -18 Z')
oak_leaf = g(f'<path d="{LEAF}" fill="#000"/><path d="M0 -13 L0 11" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>', 0.95, -28)
sprout = g('<path d="M0 18 C0 11 0 5 0 0" stroke="#000" stroke-width="3" fill="none" stroke-linecap="round"/>'
           '<path d="M0 1 C-3 -1 -12 -3 -14 -11 C-6 -13 -1 -8 0 1 Z" fill="#000"/>'
           '<path d="M0 3 C2 -4 7 -14 16 -15 C16 -6 10 1 0 3 Z" fill="#000"/>', 0.95, 0, 1)
tree = g('<circle cx="0" cy="-10" r="9" fill="#000"/><circle cx="-8.5" cy="-3" r="7.5" fill="#000"/><circle cx="8.5" cy="-3" r="7.5" fill="#000"/>'
         '<circle cx="0" cy="-1" r="8" fill="#000"/><path d="M-2.3 4 L2.3 4 L2.8 14.5 Q5 17.6 7.5 18.4 L-7.5 18.4 Q-5 17.6 -2.8 14.5 Z" fill="#000"/>', 0.92)
NUT2 = 'M-9.5 -1.5 C-3 -1.5 3 -1.5 9.5 -1.5 C9.5 9.6 5 15.6 0 18.6 C-5 15.6 -9.5 9.6 -9.5 -1.5 Z'
c_big = g(f'<g fill="#000"><path d="{CAP}"/><path d="{STEM}"/><path d="{NUT2}"/></g>', 0.92, -22, 1)
def leaf_petals():
    out = '<circle cx="50" cy="50" r="22"/>'
    for k in range(5):
        a = -90 + k * 72
        out += f'<path transform="translate(50 50) rotate({a + 90})" d="M0 0 C13 -10 14 -30 0 -45 C-14 -30 -13 -10 0 0 Z"/>'
    return out
def logo(uid, color, void, size=160, shape=None):
    shape = shape or petals(5)
    mask = f'<mask id="m{uid}"><rect width="100" height="100" fill="#000"/><g fill="#fff">{shape}</g>{void}</mask>'
    return (f'<svg viewBox="0 0 100 100" width="{size}" height="{size}" aria-hidden="true"><defs>{mask}</defs>'
            f'<rect width="100" height="100" fill="{color}" mask="url(#m{uid})"/></svg>')
VARIANTS2 = [
    ('c1', 'C · Tilted acorn', 'Your pick, as it was, for comparison.', None, acorn(0.8, rot=-22)),
    ('c2', 'C2 · Bigger tilted acorn', 'C in one piece and larger, so it still reads as an acorn at 16 px.', None, c_big),
    ('g', 'G · Oak leaf', 'An oak leaf with its round lobes and a centre vein: the oak, without the acorn.', None, oak_leaf),
    ('h', 'H · Sprout', 'Two leaves on a stem: something growing out of the blossom.', None, sprout),
    ('i', 'I · Oak tree', 'A small oak with a round crown, inside the flower.', None, tree),
    ('j', 'J · Leaf petals', 'Pointed, leaf-shaped petals around the tilted acorn: more leaf, less flower.', leaf_petals(), acorn(0.78, rot=-22)),
]
if __name__ == '__main__':
    html = '<html><body style="background:#1b1a18;display:flex;flex-wrap:wrap;gap:30px;padding:30px">'
    for k, t, d, shape, void in VARIANTS2:
        html += f'<div>{logo(k, "#7cc4a0", void, 200, shape)}<br>{logo(k+"s", "#7cc4a0", void, 32, shape)} {logo(k+"t", "#7cc4a0", void, 16, shape)}</div>'
    open('preview2.html', 'w').write(html + '</body></html>')
