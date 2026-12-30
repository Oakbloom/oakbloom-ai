// 2.210: pages that keep what they save, their earlier versions, and the Library: everything made in the chats in one place.
/* global $, el, api, getJson, previewId, previewCard, openPanel, closePanel, flashHint, flashButton, lineIcon, loadImage, openViewer, openWorkspace, openPartFile, moreButton, closeChatMenu, showMenu, pickChat, state,
   leaveSetup, nameOf, whereOf, onPc, officeKind, isPage, OPENABLE, GNOMEWIN, sayToWindow, actionButton, LINUX */
'use strict';

// ---------- what a page saves ----------
// A page in its sandboxed frame says what it saves; which page that is, the window knows from the frame, never from what it says (lib/pages.js).
const Pages = (() => {
  const known = new WeakMap(), waiting = new Map();   // the frame's window -> its preview; preview -> what is not sent yet
  let full = 0;
  function add(frame, r, card) { known.set(frame.contentWindow, { ...r, card }); }
  async function send(id) {
    const w = waiting.get(id); if (!w || w.busy) return;
    w.busy = true;
    while (w.ops.length) {
      const body = JSON.stringify({ id, ops: w.ops.splice(0) });
      const r = await api('/api/pages/save', { method: 'POST', body, keepalive: body.length < 60000 }).catch(() => null);
      if (r && r.status === 413 && Date.now() - full > 60000) { full = Date.now(); flashHint('This page has no room left to save in.'); }
    }
    waiting.delete(id); if (w.done) w.done();
  }
  addEventListener('message', e => {
    const p = e.source && known.get(e.source), m = e.data;
    if (!p || !p.page || !m || !Array.isArray(m.oakSave)) return;
    const w = waiting.get(p.id) || { ops: [] }; waiting.set(p.id, w);
    for (const op of m.oakSave) w.ops.push(op);
    send(p.id);
    if (m.used === true) others(p);
  });
  // The same page shown in another place too (the chat's card and the panel): that one starts again with what was saved, or it would go on
  // from its old state and save that. Only what a hand on the page did counts, so two of them never keep restarting each other.
  const timers = new Map();
  function others(p) {
    clearTimeout(timers.get(p.page));
    timers.set(p.page, setTimeout(async () => {
      timers.delete(p.page); await settled();
      for (const f of document.querySelectorAll('.preview iframe')) { const o = known.get(f.contentWindow); if (o && o.page === p.page && o.id !== p.id && o.card.isConnected) o.card.reload(); }
    }, 800));
  }
  const settled = () => Promise.all([...waiting.values()].map(w => new Promise(r => { const was = w.done; w.done = () => { if (was) was(); r(); }; })));
  return { add, settled };
})();

// ---------- earlier versions, in the side panel ----------
const verTime = at => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// look: which version is shown (its place in the list); by itself the one in use.
async function versionBar(spec, title, look = null) {
  const file = spec.file, body = $('panel-body'), mine = body.firstChild;
  const r = await getJson(`/api/pages/versions?file=${encodeURIComponent(file)}`).catch(() => null), list = (r && r.versions) || [];
  if (body.firstChild !== mine || !mine || list.length < 2) return;
  const used = Math.max(0, list.findIndex(v => v.now)), at = look == null ? used : look, v = list[at];
  const bar = el('div', 'ver-bar'), box = el('span', 'ver'), step = (icon, tip, to) => { const b = actionButton(icon, tip, () => showPageVersion(spec, title, list, to)); b.disabled = to < 0 || to >= list.length; return b; };
  box.append(step('back', 'Earlier version', at - 1), el('span', 'ver-n', `${at + 1}/${list.length}`), step('fwd', 'Later version', at + 1));
  const said = el('span', 'ver-said', v.said ? `“${v.said}”` : at ? 'Changed outside the chat' : 'Before the first change here'); said.title = said.textContent;
  bar.append(box, said, el('span', 'ver-at', verTime(v.at)));
  if (at === used) bar.append(el('span', 'ver-now', '✓ In use'));
  else {
    const use = el('button', 'btn-main small-btn', 'Use this version'); use.type = 'button'; use.title = 'Go on with this one. The others stay here.';
    use.addEventListener('click', async () => {
      use.disabled = true;
      try { await getJson('/api/pages/back', { method: 'POST', body: JSON.stringify({ file, version: v.id }) }); } catch (e) { use.disabled = false; flashHint(e.message); return; }
      for (const c of document.querySelectorAll('#log .preview')) if (c._file === file) c.reload();
      const back = $('panel-back').hidden; openPanel(spec, title); $('panel-back').hidden = back;
    });
    bar.append(use);
  }
  body.prepend(bar);
}
function showPageVersion(spec, title, list, to) {
  const back = $('panel-back').hidden, now = list[to].now;
  openPanel(now ? spec : { ...spec, version: list[to].id }, title, to); $('panel-back').hidden = back;
}
// The model changed the page that is open in the panel: the new one is shown there too.
let panelTimer = 0;
function pageChanged(file) {
  if ($('panel').hidden || $('panel').dataset.mode !== 'view' || $('panel').dataset.file !== file) return;
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => { if (!$('panel').hidden && $('panel').dataset.file === file) { const back = $('panel-back').hidden; openPanel({ file }, $('panel-title').textContent); $('panel-back').hidden = back; } }, 400);
}

// ---------- the Library ----------
const Library = (() => {
  const KINDS = [['all', 'All'], ['page', 'Pages'], ['document', 'Documents'], ['picture', 'Pictures'], ['sound', 'Video & sound'], ['part', '3D parts'], ['other', 'Other files']];
  const ICO = { page: 'globe', document: 'page', picture: 'picture', sound: 'sound', part: 'box', other: 'page' }, PER = 60;
  const WHAT = { page: 'Page', document: 'Document', picture: 'Picture', sound: 'Sound', part: '3D part', other: 'File' };
  const EMPTY = { page: 'Ask for a game, a to-do list or a calculator in a chat, and it is kept here.', all: 'Pages, documents, pictures and everything else you ask for in a chat are kept here.' };
  let items = [], kind = 'all', shown = PER, loading = 0;
  const box = $('library'), grid = $('lib-grid');
  const isOpen = () => !box.hidden;
  const what = i => (i.kind === 'document' && officeKind(i.file) ? officeKind(i.file)[3] : i.kind === 'sound' && /\.(mp4|webm|mkv|mov|avi)$/i.test(i.image || i.file || '') ? 'Video' : i.kind === 'picture' && /\.svg$/i.test(i.file || '') ? 'Drawing' : WHAT[i.kind]);
  function when(at) {
    const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), t = new Date(at), n = Math.round((day(new Date()) - day(t)) / 864e5);
    return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(t.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  }
  // Pictures are fetched when they come into view.
  const seen = new IntersectionObserver(all => { for (const e of all) if (e.isIntersecting) { seen.unobserve(e.target); e.target._load(); } }, { root: grid.parentElement, rootMargin: '300px' });
  function face(i) {
    const f = el('div', 'lib-face'); let get = null;
    if (i.shot || (i.image && i.kind === 'picture')) get = () => loadImage(i.shot || i.image);
    else if (i.kind === 'picture' && !onPc(i.file)) get = () => previewId({ file: i.file }).then(r => r.src);
    const k = i.kind === 'document' && officeKind(i.file);
    if (k) { const d = el('div', 'doc-icon ' + k[0], k[1]); d.setAttribute('aria-hidden', 'true'); f.append(d); } else f.append(lineIcon(what(i) === 'Video' ? 'film' : ICO[i.kind], 'lib-ico', 34));
    if (get) { f._load = async () => { const u = await get().catch(() => null); if (!u) return; const img = el('img', i.shot ? 'shot' : ''); img.alt = ''; img.addEventListener('load', () => f.replaceChildren(img)); img.src = u; }; seen.observe(f); }
    return f;
  }
  const openFile = async i => {
    const r = await getJson(i.image ? `/api/made/${i.image}/open?name=${encodeURIComponent(i.name)}` : `/api/workspace/open?file=${encodeURIComponent(i.file)}`, { method: 'POST' }).catch(e => ({ opened: false, error: e.message }));
    if (!r.opened) say(r.error || `Could not open ${i.name}.`);
  };
  const inFolder = async i => {
    if (i.part) return openPartFile(i.part);
    const r = await getJson(i.image ? `/api/made/${i.image}/show?name=${encodeURIComponent(i.name)}` : `/api/workspace/open?show=1&file=${encodeURIComponent(i.file)}`, { method: 'POST' }).catch(e => ({ opened: false, error: e.message }));
    if (!r.opened) say(r.error || 'Could not open the folder.');
  };
  async function open1(i) {
    if (i.html) return openPanel({ html: i.html, chat: i.chat }, i.name);
    if (i.image && i.kind === 'picture') { const u = await loadImage(i.image); if (u) openViewer(u); return; }
    if (i.file && !onPc(i.file) && (i.kind === 'page' || i.kind === 'picture')) return openPanel({ file: i.file }, i.kind === 'page' ? i.name : nameOf(i.file));
    if (i.part || (i.file && !OPENABLE.test(i.file))) return inFolder(i);
    return openFile(i);
  }
  const say = t => { const n = $('lib-note'); n.textContent = n.title = t; clearTimeout(say.t); say.t = setTimeout(() => { n.textContent = n.title = ''; }, 6000); };
  function menu(anchor, i) {
    const again = anchor.getAttribute('aria-expanded') === 'true'; closeChatMenu(); if (again) return;
    const m = el('div', 'chat-menu'); m.setAttribute('role', 'menu');
    const item = (text, fn, cls) => { const b = el('button', 'cm-item' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', e => { e.stopPropagation(); fn(b); }); m.append(b); };
    item('Go to its chat', () => { closeChatMenu(); close(); pickChat(i.chat); });
    if (i.image || (i.file && OPENABLE.test(i.file))) item(i.kind === 'page' ? 'Open in browser' : 'Open in its program', () => { closeChatMenu(); openFile(i); });
    if (!i.html) item('Show in folder', () => { closeChatMenu(); inFolder(i); });
    if (i.saves) {
      const line = el('div', 'cm-line'); line.setAttribute('role', 'separator'); m.append(line);
      item('Erase what it saved', async b => {
        if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.textContent = 'Erase it? This cannot be undone'; return; }
        closeChatMenu();
        try { await getJson('/api/pages/erase', { method: 'POST', body: JSON.stringify(i.html ? { html: i.html, chat: i.chat } : { file: i.file }) }); i.saves = undefined; say(`${i.name} starts afresh.`); } catch (e) { say(e.message); return; }
        for (const c of document.querySelectorAll('.preview')) if ((i.file && c._file === i.file) || (i.html && c._html === i.html)) c.reload();
      }, 'danger');
    }
    showMenu(m, anchor);
  }
  function draw() {
    const words = $('lib-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = items.filter(i => words.every(w => `${i.name} ${i.file || ''} ${i.chatTitle}`.toLowerCase().includes(w)));
    const chips = $('lib-kinds'), have = new Set(items.map(i => i.kind)); if (kind !== 'all' && !have.has(kind)) kind = 'all';
    chips.replaceChildren(...KINDS.filter(([k]) => k === 'all' || have.has(k)).map(([k, t]) => {
      const n = k === 'all' ? hit.length : hit.filter(i => i.kind === k).length, b = el('button', 'lib-kind' + (k === kind ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', String(k === kind));
      b.append(el('span', null, t), el('span', 'lib-n', String(n))); b.addEventListener('click', () => { kind = k; shown = PER; draw(); }); return b;
    }));
    chips.hidden = have.size < 2;
    const list = kind === 'all' ? hit : hit.filter(i => i.kind === kind);
    seen.disconnect();
    grid.replaceChildren(...list.slice(0, shown).map(i => {
      const c = el('div', 'lib-card'), b = el('button', 'lib-open'), t = el('div', 'lib-text'); b.type = 'button'; b.title = `${i.name}${i.file ? `\n${i.file.replace(/^\.\.\//, '')}` : ''}\nMade in “${i.chatTitle}”`;
      t.append(el('div', 'lib-name', i.name), el('div', 'lib-sub', `${what(i)} · ${when(i.at)}`)); b.append(face(i), t);
      b.addEventListener('click', () => open1(i));
      const more = moreButton('Its chat, its folder and more'); more.addEventListener('click', e => { e.stopPropagation(); menu(more, i); });
      c.append(b, more); return c;
    }));
    $('lib-more').hidden = list.length <= shown;
    const none = $('lib-none'); none.hidden = !!list.length;
    none.textContent = list.length ? '' : words.length ? 'Nothing found.' : EMPTY[kind] || EMPTY.all;
  }
  async function load() {
    const mine = ++loading;
    try { const r = await getJson('/api/library'); if (mine !== loading) return; items = r.items; } catch (e) { if (mine === loading) say(e.message); }
    if (mine === loading && isOpen()) draw();
  }
  function open() {
    leaveSetup(); closePanel(); shown = PER; box.hidden = false; $('lib-row').setAttribute('aria-current', 'page'); document.body.classList.add('in-library'); document.body.classList.remove('side-open');
    if (GNOMEWIN) sayToWindow('title:Library');
    if (items.length) draw();
    load();
  }
  function close() {
    if (!isOpen()) return;
    closeChatMenu(); closePanel(); box.hidden = true; $('lib-row').removeAttribute('aria-current'); document.body.classList.remove('in-library');
    if (GNOMEWIN) sayToWindow('title:' + $('title').textContent);
  }
  $('lib-row').addEventListener('click', () => { if (isOpen()) close(); else open(); });
  $('lib-menu').addEventListener('click', e => { e.stopPropagation(); document.body.classList.toggle('side-open'); });
  $('lib-search').addEventListener('input', () => { shown = PER; draw(); });
  $('lib-search').addEventListener('keydown', e => { if (e.key === 'Escape' && $('lib-search').value) { e.stopPropagation(); $('lib-search').value = ''; draw(); } });
  $('lib-more').addEventListener('click', () => { shown += PER; draw(); });
  return { open, close, isOpen, load };
})();
