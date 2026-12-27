from gen2 import tree, petals
def mark(uid, size='1em', color='currentColor'):
    return (f'<svg class="oak-mark" viewBox="0 0 100 100" width="{size}" height="{size}" aria-hidden="true"><defs><mask id="oakm-{uid}">'
            f'<rect width="100" height="100" fill="#000"/><g fill="#fff">{petals(5)}</g>{tree}</mask></defs>'
            f'<rect width="100" height="100" fill="{color}" mask="url(#oakm-{uid})"/></svg>')
def app_icon(uid, px):
    # green rounded square, cream blossom, the oak cut out of it (shows the green)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="{px}" height="{px}"><defs><mask id="i{uid}">'
            f'<rect width="100" height="100" fill="#000"/><g fill="#fff" transform="translate(50 50) scale(0.78) translate(-50 -50)">{petals(5)}</g>'
            f'<g transform="translate(50 50) scale(0.78) translate(-50 -50)">{tree}</g></mask></defs>'
            f'<rect width="100" height="100" rx="22" fill="#2f6b4f"/><rect width="100" height="100" fill="#f6f1e2" mask="url(#i{uid})"/></svg>')
if __name__ == '__main__':
    import json
    json.dump({'mark': {k: mark(k) for k in ('brand', 'hello', 'welcome')}}, open('marks.json', 'w'))
    sizes = [16, 24, 32, 48, 64, 128, 192, 256]
    html = '<html><body style="margin:0;background:transparent">' + ''.join(f'<div id="s{s}" style="width:{s}px;height:{s}px">{app_icon(s, s)}</div>' for s in sizes) + '</body></html>'
    open('icons.html', 'w').write(html)
    open('icon.svg', 'w').write(app_icon('x', 192))
