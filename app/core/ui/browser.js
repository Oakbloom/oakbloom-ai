// The browser pane next to the chat (2.110; on Linux 2.111). The page itself is a second web view that the window
// (window.ps1, linux/pane.js) lays over the empty box below; this file draws the bar around it, tells the window where the box is, and passes the Core's requests on.
/* global $, el, api, OWNWIN, GNOMEWIN, sayToWindow, fromWindow, closePanel, closeSetup, flashHint */
'use strict';
if (OWNWIN) (() => {
  const tell = m => sayToWindow('pane:' + JSON.stringify(m));
  const say = m => api('/api/browser', { method: 'POST', body: JSON.stringify(m) }).catch(() => {});
  const now = { url: '', title: '', back: false, forward: false, loading: false };
  let isOpen = false, supported = false, box = null, bar = null, doing = null, doingChat = '', last = '', timer = null, lastUrl = '', aside = false;
  const downloads = new Map();
  const sayState = () => say({ state: { open: isOpen, url: now.url, title: now.title, loading: now.loading } });
  const icon = d => `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const web = u => /^https?:/i.test(u);

  // An address, or words to search for.
  function target(t) {
    t = t.trim(); if (!t) return '';
    if (/^https?:\/\//i.test(t)) return t;
    if (!/\s/.test(t) && /^[^/?#]+\.[a-zåäö]{2,}(:\d+)?([/?#]|$)/i.test(t)) return 'https://' + t;
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(t);
  }

  function draw() {
    const pane = $('panel'); closePanel(); pane.dataset.mode = 'browser';
    const body = $('panel-body');
    bar = el('div', 'web-bar');
    const b = (d, title, cls, fn) => { const x = el('button', 'web-ico ' + cls); x.type = 'button'; x.title = title; x.setAttribute('aria-label', title); x.innerHTML = icon(d); x.addEventListener('click', fn); return x; };
    const form = el('form', 'web-form'), addr = el('input', 'web-addr');
    addr.type = 'text'; addr.spellcheck = false; addr.autocomplete = 'off'; addr.placeholder = 'Search or type an address'; addr.setAttribute('aria-label', 'Address');
    addr.addEventListener('focus', () => addr.select());
    addr.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); addr.value = shown(); addr.blur(); } });
    form.append(addr);
    form.addEventListener('submit', e => { e.preventDefault(); const u = target(addr.value); if (u) { tell({ do: 'go', url: u }); addr.blur(); } });
    bar.append(b('M15 5l-7 7 7 7', 'Back', 'web-back', () => tell({ do: 'back' })), b('M9 5l7 7-7 7', 'Forward', 'web-fwd', () => tell({ do: 'forward' })),
      b('M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4', 'Reload', 'web-reload', () => tell({ do: now.loading ? 'stop' : 'reload' })), form,
      b('M14 5h5v5M19 5l-8 8M10 5H5v14h14v-5', 'Open in your own browser', 'web-out', () => { if (web(now.url)) window.open(now.url, '_blank', 'noopener'); }),
      b('M6 6l12 12M18 6L6 18', 'Close the browser', 'web-close', close));
    const strip = el('div', 'web-strip'); strip.hidden = true; strip.setAttribute('role', 'status');
    const take = el('button', 'pv-btn', 'Take over'); take.type = 'button'; take.title = 'Stop the model and go on yourself';
    take.addEventListener('click', () => { take.disabled = true; api(`/api/chats/${doingChat}/stop`, { method: 'POST' }).catch(() => {}); });
    strip.append(el('span', 'web-dot'), el('span', 'web-doing'), take);
    box = el('div', 'web-box'); box.append(el('div', 'web-empty'));
    body.append(bar, strip, el('div', 'web-downloads'), box);
    pane.hidden = false; document.body.classList.add('with-panel');
    sync(); showDoing(); showDownloads();
    if (!timer) timer = setInterval(place, 120);
    place();
  }
  const shown = () => { if (!web(now.url)) return ''; const t = now.url.replace(/^https:\/\//, '').replace(/\/$/, ''); try { return decodeURI(t); } catch { return t; } };
  function sync() {
    const on = isOpen && drawn(); $('browser-btn').setAttribute('aria-pressed', String(on));
    if (GNOMEWIN && supported) sayToWindow('browser:' + (on ? 'on' : 'off'));     // its button is in the window's header bar
    if (!drawn()) return;
    const q = c => bar.querySelector(c), addr = q('.web-addr');
    if (document.activeElement !== addr) addr.value = shown();
    addr.title = web(now.url) ? now.url : '';
    q('.web-back').disabled = !now.back; q('.web-fwd').disabled = !now.forward; q('.web-reload').disabled = q('.web-out').disabled = !web(now.url);
    q('.web-reload').title = now.loading ? 'Stop loading' : 'Reload'; q('.web-reload').innerHTML = icon(now.loading ? 'M7 7l10 10M17 7L7 17' : 'M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4');
    bar.classList.toggle('loading', now.loading);
    box.querySelector('.web-empty').textContent = web(now.url) ? (now.title || shown()) : now.loading ? 'Opening…' : 'Type an address above, or ask the model to open a page here.';
  }
  const drawn = () => !!(box && box.isConnected && !$('panel').hidden && $('panel').dataset.mode === 'browser');

  // The window lays the page over the box. A page in its own window lies above everything drawn here, so it is hidden
  // while something of Oakbloom's own (Setup, a menu, a picture) covers the box, and while the panel shows something else.
  function place() {
    if (!isOpen) return;
    let m = { do: 'place', show: false };
    if (drawn() && web(now.url)) {
      const r = box.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
      const free = [[.5, .5], [.04, .04], [.96, .04], [.04, .96], [.96, .96], [.5, .04], [.04, .5]].every(([x, y]) => { const e = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return e && box.contains(e); });
      if (free && r.width > 40 && r.height > 40) m = { do: 'place', show: true, x: r.left / W, y: r.top / H, w: r.width / W, h: r.height / H };
    }
    const key = JSON.stringify(m); if (key === last) return;
    last = key; tell(m);
  }
  window.addEventListener('resize', () => requestAnimationFrame(place));

  function open() { if (!isOpen) { isOpen = true; last = ''; tell({ do: 'open' }); if (lastUrl) tell({ do: 'go', url: lastUrl }); sayState(); } draw(); }
  function close() {
    lastUrl = web(now.url) ? now.url : '';
    isOpen = false; clearInterval(timer); timer = null; downloads.clear();
    Object.assign(now, { url: '', title: '', back: false, forward: false, loading: false });
    tell({ do: 'close' }); sayState();
    if ($('panel').dataset.mode === 'browser') closePanel();
    sync();
  }
  function showDoing() {
    if (!drawn()) return;
    const s = $('panel-body').querySelector('.web-strip'); s.hidden = !doing;
    s.querySelector('.web-doing').textContent = doing || '';
    if (doing) s.querySelector('button').disabled = false;
  }
  // A page that wants to save a file asks here first.
  function showDownloads() {
    if (!drawn()) return;
    const d = $('panel-body').querySelector('.web-downloads'); d.textContent = '';
    for (const [id, f] of downloads) {
      const row = el('div', 'web-strip'), yes = el('button', 'pv-btn', 'Save'), no = el('button', 'pv-btn', 'Cancel'); yes.type = no.type = 'button';
      const pick = ok => () => { downloads.delete(id); tell({ do: 'download', id, ok }); showDownloads(); };
      yes.addEventListener('click', pick(true)); no.addEventListener('click', pick(false));
      row.append(el('span', 'web-doing', `Save "${f.name}"${f.host ? ` from ${f.host}` : ''} in your Downloads folder?`), yes, no); d.append(row);
    }
  }

  fromWindow(d => {
    if (d.browserButton) { if (!$('setup').hidden) { closeSetup(); if (drawn()) { sync(); return; } } $('browser-btn').click(); return; }
    const p = d.pane; if (!p) return;
    if (p.ready && !supported) { supported = true; $('browser-btn').hidden = GNOMEWIN; sync(); listen(); }
    if (p.state) { Object.assign(now, p.state); sayState(); sync(); place(); }
    if (p.id) say({ id: p.id, result: p.result, error: p.error });
    if (p.download) { downloads.set(p.download.id, p.download); showDownloads(); }
    if (p.note) { flashHint(p.note); sync(); }      // the box shows the page again, not the refused address
    if (p.cleared) { if (isOpen) close(); lastUrl = ''; const b = $('web-clear'); b.disabled = false; b.textContent = 'Cleared'; setTimeout(() => { b.textContent = 'Clear sign-ins and history'; }, 2500); }
    if (p.gone && isOpen) { close(); flashHint('The browser stopped. Open it again with the Browser button.'); }
  });
  tell({ do: 'hello' });

  // The Core's requests. The stream is opened again when it breaks (the Core was restarted by an update).
  async function listen() {
    for (;;) {
      try {
        const r = await api('/api/browser/stream'); if (!r.ok || !r.body) throw new Error('no stream');
        sayState();
        const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const l = buf.slice(0, i).split('\n').find(x => x.startsWith('data: ')); buf = buf.slice(i + 2);
            if (!l) continue;
            const m = JSON.parse(l.slice(6));
            if (m.op === 'show') { open(); say({ id: m.id, result: {} }); }
            else if (m.op === 'doing') {
              doing = m.text; doingChat = m.chat;
              // In a narrow window the pane lies over the chat: it goes aside while a question waits there, and comes back.
              if (m.ask && window.innerWidth < 1000) { if (drawn()) { aside = true; closePanel(); sync(); place(); } }
              else if (isOpen && $('panel').hidden && (doing || aside)) draw();
              if (!m.ask) aside = false;
              showDoing();
            }
            else if (m.op === 'cdp') tell({ do: 'cdp', id: m.id, method: m.method, params: m.params });
          }
        }
      } catch { /* tried again below */ }
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  $('browser-btn').addEventListener('click', () => {
    if (!drawn()) { open(); if (!web(now.url) && !lastUrl) bar.querySelector('.web-addr').focus(); }
    else { closePanel(); sync(); place(); }        // out of the way; the page stays open until it is closed with the cross
  });
  $('web-clear').addEventListener('click', () => { const b = $('web-clear'); b.disabled = true; b.textContent = 'Clearing…'; tell({ do: 'clear' }); });
})();
