// Oakbloom Core - what runs inside a page of the browser pane (2.110): the page as text with its links, buttons and
// boxes numbered, and the few actions the model can take. It runs in an isolated world of its own (Page.createIsolatedWorld):
// it sees the page, but the page can neither see nor change it. Written as real functions; browser.js sends their source.
'use strict';

/* global document, window, location, getComputedStyle, NodeFilter, Event */
function install() {
  if (window.oak) return;
  const oak = window.oak = { numbers: new WeakMap(), items: new Map(), next: 1, mark: null };
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  // A number stays with its element as long as the page lives, so a number the model has seen never means something else.
  const number = e => { let n = oak.numbers.get(e); if (!n) { n = oak.next++; oak.numbers.set(e, n); } oak.items.set(n, e); return n; };
  // The words of a field's label. A list inside its own label is left out: newer WebKit counts the picked choice as its text.
  const labelOf = e => {
    const l = e.labels && e.labels[0]; if (!l) return '';
    if (e.tagName !== 'SELECT' || !l.contains(e)) return l.innerText.split('\n')[0];
    const c = l.cloneNode(true); c.querySelectorAll('select, script, style').forEach(x => x.remove());
    return c.textContent.trim().split('\n')[0];
  };
  const nameOf = e => {
    const by = e.getAttribute('aria-labelledby'), root = e.getRootNode();
    const lab = by && by.split(/\s+/).map(id => { const x = root.getElementById ? root.getElementById(id) : null; return x ? x.innerText || x.textContent : ''; }).join(' ');
    return cut(clean(e.getAttribute('aria-label') || lab || labelOf(e) || e.placeholder || e.title || e.alt || e.name || ''), 80);
  };
  // Boxes only the user fills in: passwords, card numbers, one-time codes. Their content is never read either.
  oak.secret = e => /^password$/i.test(e.type || '') || /(^|\s)(cc-|current-password|new-password|one-time-code)/i.test(e.autocomplete || e.getAttribute('autocomplete') || '') ||
    /card.?(number|no)\b|cardnumber|\bcvc\b|\bcvv\b|\biban\b|kortnummer/i.test([e.name, e.id, nameOf(e)].join(' '));
  const kindOf = e => {
    const tag = e.tagName, role = (e.getAttribute('role') || '').toLowerCase();
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return 'field';
    if (tag === 'A') return e.hasAttribute('href') ? 'link' : (role === 'button' || e.onclick ? 'button' : null);
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (e.isContentEditable && !(e.parentElement && e.parentElement.isContentEditable)) return 'editor';
    if (role === 'textbox' || role === 'searchbox') return 'editor';
    if (/^(button|link|tab|menuitem|menuitemradio|menuitemcheckbox|checkbox|radio|switch|option|combobox|treeitem)$/.test(role)) return role === 'link' ? 'link' : 'button';
    return null;
  };
  const stateOf = e => {
    const on = e.getAttribute('aria-checked') || e.getAttribute('aria-pressed') || e.getAttribute('aria-selected'), ex = e.getAttribute('aria-expanded');
    return (on === 'true' ? ', on' : '') + (ex === 'true' ? ', open' : '') + (e.disabled || e.getAttribute('aria-disabled') === 'true' ? ', off limits now' : '');
  };
  const field = e => {
    const type = (e.type || '').toLowerCase();
    if (type === 'hidden') return '';
    const n = number(e), name = nameOf(e), off = e.disabled || e.readOnly ? ', cannot be changed' : '';
    if (oak.secret(e)) return `[${n} box ${name}: only the user fills this in]`;
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return `[${n} button ${cut(clean(e.value) || name || type, 80)}${stateOf(e)}]`;
    if (type === 'checkbox' || type === 'radio') return `[${n} ${type} ${name}: ${e.checked ? 'on' : 'off'}${off}]`;
    if (type === 'file') return `[${n} file box ${name}: only the user picks files]`;
    if (e.tagName === 'SELECT') {
      const all = [...e.options].map(o => clean(o.text)).filter(Boolean), show = all.slice(0, 15);
      return `[${n} list ${nameOf(e)}: ${clean((e.selectedOptions[0] || {}).text)}; choices: ${show.join(', ')}${all.length > show.length ? `, and ${all.length - show.length} more` : ''}${off}]`;
    }
    return `[${n} box ${name}${/^(date|time|month|week|datetime-local|number|range|color)$/.test(type) ? ` (${type})` : ''}${e.value ? ' = ' + cut(clean(e.value), 120) : ''}${off}]`;
  };
  const nameless = e => { const p = e.querySelector && e.querySelector('img[alt], [aria-label], [title]'); return cut(clean(p && (p.alt || p.getAttribute('aria-label') || p.getAttribute('title'))), 60) || `a ${e.tagName === 'SELECT' ? 'list' : /^(checkbox|radio)$/.test(e.type) ? e.type : kindOf(e) === 'link' ? 'link' : /^(field|editor)$/.test(kindOf(e)) ? 'box' : 'button'} without a name`; };
  oak.read = () => {
    let menus = -1, drawings = 0;
    // 2.112: a chart or map has no text; the page's text says that it is there, and once how to see it.
    const drawing = (e, what) => { const r = e.getBoundingClientRect(); if (r.width < 200 || r.height < 120 || ++drawings > 5) return; push(); line = `(${what}${drawings === 1 ? ': browser_read with picture shows it' : ''}.)`; push(); };
    const out = []; let line = ''; const from = []; oak.items.clear();
    const push = () => { const t = clean(line).replace(/\s*\|\s*$/, ''); if (t && t !== out[out.length - 1]) out.push(t); line = ''; };
    const walk = e => {
      if (e.nodeType === 3) { line += e.nodeValue; return; }
      if (e.nodeType !== 1 || e === oak.mark) return;
      const tag = e.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|OBJECT|EMBED|VIDEO|AUDIO)$/i.test(tag)) return;
      const st = getComputedStyle(e);
      if (st.display === 'none' || (st.visibility !== 'visible' && !e.children.length) || e.getAttribute('aria-hidden') === 'true') return;
      if (/^(SVG|CANVAS)$/i.test(tag)) { if (st.visibility === 'visible') drawing(e, 'A drawing, chart or map'); return; }
      if (st.visibility !== 'visible' && kindOf(e)) return;
      const block = !/^(inline|inline-block|inline-flex|inline-grid|contents|ruby)/.test(st.display) && !/^table-cell/.test(st.display);
      if (tag === 'IFRAME') {
        const r = e.getBoundingClientRect(); if (r.width < 40 || r.height < 30) return;
        let d = null; try { d = e.contentDocument; } catch { d = null; }
        push();
        if (d && d.body) { walk(d.body); push(); }
        else { let host = ''; try { host = new URL(e.src).hostname; } catch { host = ''; } if (host) { line = `(A part of the page from ${host} cannot be read; the user can use it.)`; push(); drawing(e, 'It may be a map or a chart'); } }
        return;
      }
      if (tag === 'IMG') { const a = clean(e.alt); if (a && a.length > 2) line += ` (picture: ${cut(a, 80)}) `; return; }
      const kind = kindOf(e);
      if (kind === 'field') { const r = e.getBoundingClientRect(); if (r.width || (e.labels && e.labels.length)) line += ` ${field(e)} `; return; }
      if (kind) {
        const r = e.getBoundingClientRect();
        const inner = clean(e.innerText || (kind === 'editor' ? '' : e.textContent));
        const pic = !inner && e.querySelector && e.querySelector('img[alt], svg[aria-label], [aria-label], [title]');
        const label = kind === 'editor' ? nameOf(e) + (inner ? ' = ' + cut(inner, 200) : '') : cut(inner || nameOf(e) || clean(pic && (pic.alt || pic.getAttribute('aria-label') || pic.getAttribute('title'))), 300);
        if (!label && kind !== 'editor') return;
        if (!r.width && !r.height && st.display !== 'contents') { for (const c of e.childNodes) walk(c); return; }
        if (block) push();
        line += ` [${number(e)} ${kind === 'link' ? '' : kind === 'editor' ? 'box ' : 'button '}${label}${stateOf(e)}] `;
        if (block) push();
        return;
      }
      if (block) push();
      if (/^H[1-4]$/.test(tag)) line += '# ';
      if (tag === 'LI') line += '- ';
      for (const c of (e.shadowRoot ? [...e.shadowRoot.childNodes, ...(e.shadowRoot.querySelector('slot') ? e.childNodes : [])] : e.childNodes)) walk(c);
      if (block || tag === 'BR') push(); else if (tag === 'TD' || tag === 'TH') line += ' | ';
    };
    const body = document.body;
    if (body) {
      // What is open on top of the page (a dialog, a cookie question) comes first, then the main part, then menus.
      const seen = new Set();
      const tops = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')].filter(x => { const r = x.getBoundingClientRect(); return r.width > 80 && r.height > 40 && getComputedStyle(x).visibility === 'visible'; }).filter((x, i, a) => !a.some(y => y !== x && y.contains(x)));
      for (const t of tops) { out.push('--- open on top of the page:'); walk(t); push(); seen.add(t); from.push(t); }
      const mains = [...document.querySelectorAll('main, [role=main]')].filter(x => x.getBoundingClientRect().height > 50 && !tops.some(t => t.contains(x)));
      const main = mains.length === 1 ? mains[0] : null;
      if (tops.length) out.push('--- the page:');
      const rest = (e, skip) => { if (skip.has(e)) return; if (e.nodeType === 1 && [...skip].some(s => e.contains(s))) { for (const c of e.childNodes) rest(c, skip); push(); return; } walk(e); };
      if (main) { rest(main, seen); push(); seen.add(main); const at = out.length; rest(body, seen); push(); if (out.length > at) {
          // A long page is given in parts, and its menus come last: the way to search is named at the top.
          const way = out.join('\n').length > 6000 && /\[\d+ (?:box |button )?(?:search|sök)(?![a-zåäö])[^\]]*\]/i.exec(out.slice(at).join('\n'));
          out.splice(at, 0, '--- menus and the rest of the page:'); menus = at;
          if (way && !out.slice(0, at).join('\n').slice(0, 3000).includes(way[0])) { out.unshift(`To search this site: ${way[0]}`); menus++; }
        } }
      else { rest(body, seen); push(); }
    }
    return { title: clean(document.title), url: location.href, ready: document.readyState, hidden: document.visibilityState === 'hidden', lines: out, menus,
      items: [...oak.items].map(([n, e]) => [n, cut(clean(e.innerText || e.value && /^(submit|button)$/.test(e.type) && e.value || nameOf(e) || e.textContent), 60) || nameless(e)]) };
  };
  // 2.112: before a picture is taken: what it should show comes into view (the word looked for; else, when nothing drawn is in
  // view, the biggest drawing, map or image), and what the user wrote in boxes for passwords, cards and codes becomes dots.
  oak.view = find => {
    const area = e => { const r = e.getBoundingClientRect(); return r.width < 200 || r.height < 120 || getComputedStyle(e).visibility !== 'visible' ? 0 : r.width * r.height; };
    const inView = e => { const r = e.getBoundingClientRect(); return Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0)); };
    const to = e => e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    let found = null;
    if (find) {
      const w = clean(find).toLowerCase(), t = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = t.nextNode(); n && !found; n = t.nextNode()) { const e = n.parentElement; if (e && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(e.tagName) && clean(n.nodeValue).toLowerCase().includes(w) && e.getClientRects().length && getComputedStyle(e).visibility === 'visible') found = e; }
      if (found) to(found);
    }
    const drawn = [...document.querySelectorAll('canvas, svg, img, iframe')].filter(area);
    if (!found && !drawn.some(e => inView(e) >= Math.min(area(e), 60000) * 0.6)) { const e = drawn.sort((a, b) => area(b) - area(a))[0]; if (e) to(e); }
    const boxes = [...document.querySelectorAll('input, textarea')].concat([...oak.items.values()].filter(e => /^(INPUT|TEXTAREA)$/.test(e.tagName)));
    for (const e of boxes) if (oak.secret(e)) e.style.setProperty('-webkit-text-security', 'disc', 'important');
    // Boxes of a payment service lie in a frame of its own, which cannot be covered from here; a "type these letters" test is the user's.
    const src = e => [e.src, e.title, e.name, e.id, e.alt, e.className].join(' ');
    const shown = [...document.querySelectorAll('iframe, img')].filter(e => inView(e) > 0);
    return { x: window.scrollX, y: window.scrollY, w: window.innerWidth, h: window.innerHeight, hidden: document.visibilityState === 'hidden', found: !!found,
      pay: shown.some(e => e.tagName === 'IFRAME' && /stripe|adyen|klarna|braintree|paypal|checkout|worldpay|payment|\bnets\b|swish|card.?(number|no|field)/i.test(src(e))),
      human: shown.some(e => /captcha|challenges\.cloudflare|turnstile/i.test(src(e)) && (e.tagName === 'IMG' || e.getBoundingClientRect().height > 200)) };
  };
  oak.size = () => ({ ready: document.readyState, n: document.body ? document.body.getElementsByTagName('*').length : 0, t: document.body ? document.body.innerText.length : 0, url: location.href });
  const get = n => { const e = oak.items.get(n); return e && e.isConnected ? e : null; };
  // The green outline around what is being used, so the user can follow along.
  const show = e => {
    if (oak.mark) oak.mark.remove();
    const r = e.getBoundingClientRect(), m = oak.mark = document.createElement('div');
    m.style.cssText = `all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;border:3px solid #2f8f5b;border-radius:6px`;
    if (e.ownerDocument === document) document.documentElement.append(m);
    setTimeout(() => { m.remove(); if (oak.mark === m) oak.mark = null; }, 1600);
  };
  const place = e => {
    e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    let r = e.getBoundingClientRect(), x = 0, y = 0;
    if (e.getClientRects().length > 1) r = e.getClientRects()[0];         // a link over two lines: its first one
    for (let w = e.ownerDocument.defaultView; w && w.frameElement; w = w.parent) { const f = w.frameElement.getBoundingClientRect(); x += f.left; y += f.top; }
    return { x: x + r.left + r.width / 2, y: y + r.top + r.height / 2, lx: r.left + r.width / 2, ly: r.top + r.height / 2 };
  };
  // What a click on this number would do, asked before it is done (the user may have to say yes).
  oak.about = n => {
    const e = get(n); if (!e) return { gone: true };
    const form = e.form || (e.closest && e.closest('form'));
    return { name: cut(clean(e.innerText || (/^(submit|button)$/.test(e.type) && e.value) || nameOf(e) || e.textContent), 60), secret: /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && oak.secret(e), file: e.type === 'file', href: e.href && String(e.href) || '', form: form ? [...form.elements].some(x => x.tagName !== 'BUTTON' && oak.secret(x)) : false };
  };
  oak.aim = n => {
    const e = get(n); if (!e) return { gone: true };
    if (e.disabled) return { off: true };
    const p = place(e); show(e);
    if (document.visibilityState === 'hidden') { e.click(); return { done: true }; }      // a minimized window gets no mouse
    const root = e.getRootNode(); let hit = (root.elementFromPoint ? root : e.ownerDocument).elementFromPoint(p.lx, p.ly);
    if (hit && (e.contains(hit) || hit.contains(e) || (e.labels && [...e.labels].some(l => l.contains(hit))))) return { x: p.x, y: p.y };
    if (hit) {
      for (let h = hit; h && h.nodeType === 1; h = h.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(h).position) || h.matches('dialog, [role=dialog], [aria-modal=true]')) return { under: cut(clean(h.innerText), 120) || 'something without text' };
    }
    e.click(); return { done: true };
  };
  oak.fill = (n, text) => {
    const e = get(n); if (!e) return { gone: true };
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) {
      if (oak.secret(e)) return { secret: true };
      if (e.type === 'file') return { file: true };
      if (e.disabled || e.readOnly) return { off: true };
      if (/^(checkbox|radio|submit|button|reset|image)$/.test(e.type)) return { click: true };
    } else if (!e.isContentEditable && !/^(textbox|searchbox|combobox)$/.test(e.getAttribute('role') || '')) {
      return { click: true };
    }
    place(e); show(e);
    const tell = () => { for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); };
    if (e.tagName === 'SELECT') {
      const want = clean(text).toLowerCase(), all = [...e.options];
      const o = all.find(x => clean(x.text).toLowerCase() === want) || all.find(x => x.value.toLowerCase() === want) || (want && all.find(x => clean(x.text).toLowerCase().includes(want)));
      if (!o) return { choices: all.map(x => clean(x.text)).filter(Boolean).slice(0, 40) };
      e.value = o.value; tell(); return { done: true };
    }
    if (window.oakHands) window.oakHands.focus(e); else e.focus();      // the Linux window sends the events WebKit leaves out
    if (/^(date|time|month|week|datetime-local|range|color)$/.test(e.type)) {
      e.value = text; tell();
      return e.value === text || e.type === 'range' ? { done: true } : { format: e.type, takes: { date: '2026-12-31', time: '18:30', month: '2026-12', week: '2026-W52', 'datetime-local': '2026-12-31T18:30', color: '#2f8f5b' }[e.type] };
    }
    if (e.select) e.select(); else { const s = window.getSelection(), r = document.createRange(); r.selectNodeContents(e); s.removeAllRanges(); s.addRange(r); }
    return { insert: true };
  };
}

module.exports = { install, SOURCE: `(${install.toString()})()` };
