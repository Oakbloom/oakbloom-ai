// Oakbloom chat window: the chats, the answers as they are written, the message box, reading aloud and talking.
'use strict';

// The per-launch key arrives in the URL fragment (never sent to the server or logged), then is hidden.
const params = new URLSearchParams(location.hash.slice(1));
if (params.get('k')) { sessionStorage.setItem('oakKey', params.get('k')); history.replaceState(null, '', location.pathname); }
const KEY = sessionStorage.getItem('oakKey') || '';
const api = (path, opts = {}) => fetch(path, { ...opts, headers: { ...(opts.headers || {}), 'X-Oak-Key': KEY, 'Content-Type': 'application/json' } });
// 2.162: on GNOME the window gives a token with a click that opens something, so that Files comes to the front.
const frontToken = () => new Promise(done => {
  const heard = e => { const m = JSON.parse(e.detail); if (m.front !== undefined) end(m.front); }, end = t => { clearTimeout(timer); window.removeEventListener('oak-from-window', heard); done(t || ''); }, timer = setTimeout(end, 500, '');
  window.addEventListener('oak-from-window', heard); sayToWindow('front');
});
const OPENS = /^\/api\/(made\/[^/]+\/(show|open)|(workspace|home|parts)\/open)\b/;
const getJson = async (path, opts) => { if (GNOMEWIN && OPENS.test(path)) { const t = await frontToken(); if (t) opts = { ...opts, headers: { 'X-Oak-Front': t } }; } const r = await api(path, opts); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`); return r.json(); };

// ---------- theme: System (follows Windows), Light or Dark; remembered in this window's storage ----------
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  dark: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
};
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}
let theme = 'system'; try { theme = localStorage.getItem('oak.theme') || 'system'; } catch {}
applyTheme(theme);
// 2.75: on Linux (Fedora GNOME) the window gets GNOME's look (gnome.css) and the texts name Linux, not Windows.
const LINUX = /Linux|X11/.test(navigator.userAgent) && !/Android|Windows/.test(navigator.userAgent);
const OS_NAME = LINUX ? 'your desktop' : 'Windows';
if (LINUX) {
  document.documentElement.classList.add('os-linux');
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'gnome.css'; document.head.append(css);
  document.addEventListener('DOMContentLoaded', () => {
    const say = { 'os-voices': window.speechSynthesis ? "the system's own voice" : "the system's own voice, if there is one", 'os-start': 'app grid', 'os-build': 'the official build from llama.app', 'os-again': 'Its icon in the app grid' };
    for (const c in say) document.querySelectorAll('.' + c).forEach(e => { e.textContent = say[c]; });
  });
}
// 2.108: on Windows the window gets Windows 11's look (windows.css), and its accent is the colour chosen in Windows
// Settings (the Core reads it; asked again whenever the window gets focus, so a change there shows at once).
if (!LINUX) {
  document.documentElement.classList.add('os-windows');
  document.getElementById('pc-asks').textContent = 'Windows asks for your yes';
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'windows.css'; document.head.append(css);
  const onColour = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#000000' : '#ffffff'; };   // black or white text, whichever reads better
  const look = async () => {
    try {
      const a = (await getJson('/api/look')).accent, st = document.documentElement.style, ok = v => /^#[0-9a-f]{6}$/i.test(v || '');
      if (!a || !ok(a.light) || !ok(a.dark)) return;
      st.setProperty('--win-accent', a.light); st.setProperty('--win-on-accent', onColour(a.light));
      st.setProperty('--win-accent-dark', a.dark); st.setProperty('--win-on-accent-dark', onColour(a.dark));
    } catch { /* keeps the colour it has */ }
  };
  queueMicrotask(look); window.addEventListener('focus', look);   // after this script: getJson needs what stands further down (2.212: blue until the first focus)
}
// 2.109: in Oakbloom's own window on Windows 11 (window.ps1) the page draws the title bar, and is see-through over
// Windows' backdrop where it has no background of its own. The window says when the backdrop really works
// ("mica": true); the page tells the window its theme and the background chosen in Setup → General.
const OAKWIN = !LINUX && !!(window.chrome && window.chrome.webview);
const tellWindow = m => { if (OAKWIN) try { window.chrome.webview.postMessage(m); } catch { /* an older WebView2 */ } };
if (OAKWIN) {
  const root = document.documentElement, dark = matchMedia('(prefers-color-scheme: dark)');
  root.classList.add('oak-window');
  window.chrome.webview.addEventListener('message', e => { const d = e.data || {}; if ('mica' in d) { root.classList.toggle('oak-mica', d.mica === true); root.classList.toggle('oak-acrylic', d.mica === true && d.backdrop === 'acrylic'); } });
  const sayTheme = () => tellWindow('theme:' + (root.dataset.theme || (dark.matches ? 'dark' : 'light')));
  dark.addEventListener('change', sayTheme);
  new MutationObserver(sayTheme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  sayTheme();
}
// 2.111: the same line in Oakbloom's GNOME window (linux/window.js), as events that a script world of the window's own passes on.
const GNOMEWIN = LINUX && document.documentElement.classList.contains('in-gnome-window');
const OWNWIN = OAKWIN || GNOMEWIN;
const sayToWindow = m => { if (GNOMEWIN) window.dispatchEvent(new CustomEvent('oak-to-window', { detail: m })); else tellWindow(m); };
const fromWindow = f => { if (OAKWIN) window.chrome.webview.addEventListener('message', e => f(e.data || {})); else if (GNOMEWIN) window.addEventListener('oak-from-window', e => f(JSON.parse(e.detail))); };
if (GNOMEWIN) {   // the header bar follows Oakbloom's own light or dark choice, not only the desktop's
  const root = document.documentElement, say = () => sayToWindow('theme:' + (root.dataset.theme || 'system'));
  new MutationObserver(say).observe(root, { attributes: true, attributeFilter: ['data-theme'] }); say();
  fromWindow(d => { if (d.top) root.style.setProperty('--top', `${d.top}px`); if (d.menuButton) document.getElementById(document.body.classList.contains('in-setup') ? 'setup-menu' : 'menu').click(); });
  const side = () => { const r = document.getElementById('side').getBoundingClientRect(); sayToWindow(`side:${window.innerWidth > 760 ? Math.round(r.width) : 0}`); };
  window.addEventListener('resize', side); side();
}
const $ = id => document.getElementById(id);
const HINT = $('hint').innerHTML;   // the fixed line from index.html
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const state = { chats: [], current: null, settings: {}, models: [], busy: false, poll: null, stream: null };
const queued = new Map();   // chat id -> { text, items }: a message waiting for the answer being written

// ---------- formatting helpers ----------
function speedLine(s) {
  if (!s) return '';
  const parts = [];
  if (s.tokensPerSecond) parts.push(`${s.tokensPerSecond} tok/s`);
  if (s.wrote) parts.push(`wrote ${s.wrote}`);
  if (s.read) parts.push(`read ${s.read}${s.readSeconds ? ` in ${s.readSeconds} s` : ''}`);
  if (s.totalSeconds) parts.push(`${s.totalSeconds} s total`);
  if (s.rounds > 1) parts.push(`${s.rounds} rounds`);
  return parts.join(' · ');
}
// 2.203: with little room (the 3D view open beside the chat) only the speed and the total show; the rest shows when you point at it.
function showSpeed(node, line) {
  node.title = line;
  node.replaceChildren(...line.split(' · ').filter(Boolean).map((t, i) => el('span', /^(wrote|read) |rounds$/.test(t) ? 'more' : null, (i ? ' · ' : '') + t)));
}
// 2.37: 3D and CAD files a message can carry (saved in the Parts folder; the model gets their path).
const CAD_EXT = /\.(stl|step|stp|3mf|obj|iges|igs|ply|glb|gltf|dxf)$/i;
// 2.201: line icons in the text colour, for the steps, files, folders and cards (emoji had each system's own colours and sizes).
const LINE = {
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>', page: '<path d="M7 3.5h7l4.5 4.5v12.5H7zM14 3.5V8h4.5M10 12.5h5.5M10 16h5.5"/>',
  run: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4"/>', pen: '<path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', eye: '<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  keep: '<path d="M6.5 4h11v16L12 15.8 6.5 20z"/>', book: '<path d="M12 6.5C10 5 7 4.6 3.5 5v13.5c3.5-.4 6.5 0 8.5 1.5 2-1.5 5-1.9 8.5-1.5V5C17 4.6 14 5 12 6.5zM12 6.5V20"/>',
  sound: '<path d="M4 10v4h4l5 4V6L8 10zM16.5 8.5a5 5 0 0 1 0 7"/>', picture: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M4 17l5-4 3.5 2.5 3.5-3.5 4.5 4"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M10 9.2v5.6l4.8-2.8z"/>', chat: '<path d="M4 5.5h16v11h-9L7 20v-3.5H4z"/>', ruler: '<path d="M3.5 15.5l12-12 5 5-12 12zM7 12l2 2M10 9l2 2M13 6l2 2"/>',
  puzzle: '<path d="M4 8.5h4.2a2.3 2.3 0 1 1 4.4 0H17v4.2a2.3 2.3 0 1 1 0 4.4V20H4z"/>', box: '<path d="M12 3.2l7.8 4.4v8.8L12 20.8l-7.8-4.4V7.6zM4.2 7.6L12 12l7.8-4.4M12 12v8.8"/>', globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c4.8 5.2 4.8 11.8 0 17M12 3.5c-4.8 5.2-4.8 11.8 0 17"/>',
  tool: '<rect x="3.5" y="8" width="17" height="11.5" rx="2"/><path d="M9 8V5.5h6V8M3.5 13h17M12 11.5v3"/>', step: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/>',
};
const lineIcon = (name, cls = 'ico', size = 16) => { const e = el('span', cls); e.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${LINE[name] || LINE.step}</g></svg>`; return e; };   // fixed icons, no user content
const ICON = { web_search: 'search', read_web_page: 'globe', run_command: 'run', write_file: 'pen', read_file: 'page', run_python: 'run', run_javascript: 'run', list_files: 'folder', look_at_page: 'eye', edit_file: 'pen', remember: 'keep', forget: 'keep', search_document: 'search', read_document: 'book', create_document: 'page', make_speech: 'sound', make_music: 'sound', make_picture: 'picture', edit_picture: 'picture', make_video: 'film', search_chats: 'chat', read_chat: 'chat', list_folder: 'folder', search_folders: 'search', read_local_file: 'page', suggest_tool: 'tool', find_tool: 'search', view_part: 'eye', find_features: 'ruler', part_sketches: 'pen', compare_to_scan: 'ruler', read_result: 'page', tool_help: 'book' };

const PART_STEPS = /^(view_part|compare_to_scan|find_features|part_sketches)$/;

// ---------- an assistant turn in the log ----------
// One user message is answered by a "turn": thinking, tool steps, text, more steps, more text, then a speed line.
// Where a Continue picks up: after a line that holds only a list marker ("-", "*", "1.") the next words need a space.
function joinContinued(before, after) {
  return /(^|\n)[ \t]*([-*+]|\d+[.)])$/.test(before) && /^\S/.test(after) ? ' ' + after : after;
}
function makeTurn() {
  const root = el('div', 'msg ai');
  const status = el('div', 'status');
  const speed = el('div', 'speed');
  const actions = el('div', 'actions');
  const foot = el('div', 'msg-foot'); foot.append(actions, speed);   // 2.201: one row: the buttons, and how fast it went
  root.append(status, foot);
  const turn = { root, status, speed, steps: new Map(), text: null, textSrc: '', think: null, drawing: 0, thinkNew: '', thinkTimer: 0 };

  turn.setStatus = t => { status.textContent = t || ''; status.hidden = !t; };
  root._turn = turn;
  // 2.26 Continue: the continuation is written on into the stopped answer's last paragraph, not as a new answer.
  turn.resume = () => { root.querySelectorAll(':scope > .error').forEach(e => e.remove()); speed.textContent = ''; turn.keepText = !!turn.text; turn.joining = !!turn.text; turn.base = turn.text ? turn.textSrc : ''; };
  turn.newRound = () => { if (turn.keepText) { turn.keepText = false; return; } if (turn.drawing) turn.flush(); putThinking(); turn.base = ''; turn.text = null; turn.textSrc = ''; turn.think = null; };
  turn.addThinking = t => {
    if (!turn.think) {
      const d = el('details', 'think'); d.open = !!state.settings.showThinking;
      const body = el('div', 'think-body'); body.append(document.createTextNode(''));
      d.append(el('summary', null, 'Thinking…'), body);
      root.insertBefore(d, status); turn.think = d; turn.thinkNew = '';
    }
    turn.thinkNew += t;
    if (!turn.thinkTimer) turn.thinkTimer = setTimeout(putThinking, 50);
  };
  // 2.180.1: new words are drawn 20 times a second at most, not once for each (every time the whole window is drawn again).
  const putThinking = () => {
    clearTimeout(turn.thinkTimer); turn.thinkTimer = 0;
    if (turn.think && turn.thinkNew) turn.think.lastChild.firstChild.appendData(turn.thinkNew);   // added to, not written again: thinking can be very long
    turn.thinkNew = '';
  };
  turn.endThinking = () => { putThinking(); if (turn.think) turn.think.firstChild.textContent = 'Thought process'; };
  turn.addText = t => {
    // 2.31.1: a stopped answer that ended on a bare list marker ("-") goes on with a space, so the item is a list item.
    if (turn.joining && t) { turn.joining = false; t = joinContinued(turn.textSrc, t); }
    if (!turn.text) { turn.endThinking(); turn.text = el('div', 'body md'); root.insertBefore(turn.text, status); }
    turn.textSrc += t;
    if (!turn.drawing) turn.drawing = setTimeout(() => { turn.drawing = 0; renderMd(turn.text, turn.textSrc); keepScrolled(); }, 50);
  };
  // 2.59.2: the part files Oakbloom itself made at the end of the answer (best copy, pieces, the .sc design).
  turn.partFiles = files => {
    if (!files || !files.length || turn.partRow) return;
    turn.flush();
    const row = el('div', 'actions-row part-files');
    const b = el('button', 'btn-quiet', 'Show in Parts folder'); b.type = 'button'; b.title = `Show ${files[0]} in the Parts folder`;
    b.addEventListener('click', () => openPartFile(files[0], b));
    const part = files.find(f => /\.(step|stp)$/i.test(f)) || files.find(f => Part3D.VIEW.test(f));
    if (part) row.append(Part3D.button(part, { cls: 'btn-quiet', isBuilt: true }));   // 2.143: over the scan it was built from
    row.append(b); turn.partRow = row; root.insertBefore(row, status);
  };
  // 2.97: a small picture for each step of Oakbloom's own build of a part from a scan (for the user only).
  turn.buildShot = ev => {
    if (!ev || !ev.image) return;
    if (!turn.shotRow) { turn.flush(); turn.shotRow = el('div', 'build-shots'); root.insertBefore(turn.shotRow, status); }
    if ([...turn.shotRow.children].some(f => f._id === ev.image)) return;
    const fig = el('figure'); fig._id = ev.image;
    const b = el('button', 'build-shot'); b.type = 'button'; b.title = (ev.text || 'Build step') + ' (click to enlarge)';
    const img = el('img'); img.alt = ev.text || 'Build step';
    loadImage(ev.image).then(u => { if (u) { img.src = u; keepScrolled(); } else fig.remove(); });
    b.addEventListener('click', () => { if (img.src) openViewer(img.src); });
    b.append(img); fig.append(b, el('figcaption', 'quiet small', ev.text || ''));
    turn.shotRow.append(fig); keepScrolled();
  };
  // 2.68: the program works in the user's own open window (SolidCraft), said once per answer.
  turn.windowNote = ev => {
    if (turn.root.querySelector('.window-note')) return;
    const n = el('div', 'window-note');
    n.append(el('span', 'dot'), el('span', null, `Working in your ${ev.name} window${ev.version ? ` (${ev.name} ${ev.version})` : ''}, in a tab of its own. You can watch and take over there.`));
    turn.root.insertBefore(n, status);
  };
  turn.flush = () => { clearTimeout(turn.drawing); turn.drawing = 0; if (turn.text) renderMd(turn.text, turn.textSrc, true); };
  turn.step = ev => {
    if (ev.status === 'done' && /__/.test(ev.name || '')) setTimeout(refreshLive, 300);   // 2.68: a program's pictures show up at once
    if (ev.status === 'done') {   // 2.26: every file made in this chat is listed under Files (top right)
      if (ev.file && /^(write_file|edit_file|create_document)$/.test(ev.name)) noteFile(ev.file);
      for (const f of ev.files || []) noteFile(f);
    }
    turn.endThinking();
    let s = turn.steps.get(ev.id);
    if (!s) {
      s = el('details', 'step running');
      const sum = el('summary');
      sum.append(lineIcon(ICON[ev.name] || (/__/.test(ev.name) ? 'puzzle' : 'step')), el('span', 'lbl', ev.label || ev.name), el('span', 'res'));
      s.append(sum, el('div', 'sources'));
      // Steps with nothing inside (such as a written file) do not unfold.
      sum.addEventListener('click', e => { if (!s.querySelector('.sources').childElementCount) e.preventDefault(); });
      root.insertBefore(s, status);
      turn.steps.set(ev.id, s);
      turn.text = null; turn.textSrc = '';        // text after a tool step starts a new block
    }
    const buttons = () => { let g = s.querySelector('.step-acts'); if (!g) { g = el('span', 'step-acts'); s.querySelector('summary').append(g); } return g; };   // they stay together on a line
    if (ev.label) s.querySelector('.lbl').textContent = ev.label;
    s.querySelector('.lbl').classList.toggle('cut', /(…|\.\.\.)$/.test(s.querySelector('.lbl').textContent));   // 2.208: no second set of dots
    if (ev.status) s.className = 'step ' + ev.status;
    if (ev.progress && ev.progress.line) s.querySelector('.res').textContent = ev.progress.line;   // 2.174: a long command's newest line
    if (ev.suggest && ev.status === 'done' && !s._sugg) { s._sugg = suggestCard(ev.suggest); root.insertBefore(s._sugg, s.nextSibling); }
    if (ev.install && ev.status && ev.status !== 'running' && !s._inst) { s._inst = installCard(ev.install); root.insertBefore(s._inst, s.nextSibling); }
    if (ev.needsFull && ev.status && ev.status !== 'running' && !s._full) { s._full = fullCard(); root.insertBefore(s._full, s.nextSibling); }
    if (ev.summary) s.querySelector('.res').textContent = ev.status === 'failed' && ev.summary !== 'stopped' ? `failed: ${ev.summary}` : ev.summary;
    if (ev.output != null && ev.output !== '') {
      const box = s.querySelector('.sources'); box.textContent = '';
      const pre = el('pre', 'out', ev.output); box.append(pre);
      if (ev.status === 'failed') s.open = true;
    }
    // 2.162: also for what a program made that has no card of its own (a PDF, a table, sound, an archive…).
    const isDoc = ev.name === 'create_document' && !/\.(html?|svg|css|js|mjs|py|txt|md|json|csv)$/i.test(ev.file || '');   // 2.209: a drawing asked for that way is a drawing, not a Word card
    const made = ev.file || (ev.status === 'done' && (ev.files || []).find(f => !/\.(html?|svg|png|jpe?g|gif|webp)$/i.test(f)));
    if (made && !s.querySelector('.open-ws') && !isDoc) {   // documents get their own card
      // Right on the step line, so it is visible without unfolding the step.
      const b = el('button', 'open-ws', 'Show in folder'); b.type = 'button'; b.title = `Show ${nameOf(made)} in ${whereOf(made)}`;
      b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); b.blur(); openWorkspace(b, null, made); });
      if (made !== ev.file) s.querySelector('.res').textContent += ` · ${made.split('/').pop()}`;   // which file the buttons are for
      buttons().append(b);
      // A PDF can be opened directly (pages and pictures have their own card below).
      if (onPc(made) ? OPENABLE.test(made) : !VIEW_HERE.test(made) && OPENABLE.test(made) && (made !== ev.file || /\.pdf$/i.test(made))) {
        const o = el('button', 'open-ws', 'Open'); o.type = 'button'; o.title = `Open ${nameOf(made)}`;
        o.addEventListener('click', async e => {
          e.preventDefault(); e.stopPropagation(); o.blur();
          const r = await getJson(`/api/workspace/open?file=${encodeURIComponent(made)}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
          flashButton(o, r.opened ? 'Opened' : 'Could not open');
          if (!r.opened && r.error) flashHint(r.error);
        });
        b.before(o);
      }
    }
    // (2.215: not on a step the user said no to: nothing was made)
    // 2.59.2: a CAD program's export into the Parts folder (STEP, STL, .sc): Show in folder on the step line.
    if (ev.args && !s._partFile) s._partFile = partFileIn(ev.args);
    if (s._partFile && ev.status === 'done' && ev.summary !== 'not allowed by you' && !s.querySelector('.open-parts')) {
      const b = el('button', 'open-ws open-parts', 'Show in folder'); b.type = 'button'; b.title = `Show ${s._partFile} in the Parts folder`;
      b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); b.blur(); openPartFile(s._partFile, b); });
      if (Part3D.VIEW.test(s._partFile)) buttons().append(Part3D.button(s._partFile, { isBuilt: true }));
      buttons().append(b);
    }
    // 2.143: a part or scan that was looked at, measured or compared can be turned by hand too.
    if (ev.args && PART_STEPS.test(ev.name)) s._look = ev.args;
    if (s._look && ev.status === 'done' && !s.querySelector('.open-part')) {
      const { path: file, model, scan } = s._look, f = String(model || file || '');
      if (Part3D.VIEW.test(f)) buttons().append(Part3D.button(f, { scan: model ? String(scan || '') : '', cls: 'open-ws open-part', isBuilt: !!model }));
    }
    // 2.22: Word and Excel files the model made: a card with Open (in Word/Excel) and Show in folder.
    if (ev.file && ev.status === 'done' && isDoc) {
      turn.docs = turn.docs || new Map();
      const old = turn.docs.get(ev.file);
      const card = docCard(ev.file, ev.summary);
      if (old) old.remove();
      turn.docs.set(ev.file, card);
      root.insertBefore(card, status);
      turn.text = null; turn.textSrc = '';
    }
    // Pages and pictures the model wrote or made: shown in the chat, one card per file (a later change
    // reloads that card and moves it down, so the newest version is where you are reading).
    const shown = [];
    if (ev.file && ev.status === 'done' && /^(write_file|edit_file|create_document)$/.test(ev.name)) shown.push(ev.file);
    for (const f of ev.files || []) shown.push(f);
    for (const f of shown) {
      if (onPc(f) || !/\.(html?|svg|png|jpe?g|gif|webp)$/i.test(f)) continue;
      turn.previews = turn.previews || new Map();
      let card = turn.previews.get(f);
      pageChanged(f);
      if (card) card.reload(); else { card = previewCard({ file: f }, nameOf(f)); turn.previews.set(f, card); }
      root.insertBefore(card, status);
      turn.text = null; turn.textSrc = '';
    }
    // 2.34: a picture the model made: its own card, from the first moment (with how far it is) to the finished picture.
    if (isPicture(ev.name)) {
      let card = s._pic;
      if (!card && (ev.status === 'running' || ev.image)) { card = s._pic = pictureCard(ev.name === 'make_video' ? 'video' : ev.name === 'make_speech' ? 'sound' : ev.name === 'make_music' ? 'sound music' : 'picture'); root.insertBefore(card, status); turn.text = null; turn.textSrc = ''; }
      if (card && ev.label) card._title = ev.label.replace(/^[^:]*:\s*/, '');
      if (card && ev.progress) card.progress(ev.progress);
      if (card && ev.image) card.show(ev.image);
      else if (card && ev.status !== 'running') { card.remove(); s._pic = null; }
    }
    else if (ev.image && !s.querySelector('.shot')) {
      // What the model saw when it looked at its page: a small picture that opens full size.
      const box = s.querySelector('.sources');
      // Loaded with the key (as a blob: URL); a click opens it in the image viewer.
      const link = el('button', 'shot'); link.type = 'button'; link.title = 'What the model saw (click to enlarge)';
      const img = el('img'); img.alt = 'Screenshot of the page';
      loadImage(ev.image).then(u => { if (u) { img.src = u; keepScrolled(); } else link.replaceWith(el('span', 'quiet small', 'The screenshot is no longer available.')); });
      link.addEventListener('click', e => { e.preventDefault(); if (img.src) openViewer(img.src); });
      link.append(img); box.prepend(link);
      s.open = true;
    }
    // 2.23: past chats the model found or read: links that open them here.
    if (ev.chats && ev.chats.length) {
      const box = s.querySelector('.sources'); box.textContent = '';
      for (const c of ev.chats) {
        const a = el('button', 'chat-link', c.title || 'Untitled chat'); a.type = 'button'; a.title = 'Open this chat';
        a.addEventListener('click', e => { e.preventDefault(); openChat(c.id).catch(() => flashHint('That chat no longer exists.')); });
        const row = el('div'); row.append(a); box.append(row);
      }
      if (ev.name === 'read_chat' && ev.status === 'done') { const l = s.querySelector('.lbl'); if (l) l.textContent = `Reading past chat: ${ev.chats[0].title}`; }
    }
    if (ev.sources && ev.sources.length) {
      const box = s.querySelector('.sources'); box.textContent = '';
      for (const src of ev.sources) {
        const a = el('a', null, src.title || src.url);
        a.href = src.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        const host = el('span', 'host'); try { host.textContent = new URL(src.url).hostname.replace(/^www\./, ''); } catch {}
        const row = el('div'); row.append(a, host); box.append(row);
      }
    }
    keepScrolled();
  };
  // 2.37: "Allow SolidCraft to …?" before a connector's action. The clicked button turns into what happens;
  // the card goes when the Core has the answer (also when another window answered, or on replay).
  turn.approvals = new Map();
  turn.approve = (ev, chatId) => {
    if (turn.approvals.has(ev.id)) return;
    const card = el('div', 'approve-card'); card.setAttribute('role', 'group');
    const q = el('div', 'approve-q');
    if (ev.computer) { const ic = el('span', 'chip-ico'); ic.innerHTML = TOOL_ICONS.pc; q.append(ic, el('span', null, ev.title)); }
    else q.append(lineIcon(ev.web ? 'globe' : 'puzzle'), el('span', null, ev.web ? (ev.once ? 'Allow this click? It may pay, order, sign in or delete.' : `Let the model click and write on ${ev.connector}?`) : `Allow ${ev.connector} to do this?`));
    const plain = ev.plain || [], what = plain.length > 1 ? el('ul', 'approve-what approve-list') : el('div', 'approve-what', plain[0] || ev.label || ev.tool);   // 2.202: what it does, in plain words
    if (plain.length > 1) what.append(...plain.map(t => el('li', null, t)));
    const args = ev.details || (Object.keys(ev.args || {}).length ? JSON.stringify(ev.args, null, 1) : '');
    if (ev.computer) {   // 2.174: the whole command, or the lines that change, and what it can break
      card.classList.add('pc-ask'); card.append(q);
      if (ev.why) card.append(el('div', 'approve-what pc-why', `Why: ${ev.why}`));
      if (ev.file) card.append(el('div', 'approve-what pc-file', ev.file));
      const pre = el('pre', 'out pc-what');
      if (ev.diff) for (const l of String(ev.detail).split('\n')) pre.append(el('span', l[0] === '-' ? 'gone-line' : l[0] === '+' ? 'new-line' : null, l + '\n')); else pre.textContent = ev.detail;
      card.append(pre);
      if (ev.note) card.append(el('div', 'approve-what pc-note', ev.note));
      for (const w of ev.warn || []) card.append(el('div', 'pc-warn', w));
    } else card.append(q, what);
    if (args) { const d = el('details', 'approve-args'); d.append(el('summary', null, 'Details'), el('pre', 'out', args)); card.append(d); }
    const row = el('div', 'actions-row approve-actions');
    const pick = (choice, b, busy) => async () => {
      for (const x of row.querySelectorAll('button')) x.disabled = true;
      b.textContent = busy;
      try { await getJson(`/api/chats/${chatId}/approve`, { method: 'POST', body: JSON.stringify({ call: ev.id, choice }) }); }
      catch (e) { b.textContent = 'Could not send'; for (const x of row.querySelectorAll('button')) x.disabled = false; flashHint(e.message); }
    };
    const yes = el('button', 'btn-main', 'Allow'); yes.type = 'button';
    const all = el('button', 'btn-quiet', `Allow ${ev.connector} for this chat`); all.type = 'button'; all.title = `Don't ask again in this chat for ${ev.connector}`;
    const no = el('button', 'btn-quiet', "Don't allow"); no.type = 'button';
    yes.addEventListener('click', pick('once', yes, 'Allowing…'));
    all.addEventListener('click', pick('chat', all, 'Allowing…'));
    no.addEventListener('click', pick('deny', no, 'Not allowed'));
    if (ev.web) { all.textContent = `Allow on ${ev.connector} for this chat`; all.title = 'Clicks that may pay, order, sign in or delete are still asked about'; }
    if (ev.all) { all.textContent = 'Allow all file changes in this folder'; all.title = `In this chat, files in ${ev.all} are made and changed without asking. Commands are still asked about, except copying a picture to a new name there.`; }
    if (ev.each) { all.textContent = 'Allow this command every time in this chat'; all.title = 'Also when the scripts it runs change'; }
    row.append(yes, ...(ev.once && !ev.all && !ev.each ? [] : [all]), no); card.append(row);
    const s = turn.steps.get(ev.id);
    root.insertBefore(card, s ? s.nextSibling : status);
    turn.approvals.set(ev.id, card); root.classList.add('asking');
    turn.setStatus('');
    keepScrolled();
  };
  turn.approved = ev => { const c = turn.approvals.get(ev.id); if (c) c.remove(); turn.approvals.delete(ev.id); root.classList.toggle('asking', turn.approvals.size > 0); };
  // Stopped while a picture was being made: its empty frame goes.
  turn.dropPictures = () => { for (const s of turn.steps.values()) if (s._pic && !s._pic._done) { s._pic.remove(); s._pic = null; if (s.classList.contains('running')) s.className = 'step failed'; } };
  turn.error = (msg, byUser) => {
    const e = el('div', 'error' + (byUser ? ' by-user' : ''), msg);
    // 2.30.1: a model whose files are gone: one click to where it can be downloaded again.
    if (/not on this computer any more/.test(msg)) {
      const b = el('button', 'btn-quiet small err-act', 'Open Setup'); b.type = 'button';
      b.addEventListener('click', () => openSetup('models'));
      e.append(el('div', null, '')); e.lastChild.append(b);
    }
    root.insertBefore(e, status);
  };
  turn.lastLive = null;
  turn.stopLive = () => {
    if (!speed.classList.contains('live')) return;
    const l = turn.lastLive;
    showSpeed(speed, l ? `${l.tokensPerSecond} tok/s · wrote ${l.tokens}` : '');
    speed.classList.remove('live');
  };
  turn.setSpeed = (s, live) => { if (live) turn.lastLive = s; if (live) { speed.removeAttribute('title'); speed.textContent = `Writing… ${s.tokensPerSecond} tok/s · ${s.tokens} so far`; } else showSpeed(speed, speedLine(s)); speed.classList.toggle('live', !!live); };
  turn.setStatus('');
  return turn;
}

function renderMd(node, src, final) {
  if (node._final && node._src === src) return;     // already shown in full: do not reload its previews
  node._src = src; node._final = !!final;
  node.innerHTML = Markdown.render(src);   // the renderer escapes everything; see markdown.js
  if (final) showBlockPreviews(node);
}

// ---------- previews: pages and pictures inside the chat ----------
// A finished ```svg or ```html block in an answer is shown as a picture or a live page above its code
// (the code folds away). Pages run in a sandboxed frame served by the Core (see /preview in core.js).
async function previewId(spec) {
  const r = await getJson('/api/preview', { method: 'POST', body: JSON.stringify(spec) });
  return { ...r, src: `/preview/${r.id}/${encodeURIComponent(r.name)}` };
}
const isPage = name => /\.html?$/i.test(name);
const officeKind = f => /\.docx$/i.test(f) ? ['word', 'W', 'Word', 'Word document'] : /\.xlsx$/i.test(f) ? ['excel', 'X', 'Excel', 'Excel workbook'] : /\.pptx$/i.test(f) ? ['powerpoint', 'P', 'PowerPoint', 'PowerPoint presentation'] : /\.pdf$/i.test(f) ? ['pdf', 'PDF', 'the PDF reader', 'PDF document'] : /\.ics$/i.test(f) ? ['calendar', String(new Date().getDate()), 'your calendar', 'Calendar file'] : null;
// A Word, Excel, PowerPoint or PDF file the model made (2.22): name, what is in it, and buttons to open it.
function docCard(file, summary) {
  const [cls, letter, program, what] = officeKind(file) || ['word', 'W', 'Word', 'Document'];
  const card = el('div', 'doc-card');
  const icon = el('div', 'doc-icon ' + cls, letter);
  icon.setAttribute('aria-hidden', 'true');
  const info = el('div', 'doc-info');
  info.append(el('div', 'doc-name', file.split('/').pop()), el('div', 'doc-sub', summary || what));
  const open = el('button', 'doc-open', 'Open'); open.type = 'button'; open.title = `Open ${nameOf(file)} in ${program}`;
  open.addEventListener('click', async () => {
    open.disabled = true; open.textContent = 'Opening…';
    const r = await getJson(`/api/workspace/open?file=${encodeURIComponent(file)}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
    open.disabled = false; open.textContent = r.opened ? 'Opened' : 'Open';
    if (r.opened) setTimeout(() => { open.textContent = 'Open'; }, 1500);
    else flashHint(r.error || `Could not open ${nameOf(file)}.`);
  });
  const folder = el('button', 'doc-folder', 'Show in folder'); folder.type = 'button'; folder.title = `Show ${nameOf(file)} in ${whereOf(file)}`;
  folder.addEventListener('click', () => openWorkspace(folder, null, file));
  card.append(icon, info, el('div', 'doc-actions'));
  card.querySelector('.doc-actions').append(open, folder);
  return card;
}
const isPicture = name => name === 'make_picture' || name === 'edit_picture' || name === 'make_video' || name === 'make_speech' || name === 'make_music';
// A picture made by the picture model (2.34): an empty frame with progress while it is drawn, then the picture.
// A video (2.115) has the same card, with a player in it.
// 2.120: speech has it too: a low strip with a sound player, or the video that got a voice over it.
function pictureCard(kind = 'picture') {
  let what = { picture: 'Picture', video: 'Video', sound: 'Speech', 'sound music': 'Music' }[kind];
  const card = el('div', 'picture' + (kind === 'picture' ? '' : ' ' + kind));
  const wait = el('div', 'pic-wait');
  const text = el('div', 'pic-text', 'Starting…'), bar = el('div', 'pic-bar busy'), fill = el('div');
  text.setAttribute('role', 'status');
  bar.append(fill); wait.append(text, bar); card.append(wait);
  card.progress = p => {
    text.textContent = p.text + '…';
    bar.classList.toggle('busy', p.done == null || p.done >= p.total);
    if (p.done != null) fill.style.width = `${Math.max(3, Math.round(p.done / p.total * 100))}%`;
  };
  const say = (b, t) => { const old = b._old || (b._old = b.textContent); b.style.minWidth = `${b.offsetWidth}px`; b.textContent = t; clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = old; }, 1500); };
  // 2.162: the file is already in the user's Oakbloom folder. When it cannot be put there, the old way:
  // a copy in the Downloads folder.
  const download = (u, ext) => {
    const a = el('a'); a.href = u; a.download = `${safeFileName((card._title || what).split(/[,.;\n]/)[0]).replace(/^(.{1,60})\s.*$/, (all, cut) => (all.length > 60 ? cut : all)).slice(0, 60)}.${ext}`; document.body.append(a); a.click(); a.remove();
    return a.download;
  };
  const fileButtons = (id, u, ext) => [['Open', 'open', `Open the ${/^(Speech|Music)$/.test(what) ? 'sound file' : what.toLowerCase()} in its usual program`], ['Show in folder', 'show', `Show where the ${/^(Speech|Music)$/.test(what) ? 'sound file' : what.toLowerCase()} is saved`]].map(([label, how, tip]) => {
    const b = el('button', 'pic-btn', label); b.type = 'button'; b.title = tip;
    b.addEventListener('click', async () => {
      b.disabled = true;
      const r = await getJson(`/api/made/${id}/${how}?name=${encodeURIComponent(card._title || '')}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
      b.disabled = false;
      if (r.opened) { say(b, 'Opened'); if (how === 'show') flashHint(`Saved as ${r.path}`); return; }
      if (r.path) { say(b, 'Could not open'); flashHint(`The file is saved as ${r.path}`); return; }
      flashHint(`${r.error || 'The file could not be opened.'} Saved "${download(u, ext)}" to your Downloads folder instead.`);
    });
    return b;
  });
  const showClip = async id => {
    const clip = await loadClip(id, (done, total) => card.progress({ text: 'Getting the video ready to play', done, total }));
    const acts = el('div', 'pic-actions');
    if (!clip) { text.textContent = 'This video is no longer available.'; bar.hidden = true; wait.classList.add('gone'); return; }
    if (clip.failed) { text.textContent = 'This window could not put the speech over the video.'; bar.hidden = true; wait.classList.add('gone'); return; }
    acts.append(...fileButtons(id, clip.url, clip.type));
    if (clip.type !== 'mp4') { text.textContent = 'This window cannot play the video. Open it in a video program instead.'; bar.hidden = true; wait.classList.add('gone'); card.append(acts); return; }
    const v = el('video'); v.controls = true; v.playsInline = true; v.preload = 'auto'; v.setAttribute('aria-label', card._title || 'Video made by the model');
    v.addEventListener('loadedmetadata', () => { v.width = v.videoWidth; v.height = v.videoHeight; keepScrolled(); });
    v.src = clip.url;
    card.replaceChildren(v, acts); keepScrolled();
  };
  const showSound = id => loadImage(id).then(u => {
    if (!u) { text.textContent = 'This sound file is no longer available.'; bar.hidden = true; return; }
    const a = el('audio'); a.controls = true; a.preload = 'metadata'; a.setAttribute('aria-label', card._title || `${what} made by the model`); a.src = u;
    const acts = el('div', 'pic-actions'); acts.append(...fileButtons(id, u, id.split('.').pop()));
    card.replaceChildren(GNOMEWIN ? ownPlayer(a) : a, acts); keepScrolled();
  });
  card.show = id => {
    if (card._done) return; card._done = true;
    if (/\.(wav|mp3)$/.test(id)) { showSound(id); return; }
    if (/\.mp4$/.test(id)) { what = 'Video'; card.classList.replace('sound', 'video'); showClip(id); return; }
    loadImage(id).then(u => {
      if (!u) { text.textContent = 'This picture is no longer available.'; bar.hidden = true; wait.classList.add('gone'); return; }
      const open = el('button', 'pic-open'); open.type = 'button'; open.title = 'Click to enlarge';
      const img = el('img'); img.alt = card._title || 'Picture made by the model'; img.addEventListener('load', keepScrolled); img.src = u;
      open.append(img); open.addEventListener('click', () => openViewer(u));
      const copy = el('button', 'pic-btn', 'Copy'); copy.type = 'button'; copy.title = 'Copy the picture, to paste it somewhere else';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': api(`/api/images/${id}`).then(r => r.blob()) })]); say(copy, 'Copied'); } catch { say(copy, 'Could not copy'); }
      });
      const bar2 = el('div', 'pic-actions'); bar2.append(...fileButtons(id, u, 'png'), copy);
      card.replaceChildren(open, bar2); keepScrolled();
    });
  };
  return card;
}
// 2.209: WebKitGTK's own player keeps a loading ring and "--:--" for a sound that plays: in Oakbloom's window on Linux the
// buttons are ours. Play or pause, where it is, and the time; the sound element itself does the playing.
const playTime = s => { const t = Number.isFinite(s) ? Math.max(0, Math.floor(s + 0.05)) : 0; return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
function ownPlayer(a) {
  const box = el('div', 'player'), play = el('button', 'player-play'), at = el('input', 'player-at'), time = el('span', 'player-time'), path = d => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`;
  a.controls = false; play.type = 'button'; at.type = 'range'; at.min = 0; at.max = 1000; at.step = 1; at.value = 0; at.setAttribute('aria-label', 'Where in the sound');
  let held = false;
  const show = () => {
    const on = !a.paused && !a.ended, long = Number.isFinite(a.duration) ? a.duration : 0, now = held ? at.value / 1000 * long : a.currentTime;
    if (play.dataset.on !== String(on)) { play.dataset.on = on; play.innerHTML = path(on ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 5v14l11-7z'); play.title = on ? 'Pause' : 'Play'; play.setAttribute('aria-label', play.title); }
    at.disabled = !long; if (!held) at.value = long ? Math.round(now / long * 1000) : 0;
    at.style.setProperty('--done', `${at.value / 10}%`); time.textContent = `${playTime(now)} / ${long ? playTime(long) : '–:––'}`; at.setAttribute('aria-valuetext', time.textContent);
  };
  play.addEventListener('click', () => {
    if (!a.paused && !a.ended) { a.pause(); return; }
    for (const o of document.querySelectorAll('.player audio')) if (o !== a) o.pause();
    a.play().catch(() => flashHint('This sound could not be played here. Use Open to play it in another program.'));
  });
  at.addEventListener('input', () => { held = true; show(); });
  at.addEventListener('change', () => { if (Number.isFinite(a.duration)) a.currentTime = at.value / 1000 * a.duration; held = false; show(); });
  for (const e of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'pause', 'ended', 'seeked']) a.addEventListener(e, show);
  // The length of an MP3 is known a little later, and WebKitGTK does not always say so.
  let looks = 0; const ask = setInterval(() => { if (Number.isFinite(a.duration) || ++looks > 40) { clearInterval(ask); show(); } }, 250);
  show(); box.append(play, at, time, a); return box;
}
function previewCard(spec, title, opts = {}) {
  const card = el('div', 'preview'); card._file = spec.file; card._html = spec.html;
  const bar = el('div', 'pv-bar');
  const name = el('span', 'pv-name', title);
  const btns = el('span', 'pv-btns');
  bar.append(name, btns);
  const body = el('div', 'pv-body');
  card.append(bar, body);
  const page = spec.html != null || (spec.file && isPage(spec.file));
  let src = null;
  const btn = (text, tip, fn) => { const b = el('button', 'pv-btn', text); b.type = 'button'; b.title = tip; b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); b.blur(); fn(b); }); btns.append(b); return b; };
  let loads = 0;   // 2.180.1: a file changed twice in a row was shown twice in its card
  const load = async () => {
    const mine = ++loads; let failed = '';
    let got = null;
    try { await Pages.settled(); got = await previewId(spec); src = got.src; } catch (e) { failed = e.message; }
    if (mine !== loads) return;
    body.textContent = ''; if (vers) vers.hidden = !(got && got.versions > 1);
    if (failed) { body.append(el('div', 'pv-err', `Can't show it: ${failed}`)); return; }
    if (page) {
      const f = el('iframe');
      f.setAttribute('sandbox', 'allow-scripts allow-forms allow-pointer-lock');
      f.setAttribute('referrerpolicy', 'no-referrer');
      f.title = title; f.loading = 'lazy'; f.src = src;
      body.append(f); Pages.add(f, got, card);        // 2.210: what it saves is kept (library.js)
    } else {
      const img = el('img'); img.alt = title; img.src = src + `?t=${Date.now()}`;
      img.addEventListener('load', keepScrolled);
      img.addEventListener('click', () => openViewer(img.src));
      body.append(img);
    }
  };
  if (page) btn('Reload', 'Start the page again', () => load());
  const vers = spec.file && /\.(html?|svg)$/i.test(spec.file) ? btn('Versions', 'See its earlier versions, and go back to one', () => openPanel(spec, title)) : null; if (vers) vers.hidden = true;
  btn('Bigger', 'Show it in a panel next to the chat', () => openPanel(spec, title));
  if (spec.file) btn(page ? 'Open in browser' : 'Open', `Open ${nameOf(spec.file)}`, async b => {
    const r = await getJson(`/api/workspace/open?file=${encodeURIComponent(spec.file)}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
    flashButton(b, r.opened ? 'Opened' : 'Could not open');
    if (!r.opened && r.error) flashHint(r.error);
  });
  if (spec.file) btn('Show in folder', `Show ${nameOf(spec.file)} in ${whereOf(spec.file)}`, b => openWorkspace(b, null, spec.file)).classList.add('pv-more');
  // 2.203: a page or drawing that is only in the answer can be kept as a file too.
  if (!spec.file && opts.save) btn('Save', 'Save it as a file in your Downloads folder', b => {
    const text = spec.html || spec.svg, called = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(text);
    const a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type: page ? 'text/html' : 'image/svg+xml' }));
    a.download = `${safeFileName(called ? called[1] : title)}.${page ? 'html' : 'svg'}`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000); flashButton(b, 'Saved');
  });
  if (opts.extra) btns.append(opts.extra);
  card.reload = load;
  load();
  return card;
}
function showBlockPreviews(node) {
  for (const code of node.querySelectorAll('.code:not(.open)')) {
    const lang = (code.querySelector('.code-bar span') || {}).textContent || '';
    const text = code.querySelector('pre').textContent;
    const svg = /^svg$/i.test(lang) || (/^(xml|)$/i.test(lang) && /^\s*<svg[\s>]/i.test(text));
    const html = /^html?$/i.test(lang) && /<(html|body|canvas|script|div|svg|style)[\s>]/i.test(text) && text.length > 80;
    if (!svg && !html) continue;
    const fold = el('button', 'fold', 'Show code'); fold.type = 'button';
    fold.addEventListener('click', () => { const open = code.classList.toggle('unfolded'); fold.textContent = open ? 'Hide code' : 'Show code'; });
    code.classList.add('folded');
    code.querySelector('.code-bar').insertBefore(fold, code.querySelector('.code-bar .copy'));
    code.before(previewCard(svg ? { svg: text } : { html: text, chat: state.current ? state.current.id : undefined }, svg ? 'Drawing' : 'Page', { save: true }));
  }
}

// The side panel: a bigger view of a page or picture, next to the chat.
// 2.180.1: something else takes the panel's place: a live page there is no longer sent, and a 3D part lets go of the graphics card.
function leavePanel() { Part3D.closed(); if (liveAbort) { liveAbort.abort(); liveAbort = null; } }
function openPanel(spec, title, look = null) {
  leavePanel();
  const pane = $('panel');
  $('panel-title').textContent = title;
  const body = $('panel-body'); body.textContent = '';
  const card = previewCard(spec, title);
  card.classList.add('in-panel');
  card.querySelector('.pv-bar').remove();
  body.append(card);
  $('panel-reload').onclick = () => card.reload();
  $('panel-reload').hidden = false; $('panel-back').hidden = true; pane.dataset.mode = 'view'; pane.dataset.file = spec.file || '';
  if (spec.file && /\.(html?|svg)$/i.test(spec.file)) versionBar({ file: spec.file }, title, look);
  pane.hidden = false;
  document.body.classList.add('with-panel');
}
// 2.44: a tool's hidden page (ScanRuler) shown live in the side panel. The user can click, scroll and type in it.
let liveAbort = null, livePages = [];
async function refreshLive() {
  try { livePages = (await getJson('/api/live')).pages || []; } catch { livePages = []; }
  const b = $('live-btn'), p = livePages[0];
  b.hidden = !p;
  if (p) { b.querySelector('.live-name').textContent = p.name; b.dataset.id = p.id; }
  if (!p && $('panel').dataset.mode === 'live') closePanel();
}
setInterval(() => { if (!document.hidden) refreshLive(); }, 4000);
refreshLive();
async function showLive(id) {
  const page = livePages.find(x => x.id === id); if (!page) return;
  if (liveAbort) liveAbort.abort();
  const ctl = liveAbort = new AbortController();
  const pane = $('panel'); pane.dataset.mode = 'live'; pane.dataset.live = id;
  $('panel-title').textContent = `${page.name} (live)`;
  $('panel-reload').hidden = true; $('panel-back').hidden = true;
  const body = $('panel-body'); body.textContent = '';
  const box = el('div', 'live-box');
  const img = el('img', 'live-img'); img.alt = `${page.name}, live`; img.tabIndex = 0; img.draggable = false;
  const pic = page.kind === 'picture';   // 2.68: pictures of a program's design (SolidCraft), not a page to click in
  const wait = el('div', 'live-wait', pic ? `Waiting for a picture from ${page.name}…` : `Connecting to ${page.name}…`);
  box.append(wait, img);
  let when = null, shotAt = 0;
  if (pic) {
    $('panel-title').textContent = page.name;
    img.alt = `The design in ${page.name}`;
    const wrap = el('div', 'live-wrap'), foot = el('div', 'live-foot');
    when = el('span', 'live-when', 'A new picture comes after each change.');
    foot.append(when);
    for (const [v, t] of [['iso', 'Iso'], ['top', 'Top'], ['front', 'Front'], ['right', 'Right']]) {
      const b = el('button', null, t); b.type = 'button'; b.dataset.view = v; b.setAttribute('aria-pressed', v === 'iso' ? 'true' : 'false'); b.title = `Look from ${t.toLowerCase() === 'iso' ? 'an angle' : 'the ' + t.toLowerCase()}`;
      b.addEventListener('click', () => { foot.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); api(`/api/live/${id}/input`, { method: 'POST', body: JSON.stringify({ type: 'view', view: v }) }).catch(() => {}); });
      foot.append(b);
    }
    wrap.append(box, foot); body.append(wrap);
    const tick = setInterval(() => { if (liveAbort !== ctl) return clearInterval(tick); if (shotAt) when.textContent = `After the last change · ${ago(shotAt)}`; }, 5000);
  } else body.append(box);
  pane.hidden = false; document.body.classList.add('with-panel');
  let size = { w: 1300, h: 950 };
  const at = e => { const r = img.getBoundingClientRect(); return { x: (e.clientX - r.left) * size.w / r.width, y: (e.clientY - r.top) * size.h / r.height }; };
  const mods = e => ({ alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey });
  const send = ev => api(`/api/live/${id}/input`, { method: 'POST', body: JSON.stringify(ev) }).catch(() => {});
  let lastMove = 0;
  if (!pic) img.addEventListener('mousemove', e => { const now = Date.now(); if (now - lastMove < 40) return; lastMove = now; send({ type: 'move', ...at(e), buttons: e.buttons, ...mods(e) }); });
  if (!pic) img.addEventListener('mousedown', e => { e.preventDefault(); img.focus(); send({ type: 'down', ...at(e), button: e.button, clicks: e.detail || 1, ...mods(e) }); });
  if (!pic) img.addEventListener('mouseup', e => send({ type: 'up', ...at(e), button: e.button, clicks: e.detail || 1, ...mods(e) }));
  img.addEventListener('contextmenu', e => e.preventDefault());
  if (!pic) img.addEventListener('wheel', e => { e.preventDefault(); send({ type: 'wheel', ...at(e), dx: e.deltaX, dy: e.deltaY, ...mods(e) }); }, { passive: false });
  if (!pic) img.addEventListener('keydown', e => {
    if (e.key === 'Escape') return;   // Esc closes the panel
    e.preventDefault();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) send({ type: 'text', text: e.key });
    else send({ type: 'keydown', key: e.key, code: e.code, keyCode: e.keyCode, ...mods(e) });
  });
  if (!pic) img.addEventListener('keyup', e => { if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) send({ type: 'keyup', key: e.key, code: e.code, keyCode: e.keyCode, ...mods(e) }); });
  try {
    const r = await api(`/api/live/${id}/stream`, { signal: ctl.signal });
    if (!r.ok || !r.body) throw new Error('not open');
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = chunk.split('\n').find(l => l.startsWith('data: '));
        if (!line) continue;
        try { const f = JSON.parse(line.slice(6)); size = { w: f.w || size.w, h: f.h || size.h }; img.src = `data:${/^image\/(png|jpeg|webp)$/.test(f.mime || '') ? f.mime : 'image/jpeg'};base64,${f.data}`; wait.hidden = true; if (when) { shotAt = f.at || Date.now(); when.textContent = `After the last change · ${ago(shotAt)}`; } } catch {}
      }
    }
  } catch (e) { if (ctl.signal.aborted) return; }
  if (liveAbort === ctl) { wait.hidden = false; wait.textContent = `${page.name} is closed.`; }
}
function ago(t) { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; }
$('live-btn').addEventListener('click', () => {
  const id = $('live-btn').dataset.id;
  if (!$('panel').hidden && $('panel').dataset.mode === 'live') closePanel(); else showLive(id);
});

// 2.26: Files in this chat: a list in the side panel of every file the model made or changed here, newest
// first, with View (pages and pictures), Open and Show in folder.
const chatFiles = new Map();   // path → order
let fileSeq = 0;
function noteFile(f) {
  f = String(f || '').replace(/\\/g, '/'); if (!f) return;
  chatFiles.delete(f); chatFiles.set(f, ++fileSeq);
  syncFilesButton();
  if (!$('panel').hidden && $('panel').dataset.mode === 'files') showFiles();
}
function forgetFiles() { chatFiles.clear(); syncFilesButton(); if ($('panel').dataset.mode === 'files') closePanel(); }
function syncFilesButton() {
  const b = $('files-btn'); b.hidden = !chatFiles.size;
  b.querySelector('.n').textContent = chatFiles.size;
  b.title = chatFiles.size === 1 ? '1 file made in this chat' : `${chatFiles.size} files made in this chat`;
}
const OPENABLE = /\.(html?|svg|png|jpe?g|gif|webp|bmp|pdf|txt|md|csv|json|ics|docx|xlsx|pptx|mp3|wav|ogg|flac|m4a|mp4|webm|mkv|mov|avi)$/i;
// 2.178: a file made on the computer itself has its whole path; it opens in its own program, not in the chat.
const onPc = f => /^(\/|[A-Za-z]:\/)/.test(String(f || ''));
const inProject = f => /^\.\.\/Projects\//.test(String(f || ''));          // 2.195 (lib/projectdirs.js)
const nameOf = f => String(f || '').replace(/^\.\.\/Projects\/[^/]+\//, '');   // as the model calls it
const whereOf = f => (onPc(f) ? 'its folder' : inProject(f) ? "the project's folder" : 'the workspace folder');
const VIEW_HERE = /\.(html?|svg|png|jpe?g|gif|webp|bmp)$/i;
function fileIcon(f) {
  const ext = (f.match(/\.([a-z0-9]+)$/i) || ['', ''])[1].toLowerCase();
  const kind = officeKind(f) || ['other', ext.slice(0, 4).toUpperCase() || '?'];
  const i = el('div', 'doc-icon small ' + kind[0], kind[1]); i.setAttribute('aria-hidden', 'true');
  return i;
}
function showFiles() {
  leavePanel();
  const pane = $('panel'); pane.dataset.mode = 'files';
  $('panel-title').textContent = 'Files in this chat';
  $('panel-reload').hidden = true; $('panel-back').hidden = true;
  const body = $('panel-body'); body.textContent = '';
  const list = el('div', 'file-list');
  for (const f of [...chatFiles.keys()].reverse()) {
    const row = el('div', 'chat-file');
    const info = el('div', 'doc-info');
    const slash = f.lastIndexOf('/');
    info.append(el('div', 'doc-name', f.slice(slash + 1)), el('div', 'doc-sub', slash > 0 ? f.slice(0, slash).replace(/^\.\.\//, '') : 'Workspace'));
    info.title = f.replace(/^\.\.\//, '');
    const acts = el('div', 'doc-actions');
    if (VIEW_HERE.test(f) && !onPc(f)) {
      const v = el('button', 'doc-folder', 'View'); v.type = 'button'; v.title = `Show ${nameOf(f)} here`;
      v.addEventListener('click', () => { openPanel({ file: f }, f.split('/').pop()); $('panel-back').hidden = false; });
      acts.append(v);
    }
    if (OPENABLE.test(f)) {
      const o = el('button', 'doc-folder', 'Open'); o.type = 'button';
      o.title = `Open ${nameOf(f)}${officeKind(f) ? ` in ${officeKind(f)[2]}` : ''}`;
      o.addEventListener('click', async () => {
        o.disabled = true; o.textContent = 'Opening…';
        const r = await getJson(`/api/workspace/open?file=${encodeURIComponent(f)}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
        o.disabled = false; o.textContent = r.opened ? 'Opened' : 'Open';
        if (r.opened) setTimeout(() => { o.textContent = 'Open'; }, 1500); else flashHint(r.error || `Could not open ${nameOf(f)}.`);
      });
      acts.append(o);
    }
    const d = el('button', 'doc-folder', 'Show in folder'); d.type = 'button'; d.title = `Show ${nameOf(f)} in ${whereOf(f)}`;
    d.addEventListener('click', () => openWorkspace(d, null, f));
    acts.append(d);
    row.append(fileIcon(f), info, acts);
    list.append(row);
  }
  body.append(list);
  pane.hidden = false;
  document.body.classList.add('with-panel');
}
$('files-btn').addEventListener('click', () => { if (!$('panel').hidden && $('panel').dataset.mode === 'files') closePanel(); else showFiles(); });
$('panel-back').addEventListener('click', () => showFiles());
function closePanel() { leavePanel(); $('panel').hidden = true; delete $('panel').dataset.mode; $('panel-back').hidden = true; $('panel-body').textContent = ''; document.body.classList.remove('with-panel'); }
$('panel-close').addEventListener('click', closePanel);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('panel').hidden && $('panel').dataset.mode !== 'browser' && $('viewer').hidden && $('setup').hidden) closePanel(); });

// ---------- actions under messages ----------
const ICONS = {
  copy: '<svg viewBox="0 0 24 24" width="15" height="15"><rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  redo: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  branch: '<svg viewBox="0 0 24 24" width="15" height="15"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="5.5" r="2.2"/><circle cx="6" cy="18.5" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.7v8.6M18 10.2c0 3.8-12 2-12 6"/></g></svg>',
  back: '<svg viewBox="0 0 24 24" width="13" height="13"><path d="M14.5 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" width="13" height="13"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cont: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M5 12h11M12 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 6v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  speak: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M4 10v4h4l5 4V6L8 10H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
function actionButton(icon, title, onClick) {
  const b = el('button', 'act'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title);
  b.innerHTML = ICONS[icon];   // fixed icons, no user content
  b.addEventListener('click', () => onClick(b));
  return b;
}
function flashButton(b, title) { const old = b.title; b.classList.add('done'); b.title = title; setTimeout(() => { b.classList.remove('done'); b.title = old; }, 1500); }
const turnText = root => [...root.querySelectorAll('.md')].map(n => n._src || '').filter(Boolean).join('\n\n');

// 2.129: "‹ 1/2 ›" under a message that was edited or an answer that was written again: the earlier versions are kept.
function versionSwitch(v) {
  const box = el('span', 'ver'), step = (icon, title, id) => {
    const b = actionButton(icon, title, () => showVersion(id)); b.disabled = !id || state.busy || !!(state.current && state.current.running); return b;
  };
  box.append(step('back', 'Earlier version', v.prev), el('span', 'ver-n', `${v.n}/${v.of}`), step('fwd', 'Later version', v.next));
  return box;
}
const userBefore = root => { let n = root.previousElementSibling; while (n && !n.matches('.msg.user')) n = n.previousElementSibling; return n ? Number(n.dataset.id) || 0 : 0; };
async function showVersion(id) {
  if (state.busy || !state.current) return;
  const chat = state.current.id, top = log.scrollTop;
  try { await getJson(`/api/chats/${chat}/version`, { method: 'POST', body: JSON.stringify({ version: id }) }); } catch (e) { flashHint(e.message); return; }
  await openChat(chat); log.scrollTop = top;
}
async function loadVersions(chatId) {
  const c = await getJson(`/api/chats/${chatId}`).catch(() => null);
  if (c && state.current && state.current.id === chatId) { state.current.versions = c.versions; if (state.busy) userVersions(); else refreshActions(); }
}
// 2.207: "2/2" stands under an edited message from the start, not only when its answer is done: it looked as if the rest of the chat was lost.
function userVersions() {
  for (const u of log.querySelectorAll('.msg.user')) {
    const bar = u.querySelector('.actions'); if (!bar) continue;
    bar.querySelectorAll('.ver').forEach(n => n.remove());
    const v = ((state.current && state.current.versions) || []).find(x => x.on === 'user' && x.user === Number(u.dataset.id));
    if (v) bar.prepend(versionSwitch(v));
  }
}
// Go on from an answer in a new chat; this one stays as it is.
async function branchFrom(root) {
  const user = userBefore(root); if (!user || !state.current || state.busy) return;
  try {
    const c = await getJson(`/api/chats/${state.current.id}/branch`, { method: 'POST', body: JSON.stringify({ user }) });
    await openChat(c.id); flashHint('This is a new chat with everything up to that answer. The first one stays as it was.', 6000); input.focus();
  } catch (e) { flashHint(`Could not make the new chat: ${e.message}`); }
}

// Rebuilds the small buttons under every answer: Copy and Read aloud everywhere, Regenerate on the last one.
function refreshActions() {
  const turns = [...log.querySelectorAll('.msg.ai')], versions = (state.current && state.current.versions) || [];
  // 2.31.1: the last answer is the last one with something in it. An answer box that got nothing (no text, no
  // steps, no error) after it no longer takes Regenerate and Continue away from the answer above it.
  const hasContent = r => !!(turnText(r) || r.querySelector(':scope > .error, :scope > .step, :scope > details.think'));
  const lastIdx = turns.map(hasContent).lastIndexOf(true);
  turns.forEach((root, i) => { if (i > lastIdx && !state.busy) root.remove(); });
  turns.forEach((root, i) => {
    const bar = root.querySelector('.actions'); bar.textContent = '';
    // 2.127: an answer stopped while thinking or in a step has no text yet, but can still go on.
    if (!turnText(root) && !root.querySelector(':scope > .error')) return;
    if (turnText(root)) {
      bar.append(actionButton('copy', 'Copy answer', b => navigator.clipboard.writeText(turnText(root)).then(() => flashButton(b, 'Copied'))));
      bar.append(actionButton('speak', 'Read aloud', b => speak(turnText(root), b)));
      if (state.current && userBefore(root)) bar.append(actionButton('branch', 'Go on from here in a new chat', () => branchFrom(root)));
    }
    if (i === lastIdx && state.current) bar.append(actionButton('redo', 'Regenerate answer', () => regenerate()));
    // A stopped or failed last answer can go on where it ended.
    if (i === lastIdx && state.current && !state.busy && root.querySelector(':scope > .error')) {
      const b = actionButton('cont', 'Continue the answer from where it stopped', () => continueAnswer());
      b.classList.add('act-label'); b.append(el('span', null, 'Continue'));
      bar.prepend(b);
    }
    const v = versions.find(x => x.on === 'answer' && x.user === userBefore(root));
    if (v) bar.prepend(versionSwitch(v));
  });
  userVersions();
  for (const u of log.querySelectorAll('.msg.user')) {
    const bar = u.querySelector('.actions');
    if (!bar) continue;
    if (bar.querySelector('.act:not(.ver .act)')) continue;
    bar.append(actionButton('copy', 'Copy message', b => navigator.clipboard.writeText(u._text || '').then(() => flashButton(b, 'Copied'))));
    if (u.dataset.id) bar.append(actionButton('edit', 'Edit message', () => startEdit(u)));
  }
  keepScrolled();   // 2.204: the buttons under a stopped answer take a line of their own
}

// ---------- read aloud ----------
// With the natural voice installed (Setup → Voice), the answer is read by LFM3-Audio on this computer, a few
// sentences at a time: the next piece is made while the current one plays. Otherwise Windows' own voices.
let speaking = null;
const voiceState = { installed: false };
async function refreshVoiceState() { try { Object.assign(voiceState, await getJson('/api/voice')); } catch {} return voiceState; }
function plainText(md) {
  return md.replace(/```[\s\S]*?```/g, ' (code block) ').replace(/`([^`]*)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '').replace(/^\s*[-*+]\s+/gm, '').replace(/[*_~>|]/g, '').replace(/https?:\/\/\S+/g, 'a link')
    .replace(/\n{2,}/g, '. ').replace(/\s+/g, ' ').trim();
}
const looksSwedish = text => (text.match(/[åäöÅÄÖ]/g) || []).length > text.length / 200 || /\b(och|att|det|är|inte)\b/i.test(text.slice(0, 400));
function pickVoice(text) {
  const voices = speechSynthesis.getVoices();
  const want = looksSwedish(text) ? /^sv/i : /^en/i;
  return voices.find(v => want.test(v.lang) && /natural|online/i.test(v.name) === false && v.localService) ||
         voices.find(v => want.test(v.lang) && v.localService) || voices.find(v => want.test(v.lang)) || null;
}
function stopSpeaking() {
  const s = speaking; speaking = null;
  if (!s) return null;
  if (s.stop) s.stop(); else if (window.speechSynthesis) speechSynthesis.cancel();
  s.button.classList.remove('on', 'working'); s.button.title = 'Read aloud';
  return s.button;
}
async function speak(md, button, { talk = false, voice = '' } = {}) {
  if (stopSpeaking() === button) return;
  if (!voiceState.installed) await refreshVoiceState();   // the window may have asked before the engine was up
  // 2.120: a Chatterbox voice when the user chose that for reading aloud. Talk mode keeps the quick natural voice.
  const sp = voiceState.speech;
  if (!voice && !talk && sp && sp.aloud) voice = sp.use;
  if (voice || voiceState.installed) return speakNatural(md, button, voice);
  speakWindows(md, button);
}
function speakWindows(md, button) {
  if (!window.speechSynthesis) { flashHint('No voice is available. Download the natural voice in "Setup".'); return; }
  const u = new SpeechSynthesisUtterance(plainText(md));
  const v = pickVoice(u.text); if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = 1.05;
  const me = { button }; speaking = me;
  button.classList.add('on'); button.title = 'Stop reading';
  u.onend = u.onerror = () => { if (speaking === me) stopSpeaking(); };
  speechSynthesis.speak(u);
}
// How long to wait before playing: a voice that is made slower than it is spoken needs a head start, so that it does not stop
// between the pieces. made: [{ chars, seconds, took }] so far, left: characters still to make.
function readyToPlay(made, left) {
  if (!left) return true;
  const sum = k => made.reduce((n, m) => n + m[k], 0), chars = sum('chars');
  if (!chars) return false;
  const makeLeft = left * sum('took') / chars, playLeft = left * sum('seconds') / chars;
  // The last piece must be there before everything ahead of it has been played.
  return makeLeft * 1.1 <= sum('seconds') + playLeft - Math.min(playLeft, 240 * sum('seconds') / chars);
}
async function speakNatural(md, button, voice = '') {
  const text = speakableText(md);
  const pieces = voice ? speechPieces(text, 235, []) : speechPieces(text);   // each piece starts Chatterbox again (7 s): few, long ones
  if (!pieces.length) { flashHint('There is nothing to read aloud in this answer.'); return; }
  const lang = looksSwedish(text) ? 'sv' : 'en';
  const abort = new AbortController();
  let audio = null;
  if (voice) return speakSlow(pieces, lang, voice, button, abort);
  const me = { button, stop: () => { abort.abort(); if (audio) { audio.pause(); audio.src = ''; } } };
  speaking = me;
  button.classList.add('on', 'working'); button.title = 'Stop reading';
  const slow = setTimeout(() => { if (speaking === me && !audio) flashHint(voiceState.running ? 'Making the speech…' : 'Starting the natural voice (it takes a few seconds the first time)…'); }, 1500);
  const make = piece => api('/api/speak', { method: 'POST', body: JSON.stringify({ text: piece, lang }), signal: abort.signal })
    .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`); return URL.createObjectURL(await r.blob()); });
  try {
    let next = make(pieces[0]);
    for (let i = 0; i < pieces.length; i++) {
      const url = await next;
      if (speaking !== me) { URL.revokeObjectURL(url); return; }
      voiceState.running = true;
      if (i === 0) { clearTimeout(slow); button.classList.remove('working'); }
      next = i + 1 < pieces.length ? make(pieces[i + 1]) : null;      // made while this piece plays
      if (next) next.catch(() => {});
      audio = new Audio(url);
      await new Promise((resolve, reject) => { audio.onended = resolve; audio.onerror = () => reject(new Error('The speech could not be played.')); audio.play().catch(reject); });
      URL.revokeObjectURL(url);
      if (speaking !== me) return;
    }
  } catch (e) {
    if (speaking !== me || abort.signal.aborted) return;
    flashHint(`The natural voice failed (${e.message}). Using the ${LINUX ? 'system' : 'Windows'} voice instead.`);
    stopSpeaking(); speakWindows(md, button); return;
  } finally { clearTimeout(slow); }
  if (speaking === me) stopSpeaking();
}
// 2.120: with a Chatterbox voice. The pieces are made one after the other, and playing starts when it will not run dry.
// 2.210: reads an answer while it is written. source(): { md, done }; begun(): called when the first words are heard.
async function speakLive(source, button, asked, begun) {
  stopSpeaking();
  const abort = new AbortController(), heard = {};
  let audio = null, said = '', count = 0, pace = 0.06, over = false, failed = null, wake = () => {};
  const ready = [];                                                   // made and not said yet: { url, seconds }
  const me = { button, stop: () => { abort.abort(); wake(); if (audio) { audio.pause(); audio.src = ''; } if (heard.end) heard.end(); } };
  speaking = me; button.classList.add('on'); button.title = 'Stop reading';
  // 2.211: up to three pieces ahead, each no longer than there is time to make it in (nextAloud).
  const inHand = () => ready.reduce((n, r) => n + r.seconds, 0) + (audio ? Math.max(0, (audio.seconds || 0) - audio.currentTime) : 0);
  const make = async () => {
    while (speaking === me) {
      const s = source(), left = inHand(), n = ready.length < 3 ? nextAloud(s.md, s.done, said, count, left < 3, count ? left / pace : 0) : null;
      if (n) {
        said = n.said; count++;
        const lang = looksSwedish(said.length < 80 ? `${said} ${asked}` : said) ? 'sv' : 'en', t0 = performance.now();
        const r = await api('/api/speak', { method: 'POST', body: JSON.stringify({ text: n.piece, lang }), signal: abort.signal });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
        const blob = await r.blob(), rate = blob.size > 44 ? new DataView(await blob.slice(28, 32).arrayBuffer()).getUint32(0, true) : 0;   // a WAV's bytes a second
        pace = Math.max(0.005, (performance.now() - t0) / 1000 / n.piece.length);
        ready.push({ url: URL.createObjectURL(blob), seconds: rate ? blob.size / rate : 0 }); wake();
      } else if (s.done && ready.length < 3) return;
      else await new Promise(r => setTimeout(r, 100));
    }
  };
  try {
    make().catch(e => { failed = e; }).finally(() => { over = true; wake(); });
    for (;;) {
      while (speaking === me && !ready.length && !over) await new Promise(r => { wake = r; });
      if (speaking !== me) return;
      if (!ready.length) { if (failed) throw failed; break; }
      const { url, seconds } = ready.shift();
      voiceState.running = true;
      if (begun) { begun(); begun = null; }
      audio = new Audio(url); audio.seconds = seconds;
      await new Promise((resolve, reject) => { heard.end = audio.onended = resolve; audio.onerror = () => (speaking === me ? reject(new Error('The speech could not be played.')) : resolve()); audio.play().catch(e => (speaking === me ? reject(e) : resolve())); });
      audio = null; URL.revokeObjectURL(url);
      if (speaking !== me) return;
    }
  } catch (e) {
    if (speaking !== me || abort.signal.aborted) return;
    flashHint(`The natural voice failed (${e.message}). Using the ${LINUX ? 'system' : 'Windows'} voice instead.`);
    await waitFor(() => speaking !== me || source().done, 30 * 60 * 1000);
    if (speaking !== me) return;
    const left = speakableText(source().md); stopSpeaking(); if (begun) begun();
    speakWindows(left.startsWith(said) ? left.slice(said.length) || left : left, button); return;
  }
  finally { for (const r of ready) URL.revokeObjectURL(r.url); }
  if (speaking === me) stopSpeaking();
}
async function speakSlow(pieces, lang, voice, button, abort) {
  let audio = null, wake = () => {}, playing = false;
  const me = { button, stop: () => { abort.abort(); wake(); if (!playing) clearHint(); if (audio) { audio.pause(); audio.src = ''; } } };
  speaking = me; button.classList.add('on', 'working'); button.title = 'Stop reading';
  const ready = [], made = []; let failed = null;
  const all = pieces.reduce((n, p) => n + p.length, 0);
  const making = (async () => {
    for (const text of pieces) {
      const r = await api('/api/speak', { method: 'POST', body: JSON.stringify({ text, lang, with: voice }), signal: abort.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      const blob = await r.blob(), url = URL.createObjectURL(blob);
      made.push({ chars: text.length, seconds: blob.size / 48000, took: +r.headers.get('X-Speech-Took') || 1 });
      ready.push(url); wake();
      if (speaking === me && !playing && pieces.length > 1) flashHint(`Making the speech, ${made.length} of ${pieces.length} ready…`, 6e5);
    }
  })().catch(e => { failed = e; wake(); });
  if (speaking === me) flashHint(pieces.length > 1 ? `Making the speech, 0 of ${pieces.length} ready…` : 'Making the speech…', 6e5);
  try {
    for (let i = 0; i < pieces.length; i++) {
      while (speaking === me && !failed && !(i < ready.length && (playing || readyToPlay(made, all - made.reduce((n, m) => n + m.chars, 0))))) await new Promise(r => { wake = r; });
      if (speaking !== me) return;
      if (i >= ready.length) throw failed;
      if (!playing) { playing = true; button.classList.remove('working'); clearHint(); }
      audio = new Audio(ready[i]);
      await new Promise((resolve, reject) => { wake = () => { if (speaking !== me) resolve(); }; audio.onended = resolve; audio.onerror = () => reject(new Error('The speech could not be played.')); audio.play().catch(reject); });
      if (speaking !== me) return;
    }
  } catch (e) {
    if (speaking === me && !abort.signal.aborted) flashHint(`The speech could not be made: ${e.message}`);
  } finally {
    abort.abort(); making.finally(() => { for (const u of ready) URL.revokeObjectURL(u); });
    if (speaking === me) stopSpeaking();
  }
}
if (window.speechSynthesis) speechSynthesis.getVoices();

function userBubble(text, imgs, files, id) {
  const m = el('div', 'msg user');
  m._text = text || '';
  if (id) m.dataset.id = id;
  m._cad = (files || []).map(f => f.name).filter(n => CAD_EXT.test(n));   // 2.43: for the "new chat for this part" note
  if (files && files.length) {
    const row = el('div', 'files');
    files.forEach((f, n) => row.append(fileChip(f.name, f.chars || (f.text != null ? f.text.length : 0),   // chars: the full size of text kept on the side (2.24.1)
      CAD_EXT.test(f.name) ? '3D file' : null, () => (Part3D.VIEW.test(f.name) && state.current ? Part3D.show(f.name) : openFileText(m, f, n)))));
    for (const f of files) Part3D.note(f.name, '', false);
    m.append(row);
  }
  if (imgs && imgs.length) {
    const row = el('div', 'thumbs');
    for (const im of imgs) {
      const img = el('img'); img.alt = 'Attached image';
      if (im.url) img.src = im.url; else loadImage(im.id).then(u => { if (u) img.src = u; });
      img.addEventListener('click', () => { if (img.src) openViewer(img.src); });
      row.append(img);
    }
    m.append(row);
  }
  if (text) m.append(el('div', 'body', text));
  m.append(el('div', 'actions'));
  return m;
}
const PASTED = /^Pasted text( \d+)?\.txt$/;
function fileChip(name, chars, label, onOpen) {
  const c = el(onOpen ? 'button' : 'div', 'file' + (onOpen ? ' file-open' : ''));
  if (onOpen) { c.type = 'button'; c.title = `Show ${PASTED.test(name) ? 'the pasted text' : name}`; c.addEventListener('click', onOpen); }
  c.append(lineIcon('page', 'file-ico'), el('span', 'file-name', PASTED.test(name) ? name.replace(/\.txt$/, '') : name));
  if (label) c.append(el('span', 'file-size', label));
  else if (chars != null) c.append(el('span', 'file-size', chars >= 1000 ? `${Math.round(chars / 100) / 10}k chars` : `${chars} chars`));
  return c;
}
// Images need the key header, so they are fetched and shown as blob: URLs.
const imageCache = new Map();
function loadImage(id) {
  if (!imageCache.has(id)) {
    const got = api(`/api/images/${id}`).then(r => (r.ok ? r.blob() : null)).then(b => (b ? URL.createObjectURL(b) : null)).catch(() => null);
    imageCache.set(id, got); got.then(u => { if (u) got.url = u; else imageCache.delete(id); });   // one that failed is asked for again next time
  }
  return imageCache.get(id);
}
// 2.115: a video clip, { url, type: 'mp4' | 'avi' }, or null when it is gone. A new one comes as the engine wrote it (AVI);
// the window turns it into MP4 once and gives that back to be kept.
const clipCache = new Map();
function loadClip(id, onProgress) {
  if (!clipCache.has(id)) clipCache.set(id, (async () => {
    const r = await api(`/api/images/${id}`);
    if (!r.ok) return null;
    const got = await r.blob();
    if (got.type === 'video/mp4') return { url: URL.createObjectURL(got), type: 'mp4' };
    try {
      const mp4 = got.type === 'application/x-oakbloom-dub' ? await clipToMp4.dub(await got.arrayBuffer()) : await clipToMp4(await got.arrayBuffer(), onProgress);
      api(`/api/images/${id}`, { method: 'PUT', body: mp4 }).catch(() => {});       // not kept: made again next time
      return { url: URL.createObjectURL(mp4), type: 'mp4' };
    } catch (e) {
      console.warn('clip:', e);
      if (got.type === 'application/x-oakbloom-dub') return { failed: true };
      return { url: URL.createObjectURL(got), type: 'avi' };
    }
  })().catch(() => { clipCache.delete(id); return null; }));
  const got = clipCache.get(id); got.then(c => { if (c) got.url = c.url; });
  return got;
}
// Another chat is shown: what this one's pictures and videos took of the memory is given back (a video still being made
// ready stays). A moment later, so that a Save that was just pressed can finish.
function dropMedia() {
  for (const cache of [imageCache, clipCache]) for (const [id, got] of cache) if (got.url) { cache.delete(id); setTimeout(() => URL.revokeObjectURL(got.url), 20000); }
}
function openViewer(src) { $('viewer-img').src = src; $('viewer').hidden = false; }
$('viewer').addEventListener('click', () => { $('viewer').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('viewer').hidden = true; });

// ---------- log / scrolling ----------
const log = $('log');
// The log stays at its end until you scroll up. 2.203: only a move upwards lets go of the end: a picture that got its height
// just after the chat opened looked like a scroll away from it, and the chat stood above its end.
let stick = true, lastTop = 0;
// 2.204: the smallest move upwards lets go (a slow touchpad); coming down to near the end takes hold again.
log.addEventListener('scroll', () => {
  const top = log.scrollTop, left = log.scrollHeight - top - log.clientHeight;
  if (left < 2 || (top > lastTop && left < 80)) stick = true; else if (top < lastTop) stick = false;
  lastTop = top;
});
function keepScrolled() { if (stick) { log.scrollTop = log.scrollHeight; lastTop = log.scrollTop; } }
log.addEventListener('load', keepScrolled, true);   // every picture and page in the chat, once it has its height
new ResizeObserver(keepScrolled).observe(log);      // the window or the message box changed its size
function clearLog() { forgetFiles(); Part3D.forget(); log.querySelectorAll('.msg').forEach(n => n.remove()); $('empty').hidden = false; }

log.addEventListener('click', e => {
  const b = e.target.closest('button.copy');
  if (!b) return;
  const code = b.closest('.code').querySelector('code').textContent;
  navigator.clipboard.writeText(code).then(() => { b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); });
});
for (const b of document.querySelectorAll('.ex')) b.addEventListener('click', () => { $('input').value = b.textContent; $('input').focus(); autosize(); updateSend(); });

// 2.21: a long chat's earlier part is summarized for the model. A quiet line marks where that part ends;
// it opens to show the summary the model now works from (the messages above it stay as they were).
function summaryDivider(text) {
  const d = el('details', 'msg divider');
  const s = el('summary');
  s.append(el('span', 'divider-label', 'Earlier messages are summarized for the model'), el('span', 'divider-more', 'Show summary'));
  const body = el('div', 'md divider-body');
  d.addEventListener('toggle', () => {
    s.querySelector('.divider-more').textContent = d.open ? 'Hide summary' : 'Show summary';
    if (d.open && !body.childNodes.length) renderMd(body, text, true);
  });
  d.append(s, body);
  return d;
}
function placeDivider(text, beforeNode) {
  log.querySelectorAll('.msg.divider').forEach(n => n.remove());
  if (!text || !beforeNode) return;
  beforeNode.before(summaryDivider(text));
}

// Rebuild a saved chat from its rows.
function renderChat(messages, chat) {
  clearLog();
  if (messages.length) $('empty').hidden = true;
  let turn = null;
  let divided = !(chat && chat.summary && chat.summary_upto);
  const results = new Map(messages.filter(m => m.role === 'tool').map(m => [m.data && m.data.toolCallId, m]));
  for (const m of messages) {
    const d = m.data || {};
    if (m.role === 'user' && d.hidden) { if (turn) { turn.flush(); turn.resume(); } continue; }   // the Continue button's message
    if (m.role === 'user') {
      if (turn) turn.flush();
      if (!divided && m.id > chat.summary_upto) { log.append(summaryDivider(chat.summary)); divided = true; }
      log.append(userBubble(m.content, d.images, d.files, m.id)); turn = null; continue;
    }
    if (m.role === 'error') { if (!turn) { turn = makeTurn(); log.append(turn.root); } turn.error(m.content); continue; }
    if (m.role !== 'assistant') continue;
    if (!turn) { turn = makeTurn(); log.append(turn.root); }
    turn.newRound();
    if (d.thinking) { turn.addThinking(d.thinking); turn.endThinking(); }
    if (m.content) { turn.addText(m.content); turn.flush(); }
    for (const c of d.toolCalls || []) {
      let args = {}; try { args = JSON.parse(c.arguments || '{}'); } catch {}
      const r = results.get(c.id);
      const rd = r && r.data || {};
      turn.step({ id: c.id, name: c.name, label: rd.label || stepLabel(c.name, args),
        status: r ? (rd.ok ? 'done' : 'failed') : 'failed', summary: r ? rd.summary : 'not finished', sources: rd.sources, output: rd.output, file: rd.file, files: rd.files, args: /__/.test(c.name) || PART_STEPS.test(c.name) ? args : undefined,
        image: rd.images && rd.images[0] ? rd.images[0].id : undefined, suggest: rd.suggest, install: rd.install, needsFull: rd.needsFull });
    }
    for (const c of d.toolCalls || []) { const r = results.get(c.id); for (const b of (r && r.data && r.data.buildShots) || []) turn.buildShot({ image: b.id, text: b.text }); }
    if (d.partFiles) turn.partFiles(d.partFiles);
    if (d.stopped) turn.error('Stopped.', true);
    if (d.stats) turn.setSpeed(d.stats);
  }
  const cards = [...log.querySelectorAll('.install-card')], users = log.querySelectorAll('.msg.user'), newest = users[users.length - 1];
  for (const c of cards) if (newest && c.compareDocumentPosition(newest) & Node.DOCUMENT_POSITION_FOLLOWING) c.answered();   // answered by a later message
  if (turn) turn.flush();
  refreshActions();
  stick = true; keepScrolled();
}
// 2.40: the model suggests a tool (2.72: a built-in one, or one from the MCP Registry). Only the user adds it, with the button here; the clicked
// button turns into the download's progress. The card also shows when the chat is opened again.
function suggestCard(sg) {
  const verb = sg.connect ? 'Connect' : 'Add', added = sg.connect ? 'connected' : 'added';   // 2.205: a program of the user's own is connected, not added
  const card = el('div', 'approve-card suggest-card'); card.setAttribute('role', 'group');
  const q = el('div', 'approve-q'); q.append(lineIcon('tool'), el('span', null, `${verb} ${sg.name}?`));
  card.append(q, el('div', 'approve-what', sg.what));
  if (sg.reason) card.append(el('div', 'small suggest-why', `Why: ${sg.reason}`));
  if (sg.unchecked) {
    // 2.42: from the MCP Registry. Listing there is not a check, so the card says so plainly.
    card.classList.add('unchecked');
    const meta = el('div', 'quiet small suggest-meta', `From the MCP Registry · ${sg.pkg}`);
    if (sg.repo || sg.website) { const a = el('a', 'quiet small', 'source'); a.href = sg.repo || sg.website; a.target = '_blank'; a.rel = 'noopener noreferrer'; meta.append(' · ', a); }
    card.append(meta, el('div', 'small suggest-warn', 'Not checked by Oakbloom. It runs on this computer with your permissions, so add it only if you trust where it comes from. Oakbloom asks you before every action it takes.'));
  } else card.append(el('div', 'quiet small suggest-meta', [sg.licence, sg.size, sg.connect ? '' : sg.registry ? 'from the MCP Registry, set up by Oakbloom' : sg.id === 'scan-to-cad' ? 'an add-on from Oakbloom' : 'built into Oakbloom', sg.note].filter(Boolean).join(' · ')));
  const row = el('div', 'actions-row approve-actions');
  const done = (text, good) => { row.textContent = ''; row.append(el('span', `small ${good ? 'good-text' : 'quiet'}`, text)); };
  const add = el('button', sg.unchecked ? 'btn-quiet' : 'btn-main', sg.unchecked ? `Add ${sg.name} (unchecked)` : `${verb} ${sg.name}${sg.goOn && !sg.connect ? ' and go on' : ''}`); add.type = 'button';
  const no = el('button', sg.unchecked ? 'btn-main' : 'btn-quiet', sg.goOn ? 'Go on without it' : 'Not now'); no.type = 'button';
  // 2.198, sg.goOn: the answer stopped at this card, so its buttons go on with the job, unless the user has written something since.
  const newer = () => !card.isConnected || [...log.querySelectorAll('.msg.user')].some(m => card.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING);
  const goOn = (note = '') => {
    const send = () => { if (say(sg.says ? sg.says.go : `${sg.name} is ${added}. Use ${sg.name} for what I asked.`)) done(`${sg.name} is ${added}. Going on with it.`, true); };
    if (newer()) return done(`${sg.name} is ${added}.${note ? ' ' + note : ''} It works from your next message.`, true);
    done(`${sg.name} is ${added}.${note ? ' ' + note : ''}`, true); const b = el('button', 'btn-main', `Go on with ${sg.name}`); b.type = 'button'; b.addEventListener('click', send); row.append(b);
  };
  no.addEventListener('click', () => { if (!sg.goOn || newer()) done(`Not ${added}. You can ${verb.toLowerCase()} ${sg.name} later in Setup → Tools & programs.`, false); else if (say(sg.says ? sg.says.no : 'Go on without it.')) done('Going on without it.', false); });
  add.addEventListener('click', async () => {
    no.remove();
    const here = inlineJob(add); here.set('Starting…', null);
    let failed = null, after = '';
    try {
      await stream('/api/tools/install', sg.unchecked ? { registry: sg.registry } : { id: sg.id }, ev => {
        if (ev.type === 'added' && ev.connector && ev.connector.setupNote) after = ev.connector.setupNote;
        if (ev.type === 'progress') here.set(ev.total ? `${ev.text.replace(/…$/, '')} ${Math.round(ev.done / ev.total * 100)}%` : ev.text, ev.total ? ev.done / ev.total : null);
        if (ev.type === 'error') failed = ev.message;
      });
    } catch (e) { failed = e.message; }
    if (failed) here.done(failed, true);
    else if (sg.goOn && sg.connect) goOn(after);              // what the user does first (open the program) stands beside the button
    else if (sg.goOn) { goOn(); const b = row.querySelector('button'); if (b && !state.busy) b.click(); }
    else done(`${sg.name} is added. ${after ? after + ' Then it' : 'It'} works from your next message.`, true);
  });
  row.append(add, no); card.append(row);
  if (sg.unchecked) getJson('/api/connectors').then(r => { if (r.connectors.some(c => c.unchecked === sg.registry) && row.contains(add)) done(`${sg.name} is added (unchecked).`, true); }).catch(() => {});
  else getJson('/api/tools').then(r => { const t = r.tools.find(x => x.id === sg.id); if (t && t.added && row.contains(add) && sg.goOn) goOn(sg.connect ? t.setupNote : ''); else if (t && t.added && row.contains(add)) done(`${sg.name} is ${added}.${t.setupNote ? ' ' + t.setupNote : ''}`, true); }).catch(() => {});
  return card;
}
// 2.72: the standard workspace has no terminal (git, npm, pip). The Full workspace has, so the chat offers it: set it
// up in Setup (WSL may need administrator permission and a restart), or switch to it when it is already there.
// The card also shows when the chat is opened again.
function fullCard() {
  const card = el('div', 'approve-card suggest-card full-card'); card.setAttribute('role', 'group');
  const q = el('div', 'approve-q'); q.append(lineIcon('run'), el('span', null, 'This needs the Full workspace'));
  card.append(q, el('div', 'approve-what', LINUX ? 'A sealed Linux container with a terminal, git, npm and pip. It sees only the workspace folder, none of your other files.'
    : 'A sealed Linux computer inside Windows with a terminal, git, npm and pip. It cannot see your Windows drives or programs.'));
  const meta = el('div', 'quiet small suggest-meta', LINUX ? 'About 150 MB, once. No administrator rights needed.' : 'About 400 MB, once. Needs administrator permission once, and some PCs a restart.');
  const row = el('div', 'actions-row approve-actions');
  const done = (text, good) => { row.textContent = ''; row.append(el('span', `small ${good ? 'good-text' : 'quiet'}`, text)); };
  const go = el('button', 'btn-main', 'Set up the Full workspace'); go.type = 'button';
  go.addEventListener('click', async () => {
    await openSetup('workspace');
    const d = $('full-ws'); if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); }
  });
  row.append(go); card.append(meta, row);
  // Already set up (the user picked the standard one in Setup): switching is one click here.
  getJson('/api/workspace').then(w => {
    if (w.kind === 'full') { meta.remove(); done('The Full workspace is on now. Send your message again to use it.', true); return; }
    if (!(w.full && w.full.distro && w.full.sealed)) return;
    meta.textContent = 'It is set up on this PC; the model uses the standard workspace now.';
    go.textContent = 'Use the Full workspace';
    const use = go.cloneNode(true); go.replaceWith(use);
    use.addEventListener('click', async () => {
      try { await getJson('/api/settings', { method: 'PUT', body: JSON.stringify({ workspaceKind: 'full' }) }); meta.remove(); done('The Full workspace is on. Send your message again to use it.', true); }
      catch (e) { done(e.message, false); }
    });
  }).catch(() => {});
  return card;
}
// A message sent by a button on a card.
function say(text, extra) {
  if (state.busy || !$('model').value) { flashHint('Wait until the answer is finished.'); return false; }
  const typed = input.value, items = pending;                     // what is being typed stays in the box
  input.value = text; pending = []; sendExtra = extra; $('ask').requestSubmit();
  input.value = typed; pending = items; drawAttachments(); autosize(); updateSend();
  return true;
}
// 2.182: the user named a program that this chat cannot reach. The button goes on in "This computer": the model installs it
// with the command shown here (that is the yes to it, once; the system still asks for the password) and does the job with it.
function installCard(p) {
  const card = el('div', 'approve-card suggest-card install-card'); card.setAttribute('role', 'group');
  const q = el('div', 'approve-q'); q.append(lineIcon('box'), el('span', null, p.installed ? `Use ${p.name} on this computer?` : p.turnOn ? `Install ${p.name} on this computer?` : `${p.name} is not installed. Install it?`));
  card.append(q, el('div', 'approve-what', p.turnOn ? 'It was not found in the system\'s own package lists, so Oakbloom first looks up how it is installed.' : p.what));
  if (!p.installed && !p.turnOn) {
    card.append(el('div', 'quiet small suggest-meta', [`From ${p.source}`, p.size].filter(Boolean).join(' · ')), el('pre', 'install-cmd', p.command));
  }
  card.append(el('div', 'quiet small suggest-meta', (p.installed || p.turnOn ? '' : /^sudo dnf /.test(p.command) ? 'Your yes covers the whole install, with any library it turns out to lack. The system asks for your password once. ' : 'Your yes covers the install. ') + 'The chat then goes on in "This computer", outside the sealed workspace, where you allow each change.'));
  const row = el('div', 'actions-row approve-actions');
  const done = text => { row.textContent = ''; row.append(el('span', 'small quiet', text)); };
  const go = el('button', 'btn-main', p.installed ? `Use ${p.name}` : p.turnOn ? 'Turn on This computer' : p.only ? `Install ${p.name}` : 'Install and go on'), no = el('button', 'btn-quiet', 'Go on without it'); go.type = no.type = 'button';
  go.addEventListener('click', () => {
    if (state.busy) { flashHint('Wait until the answer is finished.'); return; }
    if (!pcOn()) { $('research').checked = false; syncResearch(); syncPc(true); }
    if (say(p.says ? p.says.go : p.installed ? `Use ${p.name} on this computer for what I asked.${p.start.includes(' ') ? ` It starts with: ${p.start}` : ''}` : p.turnOn ? `Install ${p.name} on this computer. First look up its maker's own way to install it here.` : `Yes, install ${p.name} with this command${p.only ? '' : ', then use it for what I asked'}: ${p.command}`, p.installed || p.turnOn ? null : { install: p.command })) done(p.installed || p.turnOn ? 'Going on in "This computer".' : 'You said yes to installing it.');
  });
  no.addEventListener('click', () => { if (say(p.says ? p.says.no : 'Go on without it.')) done(p.installed ? 'Going on without it.' : 'Not installed.'); });
  row.append(go, no); card.append(row);
  card.answered = () => { if (row.contains(go)) done('Answered.'); };
  return card;
}
function stepLabel(name, a) {
  if (name === 'tool_help') return `Reading tool details: ${[].concat(a.names || []).join(', ').slice(0, 60)}`;
  if (name === 'oakbloom_help') return 'Looking up how Oakbloom works';
  if (name === 'use_workspace') return 'Switching on the workspace';
  if (name === 'use_program') return `Switching on ${String(a.name || 'a program').slice(0, 40)}`;
  if (name === 'read_result') return `Reading more of an earlier result${a.find ? ': ' + String(a.find).slice(0, 40) : ''}`;
  if (name === 'suggest_tool') return 'Suggesting a tool';
  if (name === 'find_tool') return `Looking up tools: ${String(a.query || '').slice(0, 40)}`;
  if (name === 'view_part') return `Looking at: ${String(a.path || '').split(/[\\/]/).pop()}`;
  if (name === 'find_features') return `Finding faces and holes: ${String(a.path || '').split(/[\\/]/).pop()}`;
  if (name === 'part_sketches') return `Tracing outlines: ${String(a.path || '').split(/[\\/]/).pop()}`;
  if (name === 'compare_to_scan') return `Comparing with the scan: ${String(a.model || '').split(/[\\/]/).pop()}`;
  if (name === 'web_search') return `Searching: ${a.query || ''}`;
  if (name === 'read_web_page') { try { const h = new URL(a.url).hostname.replace(/^(www|m)\./, ''); return /^(youtube\.com|youtu\.be)$/.test(h) ? 'Reading a YouTube video' : `Reading: ${h}`; } catch { return 'Reading a page'; } }
  if (name === 'run_command') return `Running: ${String(a.command || '').split('\n')[0].slice(0, 90)}`;
  if (name === 'write_file') return `Writing: ${a.path || ''}`;
  if (name === 'create_document') return `Making: ${a.path || ''}`;
  if (name === 'make_picture') return `Making a picture: ${String(a.prompt || '').slice(0, 80)}`;
  if (name === 'make_video') return `Making a video: ${String(a.prompt || '').slice(0, 80)}`;
  if (name === 'make_music') return `Making music: ${String(a.title || '').slice(0, 80)}`;
  if (name === 'make_speech') return `Making speech: ${String(a.text || '').slice(0, 80)}`;
  if (name === 'edit_picture') return `Changing a picture: ${String(a.instruction || '').slice(0, 80)}`;
  if (name === 'search_chats') return `Searching past chats: ${String(a.query || '').slice(0, 80)}`;
  if (name === 'read_chat') return 'Reading a past chat';
  if (name === 'list_folder') return a.path ? `Looking in: ${a.path}` : 'Looking at your folders';
  if (name === 'search_folders') return `Searching your folders: ${String(a.query || '').slice(0, 80)}`;
  if (name === 'read_local_file') return `Reading: ${a.path || ''}`;
  if (name === 'read_file') return `Reading file: ${a.path || ''}`;
  if (name === 'run_python') return a.file ? `Running: ${a.file}` : `Running Python: ${String(a.code || '').split('\n')[0].slice(0, 80)}`;
  if (name === 'run_javascript') return `Running: ${a.file || ''}`;
  if (name === 'list_files') return 'Looking at the workspace files';
  if (name === 'search_document') return `Searching the document: ${String(a.query || '').slice(0, 80)}`;
  if (name === 'read_document') return `Reading the document: ${a.to && a.to !== a.from ? `pages ${a.from}–${a.to}` : `page ${a.from}`}`;
  if (name === 'remember') return `Remembering: ${String(a.fact || '').slice(0, 90)}`;
  if (name === 'forget') return 'Forgetting a saved fact';
  if (name === 'edit_file') return `Editing: ${a.path || ''}`;
  if (name === 'look_at_page') {
    const c = !a.click ? '' : typeof a.click === 'string' ? `click "${a.click.slice(0, 30)}"` : 'click';
    const k = Array.isArray(a.keys) && a.keys.length ? `pressing ${a.keys.slice(0, 4).join(', ')}${a.keys.length > 4 ? '…' : ''}` : '';
    return `Looking at: ${a.file || ''}${c || k ? ` (${[c, k].filter(Boolean).join(', ')})` : ''}`;
  }
  const conn = /^(.+?)__(.+)$/.exec(name);   // 2.37: a connector's tool (rows saved before labels were kept)
  if (conn) return `${conn[1].replace(/_/g, ' ')}: ${conn[2].replace(/_/g, ' ')}`;
  return name;
}

// ---------- model names and the Tools menu in the message box ----------
// "unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS" -> "Qwen4-35B-A3B" (the full name shows on hover).
function shortModel(id) {
  // An uncensored version (2.35): the model's own name, and what it is. "Huihui-gemma-4-12B-it-…-abliterated" -> "gemma-4-12B (uncensored)"
  if (/abliterated|uncensored|heretic/i.test(id || '')) {
    const n = String(id).replace(/^.*\//, '').replace(/:.*$/, '').replace(/[-_.]GGUF$/i, '').replace(/[-_]UD$/i, '').replace(/[-_](ultra|abliterated|uncensored|heretic)(?=[-_]|$)/ig, '').replace(/[-_]qat[-_]q4_0[-_]unquantized$/i, '').replace(/^Huihui-/i, '').replace(/[-_]it$/i, '').replace(/[-_]v\d+$/i, '');
    return `${n} (uncensored)`;
  }
  return String(id || '').replace(/^.*\//, '').replace(/:.*$/, '').replace(/[-_.](I?Q\d\w*|F16|BF16|F32)$/i, '').replace(/[-_.]GGUF$/i, '').replace(/[-_]it$/i, '') || String(id || '');
}
// "gemma-4-12B" → "Gemma 4 12B": the name the message box shows ("Message Gemma 4 12B…").
function modelName(id) { const n = shortModel(id).replace(/[-_]+/g, ' ').trim(); return n ? n[0].toUpperCase() + n.slice(1) : ''; }
// The box names the model you are writing to; Oakbloom is only the program that runs it.
// 2.103: "Ask Gemma…" while Gemma is chosen instead (the Core names it: /api/models label).
function syncPlaceholder() { $('input').placeholder = `Ask ${(state.modelLabel && state.modelLabel.ask) || 'Qwen'}…`; }   // 2.71.3: one model
$('model').addEventListener('change', () => { $('model').title = $('model').value; syncPlaceholder(); });
const toolsMenu = $('tools-menu');
function setMenu(open) { toolsMenu.hidden = !open; $('tools').setAttribute('aria-expanded', String(open)); $('tools').classList.toggle('open', open); }
$('tools').addEventListener('click', e => { e.stopPropagation(); setMenu(toolsMenu.hidden); });
document.addEventListener('click', e => { if (!toolsMenu.hidden && !e.target.closest('.tools-wrap')) setMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !toolsMenu.hidden) { setMenu(false); $('input').focus(); } });
// The tools that are on show as small chips next to the button; clicking a chip turns it off.
// Line icons for the tools (instead of emoji), shared by the chips and the Tools menu.
const TOOL_ICONS = {
  web: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  research: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15 15l5 5M8 10.5h5M10.5 8v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  pc: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M14.5 6.2a4 4 0 0 0-5.2 5.2L3.8 17a2 2 0 0 0 2.9 2.9l5.6-5.5a4 4 0 0 0 5.2-5.2l-2.4 2.4-2.6-.6-.6-2.6z" transform="translate(1.5 -.8)" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  think: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
};
for (const [id, svg] of Object.entries(TOOL_ICONS)) { const i = $(id) && $(id).parentElement.querySelector('.ti-ico'); if (i) i.innerHTML = svg; }
function renderChips() {
  const box = $('chips'); box.textContent = '';
  const on = [];
  if ($('research').checked) on.push(['research', 'Research']);
  else if ($('web').checked) on.push(['web', 'Web']);
  if (pcOn()) on.push(['pc', 'This computer']);
  if (!$('think-sec').hidden && state.thinking !== 'default') on.push(['think', 'Thinking: ' + THINK_NAMES[state.thinking]]);
  for (const [id, name] of on) {
    const c = el('button', 'chip'); c.type = 'button';
    c.title = id === 'think' ? 'Click to go back to the model\'s own setting' : `${name} is on: click to turn it off`;
    const ic = el('span', 'chip-ico'); ic.innerHTML = TOOL_ICONS[id];   // fixed icons, no user content
    c.setAttribute('aria-label', name);
    c.append(ic, el('span', 'chip-name', name));   // the icon turns into a cross under the mouse (style.css)
    c.addEventListener('click', () => {
      if (id === 'think') return setThinking('default');
      const b = $(id); b.checked = false; b.dispatchEvent(new Event('change'));
    });
    box.append(c);
  }
  fitChips();
}
// Chips that do not fit next to the model picker show only their icon (the name stays in the tooltip).
function fitChips() {
  const box = $('chips');
  box.classList.remove('compact');
  if (box.scrollWidth > box.clientWidth + 1) box.classList.add('compact');
}
if (window.ResizeObserver) new ResizeObserver(() => fitChips()).observe($('ask'));

// ---------- Thinking: how much the model thinks, per chat (2.20.4) ----------
// Works for any model: the Core learns from the engine which levels a model offers (after it has been
// loaded once) and Less/More use its lowest and highest level. Default sends nothing.
const THINK_NAMES = { default: 'Default', less: 'Less', more: 'More', off: 'Off' };
state.thinking = 'default';
state.thinkInfo = {};
$('think-ico').innerHTML = TOOL_ICONS.think;
function syncThinking() {
  const model = $('model').value;
  const info = state.thinkInfo[model] || { known: false };
  // A model known not to think gets no control at all.
  $('think-sec').hidden = info.known && info.canThink === false;
  const levels = !!(info.less && info.more);
  for (const b of $('think-seg').querySelectorAll('button')) {
    const v = b.dataset.v;
    b.setAttribute('aria-checked', String(v === state.thinking));
    b.classList.toggle('on', v === state.thinking);
    const needsLevels = v === 'less' || v === 'more';
    b.disabled = (needsLevels && !levels) || (v === 'off' && !!info.always);
    b.title = v === 'default' ? 'Think as the model\'s makers set it up'
      : v === 'off' ? (info.always ? 'This model always thinks before it answers: Less is the least it can do' : 'Answer at once, without thinking first')
      : !info.known ? 'Oakbloom learns which levels this model offers after its first answer'
      : !levels ? 'This model has no thinking levels to choose from'
      : `Use the model's "${v === 'less' ? info.less : info.more}" level`;
  }
  const note = state.thinking === 'off' ? (info.always ? `This model always thinks: it uses its "${info.less}" level` : 'Off: answers at once')
    : (state.thinking === 'less' || state.thinking === 'more') ? (levels ? `${THINK_NAMES[state.thinking]}: the model's "${state.thinking === 'less' ? info.less : info.more}" level` : 'This model has no levels: it uses its own setting')
    : 'The model\'s own setting';
  $('think-note').textContent = note;
  renderChips();
}
function setThinking(v) {
  state.thinking = v; state.settings.thinking = v;
  api('/api/settings', { method: 'PUT', body: JSON.stringify({ thinking: v }) });
  if (state.current) api(`/api/chats/${state.current.id}`, { method: 'PATCH', body: JSON.stringify({ thinking: v }) });
  syncThinking();
}
$('think-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) setThinking(b.dataset.v); });
for (const id of ['web', 'research']) $(id).addEventListener('change', () => setTimeout(renderChips));

// ---------- sidebar ----------
// Pinned chats first, then by day: Today, Yesterday, Previous 7 days, Previous 30 days, then by month.
const selected = new Set();
let selecting = false;
// Groups can be folded by clicking their heading (like Claude's chat list). Older groups start folded;
// what you fold or open is remembered in this browser.
const OPEN_BY_DEFAULT = new Set(['Pinned', 'Today', 'Yesterday', 'Previous 7 days']);
let folds = {};
try { folds = JSON.parse(localStorage.getItem('oak.folds') || '{}') || {}; } catch {}
const isFolded = g => (g in folds ? folds[g] : !OPEN_BY_DEFAULT.has(g));
function toggleFold(g) { folds[g] = !isFolded(g); try { localStorage.setItem('oak.folds', JSON.stringify(folds)); } catch {} loadChats(); }
function groupOf(c) {
  if (c.pinned) return 'Pinned';
  const t = new Date(String(c.updated).replace(' ', 'T') + 'Z');
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(t)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Previous 7 days';
  if (days < 30) return 'Previous 30 days';
  return t.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
let listing = 0;
async function loadChats() {
  const mine = ++listing;
  const q = $('search').value.trim();
  const [chats, projects] = await Promise.all([
    getJson('/api/chats' + (q ? `?q=${encodeURIComponent(q)}` : '')),
    getJson('/api/projects').catch(() => []),
  ]);
  if (mine !== listing) return;   // typed on in the search box: a newer list is on its way
  state.chats = chats; state.projects = projects;
  const nav = $('chats'); nav.textContent = '';
  nav.classList.toggle('selecting', selecting);
  if (q && !state.chats.length) nav.append(el('div', 'nohits', 'No chats found'));
  for (const id of [...selected]) if (!state.chats.some(c => c.id === id)) selected.delete(id);
  showProjectLabel();
  $('projects-n').textContent = projects.length || '';
  $('projects').setAttribute('aria-expanded', String(!!projects.length && !q && !isFolded('Projects')));
  if (q) { for (const c of state.chats) appendChat(nav, c, q); updateSelectBar(); return; }

  // Projects: the row above the list opens them here; each opens to show its chats (the one holding the open chat starts open).
  if (projects.length && !isFolded('Projects')) {
    for (const pr of projects) {
      const inside = state.chats.filter(c => c.project === pr.id);
      const key = 'proj:' + pr.id;
      const holdsCurrent = state.current && inside.some(c => c.id === state.current.id);
      const open = key in folds ? !folds[key] : holdsCurrent;
      const row = el('div', 'chat project' + (open ? ' open' : ''));
      const name = el('button', 'name'); name.type = 'button'; name.title = pr.name;
      const ico = el('span', 'p-ico');
      ico.innerHTML = PROJECT_ICON;   // a fixed outline icon, no user content
      name.append(el('span', 'chev', '\u203A'), ico, el('span', 'p-name', pr.name), el('span', 'g-count', String(inside.length || '')));
      name.addEventListener('click', () => { folds[key] = open; try { localStorage.setItem('oak.folds', JSON.stringify(folds)); } catch {} loadChats(); });
      const more = moreButton('New chat here, settings or delete');
      more.addEventListener('click', e => { e.stopPropagation(); projectMenu(more, pr); });
      row.append(name, more); nav.append(row);
      if (open) {
        const box = el('div', 'proj-chats');
        if (!inside.length) box.append(el('div', 'nohits small', 'No chats yet: use ⋯ → New chat here'));
        for (const c of inside) appendChat(box, c, '');
        nav.append(box);
      }
    }
  }
  // Chats outside projects: pinned first, then by day.
  let group = null;
  const loose = state.chats.filter(c => !c.project);
  const counts = {};
  for (const c of loose) { const g = groupOf(c); counts[g] = (counts[g] || 0) + 1; }
  for (const c of loose) {
    const g = groupOf(c);
    if (g !== group) { nav.append(groupHeading(g, counts[g])); group = g; }
    // A folded group hides its chats, except the open chat and (in Select) ticked ones.
    if (isFolded(g) && !(state.current && c.id === state.current.id) && !selected.has(c.id)) continue;
    appendChat(nav, c, '');
  }
  updateSelectBar();
}
// A simple outline folder in the text colour (instead of the yellow emoji), like the other line icons.
const PROJECT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M3.5 10.5h17" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
function groupHeading(g, count) {
  const h = el('button', 'group' + (isFolded(g) ? ' folded' : '')); h.type = 'button';
  h.setAttribute('aria-expanded', String(!isFolded(g)));
  h.append(el('span', 'chev', '\u203A'), el('span', 'g-name', g), el('span', 'g-count', isFolded(g) ? String(count) : ''));
  h.title = isFolded(g) ? 'Show these chats' : 'Hide these chats';
  h.addEventListener('click', () => toggleFold(g));
  return h;
}
function appendChat(nav, c, q) {
  const row = el('div', 'chat' + (state.current && c.id === state.current.id ? ' active' : '') + (c.running ? ' running' : '') + (selected.has(c.id) ? ' picked' : ''));
  if (selecting) {
    const box = el('input'); box.type = 'checkbox'; box.className = 'pick'; box.checked = selected.has(c.id);
    box.addEventListener('change', () => { if (box.checked) selected.add(c.id); else selected.delete(c.id); row.classList.toggle('picked', box.checked); updateSelectBar(); });
    row.append(box);
  }
  const pr = q && c.project && (state.projects || []).find(p => p.id === c.project);
  const name = el('button', 'name', (pr ? `${pr.name} › ` : '') + c.title); name.type = 'button'; name.title = c.title;
  name.addEventListener('click', () => {
    if (selecting) { const b = row.querySelector('.pick'); b.checked = !b.checked; b.dispatchEvent(new Event('change')); return; }
    leaveSetup(); pickChat(c.id);
  });
  name.addEventListener('dblclick', () => { if (!selecting) rename(row, c); });
  row.append(name);
  if (!selecting) {
    const more = moreButton('Rename, pin, move or delete');
    more.addEventListener('click', e => { e.stopPropagation(); chatMenu(more, row, c); });
    row.append(more);
  }
  nav.append(row);
  if (q && c.snippet) { const sn = el('div', 'snippet', c.snippet); sn.addEventListener('click', () => { leaveSetup(); pickChat(c.id); }); nav.append(sn); }
}

// The ⋯ button of a chat or project. The dots are drawn: as a character, each font puts them at its own height.
const MORE_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg>';
function moreButton(title) {
  const b = el('button', 'icon more'); b.type = 'button'; b.title = title; b.innerHTML = MORE_ICON;   // a fixed icon, no user content
  b.setAttribute('aria-label', title); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  return b;
}
// The ⋯ menu of a chat: Rename, Pin / Unpin, Delete (asks once more).
let openMenu = null, menuButton = null;
function closeChatMenu() { if (openMenu) { openMenu.remove(); openMenu = null; menuButton.setAttribute('aria-expanded', 'false'); menuButton = null; } }
// Shows a menu a little below its button, or above it when there is no room below.
const MENU_GAP = 8;
function showMenu(m, anchor) {
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), below = r.bottom + MENU_GAP;
  m.style.left = `${Math.min(r.left, window.innerWidth - 200)}px`;
  if (below + m.offsetHeight + 8 <= window.innerHeight) m.style.top = `${below}px`;
  else m.style.bottom = `${window.innerHeight - r.top + MENU_GAP}px`;
  openMenu = m; menuButton = anchor; anchor.setAttribute('aria-expanded', 'true');
}
document.addEventListener('click', e => { if (openMenu && !e.target.closest('.chat-menu')) closeChatMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeChatMenu(); });
function chatMenu(anchor, row, c) {
  const wasOpen = openMenu && openMenu.dataset.id === c.id;
  closeChatMenu();
  if (wasOpen) return;
  const m = el('div', 'chat-menu'); m.dataset.id = c.id; m.setAttribute('role', 'menu');
  const item = (text, fn, cls) => { const b = el('button', 'cm-item' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', e => { e.stopPropagation(); fn(b); }); m.append(b); return b; };
  item('Rename', () => { closeChatMenu(); rename(row, c); });
  item(c.pinned ? 'Unpin' : 'Pin to top', async () => { closeChatMenu(); await api(`/api/chats/${c.id}`, { method: 'PATCH', body: JSON.stringify({ pinned: !c.pinned }) }); loadChats(); });
  item('Move to project…', () => {
    // The same menu turns into the list of projects.
    m.textContent = '';
    m.append(el('div', 'cm-head', 'Move to project'));
    const move = async project => { closeChatMenu(); await api(`/api/chats/${c.id}`, { method: 'PATCH', body: JSON.stringify({ project }) }); if (state.current && state.current.id === c.id) state.current.project = project; loadChats(); };
    for (const pr of state.projects || []) item((pr.id === c.project ? '\u2713 ' : '') + pr.name, () => move(pr.id));
    if (c.project) item('No project', () => move(null));
    item('+ New project…', () => { closeChatMenu(); newProjectDialog(move); });
  });
  item('Select several…', () => { closeChatMenu(); setSelecting(true, c.id); });   // 2.202: was a button of its own above the list
  item('Export as Markdown', () => { closeChatMenu(); exportMarkdown(c.id); });
  item('Print or save as PDF', async () => { closeChatMenu(); await printChat(c.id); });
  const line = el('div', 'cm-line'); line.setAttribute('role', 'separator'); m.append(line);
  item('Delete', async b => {
    let files = '';
    if (!b.classList.contains('confirm')) {
      const made = await madeIn({ ids: [c.id] });
      if (!made.files.length) { b.classList.add('confirm'); b.textContent = 'Delete this chat?'; return; }
      closeChatMenu();
      const yes = await askDelete({ title: `Delete “${c.title}”?`, files: made.files }); if (!yes) return;
      if (yes.files) files = '?files=trash';
    }
    closeChatMenu();
    trashNote(await getJson(`/api/chats/${c.id}${files}`, { method: 'DELETE' }));
    if (state.current && state.current.id === c.id) newChat();
    loadChats();
  }, 'danger');
  showMenu(m, anchor);
}

// ---------- deleting, with the files that were made (2.184) ----------
const TRASH = LINUX ? 'trash' : 'Recycle Bin';
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
// The user's files that would go with these chats ({ ids }) or a project's chats ({ project }).
const madeIn = what => getJson('/api/chats/files', { method: 'POST', body: JSON.stringify(what) }).catch(() => ({ chats: 0, files: [] }));
// Asks before something is deleted. chats: how many a project has (then the user picks: only the project, or its chats too).
// Resolves to { chats, files } (what goes with it), or null.
let delDone = null;
function askDelete({ title, files, chats = 0, many = false }) {
  if (delDone) delDone(null);
  $('del-title').textContent = title;
  $('del-what').hidden = !chats; $('del-only').checked = true;
  $('del-kept').textContent = chats === 1 ? 'Its chat moves back to your chat list.' : `Its ${chats} chats move back to your chat list.`;
  $('del-all-text').textContent = chats === 1 ? 'The project and its chat' : `The project and its ${chats} chats`;
  $('del-files-box').hidden = !files.length; $('del-files').checked = true;
  $('del-files-text').textContent = `Move the ${files.length === 1 ? 'file' : `${files.length} files`} made in ${many || chats > 1 ? 'them' : 'it'} to the ${TRASH}`;
  $('del-list').open = false; $('del-list').querySelector('ul').replaceChildren(...files.map(f => el('li', null, f)));
  const look = () => { const off = !!chats && !$('del-all').checked; $('del-files').disabled = off; $('del-files-box').classList.toggle('off', off); };
  $('del-only').onchange = $('del-all').onchange = look; look();
  $('del-dialog').hidden = false; $('del-no').focus();
  return new Promise(resolve => { delDone = yes => { delDone = null; $('del-dialog').hidden = true; resolve(yes); }; });
}
$('del-no').addEventListener('click', () => delDone && delDone(null));
$('del-dialog').addEventListener('click', e => { if (e.target === $('del-dialog') && delDone) delDone(null); });
// Before the other windows' Escape: only this question closes.
document.addEventListener('keydown', e => { if (e.key === 'Escape' && delDone) { e.stopImmediatePropagation(); delDone(null); } }, true);
$('del-yes').addEventListener('click', () => { if (!delDone) return; const all = $('del-what').hidden || $('del-all').checked; delDone({ chats: all, files: all && !$('del-files-box').hidden && $('del-files').checked }); });
// Says what went to the trash, and what could not.
function trashNote(r) {
  const left = (r && r.left) || [];
  if (left.length) flashHint(`${count(left.length, 'file')} could not be moved to the ${TRASH} and ${left.length === 1 ? 'is' : 'are'} still in your Oakbloom folder.`, 10000);
  else if (r && r.trashed) flashHint(`${count(r.trashed, 'file')} moved to the ${TRASH}.`);
}

// ---------- projects ----------
function projectMenu(anchor, pr) {
  closeChatMenu();
  const m = el('div', 'chat-menu'); m.dataset.id = pr.id;
  const item = (text, fn, cls) => { const b = el('button', 'cm-item' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', e => { e.stopPropagation(); fn(b); }); m.append(b); return b; };
  item('New chat here', () => { closeChatMenu(); leaveSetup(); newChat(pr.id); });
  item('Settings and files', () => { closeChatMenu(); openProject(pr.id); });
  showMenu(m, anchor);
}
async function createProject(name) {
  const pr = await getJson('/api/projects', { method: 'POST', body: JSON.stringify({ name }) }).catch(e => { flashHint(e.message); return null; });
  if (pr) { folds.Projects = false; folds['proj:' + pr.id] = false; try { localStorage.setItem('oak.folds', JSON.stringify(folds)); } catch {} }
  return pr;
}
$('new-project').addEventListener('click', () => newProjectDialog());
$('projects').addEventListener('click', () => { if ((state.projects || []).length) { $('search').value = ''; toggleFold('Projects'); } else newProjectDialog(); });
// 2.129: a new project is made when it is saved (or when a file is added to it), not when the window opens. Closed without
// Save, nothing stays. `then` gets the id of the saved project.
let projectDraft = null;
function newProjectDialog(then) { projectDraft = { then }; showProject({ id: null, name: 'New project', instructions: '', files: [] }); }
async function draftProject() {   // the open window's project, made now if it is not there yet
  if (projectOpen && !projectOpen.id) { const pr = await createProject($('pd-name').value.trim() || 'New project'); if (!pr) return null; projectOpen = pr; }
  return projectOpen;
}
// The project label above the title: the open chat's project (or the one a new chat will go into).
function showProjectLabel() {
  const id = (state.current && state.current.project) || (!state.current && state.newProject) || null;
  const pr = id && (state.projects || []).find(p => p.id === id);
  const lab = $('proj-label');
  lab.hidden = !pr;
  if (pr) { lab.textContent = ''; lab.append(lineIcon('folder', 'p-ico'), el('span', 'p-name', pr.name)); lab.onclick = () => openProject(pr.id); }
}
let projectOpen = null;
$('pd-folder').addEventListener('click', () => { if (projectOpen) getJson(`/api/projects/${projectOpen.id}/open`, { method: 'POST' }).catch(e => flashHint(e.message)); });
async function openProject(id) {
  const pr = await getJson(`/api/projects/${id}`).catch(e => { flashHint(e.message); return null; });
  if (pr) { projectDraft = null; showProject(pr); }
}
function showProject(pr) {
  const isNew = !!projectDraft;
  projectOpen = pr; $('pd-delete').hidden = isNew; $('pd-folder').hidden = !pr.folder; $('pd-folder').title = pr.folder ? `Files made in this project: ${pr.folder}` : '';
  $('pd-title').textContent = isNew ? 'New project' : 'Project';
  $('pd-name').value = pr.name; $('pd-instr').value = pr.instructions || '';
  drawProjectFiles(pr);
  $('proj-dialog').hidden = false;
  if (isNew) { $('pd-name').select(); } $('pd-name').focus();
}
function drawProjectFiles(pr) {
  const box = $('pd-files'); box.textContent = '';
  if (!pr.files.length) box.append(el('div', 'quiet small', 'No files yet.'));
  pr.files.forEach((f, i) => {
    const row = el('div', 'pd-file');
    row.append(lineIcon('page', 'file-ico'), el('span', 'pd-fname', f.name), el('span', 'quiet small', f.doc ? 'large: searched' : `${Math.round(f.chars / 100) / 10}k chars`));
    const x = el('button', 'pv-btn', 'Remove'); x.type = 'button';
    x.addEventListener('click', async () => { await api(`/api/projects/${pr.id}/files/${i}`, { method: 'DELETE' }); openProjectRefresh(); });
    row.append(x); box.append(row);
  });
}
async function openProjectRefresh() { if (!projectOpen) return; const pr = await getJson(`/api/projects/${projectOpen.id}`); projectOpen = pr; drawProjectFiles(pr); }
function closeProject() {
  const left = projectDraft && projectOpen && projectOpen.id;   // a file was added, but the project was never saved
  $('proj-dialog').hidden = true; projectOpen = projectDraft = null;
  if (left) api(`/api/projects/${left}`, { method: 'DELETE' }).then(loadChats); else loadChats();
}
$('pd-close').addEventListener('click', closeProject);
$('proj-dialog').addEventListener('click', e => { if (e.target === $('proj-dialog')) closeProject(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('proj-dialog').hidden) closeProject(); });
$('pd-save').addEventListener('click', async () => {
  const name = $('pd-name').value.trim();
  if (!name) { $('pd-name').focus(); return; }
  const pr = await draftProject(); if (!pr) return;
  try { await getJson(`/api/projects/${pr.id}`, { method: 'PATCH', body: JSON.stringify({ name, instructions: $('pd-instr').value }) }); } catch (e) { flashHint(e.message); return; }
  const made = !!projectDraft, then = made && projectDraft.then; projectDraft = null;
  if (then) await then(pr.id);
  closeProject();
  if (made && !then) { leaveSetup(); newChat(pr.id); }   // 2.215: a new project opens with a new chat in it; before, the next message went to the old chat
});
$('pd-delete').addEventListener('click', async () => {
  const pr = projectOpen, made = await madeIn({ project: pr.id });
  const yes = await askDelete({ title: `Delete the project “${pr.name}”?`, files: made.files, chats: made.chats }); if (!yes) return;
  const r = await getJson(`/api/projects/${pr.id}${yes.chats && made.chats ? `?chats=delete${yes.files ? '&files=trash' : ''}` : ''}`, { method: 'DELETE' });
  if (yes.chats && state.current && state.current.project === pr.id) newChat();
  else if (state.current && state.current.project === pr.id) state.current.project = null;
  closeProject(); trashNote(r);
});
$('pd-add').addEventListener('click', () => $('pd-file').click());
$('pd-file').addEventListener('change', async () => {
  const files = [...$('pd-file').files]; $('pd-file').value = '';
  if (!files.length) return;
  const pr = await draftProject(); if (!pr) return;
  const id = pr.id;   // the window may be closed while a file is read
  for (const f of files) {
    const busy = el('div', 'pd-file quiet small', `Reading ${f.name}…`); $('pd-files').append(busy);
    try {
      let body;
      if (OFFICE_EXT.test(f.name)) {
        const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('could not read the file')); r.readAsDataURL(f); });
        body = { name: f.name, data };
      } else body = { name: f.name, text: await f.text() };
      const r = await getJson(`/api/projects/${id}/files`, { method: 'POST', body: JSON.stringify(body) });
      await shrinkSlidePictures(r.pics);
    } catch (e) { flashHint(`${f.name}: ${e.message}`); }
    busy.remove();
  }
  openProjectRefresh();
});

// Select: tick several chats and delete them together.
function setSelecting(on, first) {
  selecting = on; selected.clear(); if (on && first) selected.add(first);   // Done, in the bar below, ends it
  $('select-bar').hidden = !on; updateSelectBar();
  loadChats();
}
function updateSelectBar() {
  $('sel-count').textContent = `${selected.size} selected`;
  $('sel-title').disabled = !selected.size;
  const del = $('sel-del'); del.disabled = !selected.size;
  del.classList.remove('confirm'); del.textContent = 'Delete';
}
// Short titles for older chats: the model names each selected chat, one after the other.
$('sel-title').addEventListener('click', async () => {
  const ids = [...selected]; const model = $('model').value;
  $('sel-title').disabled = true; $('sel-del').disabled = true;
  let n = 0, changed = 0;
  for (const id of ids) {
    n++; $('sel-count').textContent = `Titling ${n} of ${ids.length}…`;
    try { const r = await getJson(`/api/chats/${id}/retitle`, { method: 'POST', body: JSON.stringify({ model }) }); if (r.changed) changed++; } catch {}
  }
  setSelecting(false);
  flashHint(`${changed} of ${ids.length} chats got a short title.`);
});
$('sel-cancel').addEventListener('click', () => setSelecting(false));
$('sel-all').addEventListener('click', () => { for (const c of state.chats) selected.add(c.id); loadChats(); });
$('sel-del').addEventListener('click', async () => {
  const del = $('sel-del');
  const ids = [...selected]; let files;
  if (!del.classList.contains('confirm')) {
    const made = await madeIn({ ids });
    if (!made.files.length) { del.classList.add('confirm'); del.textContent = `Delete ${ids.length}?`; return; }
    const yes = await askDelete({ title: ids.length === 1 ? 'Delete this chat?' : `Delete ${ids.length} chats?`, files: made.files, many: ids.length > 1 }); if (!yes) return;
    if (yes.files) files = 'trash';
  }
  const r = await getJson('/api/chats/delete', { method: 'POST', body: JSON.stringify({ ids, files }) });
  if (state.current && ids.includes(state.current.id)) newChat();
  setSelecting(false);
  if (r.trashed || (r.left || []).length) trashNote(r); else flashHint(`Deleted ${count(ids.length, 'chat')}.`);
});

function rename(row, c) {
  const input = el('input', 'rename'); input.value = c.title; input.maxLength = 120;
  row.replaceChildren(input); input.focus(); input.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const t = input.value.trim();
    if (save && t && t !== c.title) {
      await api(`/api/chats/${c.id}`, { method: 'PATCH', body: JSON.stringify({ title: t }) });
      if (state.current && state.current.id === c.id) $('title').textContent = t;
    }
    loadChats();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
}

let opening = 0;   // the newest chat asked for: a slower, older answer from the Core must not replace it
// 2.127: a chat picked in the list opened behind Setup, as if nothing happened.
const leaveSetup = () => { if (!$('setup').hidden) closeSetup(); Library.close(); };
function newChat(project = null) {
  opening++; stopPolling(); detachStream(); dropMedia(); clearHint();
  state.current = null;
  state.newProject = typeof project === 'string' ? project : null;   // (a click event is not a project)
  syncPc(false);
  state.thinking = state.settings.thinking || 'default'; syncThinking();   // 2.129: the last choice, not always Default
  $('title').textContent = 'New chat';
  clearLog(); setBusy(false);
  loadChats(); $('input').focus();
}

const pickChat = id => openChat(id).catch(e => { flashHint(`Could not open the chat: ${e.message}`); loadChats(); });
async function openChat(id) {
  const mine = ++opening;
  if (state.current && state.current.id !== id) clearHint();
  stopPolling(); detachStream();
  const c = await getJson(`/api/chats/${id}`);
  if (mine !== opening) return;
  if (!state.current || state.current.id !== id) dropMedia();
  state.current = c;
  state.thinking = c.thinking || 'default'; syncThinking(); syncPc(c.place === 'computer');
  $('title').textContent = c.title;
  // While an answer is being written, show the chat up to its question and replay the answer live.
  renderChat(c.running && c.liveFrom ? c.messages.filter(m => m.id <= c.liveFrom) : c.messages, c);
  loadChats();
  if (c.running && c.liveFrom) follow(id);
  else if (c.running) {                     // just starting: look again in a moment
    setBusy(true);
    state.poll = setTimeout(() => { if (state.current && state.current.id === id) openChat(id); }, 700);
  } else {
    setBusy(false);
    const last = c.messages[c.messages.length - 1];
    sendQueued(id, !last || last.role !== 'assistant' || !!(last.data && last.data.stopped));
  }
}
function stopPolling() { if (state.poll) { clearInterval(state.poll); clearTimeout(state.poll); } state.poll = null; }

// ---------- models and settings ----------
async function loadModels() {
  const sel = $('model');
  const r = await getJson('/api/models').catch(e => ({ ok: false, error: e.message, models: [] }));
  if (!r.ok) {
    // Keep the model chosen, so a new message can start the engine again by itself.
    const keep = sel.value || state.settings.model;
    sel.textContent = '';
    if (keep) { const o = new Option(`${shortModel(keep)}  (${r.starting ? 'engine is starting' : r.notInstalled ? 'engine not installed' : 'engine is off'})`, keep); sel.append(o); sel.value = keep; }
    else sel.append(new Option(r.installing ? 'Installing the engine…' : r.starting ? 'The engine is starting…' : 'The engine is not running', ''));
    syncPlaceholder();
    const foot = $('foot'); foot.title = '';
    if (r.installing) { foot.className = 'foot'; foot.textContent = 'Installing the engine…'; return; }
    // 2.30.1: Oakbloom starts the engine by itself when it starts; say so instead of "Engine is off".
    if (r.starting) { foot.className = 'foot'; foot.textContent = 'Starting the engine…'; return; }
    // 2.30.1: a new install has no engine yet; offer to install it instead of "Start".
    if (r.notInstalled) {
      foot.className = 'foot bad'; foot.textContent = 'No engine'; foot.title = 'The engine is not installed yet';
      const b = el('button', 'start-llama', 'Install'); b.type = 'button'; b.title = 'Install the engine (Setup → Model)';
      b.addEventListener('click', e => { e.stopPropagation(); openSetup('engine'); });
      foot.append(b);
      return;
    }
    foot.className = 'foot bad'; foot.textContent = 'Engine is off';
    const b = el('button', 'start-llama', 'Start'); b.type = 'button'; b.title = r.startError ? `Start the engine (last try: ${r.startError})` : 'Start the engine';
    b.addEventListener('click', e => { e.stopPropagation(); startLlama(); });
    foot.append(b);
    return;
  }
  state.models = r.models || []; state.modelsAway = r.modelsAway || '';
  state.modelLabel = r.label || null; syncPlaceholder();
  state.thinkInfo = r.thinking || {};
  sel.textContent = '';
  // 2.71: Oakbloom runs one model (the Core says which: settings.model), so there is nothing to pick. The hidden
  // select only carries its id for the rest of the window.
  const want = r.model || state.settings.model;
  if (want) { state.settings.model = want; sel.append(new Option(shortModel(want), want)); sel.value = want; }
  const found = state.models.find(m => m.id === want);
  const pick = found || (want ? { id: want, missing: true } : null);
  const foot = $('foot');
  foot.className = 'foot'; foot.textContent = !want ? 'No model' : state.modelLabel ? state.modelLabel.name : /abliterated|uncensored|heretic/i.test(want) ? 'Uncensored' : 'Qwen 4';   // short: the theme button shares the row
  foot.title = want ? `${want}${found && found.state === 'loaded' ? ' (loaded)' : ''}` : '';
  if (r.modelsAway) {   // 2.163: the disk with the models is not connected
    foot.className = 'foot bad'; foot.textContent = ''; foot.title = `${r.modelsAway} is not there`;
    const b = el('button', 'start-llama solo', 'Models not found'); b.type = 'button'; b.title = 'The disk with the models is not connected';
    b.addEventListener('click', async e => { e.stopPropagation(); await openSetup('models'); $('mf-card').scrollIntoView({ block: 'center' }); });
    foot.append(b);
  } else if (pick && pick.missing) {
    // The chosen model's files are gone: offer the download, not a load error.
    foot.className = 'foot bad'; foot.textContent = ''; foot.title = `${pick.id} is not downloaded yet`;
    const b = el('button', 'start-llama solo', 'Download'); b.type = 'button'; b.title = `${pick.id} is not downloaded yet (Setup)`;
    // Opens Setup on Models, where the model card has the Download button and shows the progress.
    b.addEventListener('click', async e => {
      e.stopPropagation(); await openSetup('models');
      const d = [...document.querySelectorAll('#picks [data-download]')].find(x => x.dataset.download === pick.id) || document.querySelector('#picks .btn-main[data-download]');
      if (d) { d.scrollIntoView({ block: 'center' }); d.click(); }
    });
    foot.append(b);
  }
  syncPlaceholder(); syncThinking();
}
$('foot').addEventListener('click', loadModels);
let llamaTried = false;
// Keep an eye on Llama while the window is visible, so the footer and model list follow reality.
let llamaUp = null;
async function watchLlama() {
  if (document.visibilityState !== 'visible' || (typeof jobAbort !== 'undefined' && jobAbort)) return;
  const r = await getJson('/api/models').catch(() => null);
  if (!r) return;
  if (r.ok !== llamaUp) {
    llamaUp = r.ok;
    if (r.ok || !$('foot').textContent.startsWith('Starting')) loadModels();
  } else if (r.ok && (r.models.length !== state.models.length || (r.modelsAway || '') !== state.modelsAway)) loadModels();
  else if (!r.ok && !r.starting && $('foot').textContent.startsWith('Starting')) loadModels();   // a start that failed
}
setInterval(watchLlama, 5000);
document.addEventListener('visibilitychange', watchLlama);
async function startLlama() {
  llamaTried = true;
  const foot = $('foot'); foot.className = 'foot'; foot.textContent = 'Starting the engine…';
  const r = await getJson('/api/llama/start', { method: 'POST' }).catch(e => ({ ok: false, error: e.message }));
  await loadModels();
  if (!r.ok) { flashHint(r.error + ' Open "Setup" to fix it.'); }
}

$('web').addEventListener('change', () => { state.settings.webSearch = $('web').checked; api('/api/settings', { method: 'PUT', body: JSON.stringify({ webSearch: $('web').checked }) }); });
// Research always searches the web: while it is on, the Web search box is ticked and locked.
function syncResearch() { const r = $('research').checked; $('web').disabled = r; if (r) $('web').checked = true; else $('web').checked = state.settings.webSearch !== false; renderChips(); }
$('research').addEventListener('change', () => { api('/api/settings', { method: 'PUT', body: JSON.stringify({ research: $('research').checked }) }); syncResearch(); });
// 2.174: "This computer" belongs to the chat: a new chat never starts with it on.
const pcOn = () => $('pc').checked && !$('research').checked;
function syncPc(on) { $('pc').checked = !!on; renderChips(); }
$('pc').addEventListener('change', () => { syncPc($('pc').checked); if (state.current) api(`/api/chats/${state.current.id}`, { method: 'PATCH', body: JSON.stringify({ computer: $('pc').checked }) }); });
// 2.59.2: a part file's name (no folder) in a tool call's arguments, when it is a file the CAD program wrote or saved.
function partFileIn(args) {
  let hit = null;
  const walk = v => { if (hit) return; if (typeof v === 'string') { const m = /([^\\/]+\.(?:step|stp|stl|sc|py|3mf))$/i.exec(v.trim()); if (m) hit = m[1]; } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(args && (args.params || args.steps || args.commands || args));
  return hit && /export|save|\.(sc|py)$/i.test(JSON.stringify(args)) ? hit : null;
}
async function openPartFile(file, b) {
  const r = await getJson(`/api/parts/open?file=${encodeURIComponent(file)}`, { method: 'POST' }).catch(err => ({ opened: false, error: err.message }));
  if (b) flashButton(b, r.opened ? LINUX ? 'Opened in Files' : 'Opened in Explorer' : 'Could not open');
  if (!r.opened) flashHint(r.error || 'Could not open the Parts folder.');
}
// file: that file is shown, selected, in its folder.
async function openWorkspace(b, kind, file) {
  const r = await getJson('/api/workspace/open' + (kind ? `?kind=${kind}` : file ? `?show=1&file=${encodeURIComponent(file)}` : ''), { method: 'POST' }).catch(() => ({ opened: false }));
  if (b) flashButton(b, r.opened ? LINUX ? 'Opened in Files' : 'Opened in Explorer' : 'Could not open');
  if (!r.opened) flashHint('Could not open the workspace folder.');
}
for (const [id, what] of [['pc-log', 'log'], ['pc-copies', 'copies']]) $(id).addEventListener('click', async e => {
  const r = await getJson(`/api/computer/open?what=${what}`, { method: 'POST' }).catch(() => ({ opened: false }));
  flashButton(e.target, r.opened ? 'Opened' : 'Could not open');
});
async function loadPcCard() {
  const c = await getJson('/api/computer').catch(() => null);
  $('pc-card').hidden = !(c && c.supported);
  if (c) { $('pc-none').hidden = c.changes; for (const id of ['pc-log', 'pc-copies']) $(id).disabled = !c.changes; }
}
async function loadWorkspace(fresh) {
  const st = await getJson('/api/workspace' + (fresh ? '?fresh=1' : '')).catch(() => null);
  return st;
}

// ---------- attached images ----------
const MAX_IMAGES = 4;
let pending = [];   // [{ dataUrl }]

// Shrink big pictures before sending: faster for the model and far smaller to store.
function prepareImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error('Only PNG, JPEG, WebP and GIF images can be added.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.onload = () => {
      const original = reader.result;
      const img = new Image();
      img.onerror = () => reject(new Error('Could not read the image.'));
      img.onload = () => {
        const MAX = 1600;
        const big = Math.max(img.naturalWidth, img.naturalHeight);
        if (file.type === 'image/gif' || (big <= MAX && file.size <= 2_000_000)) return resolve(original);
        const scale = Math.min(1, MAX / big);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve(file.type === 'image/png' && c.width * c.height < 1_200_000 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9));
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}

const MAX_FILES = 5, MAX_FILE_CHARS = 200_000;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|cfg|conf|log|py|js|mjs|cjs|ts|tsx|jsx|html?|css|scss|sql|ps1|psm1|sh|bat|cmd|c|h|cpp|hpp|cs|java|kt|go|rs|php|rb|swift|lua|r|m|vb|srt|vtt|env\.example|gitignore|dockerfile)$/i;
const isImage = f => /^image\/(png|jpeg|webp|gif)$/.test(f.type);
const OFFICE_EXT = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm|doc|xls|ppt)$/i;
// (Office files have "…openxmlformats…" types, which contain "xml": check their names first.)
const isText = f => !OFFICE_EXT.test(f.name) && (f.type.startsWith('text/') || /json|xml|javascript|yaml|sql/.test(f.type) || TEXT_EXT.test(f.name));

// 2.113: a file that could not be read goes away again (unless the user already took it away). True if it was there.
function dropPending(slot) { const i = pending.indexOf(slot); if (i >= 0) pending.splice(i, 1); return i >= 0; }

// 2.113: the Core keeps the pictures of a presentation for the model to look at. Big ones are made smaller here, since only
// the window can do that: a picture costs the model tokens by its size. One that fails stays as it is.
async function shrinkSlidePictures(pics) {
  for (const n of (pics && pics.big) || []) {
    try {
      const url = `/api/slidepics/${pics.id}/${n}`;
      const bitmap = await createImageBitmap(await (await api(url)).blob());
      const scale = Math.min(1, Math.sqrt(pics.points / (bitmap.width * bitmap.height)));
      const c = document.createElement('canvas'); c.width = Math.floor(bitmap.width * scale); c.height = Math.floor(bitmap.height * scale);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(bitmap, 0, 0, c.width, c.height); bitmap.close();
      await api(url, { method: 'PUT', body: await new Promise(done => c.toBlob(done, 'image/jpeg', 0.9)) });
    } catch (e) { console.warn('[slides] picture', n, e.message); }
  }
}

// 2.113: an attached recording is written down on this computer, like dictation, and goes to the model as text.
const AUDIO_EXT = /\.(mp3|m4a|m4b|wav|ogg|oga|opus|flac|aac|webm|weba|wma|amr|aiff?)$/i;
const isAudio = f => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name);
const MAX_AUDIO_BYTES = 300 * 1048576, MAX_AUDIO_HOURS = 3;
let scanOffer = null;      // 2.214: the line that offers Scan to CAD beside the first scan that is attached (null: none)
let needListening = '';   // a recording that could not be written down, because listening is not set up
const clock = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };
async function writeDown(file, slot) {
  const rate = SOUND_RATE, gone = () => { if (slot.abort.signal.aborted) throw new Error('Cancelled.'); };
  const sound = await openSound(file); gone();
  if (sound.duration > MAX_AUDIO_HOURS * 3600) throw new Error(`${file.name} is too long (max ${MAX_AUDIO_HOURS} hours).`);
  const total = clock(sound.duration), lines = [];
  let pcm = new Float32Array(0), at = 0;                       // sound not written down yet, and where it starts
  while (sound.parts.length || pcm.length) {
    if (sound.parts.length && pcm.length < rate * 28) {
      const more = await sound.parts.shift()(), both = new Float32Array(pcm.length + more.length);
      both.set(pcm); both.set(more, pcm.length); pcm = both; gone();
      continue;
    }
    slot.reading = `Listening ${clock(at / rate)} / ${total}`; drawAttachments();
    const part = pcm.subarray(0, pcm.length > rate * 28 ? quietPlace(pcm.subarray(0, rate * 28), rate) : pcm.length);
    // (Not trimSilence: it is for one voice close to a microphone, and cut away a quiet speaker next to a loud one.)
    if (part.length >= rate * 0.3 && part.some(v => Math.abs(v) > 0.004)) {
      const r = await getJson('/api/transcribe', { method: 'POST', signal: slot.abort.signal, body: JSON.stringify({ wav: wavBase64(part, rate), file: true }) });
      const text = (r.text || '').trim(), last = lines[lines.length - 1];
      // One time stamp a minute is enough to find a place, and costs little.
      if (text && last && at / rate - last.at < 60) last.text += ` ${text}`;
      else if (text) lines.push({ at: at / rate, text });
    }
    gone();
    at += part.length; pcm = pcm.subarray(part.length);
  }
  if (!lines.length) throw new Error(`No words were heard in ${file.name}.`);
  return `[Recording, ${total} long, written down by speech recognition: some words may be misheard]\n\n${lines.map(l => `[${clock(l.at)}] ${l.text}`).join('\n\n')}`;
}
// Where to cut a long recording: the quietest 0.3 s of the last 8 s, so that no word is cut in two.
function quietPlace(pcm, rate) {
  const step = rate * 0.1, energy = [];
  const from = pcm.length - rate * 8;
  for (let i = from; i + step <= pcm.length; i += step) { let sum = 0; for (let j = i; j < i + step; j++) sum += pcm[j] * pcm[j]; energy.push(sum); }
  let best = 1;
  for (let k = 1; k < energy.length - 1; k++) if (energy[k - 1] + energy[k] + energy[k + 1] < energy[best - 1] + energy[best] + energy[best + 1]) best = k;
  return from + best * step + step / 2;
}

async function addFiles(files) {
  needListening = '';
  for (const f of [...files]) {
    if (isImage(f)) {
      if (pending.filter(p => p.kind === 'image').length >= MAX_IMAGES) { flashHint(`At most ${MAX_IMAGES} images per message.`); continue; }
      try { pending.push({ kind: 'image', dataUrl: await prepareImage(f) }); } catch (e) { flashHint(e.message); }
    } else if (isText(f)) {
      if (pending.filter(p => p.kind === 'file').length >= MAX_FILES) { flashHint(`At most ${MAX_FILES} files per message.`); continue; }
      if (f.size > MAX_FILE_CHARS * 4) { flashHint(`${f.name} is too big (over about ${MAX_FILE_CHARS / 1000}k characters).`); continue; }
      const text = await f.text();
      if (text.includes('\u0000')) { flashHint(`${f.name} is not a text file.`); continue; }
      if (text.length > MAX_FILE_CHARS) { flashHint(`${f.name} is too long (max ${MAX_FILE_CHARS / 1000}k characters).`); continue; }
      pending.push({ kind: 'file', name: f.name, text });
    } else if (OFFICE_EXT.test(f.name)) {
      // PDF, Word, Excel and PowerPoint: the Core reads the text out, then it is attached like a text file.
      if (pending.filter(p => p.kind === 'file').length >= MAX_FILES) { flashHint(`At most ${MAX_FILES} files per message.`); continue; }
      if (f.size > 40 * 1024 * 1024) { flashHint(`${f.name} is too large (max 40 MB).`); continue; }
      const slot = { kind: 'file', name: f.name, text: '', reading: true };
      pending.push(slot); drawAttachments();
      try {
        const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('could not read the file')); r.readAsDataURL(f); });
        const out = await getJson('/api/extract', { method: 'POST', body: JSON.stringify({ name: f.name, data }) });
        await shrinkSlidePictures(out.pics);
        slot.text = out.text; slot.reading = false; drawAttachments();
        if (out.note) flashHint(`${f.name}: ${out.note}.`);
      } catch (e) { dropPending(slot); flashHint(e.message); }
    } else if (isAudio(f)) {
      if (pending.filter(p => p.kind === 'file').length >= MAX_FILES) { flashHint(`At most ${MAX_FILES} files per message.`); continue; }
      if (f.size > MAX_AUDIO_BYTES) { flashHint(`${f.name} is too large (max ${MAX_AUDIO_BYTES / 1048576} MB).`); continue; }
      const listener = await getJson('/api/listen').catch(() => null);
      if (listener && !listener.installed) { needListening = f.name; drawAttachments(); continue; }
      const slot = { kind: 'file', name: f.name, text: '', reading: 'Opening…', abort: new AbortController() };
      pending.push(slot); drawAttachments();
      try { slot.text = await writeDown(f, slot); slot.reading = false; }
      catch (e) { if (dropPending(slot)) flashHint(e.message, 8000); }
    } else if (CAD_EXT.test(f.name)) {
      // 2.37: STL, STEP, 3MF…: saved in the Parts folder; the model gets where it is (and an STL's size), not the bytes.
      if (pending.filter(p => p.kind === 'file').length >= MAX_FILES) { flashHint(`At most ${MAX_FILES} files per message.`); continue; }
      if (f.size > 250 * 1024 * 1024) { flashHint(`${f.name} is too large (max 250 MB).`); continue; }
      const slot = { kind: 'file', name: f.name, text: '', reading: true, sizeLabel: f.size < 1048576 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1048576).toFixed(1)} MB` };
      pending.push(slot); drawAttachments();
      try {
        // 2.81: the file itself, not base64 in JSON (up to 250 MB)
        const out = await getJson(`/api/cadfile?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
        slot.text = out.text; slot.reading = false;
        if (out.offer && !scanOffer) scanOffer = scanNote(out.offer);
        drawAttachments();
      } catch (e) { dropPending(slot); drawAttachments(); flashHint(e.message); }
    } else {
      flashHint(`${f.name}: only images, documents, recordings, text, code and 3D/CAD files (STL, STEP, 3MF, OBJ) can be added.`);
    }
  }
  drawAttachments();
  input.focus();
}

let sendWhenRead = null;
function checkWaitingSend() {
  const w = sendWhenRead; if (!w) return;
  const same = input.value.trim() === w.text && (state.current && state.current.id) === w.chat && pending.length === w.items.length && pending.every((p, i) => p === w.items[i]);
  if (same && pending.some(p => p.reading)) return;
  sendWhenRead = null;
  if ($('hint').textContent.startsWith('Sending as soon')) clearHint();
  if (same) $('ask').requestSubmit();
}
// 2.214: Scan to CAD is an add-on. It is offered where the scan was attached; "Not now" is remembered (the chat still offers it when a CAD
// part of a scan is asked for). The line is one element, so that its progress stays when the files beside it are drawn again.
function scanNote(o) {
  const note = el('div', 'att-note scan-note'), text = el('span', null, `Scan to CAD builds an editable CAD part from a scan (${o.size.replace(/^about /, 'about ')}, once).`);
  const add = el('button', 'link-btn', 'Add Scan to CAD'), no = el('button', 'link-btn', 'Not now'); add.type = no.type = 'button';
  const end = () => { scanOffer = null; drawAttachments(); };
  no.addEventListener('click', () => { getJson('/api/settings', { method: 'PUT', body: JSON.stringify({ scanOffered: true }) }).catch(() => {}); end(); });
  add.addEventListener('click', async () => {
    no.remove(); const here = inlineJob(add); here.set('Starting…', null); let failed = null;
    try {
      await stream('/api/tools/install', { id: o.id }, ev => {
        if (ev.type === 'progress') here.set(ev.total ? `${ev.text.replace(/…$/, '')} ${Math.round(ev.done / ev.total * 100)}%` : ev.text, ev.total ? ev.done / ev.total : null);
        if (ev.type === 'error') failed = ev.message;
      });
    } catch (e) { failed = e.message; }
    if (failed) return here.done(failed, true);
    note.textContent = ''; note.append(el('span', 'good-text', 'Scan to CAD is added. Ask for a CAD part from the scan.'));
    setTimeout(() => { if (scanOffer === note) end(); }, 8000);
  });
  note.append(text, add, no); return note;
}
function drawAttachments() {
  queueMicrotask(checkWaitingSend);
  const box = $('attachments'); box.textContent = '';
  if (typeof updateSend === 'function') updateSend();
  box.hidden = !pending.length && !needListening;
  pending.forEach((p, i) => {
    const t = el('div', 'att' + (p.kind === 'file' ? ' att-file' : ''));
    if (p.kind === 'image') {
      const img = el('img'); img.src = p.dataUrl; img.alt = 'Image to send';
      img.addEventListener('click', () => openViewer(p.dataUrl));
      t.append(img);
    } else t.append(p.reading ? fileChip(p.name, null, p.reading === true ? 'Reading…' : p.reading) : fileChip(p.name, p.text.length, p.sizeLabel || null, () => showTextPanel(p.name, p.text)));
    const x = el('button', 'att-x', '\u2715'); x.type = 'button'; x.title = 'Remove';
    x.addEventListener('click', () => { if (p.abort) p.abort.abort(); dropPending(p); drawAttachments(); });
    t.append(x); box.append(t);
  });
  if (needListening) {
    const note = el('div', 'att-note');
    note.append(el('span', null, `${needListening} can be added once listening is set up (about 400 MB, once). It writes recordings down on this computer.`));
    const b = el('button', 'link-btn', 'Set up listening'); b.type = 'button';
    b.addEventListener('click', () => { needListening = ''; drawAttachments(); openSetup('voice'); });
    note.append(b); box.append(note);
  }
  if (scanOffer && pending.some(p => p.kind === 'file' && /\.(stl|obj)$/i.test(p.name))) box.append(scanOffer);
  // 2.43: a new part in a chat that already worked on another one. One long chat with two scans left Qwen4 too little
  // room (a test: the second part was never built, while the same part in its own chat was exact). Offer a fresh chat.
  const names = pending.filter(p => p.kind === 'file' && CAD_EXT.test(p.name)).map(p => p.name);
  const earlier = names.length && state.current && [...$('log').querySelectorAll('.msg.user')].some(m => (m._cad || []).some(n => !names.includes(n)));
  if (earlier) {
    const note = el('div', 'att-note');
    note.append(el('span', null, 'This chat already worked on another part. The model has more room for this one in a new chat.'));
    const b = el('button', 'link-btn', 'Move to a new chat'); b.type = 'button';
    b.addEventListener('click', () => { newChat(); drawAttachments(); });
    note.append(b); box.append(note);
  }
}

function flashHint(text, ms = 4000) {
  // 2.127: Setup lies over the line under the message box, so what happened there was never seen.
  if (!$('setup').hidden || Library.isOpen()) { const n = $(Library.isOpen() ? 'lib-note' : 'setup-note'); n.textContent = n.title = text; clearTimeout(flashHint.s); flashHint.s = setTimeout(() => { n.textContent = n.title = ''; }, Math.max(ms, 5000)); return; }
  const h = $('hint');
  h.textContent = text; h.classList.add('warn');
  clearTimeout(flashHint.t); flashHint.t = setTimeout(clearHint, ms);
}
function clearHint() { const h = $('hint'); clearTimeout(flashHint.t); h.innerHTML = HINT; h.classList.remove('warn'); }

$('attach').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; input.focus(); });
$('file').addEventListener('cancel', () => input.focus());
document.addEventListener('paste', e => {
  const has = t => !!(e.clipboardData && e.clipboardData.getData(t).trim());
  let files = [...(e.clipboardData && e.clipboardData.files || [])];
  // 2.180.1: cells from Excel and text from Word come with a picture of themselves: the text is what is meant.
  if (files.every(f => f.type.startsWith('image/')) && has('text/plain') && has('text/html')) files = [];
  if (files.length) { e.preventDefault(); addFiles(files); return; }
  // 2.27.1: a long pasted text becomes a "Pasted text" chip (like an attached file) instead of filling the box;
  // what you type stays your message. A click on the chip shows the whole text.
  if (e.target !== input) return;
  const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
  if (text.length < PASTE_CHIP_CHARS && text.split('\n').length < PASTE_CHIP_LINES) return;
  e.preventDefault();
  if (text.length > 200000) { flashHint('That text is too long to send (at most 200,000 characters).'); return; }
  if (pending.filter(p => p.kind === 'file').length >= 5) { flashHint('At most 5 files or pasted texts per message.'); return; }
  const taken = new Set(pending.map(p => p.name));
  let name = 'Pasted text.txt'; for (let n = 2; taken.has(name); n++) name = `Pasted text ${n}.txt`;
  pending.push({ kind: 'file', name, text: text.replace(/\r\n/g, '\n'), pasted: true });
  drawAttachments(); input.focus();
});
const PASTE_CHIP_CHARS = 4000, PASTE_CHIP_LINES = 100;
// The whole text of a file or pasted text in a message: the side panel shows it.
async function openFileText(node, f, n) {
  if (f.text != null && !/^\[doc:[0-9a-f]{12}\]/.test(f.text)) return showTextPanel(f.name, f.text);
  if (!state.current || !node.dataset.id) return flashHint('The full text is not available here.');
  try { const r = await getJson(`/api/chats/${state.current.id}/messages/${node.dataset.id}/files/${n}`); showTextPanel(r.name, r.text); }
  catch (e) { flashHint(e.message); }
}
function showTextPanel(name, text) {
  leavePanel();
  const pane = $('panel'); pane.dataset.mode = 'text';
  $('panel-title').textContent = PASTED.test(name) ? `${name.replace(/\.txt$/, '')} · ${text.length.toLocaleString('en-US')} characters` : name;
  $('panel-reload').hidden = true; $('panel-back').hidden = true;
  const body = $('panel-body'); body.textContent = '';
  body.append(el('pre', 'text-view', text));
  pane.hidden = false; document.body.classList.add('with-panel');
}
let dragDepth = 0;
document.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; $('drop').hidden = false; } });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
// 2.180.1: text dragged to a box is written there, as in other programs. Anywhere else a drop does nothing (a link would open over Oakbloom).
const dropsText = e => ![...e.dataTransfer.types].includes('Files') && e.target.closest && !!e.target.closest('textarea, input');
document.addEventListener('dragover', e => { if (!dropsText(e)) e.preventDefault(); });
document.addEventListener('drop', e => { if (dropsText(e)) return; e.preventDefault(); dragDepth = 0; $('drop').hidden = true; addFiles(e.dataTransfer.files); });

// ---------- composer ----------
const input = $('input');
// The box grows with its text up to 45 % of the window (at most 420 px, at least five lines), then the text scrolls inside it.
function autosize() {
  const box = input.parentElement, most = Math.round(Math.max(120, Math.min(420, innerHeight * 0.45)));
  box.style.minHeight = box.offsetHeight + 'px';   // stays put while the text is measured, or the chat above it jumps
  input.style.height = 'auto';
  const need = input.scrollHeight;
  input.style.height = Math.min(need, most) + 'px';
  // A scroll bar only once the text is taller than the box can grow (otherwise Windows shows empty arrows).
  input.style.overflowY = need > most ? 'auto' : 'hidden';
  box.style.minHeight = '';
}
// The lines break anew when the box gets another width (the window, the side list or the panel changed).
let inputWidth = 0;
new ResizeObserver(() => { if (input.offsetWidth !== inputWidth) { inputWidth = input.offsetWidth; autosize(); } }).observe($('ask'));
window.addEventListener('resize', autosize);
function updateSend() {
  const some = !!input.value.trim() || pending.length > 0;
  $('send').disabled = !some || pending.some(p => p.reading);
  // While an answer is being written, Send shows next to Stop as soon as there is something to send (2.33).
  const hide = state.busy && !some;
  if ($('send').hidden !== hide) { $('send').hidden = hide; fitChips(); }
  $('send').title = state.busy ? 'Send when this answer is done' : 'Send';
}
input.addEventListener('input', () => { autosize(); updateSend(); checkWaitingSend(); });
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); }
});
function setBusy(b, background) {
  state.busy = b && !background;
  $('stop').hidden = !b;
  updateSend(); drawQueued();
  document.body.classList.toggle('busy', !!b);
  input.disabled = false;
}
$('new').addEventListener('click', () => { document.body.classList.remove('side-open'); leaveSetup(); newChat(); });
// Narrow windows: the menu button shows the chat list over the chat; choosing a chat or clicking outside closes it.
for (const id of ['menu', 'setup-menu']) $(id).addEventListener('click', e => { e.stopPropagation(); document.body.classList.toggle('side-open'); });
document.addEventListener('click', e => {
  if (!document.body.classList.contains('side-open')) return;
  if (!e.target.closest('aside#side') || e.target.closest('.chat:not(.project) .name, #side-setup button')) document.body.classList.remove('side-open');
});
$('stop').addEventListener('click', () => { if (state.current) { state.stopped = state.current.id; api(`/api/chats/${state.current.id}/stop`, { method: 'POST' }); } });

// Streams one answer from the Core into a turn. Used by send, edit and regenerate, and by follow() for an
// answer that is already being written. Looking at another chat only disconnects this window: the answer
// keeps going in the Core, and coming back replays it.
async function consume(r, turn, chatId, userNode, ctrl) {
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!chunk.startsWith('data: ')) continue;
      let ev; try { ev = JSON.parse(chunk.slice(6)); } catch { continue; }
      if (ctrl.signal.aborted) return;
      if (ev.type === 'gone') return true;
      if (ev.type === 'end') return;
      if (ev.type === 'user' && userNode) { userNode.dataset.id = ev.id; if (userNode._edited) loadVersions(chatId); }
      handle(turn, ev, chatId);
    }
  }
  if (!ctrl.signal.aborted) throw new Error('it stopped before the answer was finished. Continue goes on with it when Oakbloom is back.');   // 2.215: before, the text just ended there
}
function detachStream() {
  if (state.stream) { state.stream.ctrl.abort(); state.stream = null; }
}
async function runStream(start, turn, chatId, userNode, refused) {
  detachStream();
  const ctrl = new AbortController();
  state.stream = { chatId, ctrl };
  stick = true; keepScrolled();
  state.stopped = null;
  setBusy(true);
  let gone = false;
  try {
    const r = await start(ctrl.signal);
    if (!r.ok || !r.body) { const why = (await r.json().catch(() => ({}))).error || `HTTP ${r.status}`; turn.setStatus(''); if (refused) refused(why); else turn.error(why); return; }
    gone = !!await consume(r, turn, chatId, userNode, ctrl);
  } catch (err) {
    if (!ctrl.signal.aborted) { turn.error(`Lost contact with Oakbloom: ${err.message}`); state.lost = chatId; }
  } finally {
    if (ctrl.signal.aborted) return;          // the window moved to another chat; the answer goes on in the Core
    if (state.stream && state.stream.ctrl === ctrl) state.stream = null;
    turn.flush(); turn.setStatus(''); turn.endThinking(); turn.stopLive();
    setBusy(false); if (state.current && state.current.id === chatId) state.current.running = false;
    refreshActions();
    loadChats();
    // 2.180.1: the answer got done just before the window asked for it: the chat was left without its last answer.
    if (gone) { if (state.current && state.current.id === chatId) pickChat(chatId); }
    else if (state.current && state.current.id === chatId) { input.focus(); sendQueued(chatId, state.stopped === chatId || !!turn.root.querySelector('.error')); }
  }
}
function streamAnswer(url, body, turn, chatId, userNode, refused) {
  return runStream(signal => api(url, { method: 'POST', body: JSON.stringify(body), signal }), turn, chatId, userNode, refused);
}
// An answer that is being written while the window was elsewhere (or before a reload): show what has
// happened so far and follow the rest.
function follow(chatId) {
  const turn = makeTurn(); log.append(turn.root);
  turn.setStatus('Working…');
  return runStream(signal => api(`/api/chats/${chatId}/live`, { signal }), turn, chatId);
}

// 2.33: a message sent while an answer is being written waits, one per chat, and goes when the answer is done.
// After Stop or an error it goes back to the message box instead, so nothing is sent that no longer fits.
function drawQueued() {
  const q = state.current && queued.get(state.current.id), box = $('queued');
  box.textContent = ''; box.hidden = !q;
  if (!q) return;
  const n = q.items.length;
  const text = el('span', 'q-text', [q.text.replace(/\s+/g, ' '), n ? `${n} file${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')); text.title = q.text;
  const edit = el('button', '', 'Edit'), drop = el('button', '', 'Remove'); edit.type = drop.type = 'button';
  edit.addEventListener('click', () => { unqueue(state.current.id); input.focus(); });
  drop.addEventListener('click', () => { queued.delete(state.current.id); drawQueued(); input.focus(); });
  box.append(el('span', 'q-label', 'Sent after this answer:'), text, edit, drop);
}
function unqueue(chatId) {                       // back into the message box, before anything typed since
  const q = queued.get(chatId); if (!q) return;
  queued.delete(chatId);
  input.value = [q.text, input.value].filter(s => s.trim()).join('\n'); pending = [...q.items, ...pending];
  drawAttachments(); drawQueued(); autosize(); updateSend();
}
function sendQueued(chatId, back) {
  const q = queued.get(chatId); if (!q) return;
  if (back || !$('model').value) { unqueue(chatId); flashHint('Your waiting message was not sent. It is back in the message box.'); return; }
  // What is being typed or attached right now stays in the box.
  const typed = input.value, items = pending;
  queued.delete(chatId); drawQueued();
  input.value = q.text; pending = q.items;
  $('ask').requestSubmit();
  input.value = typed; pending = items; drawAttachments(); autosize(); updateSend();
}

let sendExtra = null;                             // sent along with the next message (a yes on an install card)
$('ask').addEventListener('submit', async e => {
  e.preventDefault();
  const text = input.value.trim();
  let model = $('model').value;
  if (!text && !pending.length) return;
  // 2.127: sent by itself once the files are read, unless the message, the files or the chat changed meanwhile.
  if (pending.some(p => p.reading)) { sendWhenRead = { text, items: [...pending], chat: state.current && state.current.id }; flashHint('Sending as soon as the attached files are read…', 6e5); return; }
  if (state.busy) {
    if (!state.current) return;
    const q = queued.get(state.current.id) || { text: '', items: [] };
    queued.set(state.current.id, { text: [q.text, text].filter(Boolean).join('\n'), items: [...q.items, ...pending] });
    input.value = ''; pending = []; drawAttachments(); drawQueued(); autosize(); updateSend();
    return;
  }
  if (!model) { await loadModels(); model = $('model').value; if (!model) { flashHint('The message was not sent: there is no model yet. Open "Setup" to download one.', 8000); return; } }

  if (!state.current) {
    if (state.creating) return;   // Enter pressed twice
    state.creating = true;
    try { state.current = await getJson('/api/chats', { method: 'POST', body: JSON.stringify({ model, project: state.newProject || undefined }) }); }
    catch (err) { flashHint(`The message was not sent: ${err.message}`); return; }
    finally { state.creating = false; }
    state.newProject = null;
    $('title').textContent = state.current.title;
  }
  const chatId = state.current.id;
  const extra = sendExtra; sendExtra = null;
  log.querySelectorAll('.install-card').forEach(c => c.answered());
  const imgs = pending.filter(p => p.kind === 'image').map(p => p.dataUrl);
  const files = pending.filter(p => p.kind === 'file').map(p => ({ name: p.name, text: p.text }));
  pending = []; drawAttachments();
  input.value = ''; autosize(); updateSend();
  $('empty').hidden = true;
  const bubble = userBubble(text, imgs.map(url => ({ url })), files);
  log.append(bubble);
  const turn = makeTurn(); log.append(turn.root);
  turn.setStatus(imgs.length ? 'Looking at the image' + (imgs.length > 1 ? 's' : '') + '…' : files.length ? 'Reading the file' + (files.length > 1 ? 's' : '') + '…' : 'Reading your message…');
  loadChats();
  await streamAnswer(`/api/chats/${chatId}/messages`, { content: text, model, webSearch: $('web').checked, research: $('research').checked, computer: $('pc').checked, images: imgs, files, talk: talk.on, thinking: state.thinking, ...extra }, turn, chatId, bubble);
});

// Ask for a new version of the last answer.
async function regenerate() {
  if (state.busy || !state.current) return;
  const model = $('model').value; if (!model) return;
  const turns = log.querySelectorAll('.msg.ai');
  const last = turns[turns.length - 1];
  if (last) last.remove();
  const turn = makeTurn(); log.append(turn.root);
  turn.setStatus('Writing a new answer…');
  await streamAnswer(`/api/chats/${state.current.id}/regenerate`, { model, webSearch: $('web').checked, research: $('research').checked, computer: $('pc').checked, thinking: state.thinking }, turn, state.current.id);
  if (state.current) loadVersions(state.current.id);
}

// 2.26: go on with a stopped (or failed) answer, in the same answer.
async function continueAnswer() {
  if (state.busy || !state.current) return;
  const model = $('model').value; if (!model) return;
  // 2.215: Oakbloom was gone for a moment: the chat is read again first, so that the answer goes on from the text that was kept.
  if (state.lost === state.current.id) {
    try { await openChat(state.current.id); } catch (e) { flashHint(e.message); return; }
    state.lost = null;
    if (state.busy || !log.querySelector('.msg.ai .act-label')) return;   // it is still being written, or it is whole
  }
  const turns = log.querySelectorAll('.msg.ai');
  const last = turns[turns.length - 1];
  let turn = last && last._turn;
  if (!turn) { turn = makeTurn(); log.append(turn.root); }
  turn.resume();
  turn.root.querySelector('.actions').textContent = '';
  turn.setStatus('Continuing…');
  await streamAnswer(`/api/chats/${state.current.id}/continue`, { model, webSearch: $('web').checked, research: $('research').checked, computer: $('pc').checked, thinking: state.thinking }, turn, state.current.id);
}

// Edit one of your messages: a new version of the chat starts there, and the one before is kept (‹ 1/2 ›). text: what stood in the box before.
function startEdit(node, text) {
  if (state.busy || node.classList.contains('editing')) return;
  node.classList.add('editing');
  const box = el('div', 'edit-box');
  const ta = el('textarea', 'edit-input'); ta.value = text ?? node._text; ta.rows = Math.min(10, Math.max(2, ta.value.split('\n').length));
  const note = el('div', 'edit-note', node.nextElementSibling ? 'A new version starts from here. The one you see now is kept.' : '');
  const cancel = el('button', 'btn-quiet', 'Cancel'); cancel.type = 'button';
  const save = el('button', 'btn-main', 'Send'); save.type = 'button';
  const bar = el('div', 'edit-bar'); bar.append(note, cancel, save);
  box.append(ta, bar);
  const body = node.querySelector('.body');
  if (body) body.hidden = true;
  node.querySelector('.actions').hidden = true;
  node.append(box); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  const close = () => { box.remove(); if (body) body.hidden = false; node.querySelector('.actions').hidden = false; node.classList.remove('editing'); };
  cancel.addEventListener('click', close);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save.click(); }
  });
  save.addEventListener('click', async () => {
    const text = ta.value.trim();
    const model = $('model').value;
    const hasMedia = node.querySelector('.thumbs, .files');
    if ((!text && !hasMedia) || !model || state.busy) return;
    close();
    // take away everything after this message, then show the edited text (2.207: all of it comes back when the edit is refused)
    const was = [...log.children], old = node._text; let no = '';
    while (node.nextElementSibling) node.nextElementSibling.remove();
    node._text = text; node._edited = true;
    let b = node.querySelector('.body');
    if (text) { if (!b) { b = el('div', 'body'); node.insertBefore(b, node.querySelector('.actions')); } b.textContent = text; } else if (b) b.remove();
    node.querySelector('.actions').textContent = '';
    const turn = makeTurn(), chat = state.current.id; log.append(turn.root);
    turn.setStatus('Reading your message…');
    await streamAnswer(`/api/chats/${chat}/messages/${node.dataset.id}/edit`, { content: text, model, webSearch: $('web').checked, research: $('research').checked, computer: $('pc').checked, thinking: state.thinking }, turn, chat, node, why => { no = why; });
    if (no && state.current && state.current.id === chat) {
      node._text = old; b = node.querySelector('.body');
      if (old) { if (!b) { b = el('div', 'body'); node.insertBefore(b, node.querySelector('.actions')); } b.textContent = old; } else if (b) b.remove();
      log.replaceChildren(...was); refreshActions();
      startEdit(node, text); flashHint(`The message was not changed: ${no}`, 8000); return;
    }
    if (state.current) loadVersions(state.current.id);
  });
}

// ---------- chat search ----------
let searchTimer = 0;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadChats, 200); });
$('search').addEventListener('keydown', e => { if (e.key === 'Escape') { $('search').value = ''; loadChats(); input.focus(); } });
// 2.129: keyboard shortcuts (listed in Setup → General, which Ctrl+/ opens).
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
  const k = e.key.toLowerCase();
  const go = k === 'k' && !e.shiftKey ? () => { leaveSetup(); if (innerWidth <= 760) document.body.classList.add('side-open'); $('search').focus(); $('search').select(); }
    : k === 'o' && e.shiftKey ? () => { document.body.classList.remove('side-open'); leaveSetup(); newChat(); }
    : k === ',' ? () => { if ($('setup').hidden) openSetup(); else closeSetup(); }
    : k === 'u' && !e.shiftKey ? () => { leaveSetup(); $('file').click(); }
    : k === '.' ? () => { if (!$('stop').hidden) $('stop').click(); }
    : k === '/' ? () => { openSetup('general'); $('keys-card').scrollIntoView({ block: 'nearest' }); } : null;
  if (go) { e.preventDefault(); go(); }
});
// Arrow up in an empty message box: edit the last message.
input.addEventListener('keydown', e => {
  if (e.key !== 'ArrowUp' || e.shiftKey || e.ctrlKey || e.altKey || input.value || pending.length || state.busy) return;
  const last = [...log.querySelectorAll('.msg.user')].pop();
  if (last && last.dataset.id) { e.preventDefault(); startEdit(last); last.scrollIntoView({ block: 'nearest' }); }
});

function handle(turn, ev, chatId) {
  switch (ev.type) {
    case 'title': if (state.current && state.current.id === chatId) { state.current.title = ev.title; $('title').textContent = ev.title; } loadChats(); break;
    case 'status': turn.setStatus(ev.text); break;
    case 'summary': if (state.current && state.current.id === chatId) {
      Object.assign(state.current, { summary: ev.summary, summary_upto: ev.upto });
      const after = [...log.querySelectorAll('.msg.user')].find(n => Number(n.dataset.id) > ev.upto) || [...log.querySelectorAll('.msg.user')].pop();
      placeDivider(ev.summary, after);
    } break;
    case 'llama': loadModels(); break;
    case 'round': turn.newRound(); if (ev.round > 1) turn.setStatus('Reading the results…'); break;
    // The model got stuck repeating itself: its broken output of this round is taken away.
    case 'discard':
      // 2.127: only what was added since Continue goes, not the stopped answer it was added to.
      if (turn.base && turn.text) { if (turn.think) turn.think.remove(); turn.think = null; turn.textSrc = turn.base; turn.flush(); turn.keepText = turn.joining = true; break; }
      if (turn.think) turn.think.remove(); if (turn.text) turn.text.remove(); turn.newRound(); break;
    case 'thinking': turn.setStatus(''); turn.addThinking(ev.text); break;
    case 'text': turn.setStatus(''); turn.addText(ev.text); break;
    case 'mended': if (turn.text) { turn.textSrc = ev.text; turn.flush(); } break;        // a number copied wrong into a table (2.210)
    case 'speed': turn.setSpeed(ev, true); break;
    case 'stats': turn.flush(); turn.setSpeed(ev.stats); break;
    case 'partFiles': turn.partFiles(ev.files); break;
    case 'buildShot': turn.buildShot(ev); break;
    case 'window': turn.windowNote(ev); break;
    case 'approve': turn.approve(ev, chatId); break;
    case 'approved': turn.approved(ev); break;
    case 'step': if (!ev.progress) turn.setStatus(ev.status === 'running' && !isPicture(ev.name) ? ev.label + '…' : ''); turn.step(ev); break;
    case 'stopped': turn.dropPictures(); turn.flush(); turn.setStatus(''); turn.endThinking(); turn.stopLive(); turn.error('Stopped.', true); break;
    case 'error': turn.dropPictures(); turn.setStatus(''); turn.endThinking(); turn.stopLive(); turn.error(ev.message); if (/not a chat model|not on this computer any more/.test(ev.message)) loadModels(); break;
    case 'done': turn.flush(); turn.setStatus(''); turn.setSpeed(ev.stats); break;
    case 'answered': state.answeredAt = Date.now(); break;
    case 'thinking-info': state.thinkInfo[ev.model] = ev.info; syncThinking(); break;
  }
}

// ---------- start ----------
(async () => {
  try {
    state.settings = await getJson('/api/settings');
    if (!state.current) { state.thinking = state.settings.thinking || 'default'; syncThinking(); }
    refreshVoiceState();
    // Closing the window ends Oakbloom after a while (see core.js); this says "still here". If the Core has
    // gone (stopped, or the computer slept too long), say so plainly instead of failing at the next message.
    // 401 (2.34.2): another Oakbloom answers (uninstalled and installed again while this window was open): this window is dead too.
    // 2.39: plus a connection that stays open while this window is open (survives frozen timers).
    // 2.101: it also says which chat is open, so a program that chat works with keeps running while you look at it.
    (function presence() {
      const open = () => (state.current && state.current.id) || '';
      const chat = open(), ac = new AbortController();
      const watch = setInterval(() => { if (open() !== chat) ac.abort(); }, 2000);
      api('/api/presence' + (chat ? `?chat=${encodeURIComponent(chat)}` : ''), { signal: ac.signal }).then(async r => { if (!r.ok || !r.body) throw new Error(); const rd = r.body.getReader(); while (!(await rd.read()).done); })
        .catch(() => {}).finally(() => { clearInterval(watch); setTimeout(presence, ac.signal.aborted ? 0 : 5000); });
    })();
    let misses = 0;
    setInterval(() => api('/api/alive', { method: 'POST' }).then(r => { misses = 0; if (r.ok) $('gone').hidden = true; else if (r.status === 401) $('gone').hidden = false; })
      .catch(() => { if (++misses >= 2) $('gone').hidden = false; }), 30 * 1000);
  } catch (e) {
    $('foot').textContent = /unauthorized/.test(e.message) ? 'Key missing: start Oakbloom from its ' + (LINUX ? 'icon in the app grid.' : 'shortcut.') : e.message;
    $('foot').className = 'foot bad';
    return;
  }
  $('web').checked = state.settings.webSearch !== false;
  $('research').checked = state.settings.research === true; syncResearch();
  loadWorkspace(); syncPc(state.current && state.current.place === 'computer');
  await Promise.all([loadModels(), loadChats()]);
  if (!state.models.length && !llamaTried) await startLlama();   // the Core starts the engine; this only covers a failed start
  if (window.oakbloomFirstRun) window.oakbloomFirstRun();
  updateSend();
  input.focus();
})();

// ---------- speaking instead of typing ----------
// The microphone records in this window; the recording is turned into 16 kHz mono WAV pieces of at most
// 28 seconds and sent to the Core, where whisper.cpp writes down what was said (2.81: KB-Whisper for Swedish,
// Whisper small for other languages, Silero leaves out silence; core/lib/listen.js). The text
// lands in the message box, so you can check it before sending. Nothing leaves this computer.
const MAX_REC = 180;   // seconds per recording
const mic = { rec: null, stream: null, chunks: [], started: 0, timer: 0, cancelled: false, busy: false };
function micHint(text, kind) { const h = $('hint'); h.textContent = text; h.className = 'hint' + (kind ? ' ' + kind : ''); }
function micReset() { $('mic').classList.remove('on', 'working'); $('mic').disabled = false; $('hint').className = 'hint'; clearHint(); }
$('mic').addEventListener('click', () => (mic.rec ? stopRecording(false) : startRecording()));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && mic.rec) stopRecording(true); });

async function startRecording() {
  if (mic.busy || mic.asking || talk.on) return;
  mic.asking = true;   // 2.180.1: a second click while the system asks about the microphone started a second recording, which nothing stopped
  try { mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { micHint(e && e.name === 'NotAllowedError' ? (LINUX ? 'The microphone is blocked. Allow it in GNOME Settings → Privacy → Microphone.' : 'The microphone is blocked. Allow it for Oakbloom in the browser (the icon at the right of the address bar) or in Windows Settings → Privacy → Microphone.') : 'No microphone was found.', 'warn'); return; }
  finally { mic.asking = false; }
  mic.chunks = []; mic.cancelled = false;
  mic.rec = canRecord() ? new MediaRecorder(mic.stream) : plainRecorder(mic.stream);
  mic.rec.ondataavailable = e => { if (e.data && e.data.size) mic.chunks.push(e.data); };
  mic.rec.onstop = () => finishRecording();
  mic.rec.start(500);
  mic.started = Date.now();
  $('mic').classList.add('on'); $('mic').title = 'Stop and write it down (Esc cancels)';
  const tick = () => {
    const s = Math.floor((Date.now() - mic.started) / 1000);
    micHint(`● Listening ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · click the microphone when you are done · Esc cancels`, 'rec');
    if (s >= MAX_REC) stopRecording(false);
  };
  tick(); mic.timer = setInterval(tick, 500);
}
function stopRecording(cancel) {
  mic.cancelled = cancel;
  clearInterval(mic.timer);
  try { mic.rec.stop(); } catch {}
  for (const t of mic.stream.getTracks()) t.stop();
  mic.rec = null;
  $('mic').title = 'Speak instead of typing (click again to stop)';
}
async function finishRecording() {
  if (mic.cancelled || !mic.chunks.length) { micReset(); return; }
  mic.busy = true; $('mic').classList.remove('on'); $('mic').classList.add('working'); $('mic').disabled = true;
  micHint('Writing down what you said… (slower the first time)');
  try {
    const pieces = mic.chunks[0] instanceof Float32Array ? await wavPieces(plainSound(mic.chunks, mic.rate))
      : await toWavPieces(await new Blob(mic.chunks, { type: mic.chunks[0].type || 'audio/webm' }).arrayBuffer());
    if (!pieces.length) throw new Error(`Nothing was heard. Check that the right microphone is selected in ${LINUX ? 'Settings → Sound' : 'Windows'}.`);
    let text = '';
    for (let i = 0; i < pieces.length; i++) {
      if (pieces.length > 1) micHint(`Writing down what you said… (part ${i + 1} of ${pieces.length})`);
      const r = await getJson('/api/transcribe', { method: 'POST', body: JSON.stringify({ wav: pieces[i] }) });
      text += (text && r.text ? ' ' : '') + (r.text || '');
    }
    if (!text.trim()) throw new Error('No words were heard. Try again a little closer to the microphone.');
    // Insert where the cursor is (or at the end), with a space between it and any text already there.
    const v = input.value, at = input.selectionStart != null && document.activeElement === input ? input.selectionStart : v.length;
    const before = v.slice(0, at), after = v.slice(at);
    const glue = before && !/\s$/.test(before) ? ' ' : '';
    input.value = before + glue + text.trim() + (after && !/^\s/.test(after) ? ' ' : '') + after;
    input.focus(); autosize(); updateSend();
    micReset();
  } catch (e) { micReset(); micHint(e.message, 'warn'); }
  finally { mic.busy = false; }
}
// Recording (webm/opus) -> 16 kHz mono 16-bit WAV pieces of at most 28 s, as base64.
async function toWavPieces(buf) {
  const ctx = new AudioContext();
  let audio;
  try { audio = await ctx.decodeAudioData(buf); } finally { ctx.close(); }
  return wavPieces(audio);
}
async function wavPieces(audio) {
  const rate = 16000, frames = Math.ceil(audio.duration * rate);
  if (frames < rate * 0.3) return [];
  const off = new OfflineAudioContext(1, frames, rate);
  const src = off.createBufferSource(); src.buffer = audio; src.connect(off.destination); src.start();
  let pcm = (await off.startRendering()).getChannelData(0);
  // Cut long silence at the start and end (waiting a moment before speaking made the model hear nothing).
  pcm = trimSilence(pcm, rate);
  if (!pcm) return [];
  const out = [], step = rate * 28;
  for (let i = 0; i < pcm.length; i += step) {
    const part = pcm.subarray(i, Math.min(pcm.length, i + step));
    if (part.length < rate * 0.3) continue;
    out.push(wavBase64(part, rate));
  }
  return out;
}
// 2.111: without a MediaRecorder that works the sound is kept as it comes, the way talk mode does it.
// 2.186: not in Oakbloom's window on Linux. WebKitGTK says yes to every kind, and then records nothing when the encoder it picks
// (AAC) is not on the computer, as on Fedora. The plain sound needs no encoder.
const canRecord = () => { try { return !GNOMEWIN && ['audio/webm', 'audio/mp4', 'audio/ogg'].some(t => MediaRecorder.isTypeSupported(t)); } catch { return false; } };
function plainRecorder(stream) {
  const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1), me = {};
  mic.rate = ctx.sampleRate;
  node.onaudioprocess = e => me.ondataavailable({ data: Object.assign(new Float32Array(e.inputBuffer.getChannelData(0)), { size: 1 }) });
  me.start = () => { ctx.resume(); src.connect(node); node.connect(ctx.destination); };
  me.stop = () => { node.onaudioprocess = null; node.disconnect(); src.disconnect(); ctx.close(); me.onstop(); };
  return me;
}
function plainSound(chunks, rate) {
  const b = new AudioBuffer({ numberOfChannels: 1, length: chunks.reduce((n, c) => n + c.length, 0), sampleRate: rate });
  let at = 0; for (const c of chunks) { b.copyToChannel(c, 0, at); at += c.length; }
  return b;
}
function trimSilence(pcm, rate) {
  const frame = Math.round(rate * 0.03), rms = [];
  let peak = 0;
  for (let i = 0; i < pcm.length; i += frame) {
    let sum = 0; const end = Math.min(pcm.length, i + frame);
    for (let j = i; j < end; j++) sum += pcm[j] * pcm[j];
    const r = Math.sqrt(sum / Math.max(1, end - i)); rms.push(r); if (r > peak) peak = r;
  }
  if (peak < 0.004) return null;                                    // only silence or noise
  const limit = Math.max(0.006, peak * 0.08);
  let first = rms.findIndex(r => r > limit), last = rms.length - 1 - [...rms].reverse().findIndex(r => r > limit);
  const pad = Math.round(0.35 / 0.03);                              // keep a little room around the speech
  first = Math.max(0, first - pad); last = Math.min(rms.length - 1, last + pad);
  return pcm.subarray(first * frame, Math.min(pcm.length, (last + 1) * frame));
}
function wavBase64(samples, rate) {
  const b = new ArrayBuffer(44 + samples.length * 2), v = new DataView(b);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  let bin = ''; const u = new Uint8Array(b);
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- talk mode (2.17): talk back and forth, hands free ----------
// Listen → notice the end of what you said (a short pause) → write it down → send → wait for the answer →
// read it aloud → listen again. The microphone is off while the answer is read, so Oakbloom does not hear
// itself; "Interrupt" (or Space) stops the reading and listens. Everything runs on this computer.
const talk = { on: false, stream: null, ctx: null, node: null, phase: '', skip: null };
function talkStatus(phase, text) {
  talk.phase = phase;
  const bar = $('talk-bar'); bar.className = 'talk-bar ' + phase;
  $('talk-text').textContent = text;
  $('talk-skip').hidden = phase !== 'speaking';
}
$('talk').addEventListener('click', () => (talk.on ? endTalk() : startTalk()));
$('talk-end').addEventListener('click', () => endTalk());
$('talk-skip').addEventListener('click', () => { if (talk.skip) talk.skip(); });
document.addEventListener('keydown', e => {
  if (!talk.on) return;
  if (e.key === 'Escape') { e.preventDefault(); endTalk(); }
  if (e.key === ' ' && talk.phase === 'speaking' && document.activeElement !== input) { e.preventDefault(); if (talk.skip) talk.skip(); }
});

async function startTalk() {
  if (talk.on || talk.asking || mic.rec || mic.busy || mic.asking) return;
  talk.asking = true;
  try { talk.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { micHint(e && e.name === 'NotAllowedError' ? (LINUX ? 'The microphone is blocked. Allow it in GNOME Settings → Privacy → Microphone.' : 'The microphone is blocked. Allow it for Oakbloom in the browser or in Windows Settings → Privacy → Microphone.') : 'No microphone was found.', 'warn'); return; }
  finally { talk.asking = false; }
  talk.on = true; $('talk').classList.add('on'); $('talk').title = 'End talk mode (Esc)';
  $('talk-bar').hidden = false;
  if (!voiceState.installed) flashHint('Tip: download the natural voice in "Setup" → Voice for a much better voice.');
  if ($('model').value) api('/api/talk/ready', { method: 'POST', body: JSON.stringify({ model: $('model').value, webSearch: $('web').checked, chat: state.current ? state.current.id : '' }) }).catch(() => {});   // and the model
  if (voiceState.installed && !voiceState.running) api('/api/voice/warm', { method: 'POST' }).then(() => { voiceState.running = true; }).catch(() => {});   // ready before the first answer
  talkLoop();
}
function endTalk() {
  if (!talk.on) return;
  talk.on = false;
  if (talk.skip) talk.skip();
  stopSpeaking();
  try { talk.node && talk.node.disconnect(); } catch {}
  try { talk.ctx && talk.ctx.close(); } catch {}
  if (talk.stream) for (const t of talk.stream.getTracks()) t.stop();
  talk.stream = talk.ctx = talk.node = null;
  $('talk').classList.remove('on'); $('talk').title = 'Talk mode: talk back and forth, hands free';
  $('talk-bar').hidden = true;
}

async function talkLoop() {
  let pending = null;                                             // a listen started while the answer was read
  while (talk.on) {
    let text;
    try {
      const pcm = await (pending || listenOnce());
      pending = null;
      if (!talk.on) return;
      if (!pcm) continue;                                         // nothing said: listen again
      talkStatus('working', 'Writing down what you said…');
      const pieces = [];
      for (let i = 0; i < pcm.length; i += 16000 * 28) pieces.push(wavBase64(pcm.subarray(i, Math.min(pcm.length, i + 16000 * 28)), 16000));
      text = '';
      for (const w of pieces) {
        const r = await getJson('/api/transcribe', { method: 'POST', body: JSON.stringify({ wav: w }) });
        text += (text && r.text ? ' ' : '') + (r.text || '');
      }
    } catch (e) { if (!talk.on) return; endTalk(); micHint(`Talk mode stopped: ${e.message}`, 'warn'); return; }
    if (!talk.on) return;
    text = (text || '').trim();
    if (!text) { talkStatus('', 'No words were heard. Listening again…'); await new Promise(r => setTimeout(r, 900)); continue; }

    // Send it like a typed message. 2.210: the voice starts with the first sentence, while the rest is still being written.
    talkStatus('working', `Thinking… (“${text.length > 60 ? text.slice(0, 59) + '…' : text}”)`);
    input.value = text; autosize(); updateSend();
    const before = log.querySelectorAll('.msg.ai').length, sentAt = Date.now();
    $('ask').requestSubmit();
    await waitFor(() => !talk.on || (document.body.classList.contains('busy') || log.querySelectorAll('.msg.ai').length > before), 15000);
    // The answer is complete at "answered"; the chat title is made after it, and talk mode need not wait for that.
    const done = () => !document.body.classList.contains('busy') || (state.answeredAt || 0) > sentAt;
    const mine = () => { const turns = log.querySelectorAll('.msg.ai'); return turns.length > before ? turns[turns.length - 1] : null; };
    if (!voiceState.installed) await refreshVoiceState();
    const live = voiceState.installed;
    if (!live) await waitFor(() => !talk.on || done(), 30 * 60 * 1000);
    if (!talk.on) return;

    // Read it aloud, then listen again. Interrupt (or Space) stops the reading.
    let skipped = false, reading = true;
    talk.skip = () => { skipped = true; talk.skip = null; stopSpeaking(); };
    // Listen while the answer is read: talking over it stops the reading (a stricter level while it plays,
    // so the voice itself is not taken for you). What you say then becomes the next message.
    const begun = () => {
      if (!talk.on) return;
      talkStatus('speaking', 'Speaking… (just talk to interrupt)');
      pending = listenOnce({ during: () => reading, onStart: () => { if (reading && talk.skip) talk.skip(); } });
      pending.catch(() => {});
    };
    const failure = () => { const e = mine() && mine().querySelector('.error'); if (!e || skipped) return false; const msg = e.textContent; endTalk(); micHint(`Talk mode stopped: ${msg}`, 'warn'); return true; };
    if (live) {
      await speakLive(() => ({ md: mine() ? turnText(mine()) : '', done: done() }), document.createElement('button'), text, begun);
      // Interrupted while it was still writing: a plain answer ends here, one that does a job goes on to its end.
      if (skipped && talk.on && !done()) { if (!mine() || !mine().querySelector('.step')) $('stop').click(); else talkStatus('working', 'Finishing the job…'); }
      if (talk.on) await waitFor(() => !talk.on || done(), 30 * 60 * 1000);
    } else {
      if (failure()) return;
      const md = mine() ? turnText(mine()) : '';
      if (!md) { talk.skip = null; continue; }
      stopSpeaking(); begun();
      await speak(md, mine().querySelector('.act[title="Read aloud"]') || document.createElement('button'), { talk: true });
    }
    if (!skipped) await waitFor(() => !speaking || !talk.on || skipped, 30 * 60 * 1000);   // Windows' voice does not wait for its end
    reading = false; talk.skip = null;
    if (!talk.on || failure()) return;
    if (talk.on) talkStatus('listening', skipped ? 'Listening… go on' : 'Listening… just talk');
  }
}
const waitFor = (cond, ms) => new Promise(resolve => {
  const end = Date.now() + ms;
  const t = setInterval(() => { if (cond() || Date.now() > end) { clearInterval(t); resolve(); } }, 150);
});

// Records one thing said: starts when the sound rises clearly above the room's noise, ends after a pause of
// 1.3 s (or 60 s at most). Returns 16 kHz mono samples with the silence trimmed, or null.
function listenOnce({ during = () => false, onStart = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    if (!during()) talkStatus('listening', 'Listening… just talk');
    const ctx = new AudioContext(); talk.ctx = ctx;
    const src = ctx.createMediaStreamSource(talk.stream);
    const node = ctx.createScriptProcessor(2048, 1, 1); talk.node = node;
    const rate = ctx.sampleRate, frameSec = 2048 / rate;
    let done = false;
    const chunks = []; let noise = [], floor = 0, speechFrames = 0, started = false, quietFor = 0, total = 0, preroll = [];
    const finish = async keep => {
      if (done) return; done = true;
      try { node.disconnect(); src.disconnect(); } catch {}
      try { await ctx.close(); } catch {}
      if (talk.ctx === ctx) talk.ctx = talk.node = null;
      if (!keep) return resolve(null);
      try {
        const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0;
        for (const c of chunks) { all.set(c, o); o += c.length; }
        const frames = Math.ceil(all.length * 16000 / rate);
        const off = new OfflineAudioContext(1, frames, 16000);
        const buf = off.createBuffer(1, all.length, rate); buf.copyToChannel(all, 0);
        const s = off.createBufferSource(); s.buffer = buf; s.connect(off.destination); s.start();
        const pcm = trimSilence((await off.startRendering()).getChannelData(0), 16000);
        resolve(pcm && pcm.length > 16000 * 0.4 ? pcm : null);
      } catch (e) { reject(e); }
    };
    node.onaudioprocess = e => {
      if (done) return;
      if (!talk.on) return finish(false);
      const x = new Float32Array(e.inputBuffer.getChannelData(0));
      let sum = 0; for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
      const rms = Math.sqrt(sum / x.length);
      total += frameSec;
      if (total < 0.4) { noise.push(rms); return; }                   // the room's own noise level
      if (!floor) floor = noise.sort((a, b) => a - b)[Math.floor(noise.length / 2)] || 0.002;
      const strict = during();                                       // the answer is being read aloud
      const loud = rms > (strict ? Math.max(0.04, floor * 6) : Math.max(0.015, floor * 3.5));
      if (!started) {
        preroll.push(x); if (preroll.length > Math.ceil(0.5 / frameSec)) preroll.shift();   // keep the first syllable
        speechFrames = loud ? speechFrames + 1 : 0;
        if (speechFrames >= (strict ? 4 : 3)) { started = true; chunks.push(...preroll); preroll = []; $('talk-bar').classList.add('heard'); onStart(); }
        else { floor = floor * 0.98 + rms * 0.02; return; }               // follow slow changes in the room
      } else chunks.push(x);
      quietFor = loud ? 0 : quietFor + frameSec;
      $('talk-bar').classList.toggle('heard', loud);
      const said = chunks.length * frameSec;
      if (quietFor >= 1.3 || said >= 60) finish(true);
    };
    src.connect(node); node.connect(ctx.destination);
  });
}

// ---------- export a chat (2.19.2) ----------
// Markdown: the questions and answers as text (no thinking, no tool steps), saved to Downloads.
const safeFileName = t => String(t || 'Chat').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Chat';
async function exportMarkdown(id) {
  try {
    const c = await getJson(`/api/chats/${id}`);
    const when = new Date().toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
    let md = `# ${c.title}\n\n*Exported from Oakbloom AI on ${when}${c.model ? ` · ${modelName(c.model)}` : ''}*\n`;
    let joined = false;
    for (const m of c.messages || []) {
      if (m.role === 'user' && m.data && m.data.hidden) { joined = true; continue; }   // Continue: the answer goes on
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      const text = String(m.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      const files = ((m.data && m.data.files) || []).map(f => f.name).filter(Boolean);
      if (!text && !files.length) continue;
      if (joined && m.role === 'assistant') { md = md.replace(/\n$/, ''); md += joinContinued(md, text) + '\n'; joined = false; continue; }
      joined = false;
      md += `\n---\n\n**${m.role === 'user' ? 'You' : modelName((m.data && m.data.model) || c.model) || 'Assistant'}:**\n\n`;
      if (files.length) md += `*Attached: ${files.join(', ')}*\n\n`;
      md += text + '\n';
    }
    const a = el('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    a.download = `${safeFileName(c.title)}.md`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    flashHint(`Saved "${a.download}" to your Downloads folder.`);
  } catch (e) { flashHint(`Could not export the chat (${e.message}).`); }
}
// PDF: the chat on its own, through the print dialog ("Save as PDF" is one of its printers).
async function printChat(id) {
  try { if (!state.current || state.current.id !== id) await openChat(id); }
  catch (e) { flashHint(`Could not open the chat to print it (${e.message}).`); return; }
  // 2.206: Oakbloom's window on Linux prints by itself: window.print() does nothing there (linux/window.js says why).
  setTimeout(printNow, 300);
}
function printNow() { if (GNOMEWIN) sayToWindow(`print:${(paper && paper.dataset.name) || ''}`); else { paperName(true); window.print(); } }
fromWindow(d => {
  if (!d.printed) return;
  clearPaper();
  if (d.printed.error) flashHint(`Could not print (${d.printed.error}).`);
  else if (d.printed.file) flashHint(`Saved "${d.printed.file}"${d.printed.downloads ? ' to your Downloads folder' : ''}.`);
});
// 2.135: paper is white: in the dark theme, code and tables were printed black on black.
addEventListener('beforeprint', () => { applyTheme('light'); paperName(true); });
addEventListener('afterprint', () => { applyTheme(theme); clearPaper(); paperName(false); });
// 2.213: a page of its own on paper, in place of the chat (a guide in guides.js).
let paper = null;
function clearPaper() { if (paper) { paper.remove(); paper = null; } }
function printPaper(node, name) { clearPaper(); paper = node; node.id = 'paper'; node.dataset.name = name; document.body.append(node); printNow(); }
// 2.208: the PDF is named after the page's title, and every chat became "Oakbloom AI.pdf".
const APP_TITLE = document.title;
function paperName(on) { document.title = (on && paper && paper.dataset.name) || (on && state.current && String(state.current.title || '').replace(/\s*…$/, '')) || APP_TITLE; }   // "….pdf" became "..pdf"

// The theme button cycles System → Light → Dark.
function showThemeButton() {
  const b = $('theme'); if (!b) return;
  b.innerHTML = THEME_ICONS[theme];   // fixed icons, no user content
  const label = { system: `Theme: same as ${OS_NAME}`, light: 'Theme: light', dark: 'Theme: dark' }[theme];
  b.title = label + ' (click to change)'; b.setAttribute('aria-label', label);
}
function setTheme(t) { theme = t; try { localStorage.setItem('oak.theme', theme); } catch {} applyTheme(theme); showThemeButton(); showTheme(); }
// 2.202: the same choice in Setup → General.
function showTheme() { for (const b of $('theme-pick').children) { b.classList.toggle('on', b.dataset.theme === theme); b.setAttribute('aria-pressed', String(b.dataset.theme === theme)); } }
$('theme-pick').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTheme(b.dataset.theme); });
$('theme').addEventListener('click', () => {
  setTheme({ system: 'light', light: 'dark', dark: 'system' }[theme] || 'system');
  flashHint({ system: `Theme: same as ${OS_NAME}.`, light: 'Theme: light.', dark: 'Theme: dark.' }[theme]);
});
showThemeButton();

// 2.24: after an update, say once (per update) how it went; Setup → About & updates keeps the details.
const updateNews = (tries = 0) => getJson('/api/update').then(u => {
  // Right after an update the updater is still writing down how it went: ask again for up to 30 seconds.
  if (u.finishing && tries < 20) { setTimeout(() => updateNews(tries + 1), 1500); return; }
  const g = u.github && u.github.last;
  if (g && g.newer && !u.staged) {   // 2.27: a newer release on GitHub, said once per version
    let seenGh = ''; try { seenGh = localStorage.getItem('oak.ghSeen') || ''; } catch {}
    if (seenGh !== g.version) { try { localStorage.setItem('oak.ghSeen', g.version); } catch {} setTimeout(() => flashHint(`Oakbloom ${g.version} is available. Setup → About & updates → Download.`), 1500); }
  }
  if (!u.last) return;
  let seen = ''; try { seen = localStorage.getItem('oak.updateSeen') || ''; } catch {}
  if (seen === u.last.at) return;
  try { localStorage.setItem('oak.updateSeen', u.last.at); } catch {}
  setTimeout(() => flashHint(u.last.ok ? `Updated to Oakbloom ${u.last.version}.` : `${u.last.message.replace(/[^.!?]$/, '$&.')} Details: Setup → About & updates.`, u.last.ok ? 8000 : 20000), 1200);   // a failure takes longer to read
}).catch(() => {});
updateNews();
